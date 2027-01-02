import constants from '@tunarr/shared/constants';
import { isNonEmptyString } from '@tunarr/shared/util';
import {
  isFlexProgram,
  type CondensedChannelProgram,
  type CondensedContentProgram,
  type FillerProgram,
  type FlexProgram,
} from '@tunarr/types';
import {
  slotHasFiller,
  slotIsLinkable,
  type BaseShowProgrammingSlot,
  type BaseSlot,
  type FillerProgrammingSlot,
  type MidRollConfig,
  type SlotFillerTypes,
} from '@tunarr/types/api';
import type {
  CondensedCustomProgram,
  OfflineFillerConfig,
} from '@tunarr/types/schemas';
import { FillerTypes } from '@tunarr/types/schemas';
import type { Duration } from 'dayjs/plugin/duration.js';
import {
  first,
  forEach,
  isEmpty,
  isNil,
  isNull,
  last,
  map,
  reduce,
  reject,
  some,
  sortBy,
  sumBy,
  toPairs,
  uniq,
  uniqBy,
  values,
} from 'lodash-es';
import type { Random } from 'random-js';
import type {
  NonEmptyArray,
  StrictExclude,
  StrictExtract,
} from 'ts-essentials';
import { match, P } from 'ts-pattern';
import { v4 } from 'uuid';
import type { ProgramWithRelationsOrm } from '../../db/schema/derivedTypes.ts';
import type { ProgramType } from '../../db/schema/Program.ts';
import type { Nullable } from '../../types/util.ts';
import {
  isDefined,
  isNonEmptyArray,
  retrySimple,
  zipWithIndex,
} from '../../util/index.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import { FlexProgramIterator } from './FlexProgramIterator.ts';
import {
  type ChapterInfo,
  minimumBreakDuration,
  resolveBreakDuration,
  resolveBreakPoints,
} from './midRollBreakRules.ts';
import {
  ContentProgramChunkedShuffle,
  CustomProgramChunkedShuffle,
} from './ProgramChunkedShuffle.ts';
import type { ProgramIterator } from './ProgramIterator.js';
import {
  fillerSlotIteratorKey,
  getProgramOrderer,
  RecordingProgramIterator,
  ReplayProgramIterator,
  RerunProgramIterator,
  slotIteratorKey,
} from './ProgramIterator.js';
import {
  ContentProgramOrderedIterator,
  CustomProgramOrderedIterator,
} from './ProgramOrdereredIterator.ts';
import {
  ContentProgramShuffleIterator,
  CustomProgramShuffleIterator,
  ProgramShuffleIteratorImpl,
  type ShuffleOptions,
} from './ShuffleProgramIterator.ts';
import type { SlotImpl } from './SlotImpl.ts';
import type {
  PeriodPlays,
  ProgramIteratorSnapshot,
  SlotIteratorState,
} from './slotIteratorState.ts';
import {
  EmptyProgramIterator,
  StaticProgramIterator,
} from './StaticProgramIterator.ts';
import { WeightedFillerProgramIterator } from './WeightedFillerProgramIterator.ts';

const logger = LoggerFactory.child({
  className: 'SlotScheduler',
  category: 'scheduling',
});

type ProgramMapping = {
  content: Record<ContentSlotId, SlotSchedulerProgram[]>;
  custom: Record<`custom-show.${string}`, CustomShowSlotProgram[]>;
  filler: Record<`filler.${string}`, SlotSchedulerProgram[]>;
  smartCollection: Record<`smart-collection.${string}`, SlotSchedulerProgram[]>;
  missingRedirectChannelIds?: ReadonlySet<string>;
};

export type CustomShowContext = {
  customShowId: string;
  index: number;
};

export type SlotSchedulerProgram = ProgramWithRelationsOrm & {
  parentFillerLists: string[];
  parentCustomShows: CustomShowContext[];
  parentSmartCollections: string[];
};

// One copy of a program in a playlist. `customShowOccurrence` counts earlier
// copies of the same program, so it survives edits that shift `index`.
export type CustomShowSlotProgram = SlotSchedulerProgram & {
  customShowIndex: number;
  customShowOccurrence: number;
};

// Snapshot key for a playlist copy. The first copy keeps the bare program ID,
// so playlists without repeats store the same keys as content iterators.
export function customShowEntryKey(
  programId: string,
  occurrence: number,
): string {
  return occurrence === 0 ? programId : `${programId}:${occurrence}`;
}

export function customShowProgramKey(program: CustomShowSlotProgram): string {
  return customShowEntryKey(program.uuid, program.customShowOccurrence);
}

export function isCustomShowSlotProgram(
  program: SlotSchedulerProgram,
): program is CustomShowSlotProgram {
  return (
    'customShowIndex' in program &&
    typeof program.customShowIndex === 'number' &&
    'customShowOccurrence' in program &&
    typeof program.customShowOccurrence === 'number'
  );
}

// Every copy of `program` in the playlist, in playlist order.
function customShowCopies(
  program: SlotSchedulerProgram,
  customShowId: string,
): CustomShowSlotProgram[] {
  return sortBy(
    uniqBy(
      program.parentCustomShows.filter(
        (cs) => cs.customShowId === customShowId,
      ),
      (cs) => cs.index,
    ),
    (cs) => cs.index,
  ).map((cs, occurrence) => ({
    ...program,
    customShowIndex: cs.index,
    customShowOccurrence: occurrence,
  }));
}

export function expandCustomShowPrograms(
  programs: SlotSchedulerProgram[],
  customShowId: string,
): CustomShowSlotProgram[] {
  if (programs.every(isCustomShowSlotProgram)) {
    return programs;
  }

  const seen = new Set<string>();
  const expanded: CustomShowSlotProgram[] = [];
  for (const program of programs) {
    const copies = isCustomShowSlotProgram(program)
      ? [program]
      : customShowCopies(program, customShowId);
    for (const copy of copies) {
      const key = customShowProgramKey(copy);
      if (!seen.has(key)) {
        seen.add(key);
        expanded.push(copy);
      }
    }
  }
  return expanded;
}

type ContentSlotId = `show.${string}` | `artist.${string}`;

export type SlotId =
  | ContentSlotId
  | `custom-show.${string}`
  | `filler.${string}`
  | `redirect.${string}`
  | `smart-collection.${string}`
  | `flex`;

const customShowSlotId = (id: string): `custom-show.${typeof id}` =>
  `custom-show.${id}` as const;
const fillerSlotId = (id: string): `filler.${typeof id}` =>
  `filler.${id}` as const;
const smartCollectionId = (id: string): `smart-collection.${string}` =>
  `smart-collection.${id}` as const;

export function deduplicatePrograms(
  programs: SlotSchedulerProgram[],
): SlotSchedulerProgram[] {
  const acc: Map<string, SlotSchedulerProgram> = new Map();
  for (const program of programs) {
    if (acc.has(program.uuid)) {
      const existing = acc.get(program.uuid)!;
      // Merge ids. This should theoretically never happen.
      existing.parentFillerLists = uniq(
        existing.parentFillerLists.concat(program.parentFillerLists),
      );
      existing.parentCustomShows = uniqBy(
        existing.parentCustomShows.concat(program.parentCustomShows),
        (cs) => `${cs.customShowId}:${cs.index}`,
      );
      existing.parentSmartCollections = uniq(
        existing.parentSmartCollections.concat(program.parentSmartCollections),
      );
      acc.set(program.uuid, existing); // Necessary?
    } else {
      acc.set(program.uuid, program);
    }
  }
  return [...acc.values()];
}

// Programs without a finite, positive duration cannot advance a schedule, so
// packing them loops without end.
// A program the slot schedulers can place. Custom shows count only these
// members when deciding whether they have content.
export function hasSchedulableDuration(
  duration: number | null | undefined,
): boolean {
  return Number.isFinite(duration) && (duration ?? 0) > 0;
}

export function partitionSchedulablePrograms(programs: SlotSchedulerProgram[]) {
  const schedulable: SlotSchedulerProgram[] = [];
  const unschedulable: SlotSchedulerProgram[] = [];
  for (const program of programs) {
    if (hasSchedulableDuration(program.duration)) {
      schedulable.push(program);
    } else {
      unschedulable.push(program);
    }
  }
  return { schedulable, unschedulable };
}

/**
 * Creates a mapping of 'schedulable' content
 * @param programs
 * @returns
 */
export function createProgramMap(
  programs: SlotSchedulerProgram[],
  missingRedirectChannelIds?: ReadonlySet<string>,
): ProgramMapping {
  return reduce(
    programs,
    (acc, program) => {
      const id = match(program)
        .returnType<Nullable<ContentSlotId>>()
        .with(
          { type: 'episode', show: { uuid: P.when(isNonEmptyString) } },
          (ep) => `show.${ep.show.uuid}`,
        )
        .with(
          { type: 'episode', tvShowUuid: P.when(isNonEmptyString) },
          (ep) => `show.${ep.tvShowUuid}`,
        )
        .with(
          { type: 'track', artist: { uuid: P.when(isNonEmptyString) } },
          (track) => `artist.${track.artist.uuid}`,
        )
        .otherwise(() => null);

      if (!isNull(id)) {
        const existing = acc.content[id] ?? [];
        existing.push(program);
        acc.content[id] = existing;
      }

      for (const customShowId of uniq(
        program.parentCustomShows.map((cs) => cs.customShowId),
      )) {
        const id = `custom-show.${customShowId}` as const;
        const existing = acc.custom[id] ?? [];
        existing.push(...customShowCopies(program, customShowId));
        acc.custom[id] = existing;
      }

      for (const fillerList of program.parentFillerLists) {
        const id = `filler.${fillerList}` as const;
        const existing = acc.filler[id] ?? [];
        existing.push(program);
        acc.filler[id] = existing;
      }

      for (const collectionId of program.parentSmartCollections) {
        const id = smartCollectionId(collectionId);
        const existing = acc.smartCollection[id] ?? [];
        existing.push(program);
        acc.smartCollection[id] = existing;
      }

      return acc;
    },
    {
      content: {},
      redirect: {},
      custom: {},
      filler: {},
      smartCollection: {},
      missingRedirectChannelIds,
    } as unknown as ProgramMapping,
  );
}

export function createFillerIterators(
  slots: BaseSlot[],
  programBySlotType: ProgramMapping,
  random: Random,
): Partial<Record<SlotIteratorKey, ProgramIterator<FillerProgram>>> {
  // Iterators are keyed by list *and* order, so a list referenced at two
  // different orders needs one iterator per order. Deduping on the list id
  // alone leaves the second order without an iterator, and slots using it
  // silently get no filler.
  const slotFiller = uniqBy(
    slots.filter(slotHasFiller).flatMap((slot) => slot.filler ?? []),
    ({ fillerListId, fillerOrder, fillerSourceType }) =>
      `${fillerListId}_${fillerOrder}_${fillerSourceType ?? 'collection'}`,
  );

  const fillerIterators: Partial<
    Record<SlotIteratorKey, ProgramIterator<FillerProgram>>
  > = {};

  for (const fillerDef of slotFiller) {
    let fakeSlot: FillerProgrammingSlot;
    switch (fillerDef.fillerOrder) {
      case 'uniform':
        fakeSlot = {
          id: v4(), // New id for virtual slot
          type: 'filler',
          order: 'uniform',
          decayFactor: 0.5,
          recoveryFactor: 0.05,
          durationWeighting: 'linear',
          fillerListId: fillerDef.fillerListId,
        };
        break;
      case 'shuffle_prefer_long':
      case 'shuffle_prefer_short':
        fakeSlot = {
          id: v4(),
          type: 'filler',
          fillerListId: fillerDef.fillerListId,
          order: fillerDef.fillerOrder,
          decayFactor: 0.5,
          durationWeighting: 'linear',
          recoveryFactor: 0.05,
        };
        break;
    }

    const iteratorKey = slotIteratorKey(fakeSlot);
    const slotId = `filler.${fillerDef.fillerListId}` satisfies SlotId;

    const programs = programBySlotType.filler[slotId] ?? [];
    if (!isNonEmptyArray(programs)) {
      // A filler list with no content can't produce an iterator. Skipping it
      // leaves the slots that reference it without filler of that type, which
      // is much better than failing the entire schedule. Callers already
      // tolerate a missing iterator (see getFillerIteratorsForSlot).
      logEmptyFillerList(
        fillerDef.fillerListId,
        slots.filter(
          (slot) =>
            slotHasFiller(slot) &&
            some(
              slot.filler,
              ({ fillerListId }) => fillerListId === fillerDef.fillerListId,
            ),
        ),
      );
      continue;
    }

    const fillerSourceType =
      fillerDef.fillerSourceType === 'custom-show' ? 'custom-show' : undefined;
    const iterator =
      fakeSlot.order === 'uniform'
        ? new ProgramShuffleIteratorImpl(programs, random, (program) => ({
            type: 'filler',
            duration: program.duration,
            fillerListId: fillerDef.fillerListId,
            id: program.uuid,
            persisted: true,
            ...(fillerSourceType ? { fillerSourceType } : {}),
          }))
        : new WeightedFillerProgramIterator(
            programs,
            fakeSlot,
            random,
            undefined,
            undefined,
            undefined,
            fillerSourceType,
          );

    fillerIterators[iteratorKey] = iterator;
  }
  return fillerIterators;
}

function describeSlot(slot: BaseSlot) {
  return {
    slotId: 'id' in slot ? slot.id : undefined,
    slotType: slot.type,
  };
}

/**
 * A filler list that has no content can't be scheduled, but it also shouldn't
 * break the entire schedule -- slots referencing it simply get no filler and
 * dedicated filler slots flex. Warn with enough detail to track down which
 * list and which slots are involved.
 */
function logEmptyFillerList(fillerListId: string, referencedBy: BaseSlot[]) {
  logger.warn(
    {
      fillerListId,
      referencedBy: map(referencedBy, describeSlot),
    },
    'Filler list %s resolved to zero programs and will be ignored. Either the list is empty, its programs were removed (e.g. by emptying the trash or deleting a media source), or the list itself was deleted while slots still referenced it.',
    fillerListId,
  );
}

function createFillerShuffleIterator(
  programs: SlotSchedulerProgram[],
  fillerListId: string,
  random: Random,
) {
  return new ProgramShuffleIteratorImpl<FillerProgram>(
    programs,
    random,
    (program) => ({
      type: 'filler',
      duration: program.duration,
      fillerListId,
      id: program.uuid,
      persisted: true,
    }),
  );
}

export function createSlotProgramIterator(
  slot: BaseSlot,
  programBySlotType: ProgramMapping,
  random: Random,
  resume?: ProgramIteratorSnapshot,
  shuffle?: ShuffleOptions,
): ProgramIterator {
  return match(slot)
    .with(
      { type: 'flex' },
      () =>
        new FlexProgramIterator({
          duration: -1,
          type: 'flex',
        }),
    )
    .with({ type: 'redirect' }, (slot) => {
      if (programBySlotType.missingRedirectChannelIds?.has(slot.channelId)) {
        return new EmptyProgramIterator();
      }
      return new StaticProgramIterator({
        type: 'redirect',
        channel: slot.channelId,
        channelName: slot.channelName ?? '',
        channelNumber: -1,
        duration: 1,
      });
    })
    .with({ type: 'custom-show', order: 'next' }, (slot) => {
      const programs =
        programBySlotType.custom[customShowSlotId(slot.customShowId)] ?? [];
      return new CustomProgramOrderedIterator(
        slot.customShowId,
        programs,
        true,
        resume,
      );
    })
    .with(
      { type: 'custom-show', order: 'shuffle' },
      (slot) =>
        new CustomProgramShuffleIterator(
          slot.customShowId,
          programBySlotType.custom[customShowSlotId(slot.customShowId)] ?? [],
          random,
          resume,
          shuffle,
        ),
    )
    .with({ type: 'custom-show', order: 'ordered_shuffle' }, (slot) => {
      const programs =
        programBySlotType.custom[`custom-show.${slot.customShowId}` as const] ??
        [];
      return new CustomProgramChunkedShuffle(
        slot.customShowId,
        programs,
        random,
        true,
        resume,
      );
    })
    .with({ type: 'custom-show' }, (slot) => {
      throw new Error(`Invalid ordering type for playlist slot: ${slot.order}`);
    })
    .with(
      {
        type: 'filler',
        order: P.union('shuffle_prefer_short', 'shuffle_prefer_long'),
      },
      (slot) => {
        const programs =
          programBySlotType.filler[fillerSlotId(slot.fillerListId)] ?? [];
        if (!isNonEmptyArray(programs)) {
          // The weighted iterator requires content to weigh. Fall back to the
          // (empty) shuffle iterator, which yields nothing and flexes the slot
          // instead of failing the whole schedule.
          logEmptyFillerList(slot.fillerListId, [slot]);
          return createFillerShuffleIterator(
            programs,
            slot.fillerListId,
            random,
          );
        }
        return new WeightedFillerProgramIterator(programs, slot, random);
      },
    )
    .with({ type: 'filler' }, (slot) => {
      const programs =
        programBySlotType.filler[fillerSlotId(slot.fillerListId)] ?? [];
      if (isEmpty(programs)) {
        logEmptyFillerList(slot.fillerListId, [slot]);
      }
      return createFillerShuffleIterator(programs, slot.fillerListId, random);
    })
    .with({ type: 'show' }, (slot) =>
      getShowProgramIterator(programBySlotType, slot, random, resume, shuffle),
    )
    .with({ type: 'smart-collection' }, (slot) => {
      const programs =
        programBySlotType.smartCollection[
          smartCollectionId(slot.smartCollectionId)
        ] ?? [];
      switch (slot.order) {
        case 'next':
        case 'alphanumeric':
        case 'chronological':
          return new ContentProgramOrderedIterator(
            programs,
            getProgramOrderer(slot.order),
            slot.direction === 'asc',
            resume,
          );
        case 'shuffle':
          return new ContentProgramShuffleIterator(
            programs,
            random,
            resume,
            shuffle,
          );
        case 'ordered_shuffle':
          return new ContentProgramChunkedShuffle(
            programs,
            getProgramOrderer('next'),
            random,
            slot.direction === 'asc',
            resume,
          );
      }
    })
    .exhaustive();
}

export type SlotIteratorResult = {
  iterators: Map<string, ProgramIterator>;
  resetPeriodCallbacks: (() => void)[];
  // Where each iterator left off, for the next build to resume from.
  snapshotIterators: () => SlotIteratorResumeState;
};

type GroupClassification = 'all-rerun' | 'all-continue' | 'mixed';

type SlotIteratorResumeState = Pick<
  SlotIteratorState,
  'iterators' | 'rerunPlays' | 'periodPlays'
>;

/**
 * Ensures every slot in the array has a unique `id`. If duplicate IDs are
 * found (e.g. when the UI copies daily slots across a weekly schedule without
 * regenerating IDs), later duplicates receive a fresh UUID so each slot
 * gets its own program iterator.
 *
 * Mutates the slots in-place and returns the same array.
 */
export function deduplicateSlotIds<T extends BaseSlot>(slots: T[]): T[] {
  const seenIds = new Set<string>();
  for (const slot of slots) {
    if (!('id' in slot) || typeof slot.id !== 'string') continue;
    if (seenIds.has(slot.id)) {
      (slot as BaseSlot & { id: string }).id = v4();
    }
    seenIds.add(slot.id);
  }
  return slots;
}

type IterationGroupInfo = {
  groupClassification: Map<string, GroupClassification>;
  rerunGroupMeta: Map<string, { count: number }>;
};

// Sorts each link group by its mix of linkMode values, and counts the slots
// in each all-rerun group.
function classifyIterationGroups(slots: BaseSlot[]): IterationGroupInfo {
  const groupModes = new Map<string, Set<string>>();
  const rerunGroupMeta = new Map<string, { count: number }>();

  for (const slot of slots) {
    if (!slotIsLinkable(slot) || !slot.iterationGroup) continue;
    const group = slot.iterationGroup;
    const mode = slot.linkMode ?? 'continue';

    const modes = groupModes.get(group);
    if (modes) {
      modes.add(mode);
    } else {
      groupModes.set(group, new Set([mode]));
    }

    if (mode === 'rerun') {
      const existing = rerunGroupMeta.get(group);
      if (existing) {
        existing.count++;
      } else {
        rerunGroupMeta.set(group, { count: 1 });
      }
    }
  }

  const groupClassification = new Map<string, GroupClassification>();
  for (const [groupId, modes] of groupModes) {
    if (modes.size === 1) {
      groupClassification.set(
        groupId,
        modes.has('rerun') ? 'all-rerun' : 'all-continue',
      );
    } else {
      groupClassification.set(groupId, 'mixed');
    }
  }

  return { groupClassification, rerunGroupMeta };
}

/**
 * The iterator key `createSlotIterators` gives each slot, in slot order.
 * Slots that share an iterator share a key.
 */
export function assignIteratorKeys(slots: BaseSlot[]): string[] {
  const { groupClassification } = classifyIterationGroups(slots);
  return slots.map((slot, slotIndex) => {
    const group = slotIsLinkable(slot) ? slot.iterationGroup : undefined;
    if (!group) {
      return `slot:${slotIndex}`;
    }
    switch (groupClassification.get(group)) {
      case 'all-continue':
        return `group:${group}::${slotIteratorKey(slot)}`;
      case 'all-rerun':
      case 'mixed':
      case undefined:
        return `group:${group}`;
    }
  });
}

// Only content iterators sit in link groups, so a recording never holds flex
// or a redirect. A playlist copy is stored under its iterator key, so a
// repeated program restores as the same copy.
function recordedProgramId(
  recorder: RecordingProgramIterator,
  program: CondensedChannelProgram,
): string | undefined {
  switch (program.type) {
    case 'content':
    case 'filler':
      return program.id;
    case 'custom':
      return recorder.programKey(program) ?? program.id;
    case 'redirect':
    case 'flex':
      return;
  }
}

export function createSlotIterators(
  slots: BaseSlot[],
  programBySlotType: ProgramMapping,
  random: Random,
  resumeFrom: SlotIteratorResumeState = { iterators: {} },
  shuffle?: ShuffleOptions,
): SlotIteratorResult {
  const result = new Map<string, ProgramIterator>();
  const resetPeriodCallbacks: (() => void)[] = [];

  // Every base iterator gets a key from its slot's position or its link
  // group. Slot IDs would not work, because duplicate IDs are replaced with
  // random ones on every build.
  const keyedIterators = new Map<string, ProgramIterator>();
  const rerunIterators = new Map<string, RerunProgramIterator>();
  const createKeyedIterator = (key: string, slot: BaseSlot) => {
    const iterator = createSlotProgramIterator(
      slot,
      programBySlotType,
      random,
      resumeFrom.iterators[key],
      shuffle,
    );
    keyedIterators.set(key, iterator);
    return iterator;
  };

  // Phase 1: Classify each group by its mix of linkMode values.
  const { groupClassification, rerunGroupMeta } =
    classifyIterationGroups(slots);

  // Phase 2: Build iterators per group classification.
  const groupIterators = new Map<string, ProgramIterator>();
  const groupRecorders = new Map<
    string,
    {
      recorder: RecordingProgramIterator;
      replays: ReplayProgramIterator[];
      // Where each stored ID landed in the restored buffer.
      restored: (number | undefined)[];
    }
  >();

  const getOrCreateRecorder = (group: string, slot: BaseSlot) => {
    const existing = groupRecorders.get(group);
    if (existing) return existing;
    const key = `group:${group}`;
    const base = createKeyedIterator(key, slot);
    const recorder = new RecordingProgramIterator(base);
    const restored = recorder.restorePeriod(
      resumeFrom.periodPlays?.[key]?.programIds ?? [],
    );
    const entry = { recorder, replays: [], restored };
    groupRecorders.set(group, entry);
    resetPeriodCallbacks.push(() => recorder.resetPeriod());
    return entry;
  };

  // A stored cursor counts stored IDs. Programs that have left the library
  // drop out of the buffer, so the cursor moves back past them.
  const restoredCursor = (
    group: string,
    restored: (number | undefined)[],
    replayIndex: number,
  ) => {
    const cursor =
      resumeFrom.periodPlays?.[`group:${group}`]?.replayCursors[replayIndex] ??
      0;
    return restored.slice(0, cursor).filter(isDefined).length;
  };

  for (const [slot, slotIndex] of zipWithIndex(slots)) {
    const linkable = slotIsLinkable(slot) ? slot : undefined;
    const slotId = linkable?.id;
    const group = linkable?.iterationGroup;
    const mode = linkable?.linkMode ?? 'continue';

    const iterator = (() => {
      if (!group) {
        return createKeyedIterator(`slot:${slotIndex}`, slot);
      }

      const classification = groupClassification.get(group);

      // Legacy all-rerun: use existing RerunProgramIterator.
      if (classification === 'all-rerun') {
        const existing = groupIterators.get(group);
        if (existing) return existing;

        const key = `group:${group}`;
        const baseIterator = createKeyedIterator(key, slot);
        const meta = rerunGroupMeta.get(group);
        if (!meta) {
          throw new Error(`Missing rerun group metadata for group ${group}`);
        }
        const newIterator = new RerunProgramIterator(
          baseIterator,
          meta.count,
          resumeFrom.rerunPlays?.[key],
        );
        rerunIterators.set(key, newIterator);
        groupIterators.set(group, newIterator);
        return newIterator;
      }

      // All-continue: shared iterator keyed by group + content key.
      if (classification === 'all-continue') {
        const contentKey = slotIteratorKey(slot);
        const compositeKey = `${group}::${contentKey}`;
        const existing = groupIterators.get(compositeKey);
        if (existing) return existing;
        const newIterator = createKeyedIterator(`group:${compositeKey}`, slot);
        groupIterators.set(compositeKey, newIterator);
        return newIterator;
      }

      // Mixed group: continue slots get a RecordingProgramIterator,
      // rerun slots get a ReplayProgramIterator.
      const entry = getOrCreateRecorder(group, slot);

      if (mode === 'continue') {
        return entry.recorder;
      }

      // mode === 'rerun'
      const overflowMode = linkable?.rerunOverflow ?? 'flex';
      const replay = new ReplayProgramIterator(
        entry.recorder,
        overflowMode,
        restoredCursor(group, entry.restored, entry.replays.length),
      );
      entry.replays.push(replay);
      resetPeriodCallbacks.push(() => replay.resetPeriod());
      return replay;
    })();

    if (slotId !== undefined) {
      result.set(slotId, iterator);
    }
  }

  const snapshotIterators = (): SlotIteratorResumeState => {
    const iterators: SlotIteratorState['iterators'] = {};
    for (const [key, iterator] of keyedIterators) {
      const snapshot = iterator.snapshot?.();
      if (snapshot) {
        iterators[key] = snapshot;
      }
    }

    const rerunPlays: Record<string, number> = {};
    for (const [key, iterator] of rerunIterators) {
      if (iterator.consumedCount > 0) {
        rerunPlays[key] = iterator.consumedCount;
      }
    }

    // Programs every rerun slot has replayed are never read again, so only
    // the rest is stored.
    const periodPlays: Record<string, PeriodPlays> = {};
    for (const [group, { recorder, replays }] of groupRecorders) {
      const cursors = replays.map((replay) => replay.replayCursor);
      const replayed = Math.min(...cursors);
      const [first, ...rest] = recorder.periodBuffer
        .slice(replayed)
        .flatMap((program) => {
          const programId = recordedProgramId(recorder, program);
          return programId ? [programId] : [];
        });
      if (first === undefined) {
        continue;
      }
      periodPlays[`group:${group}`] = {
        programIds: [first, ...rest],
        replayCursors: cursors.map((cursor) => cursor - replayed),
      };
    }

    return {
      iterators,
      ...(isEmpty(rerunPlays) ? {} : { rerunPlays }),
      ...(isEmpty(periodPlays) ? {} : { periodPlays }),
    };
  };

  return { iterators: result, resetPeriodCallbacks, snapshotIterators };
}

export function getFillerIteratorsForSlot(
  slot: BaseSlot,
  map: Partial<Record<SlotIteratorKey, ProgramIterator>>,
  seenLinkGroups?: Set<string>,
): Record<string, ProgramIterator<FillerProgram>> {
  if (!slotHasFiller(slot)) {
    return {};
  }
  if (!slot.filler) {
    return {};
  }

  const shouldFork =
    seenLinkGroups !== undefined &&
    slotIsLinkable(slot) &&
    slot.iterationGroup !== undefined &&
    seenLinkGroups.has(slot.iterationGroup);

  if (
    seenLinkGroups !== undefined &&
    slotIsLinkable(slot) &&
    slot.iterationGroup !== undefined &&
    !seenLinkGroups.has(slot.iterationGroup)
  ) {
    seenLinkGroups.add(slot.iterationGroup);
  }

  const out: Record<string, ProgramIterator<FillerProgram>> = {};
  for (const filler of slot.filler) {
    const it =
      map[fillerSlotIteratorKey(filler.fillerListId, filler.fillerOrder)];
    if (it) {
      out[filler.fillerListId] = (
        shouldFork ? it.fork() : it
      ) as ProgramIterator<FillerProgram>;
    }
  }

  return out;
}

function getShowProgramIterator(
  programBySlotType: ProgramMapping,
  slot: BaseShowProgrammingSlot,
  random: Random,
  resume?: ProgramIteratorSnapshot,
  shuffle?: ShuffleOptions,
) {
  let programs = uniqBy(
    programBySlotType.content[`show.${slot.showId}`] ?? [],
    (p) => p.uuid,
  );

  if (slot.seasonFilter.length > 0) {
    programs = programs.filter((program) => {
      const season = program.season?.index ?? program.seasonNumber;
      return !isNil(season) && slot.seasonFilter.includes(season);
    });
  }
  if (slot.seasonExcludeFilter?.length > 0) {
    programs = programs.filter((program) => {
      const season = program.season?.index ?? program.seasonNumber;
      return isNil(season) || !slot.seasonExcludeFilter.includes(season);
    });
  }

  switch (slot.order) {
    case 'next':
    case 'alphanumeric':
    case 'chronological':
      return new ContentProgramOrderedIterator(
        programs,
        getProgramOrderer(slot.order),
        slot.direction === 'asc',
        resume,
      );
    case 'shuffle':
      return new ContentProgramShuffleIterator(
        programs,
        random,
        resume,
        shuffle,
      );
    case 'ordered_shuffle':
      return new ContentProgramChunkedShuffle(
        programs,
        getProgramOrderer('next'),
        random,
        slot.direction === 'asc',
        resume,
      );
  }
}

type SlotTypeWithOrdering = StrictExclude<
  BaseSlot['type'],
  'redirect' | 'flex'
>;
type SlotWithOrdering = StrictExtract<BaseSlot, { type: SlotTypeWithOrdering }>;
export type SlotOrder = SlotWithOrdering['order'];

export type SlotIteratorKey =
  | `tv_${string}_${SlotOrder}`
  | `redirect_${string}`
  | `custom-show_${string}_${SlotOrder}`
  | `filler_${string}_${SlotOrder}`
  | `smart_collection_${string}_${SlotOrder}`
  | 'flex';

// Adds flex time to the end of a programs array.
// If the final program is flex itself, just extends it
// Returns amount to increment the cursor
// Mutates the lineup array
export function pushOrExtendFlex(
  lineup: CondensedChannelProgram[],
  flexDuration: Duration,
): number {
  const durationMs = flexDuration.asMilliseconds();
  if (durationMs <= 0) {
    return 0;
  }

  const lastLineupItem = last(lineup);
  if (lastLineupItem && isFlexProgram(lastLineupItem)) {
    const newDuration = lastLineupItem.duration + durationMs;
    const newItem: FlexProgram = {
      type: 'flex',
      duration: newDuration,
    };
    lineup[lineup.length - 1] = newItem;
    return durationMs;
  }

  const newItem: FlexProgram = {
    type: 'flex',
    duration: durationMs,
  };

  lineup.push(newItem);
  return durationMs;
}

export function createPaddedProgram(
  program: CondensedChannelProgram,
  padMs: number,
): PaddedProgram {
  const rem = program.duration % padMs;
  const padAmount = padMs - rem;
  const shouldPad = rem > constants.SLACK && padAmount > constants.SLACK;
  return new PaddedProgram(program, shouldPad ? padAmount : 0, {});
}

// Exported for testing only
export function distributeFlex(
  programs: PaddedProgram[],
  padMs: number,
  remainingTime: number,
) {
  const relevantPrograms = reject(
    programs,
    ({ program }) => program.type === 'filler',
  );

  if (relevantPrograms.length === 0) {
    return;
  }

  const div = Math.floor(remainingTime / padMs);
  const mod = remainingTime % padMs;
  // Add leftover flex to end
  const lastProgram = relevantPrograms[relevantPrograms.length - 1]!;
  lastProgram.padMs += mod;
  // lastProgram.totalDuration += mod;

  // Padded programs sorted by least amount of existing padding
  // along with their original index in the programs array
  const sortedPads = sortBy(
    map(relevantPrograms, ({ padMs }, index) => ({ padMs, index })),
    ({ padMs }) => padMs,
  );

  forEach(relevantPrograms, (_, i) => {
    let q = Math.floor(div / relevantPrograms.length);
    if (i < div % relevantPrograms.length) {
      q++;
    }
    const extraPadding = q * padMs;
    const program = relevantPrograms[sortedPads[i]!.index]!;
    program.padMs += extraPadding;
    // program.totalDuration += extraPadding;
  });
}

export function addHeadAndTailFillerToSlot(
  remainingTime: number,
  slot: SlotImpl<BaseSlot>,
  contentPrograms: NonEmptyArray<PaddedProgram>,
  timeCursor: number,
): number {
  const lastProgram = contentPrograms[contentPrograms.length - 1];
  if (lastProgram === undefined) {
    return remainingTime;
  }

  // Head and tail filler draw from the same budget as pre/post filler: the
  // slot's unallocated time _plus_ the adjacent program's padding. That
  // padding is flex time, so reclaiming it for a bumper keeps the slot's
  // total duration unchanged. Without it, a slot whose programs are all
  // padded out to the schedule's pad boundary looks "full" and never gets
  // head or tail filler at all.
  remainingTime = maybeAddFillerOfType(
    FillerTypes.head,
    remainingTime,
    slot,
    contentPrograms[0],
    timeCursor,
  );

  return maybeAddFillerOfType(
    FillerTypes.tail,
    remainingTime,
    slot,
    lastProgram,
    timeCursor,
  );
}

export function maybeAddPrePostFiller(
  slot: SlotImpl<BaseSlot>,
  program: PaddedProgram,
  remainingTime: number,
  timeCursor: number,
): number {
  remainingTime = maybeAddFillerOfType(
    FillerTypes.pre,
    remainingTime,
    slot,
    program,
    timeCursor,
  );
  return maybeAddFillerOfType(
    FillerTypes.post,
    remainingTime,
    slot,
    program,
    timeCursor,
  );
}

function maybeAddFillerOfType(
  fillerType: 'head' | 'pre' | 'post' | 'tail',
  remainingTime: number,
  slot: SlotImpl<BaseSlot>,
  program: PaddedProgram,
  timeCursor: number,
): number {
  if (!slot.hasFillerOfType(fillerType)) {
    // return { nextPrograms: contentPrograms, nextRemainingTime: remainingTime };
    return remainingTime;
  }

  const totalTime = remainingTime + Math.max(program.padMs, 0);
  if (totalTime <= 0) {
    return remainingTime;
  }

  if (slot.hasFillerOfType(fillerType)) {
    const filler = retrySimple(
      () =>
        slot.getFillerOfType(fillerType, {
          slotDuration: totalTime,
          timeCursor,
          cooldownMs: 0,
        }),
      3,
    );

    if (filler) {
      // 1. how much did we eat into this program's padding?
      const leftoverPad = program.padMs - filler.duration;
      const newPad = Math.max(0, leftoverPad);
      // 2. how much did we eat into the total remaining time
      //    of the slot?
      if (leftoverPad < 0) {
        // This is negative so we add it.
        remainingTime += leftoverPad;
      }
      program.padMs = newPad; //fillerType === 'pre' ? leftover : 0;
      program.filler[fillerType] = filler;
    }
  }

  return remainingTime;
}
export class PaddedProgram {
  constructor(
    public program: CondensedChannelProgram,
    public padMs: number,
    public filler: Partial<Record<SlotFillerTypes, CondensedChannelProgram>>,
  ) {}

  get totalDuration() {
    const programDur = this.program.duration;
    const fillerDur = sumBy(values(this.filler), (f) => f.duration);
    return programDur + fillerDur + this.padMs;
  }
}

// Condensed programs do not carry their program type, so mid-roll breaks look it
// up by program ID.
export type ProgramTypesById = ReadonlyMap<string, ProgramType>;

export function getProgramTypesById(
  programs: SlotSchedulerProgram[],
): ProgramTypesById {
  return new Map(programs.map((program) => [program.uuid, program.type]));
}

// Programs a mid-roll break can split into segments.
type SplittableProgram = CondensedContentProgram | CondensedCustomProgram;

export function applyMidRollBreaks(
  paddedProgram: PaddedProgram,
  slot: SlotImpl<BaseSlot>,
  midRollConfig: MidRollConfig | undefined,
  programTypesById: ProgramTypesById,
  random: Random,
  timeCursor: number,
  maxBreakMs: number = Infinity,
  chaptersByProgramId?: ReadonlyMap<string, readonly ChapterInfo[]>,
): PaddedProgram[] {
  if (!midRollConfig || slot.getMidFillerListIds().length === 0) {
    return [paddedProgram];
  }

  // Custom show programs are split the same way as plain content: a playlist
  // of movies is the usual way to schedule movies with mid-roll breaks.
  const program = paddedProgram.program;
  if (program.type !== 'content' && program.type !== 'custom') {
    return [paddedProgram];
  }

  // An empty list means every type.
  if (midRollConfig.programTypes && midRollConfig.programTypes.length > 0) {
    const programType = isNonEmptyString(program.id)
      ? programTypesById.get(program.id)
      : undefined;
    if (!midRollConfig.programTypes.some((type) => type === programType)) {
      return [paddedProgram];
    }
  }

  const programDurationMs = program.duration;
  const breakPoints = resolveBreakPoints(programDurationMs, midRollConfig, {
    chapters: program.id ? chaptersByProgramId?.get(program.id) : undefined,
    maxBreakMs,
    baseOffsetMs: program.startOffsetMs,
  });
  if (!breakPoints) return [paddedProgram];

  if (midRollConfig.strategy === 'lazy') {
    return buildLazyBreaks(
      paddedProgram,
      program,
      breakPoints,
      midRollConfig,
      slot,
      random,
      maxBreakMs,
    );
  }
  return buildEagerBreaks(
    paddedProgram,
    program,
    breakPoints,
    midRollConfig,
    slot,
    random,
    timeCursor,
    maxBreakMs,
  );
}

/**
 * Draws the next break's duration, capped by what is left of the budget. A
 * break of zero means no further breaks fit. A capped break shorter than the
 * configured minimum is dropped, so the budget never yields a sliver.
 */
function nextBreakDuration(
  config: MidRollConfig,
  random: Random,
  budget: { remainingMs: number },
): number {
  const duration = Math.min(
    resolveBreakDuration(config, random),
    budget.remainingMs,
  );
  if (duration <= 0 || duration < minimumBreakDuration(config)) {
    return 0;
  }
  budget.remainingMs -= duration;
  return duration;
}

function buildEagerBreaks(
  paddedProgram: PaddedProgram,
  program: SplittableProgram,
  breakPoints: { offsetMs: number }[],
  config: MidRollConfig,
  slot: SlotImpl<BaseSlot>,
  random: Random,
  timeCursor: number,
  maxBreakMs: number,
): PaddedProgram[] {
  const baseOffset = program.startOffsetMs ?? 0;
  const result: PaddedProgram[] = [];
  const budget = { remainingMs: maxBreakMs };
  let segmentStart = 0;

  for (const bp of breakPoints) {
    const breakDuration = nextBreakDuration(config, random, budget);
    if (breakDuration <= 0) {
      break;
    }

    const segmentDuration = bp.offsetMs - segmentStart;
    result.push(
      new PaddedProgram(
        {
          ...program,
          duration: segmentDuration,
          startOffsetMs: baseOffset + segmentStart,
        },
        0,
        {},
      ),
    );

    const fillers = fillDurationWithFiller(slot, breakDuration, timeCursor);

    for (const filler of fillers.fillers) {
      result.push(new PaddedProgram(filler, 0, {}));
    }

    const remainder = breakDuration - fillers.totalDuration;
    if (remainder > 0) {
      // Whatever the mid filler could not cover is still break time, so it is
      // marked as such: the guide titles it as a break and the lineup editor
      // keeps it inside the program's mid-roll group. No filler list is
      // attached — the break was already resolved from those lists here, and
      // pinning them would only narrow what the stream can fall back to.
      const flex: FlexProgram = {
        type: 'flex',
        duration: remainder,
        fillerConfig: { origin: 'midroll' },
      };
      result.push(new PaddedProgram(flex, 0, {}));
    }

    segmentStart = bp.offsetMs;
  }

  const lastSegmentDuration = program.duration - segmentStart;
  const lastSegment = new PaddedProgram(
    {
      ...program,
      duration: lastSegmentDuration,
      startOffsetMs: baseOffset + segmentStart,
    },
    paddedProgram.padMs,
    {},
  );
  result.push(lastSegment);

  distributeFillerAcrossSegments(paddedProgram.filler, result);

  return result;
}

function buildLazyBreaks(
  paddedProgram: PaddedProgram,
  program: SplittableProgram,
  breakPoints: { offsetMs: number }[],
  config: MidRollConfig,
  slot: SlotImpl<BaseSlot>,
  random: Random,
  maxBreakMs: number,
): PaddedProgram[] {
  const baseOffset = program.startOffsetMs ?? 0;
  const midFillerListIds = slot.getMidFillerListIds();
  const result: PaddedProgram[] = [];
  const budget = { remainingMs: maxBreakMs };
  let segmentStart = 0;

  for (const bp of breakPoints) {
    const breakDuration = nextBreakDuration(config, random, budget);
    if (breakDuration <= 0) {
      break;
    }

    const segmentDuration = bp.offsetMs - segmentStart;
    result.push(
      new PaddedProgram(
        {
          ...program,
          duration: segmentDuration,
          startOffsetMs: baseOffset + segmentStart,
        },
        0,
        {},
      ),
    );

    const fillerConfig: OfflineFillerConfig = {
      fillerListIds: midFillerListIds.length > 0 ? midFillerListIds : undefined,
      origin: 'midroll',
    };
    const flex: FlexProgram = {
      type: 'flex',
      duration: breakDuration,
      fillerConfig,
    };
    result.push(new PaddedProgram(flex, 0, {}));

    segmentStart = bp.offsetMs;
  }

  const lastSegmentDuration = program.duration - segmentStart;
  const lastSegment = new PaddedProgram(
    {
      ...program,
      duration: lastSegmentDuration,
      startOffsetMs: baseOffset + segmentStart,
    },
    paddedProgram.padMs,
    {},
  );
  result.push(lastSegment);

  distributeFillerAcrossSegments(paddedProgram.filler, result);

  return result;
}

/**
 * Mid-roll breaks split one program into several segments. Filler that brackets
 * the program has to follow the split: head/pre belong before the first
 * segment, post/tail after the last. Attaching all of it to the last segment
 * plays the head bumper after the program instead of before it.
 */
function distributeFillerAcrossSegments(
  filler: Partial<Record<SlotFillerTypes, CondensedChannelProgram>>,
  segments: PaddedProgram[],
): void {
  const firstSegment = first(segments);
  const lastSegment = last(segments);
  if (!firstSegment || !lastSegment) {
    return;
  }

  for (const [type, program] of toPairs(filler) as [
    SlotFillerTypes,
    CondensedChannelProgram,
  ][]) {
    const target =
      type === FillerTypes.head || type === FillerTypes.pre
        ? firstSegment
        : lastSegment;
    target.filler[type] = program;
  }
}

function fillDurationWithFiller(
  slot: SlotImpl<BaseSlot>,
  targetDurationMs: number,
  timeCursor: number,
  maxConsecutiveMisses: number = 10,
): { fillers: FillerProgram[]; totalDuration: number } {
  const fillers: FillerProgram[] = [];
  let totalDuration = 0;
  let consecutiveMisses = 0;

  // The budget is spent on candidates that cannot be used, not on the ones
  // that can: a pick that fits resets it. Counting every pick instead caps a
  // break at `maxConsecutiveMisses` items, which leaves most of a long break
  // as flex whenever the mid filler list holds short bumpers.
  while (
    totalDuration < targetDurationMs &&
    consecutiveMisses < maxConsecutiveMisses
  ) {
    const remaining = targetDurationMs - totalDuration;
    const filler = slot.getFillerOfType('mid', {
      slotDuration: remaining,
      timeCursor,
    });

    // A null pick means this candidate didn't fit the remaining break time,
    // not that the list is exhausted. The iterator has already advanced, so
    // burn an attempt and let the next candidate try. A zero-length program
    // would fit forever without ever filling the break, so it counts as a
    // miss too.
    if (!filler || filler.duration <= 0 || filler.duration > remaining) {
      consecutiveMisses++;
      continue;
    }

    fillers.push({ ...filler, fillerType: 'mid' });
    totalDuration += filler.duration;
    consecutiveMisses = 0;
  }

  return { fillers, totalDuration };
}
