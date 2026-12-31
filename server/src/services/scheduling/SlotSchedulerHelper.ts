import { isNonEmptyString, seq } from '@tunarr/shared/util';
import {
  type BaseSlot,
  type BaseSlotWithFiller,
  slotHasFiller,
} from '@tunarr/types/api';
import { inject, injectable } from 'inversify';
import {
  flatten,
  isError,
  isNil,
  isNumber,
  mapValues,
  partition,
  reduce,
  uniq,
  values,
} from 'lodash-es';
import { CustomShowDB } from '../../db/CustomShowDB.ts';
import { FillerDB } from '../../db/FillerListDB.ts';
import type { IChannelDB } from '../../db/interfaces/IChannelDB.ts';
import type { ProgramDB } from '../../db/ProgramDB.ts';
import type { ProgramWithRelationsOrm } from '../../db/schema/derivedTypes.ts';
import { SmartCollectionsDB } from '../../db/SmartCollectionsDB.ts';
import { KEYS } from '../../types/inject.ts';
import { zipWithIndex } from '../../util/index.ts';
import { ScheduleValidationError } from '../../types/errors.ts';
import { InjectLogger } from '../../util/inject.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import {
  isProgramGroupingDocument,
  isTerminalProgramDocument,
} from '../../util/search.ts';
import { filterValues, flipMap } from '../../util/seq.ts';
import type { ChapterInfo } from './midRollBreakRules.ts';
import type { SlotScheduleServiceRequest } from './RandomSlotSchedulerService.ts';
import type {
  CustomShowContext,
  SlotSchedulerProgram,
} from './slotSchedulerUtil.ts';
import { hasSchedulableDuration } from './slotSchedulerUtil.ts';
import type { TimeSlotScheduleServiceRequest } from './TimeSlotSchedulerService.ts';

@injectable()
export class SlotSchedulerHelper {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(CustomShowDB) private customShowDB: CustomShowDB,
    @inject(FillerDB) private fillerDB: FillerDB,
    @inject(KEYS.ProgramDB) private programDB: ProgramDB,
    @inject(SmartCollectionsDB) private smartCollectionsDB: SmartCollectionsDB,
    @inject(KEYS.ChannelDB) private channelDB: IChannelDB,
  ) {}

  async collectSlotProgramming(
    request: TimeSlotScheduleServiceRequest | SlotScheduleServiceRequest,
  ) {
    let programs: ProgramWithRelationsOrm[];
    if (request.type === 'channel') {
      programs = await this.getPrograms(request.channelId);
    } else {
      programs = await this.programDB.getProgramsByIds(request.programIds);
    }

    const channelId =
      request.type === 'channel' ? String(request.channelId) : undefined;
    const [
      customShowPrograms,
      fillerPrograms,
      showPrograms,
      smartCollectionPrograms,
    ] = await Promise.all([
      this.materializeCustomShowPrograms(request.schedule.slots),
      this.materializeFillerLists(request.schedule.slots),
      this.materializeShows(request.schedule.slots, channelId),
      this.materializeSmartCollections(request.schedule.slots, channelId),
    ]);

    const customShowContexts = reduce(
      customShowPrograms,
      (acc, programs, csId) => {
        for (const [program, i] of zipWithIndex(programs)) {
          const existing = acc[program.uuid] ?? [];
          existing.push({ customShowId: csId, index: i });
          acc[program.uuid] = existing;
        }
        return acc;
      },
      {} as Record<string, CustomShowContext[]>,
    );

    const fillerListsByProgramId = flipMap(
      fillerPrograms,
      (program) => program.uuid,
    );
    const smartCollectionByProgramId = flipMap(
      smartCollectionPrograms,
      (program) => program.uuid,
    );

    const seenContentIds = new Set<string>();
    const allPrograms = programs
      .concat(flatten(values(customShowPrograms)))
      .concat(flatten(values(fillerPrograms)))
      .concat(flatten(values(smartCollectionPrograms)))
      .concat(showPrograms)
      .concat();

    const slotPrograms: SlotSchedulerProgram[] = [];
    // Do some deduping.
    for (const program of allPrograms) {
      if (seenContentIds.has(program.uuid)) {
        continue;
      }
      seenContentIds.add(program.uuid);

      slotPrograms.push({
        ...program,
        parentCustomShows: customShowContexts[program.uuid] ?? [],
        parentFillerLists: fillerListsByProgramId[program.uuid] ?? [],
        parentSmartCollections: smartCollectionByProgramId[program.uuid] ?? [],
      });
    }

    return slotPrograms;
  }

  // Most schedules never place breaks at chapters, so they skip the query.
  async loadMidRollChapters(
    slots: BaseSlot[],
    slotPrograms: SlotSchedulerProgram[],
  ): Promise<Map<string, ChapterInfo[]> | undefined> {
    const chapterSlots = slots.filter(
      (slot): slot is BaseSlotWithFiller =>
        slotHasFiller(slot) &&
        slot.midRoll?.breakRule?.type === 'chapters' &&
        (slot.filler?.some((filler) => filler.types.includes('mid')) ?? false),
    );
    if (chapterSlots.length === 0) {
      return;
    }

    const programIds = slotPrograms
      .filter((program) =>
        chapterSlots.some((slot) => programMayUseChapterMidRoll(program, slot)),
      )
      .map((program) => program.uuid);
    if (programIds.length === 0) {
      return;
    }

    return this.programDB.getChaptersByProgramIds(programIds);
  }

  // New requests must not reference a custom show with nothing to schedule.
  // Saved schedules skip this check so regeneration can fall back to flex.
  async assertSlotReferences(
    slots: BaseSlot[],
    slotPrograms: SlotSchedulerProgram[],
  ) {
    const schedulableShowIds = new Set<string>();
    for (const program of slotPrograms) {
      if (!hasSchedulableDuration(program.duration)) {
        continue;
      }
      for (const { customShowId } of program.parentCustomShows) {
        schedulableShowIds.add(customShowId);
      }
    }

    const fillerListIds = uniq(
      slots.flatMap((slot) => {
        switch (slot.type) {
          case 'filler':
            return [slot.fillerListId];
          case 'flex':
          case 'redirect':
            return [];
          case 'show':
          case 'custom-show':
          case 'smart-collection':
            return slot.filler?.map(({ fillerListId }) => fillerListId) ?? [];
        }
      }),
    );
    const showIds = uniq(
      seq.collect(slots, (slot) =>
        slot.type === 'show' ? slot.showId : undefined,
      ),
    );
    const smartCollectionIds = uniq(
      seq.collect(slots, (slot) =>
        slot.type === 'smart-collection' ? slot.smartCollectionId : undefined,
      ),
    );

    const [fillerLists, shows, smartCollections, missingChannelIds] =
      await Promise.all([
        this.fillerDB.getFillerListsByIds(fillerListIds),
        this.programDB.getProgramGroupings(showIds),
        this.smartCollectionsDB.getByIds(smartCollectionIds),
        this.findMissingRedirectChannelIds(slots),
      ]);
    const existingFillerListIds = new Set(fillerLists.map((l) => l.uuid));
    const existingSmartCollectionIds = new Set(
      smartCollections.map((c) => c.uuid),
    );

    const problems = [...zipWithIndex(slots)].flatMap(([slot, index]) => {
      const slotProblems: string[] = [];
      const missing = (entity: string, id: string) =>
        slotProblems.push(
          `Slot ${index} references ${entity} ${id}, which does not exist`,
        );

      switch (slot.type) {
        case 'custom-show':
          if (!schedulableShowIds.has(slot.customShowId)) {
            slotProblems.push(
              `Slot ${index} references playlist ${slot.customShowId}, which has no content to schedule`,
            );
          }
          break;
        case 'filler':
          if (!existingFillerListIds.has(slot.fillerListId)) {
            missing('filler list', slot.fillerListId);
          }
          break;
        case 'show':
          if (shows[slot.showId] === undefined) {
            missing('show', slot.showId);
          }
          break;
        case 'smart-collection':
          if (!existingSmartCollectionIds.has(slot.smartCollectionId)) {
            missing('smart collection', slot.smartCollectionId);
          }
          break;
        case 'redirect':
          if (missingChannelIds.has(slot.channelId)) {
            missing('channel', slot.channelId);
          }
          break;
        case 'flex':
          break;
      }

      if (slot.type !== 'filler' && 'filler' in slot) {
        for (const { fillerListId } of slot.filler ?? []) {
          if (!existingFillerListIds.has(fillerListId)) {
            missing('filler list', fillerListId);
          }
        }
      }

      return slotProblems;
    });

    if (problems.length > 0) {
      throw new ScheduleValidationError(problems.join('; '));
    }
  }

  // Channels that redirect slots target but that no longer exist.
  async findMissingRedirectChannelIds(slots: BaseSlot[]) {
    const channelIds = uniq(
      seq.collect(slots, (slot) =>
        slot.type === 'redirect' ? slot.channelId : undefined,
      ),
    );
    const channels = await Promise.all(
      channelIds.map((id) => this.channelDB.getChannel(id)),
    );
    const existing = new Set(seq.collect(channels, (channel) => channel?.uuid));
    return new Set(channelIds.filter((id) => !existing.has(id)));
  }

  async materializeCustomShowPrograms(slots: BaseSlot[]) {
    // Here's the big one - find shows that are included in the schedule but
    // not currently saved to the channel.
    const slottedCustomShows = reduce(
      slots,
      (acc, curr) => {
        if (curr.type === 'custom-show') {
          acc.add(curr.customShowId);
        }
        return acc;
      },
      new Set<string>(),
    );

    // Query
    return Object.fromEntries(
      await Promise.all(
        [...slottedCustomShows].map((show) =>
          this.customShowDB
            .getShowPrograms(show)
            .then((programs) => [show, programs] as const),
        ),
      ),
    );
  }

  async materializeFillerLists(
    slots: BaseSlot[],
  ): Promise<Record<string, ProgramWithRelationsOrm[]>> {
    // Here's the big one - find shows that are included in the schedule but
    // not currently saved to the channel.
    const slotFiller = slots.flatMap((slot) => {
      switch (slot.type) {
        case 'filler':
        case 'flex':
        case 'redirect':
          return [];
        case 'show':
        case 'custom-show':
        case 'smart-collection':
          return slot.filler?.map(({ fillerListId }) => fillerListId) ?? [];
      }
    });

    const slottedFillerLists = reduce(
      slots,
      (acc, curr) => {
        if (curr.type === 'filler') {
          acc.add(curr.fillerListId);
        }
        return acc;
      },
      new Set<string>(),
    );

    slotFiller.forEach((id) => slottedFillerLists.add(id));

    // Query
    const programsByFillerList: Record<string, ProgramWithRelationsOrm[]> =
      Object.fromEntries(
        await Promise.all(
          [...slottedFillerLists].map((list) =>
            this.fillerDB
              .getFillerPrograms(list)
              .then((programs) => [list, programs] as const),
          ),
        ),
      );

    await this.warnOnUnusableFillerLists(programsByFillerList);

    return programsByFillerList;
  }

  /**
   * A filler list referenced by the schedule that yields no programs is
   * skipped by the scheduler. Name it in the logs -- including whether the
   * list still exists at all -- since there is nothing in the UI that would
   * otherwise explain the missing filler.
   */
  private async warnOnUnusableFillerLists(
    programsByFillerList: Record<string, ProgramWithRelationsOrm[]>,
  ) {
    for (const [fillerListId, programs] of Object.entries(
      programsByFillerList,
    )) {
      if (programs.length > 0) {
        continue;
      }

      const fillerList = await this.fillerDB.getFiller(fillerListId);
      if (isNil(fillerList)) {
        this.logger.warn(
          'Slot schedule references filler list %s, which no longer exists. It will be ignored.',
          fillerListId,
        );
      } else {
        this.logger.warn(
          'Filler list "%s" (%s) has no programs, so slots referencing it will not get filler from it.',
          fillerList.name,
          fillerListId,
        );
      }
    }
  }

  async materializeShows(slots: BaseSlot[], channelId?: string) {
    const showIds = uniq(
      seq.collect(slots, (slot) => {
        if (slot.type !== 'show') {
          return;
        }
        return slot.showId;
      }),
    );

    const allDescendants: ProgramWithRelationsOrm[] = [];

    const batchResult = await Promise.all(
      showIds
        .map((id) => [id, 'show'] as const)
        .map(([groupId, type]) =>
          this.programDB
            .getProgramGroupingDescendants(groupId, type)
            .then((result) => [groupId, result] as const),
        ),
    );
    for (const result of batchResult) {
      if (isError(result)) {
        this.logger.warn(
          { err: result, showIds, ...(channelId ? { channelId } : {}) },
          'Error while loading descendants for show group',
        );
        continue;
      }
      allDescendants.push(...result[1]);
    }

    return seq.collect(allDescendants, (program) => {
      if (!program.mediaSourceId) {
        return;
      }
      return program;
    });
  }

  async materializeSmartCollections(
    slots: BaseSlot[],
    channelId?: string,
  ): Promise<Record<string, ProgramWithRelationsOrm[]>> {
    const collectionIds = uniq(
      seq.collect(slots, (slot) => {
        if (slot.type !== 'smart-collection') {
          return;
        }
        return slot.smartCollectionId;
      }),
    );

    if (collectionIds.length === 0) {
      return {};
    }

    const resultsBySmartCollection = Object.fromEntries(
      await Promise.all(
        collectionIds.map((id) =>
          this.smartCollectionsDB
            .materializeSmartCollection(id, false)
            .then((results) => [id, results] as const),
        ),
      ),
    );

    const terminalProgramsToSmartCollection = flipMap(
      filterValues(resultsBySmartCollection, isTerminalProgramDocument),
      (v) => v.id,
    );
    const groupingsToSmartCollection = flipMap(
      filterValues(resultsBySmartCollection, isProgramGroupingDocument),
      (v) => v.id,
    );

    const [groups, programs] = partition(
      flatten(values(resultsBySmartCollection)),
      (doc) => isProgramGroupingDocument(doc),
    );

    const descendantsByGroupingId = Object.fromEntries(
      await Promise.all(
        groups.map((grouping) =>
          this.programDB
            .getProgramGroupingDescendants(grouping.id, grouping.type)
            .then((descendants) => [grouping.id, descendants] as const),
        ),
      ),
    );

    const materializedPrograms = new Map(
      flatten(values(descendantsByGroupingId)).map(
        (program) => [program.uuid, program] as const,
      ),
    );

    const needsMaterialization = programs.filter(
      (program) => !materializedPrograms.has(program.id),
    );

    const dbPrograms = seq.collect(
      await this.programDB.getProgramsByIds(
        needsMaterialization.map((program) => program.id),
      ),
      (programOrError) => {
        if (isError(programOrError)) {
          this.logger.warn(
            {
              err: programOrError,
              collectionIds,
              ...(channelId ? { channelId } : {}),
            },
            'Error loading program for smart collection',
          );
          return;
        }
        return programOrError;
      },
    );

    const programsBySmartCollectionId = {} as Record<
      string,
      ProgramWithRelationsOrm[]
    >;
    for (const [groupingId, descendants] of Object.entries(
      descendantsByGroupingId,
    )) {
      const smartCollectionIds = groupingsToSmartCollection[groupingId];
      if (!smartCollectionIds) {
        continue;
      }

      for (const smartCollection of smartCollectionIds) {
        programsBySmartCollectionId[smartCollection] ??= [];
        programsBySmartCollectionId[smartCollection].push(
          ...descendants.filter((program) =>
            isNonEmptyString(program.mediaSourceId),
          ),
        );
      }
    }

    const seenByCollection = mapValues(
      programsBySmartCollectionId,
      (programs) => new Set(programs.map((program) => program.uuid)),
    );

    // One collection can match an episode directly while another matches its
    // show, so the descendants need checking against direct matches too.

    for (const program of [...materializedPrograms.values(), ...dbPrograms]) {
      if (!program.mediaSourceId) {
        continue;
      }

      const smartCollectionIds =
        terminalProgramsToSmartCollection[program.uuid] ?? [];

      for (const id of smartCollectionIds) {
        if (seenByCollection[id]?.has(program.uuid)) {
          continue;
        }
        programsBySmartCollectionId[id] ??= [];
        programsBySmartCollectionId[id].push(program);
      }
    }

    return programsBySmartCollectionId;
  }

  async getPrograms(channelId: string | number) {
    if (isNumber(channelId)) {
      channelId = (await this.channelDB.getChannel(channelId, false))!.uuid;
    }
    const channelAndLineup =
      await this.channelDB.getChannelAndPrograms(channelId);
    if (!channelAndLineup) {
      throw new Error(`Channel ID = ${channelId} not found!`);
    }

    return channelAndLineup.programs;
  }
}

function programMayUseChapterMidRoll(
  program: SlotSchedulerProgram,
  slot: BaseSlotWithFiller,
): boolean {
  const allowedTypes = slot.midRoll?.programTypes;
  if (allowedTypes && allowedTypes.length > 0) {
    if (
      program.type === 'remote_stream' ||
      !allowedTypes.includes(program.type)
    ) {
      return false;
    }
  }

  switch (slot.type) {
    case 'show': {
      if (program.type !== 'episode') {
        return false;
      }
      const showUuid = isNonEmptyString(program.show?.uuid)
        ? program.show.uuid
        : program.tvShowUuid;
      return showUuid === slot.showId;
    }
    case 'custom-show':
      return program.parentCustomShows.some(
        (cs) => cs.customShowId === slot.customShowId,
      );
    case 'smart-collection':
      return program.parentSmartCollections.includes(slot.smartCollectionId);
  }
}
