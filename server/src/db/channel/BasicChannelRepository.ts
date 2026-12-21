import { CacheImageService } from '@/services/cacheImageService.js';
import { ChannelNotFoundError } from '@/types/errors.js';
import { KEYS } from '@/types/inject.js';
import { Result } from '@/types/result.js';
import type { Maybe } from '@/types/util.js';
import dayjs from '@/util/dayjs.js';
import { isLocalServerUrl } from '@/util/serverUtil.js';
import type {
  SaveableChannel,
  UpdateChannelRequest,
  Watermark,
} from '@tunarr/types';
import { desc, eq, sql } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import type { Kysely } from 'kysely';
import { isEmpty, isNil, isUndefined, map, sum } from 'lodash-es';
import type { MarkRequired } from 'ts-essentials';
import { v4 } from 'uuid';
import type { ChannelLineupLock } from '../../services/ChannelLineupLock.ts';
import { isDefined, isNonEmptyString } from '../../util/index.ts';
import type { ChannelAndLineup } from '../interfaces/IChannelDB.ts';
import type { NewChannelOrm } from '../schema/Channel.ts';
import { Channel } from '../schema/Channel.ts';
import { ChannelFallback } from '../schema/ChannelFallback.ts';
import { ChannelFillerShow } from '../schema/ChannelFillerShow.ts';
import { ChannelPrograms } from '../schema/ChannelPrograms.ts';
import type { DB } from '../schema/db.ts';
import type { ChannelOrmWithRelations } from '../schema/derivedTypes.ts';
import type { DrizzleDBAccess } from '../schema/index.ts';
import type { NewChannelSubtitlePreferenceOrm } from '../schema/SubtitlePreferences.ts';
import { ChannelSubtitlePreferences } from '../schema/SubtitlePreferences.ts';
import type { ChannelReadOpsRepository } from './ChannelReadOpsRepository.ts';
import { LineupRepository } from './LineupRepository.ts';

function sanitizeChannelWatermark(
  watermark: Maybe<Watermark>,
): Maybe<Watermark> {
  if (isUndefined(watermark)) {
    return;
  }

  const validFadePoints = (watermark.fadeConfig ?? []).filter(
    (conf) => conf.periodMins > 0,
  );

  return {
    ...watermark,
    fadeConfig: isEmpty(validFadePoints) ? undefined : validFadePoints,
  };
}

function roundToMinute(timestamp: number) {
  return +dayjs(timestamp).startOf('minute');
}

// Duration is left out because it always follows the lineup. A settings form
// loaded before a lineup change would otherwise write back a stale cycle.
// startTime is written only when the request carries it, for the same reason.

function updateRequestToChannel(
  updateReq: UpdateChannelRequest,
): Partial<NewChannelOrm> {
  const sanitizedWatermark = sanitizeChannelWatermark(updateReq.watermark);

  return {
    number: updateReq.number,
    watermark: sanitizedWatermark ?? undefined,
    icon: updateReq.icon,
    guideMinimumDuration: updateReq.guideMinimumDuration,
    groupTitle: updateReq.groupTitle,
    disableFillerOverlay: updateReq.disableFillerOverlay,
    startTime:
      updateReq.startTime !== undefined
        ? roundToMinute(updateReq.startTime)
        : undefined,
    offline: updateReq.offline,
    name: updateReq.name,
    stealth: updateReq.stealth,
    fillerRepeatCooldown: updateReq.fillerRepeatCooldown,
    guideFlexTitle: updateReq.guideFlexTitle,
    transcodeConfigId: updateReq.transcodeConfigId,
    streamMode: updateReq.streamMode,
    subtitlesEnabled: updateReq.subtitlesEnabled,
    useEtvNext: updateReq.useEtvNext,
    streamSelectionProfileId: updateReq.streamSelectionProfileId,
  } satisfies Partial<NewChannelOrm>;
}

function createRequestToChannel(saveReq: SaveableChannel): NewChannelOrm {
  const now = +dayjs();

  return {
    uuid: v4(),
    createdAt: now,
    updatedAt: now,
    number: saveReq.number,
    watermark: saveReq.watermark ?? null,
    icon: saveReq.icon,
    guideMinimumDuration: saveReq.guideMinimumDuration,
    groupTitle: saveReq.groupTitle,
    disableFillerOverlay: saveReq.disableFillerOverlay,
    startTime: saveReq.startTime,
    offline: saveReq.offline,
    name: saveReq.name,
    duration: saveReq.duration,
    stealth: saveReq.stealth,
    fillerRepeatCooldown: saveReq.fillerRepeatCooldown,
    guideFlexTitle: saveReq.guideFlexTitle,
    streamMode: saveReq.streamMode,
    transcodeConfigId: saveReq.transcodeConfigId,
    subtitlesEnabled: saveReq.subtitlesEnabled,
    useEtvNext: saveReq.useEtvNext,
    streamSelectionProfileId: saveReq.streamSelectionProfileId ?? null,
  } satisfies NewChannelOrm;
}

@injectable()
export class BasicChannelRepository {
  constructor(
    @inject(KEYS.Database) private db: Kysely<DB>,
    @inject(KEYS.DrizzleDB) private drizzleDB: DrizzleDBAccess,
    @inject(CacheImageService) private cacheImageService: CacheImageService,
    @inject(KEYS.ChannelReadOpsRepository)
    private channelReadOpsRepo: ChannelReadOpsRepository,
    @inject(KEYS.LineupRepository) private lineupRepository: LineupRepository,
    @inject(KEYS.ChannelLineupLock) private lineupLock: ChannelLineupLock,
  ) {}

  async saveChannel(
    createReq: SaveableChannel,
  ): Promise<
    ChannelAndLineup<MarkRequired<ChannelOrmWithRelations, 'fillerShows'>>
  > {
    const existing = await this.channelReadOpsRepo.getChannel(createReq.number);
    if (!isNil(existing)) {
      throw new Error(
        `Channel with number ${createReq.number} already exists: ${existing.name}`,
      );
    }

    const channel = this.drizzleDB.transaction((tx) => {
      const channel = tx
        .insert(Channel)
        .values(createRequestToChannel(createReq))
        .returning()
        .get();

      if (!channel) {
        throw new Error('Error while saving new channel.');
      }

      let filler: ChannelFillerShow[] = [];
      if (!isEmpty(createReq.fillerCollections)) {
        filler = tx
          .insert(ChannelFillerShow)
          .values(
            map(createReq.fillerCollections, (fc) => ({
              channelUuid: channel.uuid,
              cooldown: fc.cooldownSeconds,
              fillerShowUuid: fc.id,
              weight: fc.weight,
            })),
          )
          .returning()
          .all();
      }

      const subtitlePreferences = createReq.subtitlePreferences?.map(
        (pref) =>
          ({
            channelId: channel.uuid,
            uuid: v4(),
            languageCode: pref.langugeCode,
            allowExternal: pref.allowExternal,
            allowImageBased: pref.allowImageBased,
            filterType: pref.filter,
            priority: pref.priority,
          }) satisfies NewChannelSubtitlePreferenceOrm,
      );
      if (subtitlePreferences) {
        tx.insert(ChannelSubtitlePreferences).values(subtitlePreferences).run();
      }

      if (isNonEmptyString(createReq.fallbackProgramId)) {
        tx.insert(ChannelFallback)
          .values({
            channelUuid: channel.uuid,
            programUuid: createReq.fallbackProgramId,
          })
          .run();
      }

      return {
        ...channel,
        fillerShows: filler,
      } satisfies MarkRequired<ChannelOrmWithRelations, 'fillerShows'>;
    });

    await this.lineupRepository.createLineup(channel.uuid);

    if (isDefined(createReq.onDemand) && createReq.onDemand.enabled) {
      const db = await this.lineupRepository.getFileDb(channel.uuid);
      await db.update((lineup) => {
        lineup.onDemandConfig = {
          state: 'paused',
          cursor: 0,
        };
      });
    }

    return {
      channel,
      lineup: await this.lineupRepository.loadLineup(channel.uuid),
    };
  }

  // The channel row and the lineup file are read, changed and written back
  // here, so the whole thing runs under the channel's lineup lock.
  updateChannel(
    id: string,
    updateReq: UpdateChannelRequest,
  ): Promise<
    ChannelAndLineup<MarkRequired<ChannelOrmWithRelations, 'fillerShows'>>
  > {
    return this.lineupLock.run(id, () =>
      this.updateChannelLocked(id, updateReq),
    );
  }

  private async updateChannelLocked(
    id: string,
    updateReq: UpdateChannelRequest,
  ): Promise<
    ChannelAndLineup<MarkRequired<ChannelOrmWithRelations, 'fillerShows'>>
  > {
    const channel = await this.channelReadOpsRepo.getChannel(id);

    if (isNil(channel)) {
      throw new ChannelNotFoundError(id);
    }

    // loadLineupConfig reads the same file but hands back only a few of its
    // fields, so it cannot answer this.
    const currentLineup = await this.lineupRepository.loadLineup(id);
    const update = updateRequestToChannel(updateReq);

    // The server owns a rebuilding channel's start time, which follows the
    // cycles as they air, down to the millisecond. A settings form holding the
    // value it loaded would rewind it by a whole cycle, and the rounding would
    // shift the lineup off the slot clock.
    if (currentLineup.rebuildEachCycle) {
      delete update.startTime;
    }

    if (
      isNonEmptyString(updateReq.watermark?.url) &&
      URL.canParse(updateReq.watermark.url)
    ) {
      const url = updateReq.watermark.url;
      if (!isLocalServerUrl(new URL(url))) {
        await Result.attemptAsync(() =>
          this.cacheImageService.getOrDownloadImageUrl(url),
        );
      }
    }

    this.drizzleDB.transaction((tx) => {
      tx.update(Channel).set(update).where(eq(Channel.uuid, id)).run();

      tx.delete(ChannelFillerShow)
        .where(eq(ChannelFillerShow.channelUuid, channel.uuid))
        .run();

      if (!isEmpty(updateReq.fillerCollections)) {
        const channelFillerShows = map(
          updateReq.fillerCollections,
          (filler) => ({
            cooldown: filler.cooldownSeconds,
            channelUuid: channel.uuid,
            fillerShowUuid: filler.id,
            weight: filler.weight,
          }),
        );

        tx.insert(ChannelFillerShow).values(channelFillerShows).run();
      }
      const subtitlePreferences = updateReq.subtitlePreferences?.map(
        (pref) =>
          ({
            channelId: channel.uuid,
            uuid: v4(),
            languageCode: pref.langugeCode,
            allowExternal: pref.allowExternal,
            allowImageBased: pref.allowImageBased,
            filterType: pref.filter,
            priority: pref.priority,
          }) satisfies NewChannelSubtitlePreferenceOrm,
      );
      tx.delete(ChannelSubtitlePreferences)
        .where(eq(ChannelSubtitlePreferences.channelId, channel.uuid))
        .run();
      if (subtitlePreferences) {
        tx.insert(ChannelSubtitlePreferences).values(subtitlePreferences).run();
      }

      // A channel has at most one fallback, so replace rather than add.
      if (updateReq.fallbackProgramId !== undefined) {
        tx.delete(ChannelFallback)
          .where(eq(ChannelFallback.channelUuid, channel.uuid))
          .run();
        if (isNonEmptyString(updateReq.fallbackProgramId)) {
          tx.insert(ChannelFallback)
            .values({
              channelUuid: channel.uuid,
              programUuid: updateReq.fallbackProgramId,
            })
            .run();
        }
      }
    });

    if (isDefined(updateReq.onDemand)) {
      const db = await this.lineupRepository.getFileDb(id);
      await db.update((lineup) => {
        LineupRepository.applyOnDemandRequest(updateReq.onDemand, lineup);
      });
    }

    return {
      channel: (await this.channelReadOpsRepo.getChannelOrm(id))!,
      lineup: await this.lineupRepository.loadLineup(id),
    };
  }

  updateChannelDuration(id: string, newDur: number): Promise<number> {
    return this.drizzleDB
      .update(Channel)
      .set({
        duration: newDur,
      })
      .where(eq(Channel.uuid, id))
      .limit(1)
      .execute()
      .then((_) => _.changes);
  }

  async updateChannelStartTime(id: string, newTime: number): Promise<void> {
    return this.db
      .updateTable('channel')
      .where('channel.uuid', '=', id)
      .set('startTime', newTime)
      .executeTakeFirst()
      .then(() => {});
  }

  async syncChannelDuration(id: string): Promise<boolean> {
    const channelAndLineup =
      await this.lineupRepository.loadChannelAndLineup(id);
    if (!channelAndLineup) {
      return false;
    }
    const { channel, lineup } = channelAndLineup;
    const lineupDuration = sum(map(lineup.items, (item) => item.durationMs));
    if (lineupDuration !== channel.duration) {
      await this.db
        .updateTable('channel')
        .where('channel.uuid', '=', id)
        .set('duration', lineupDuration)
        .executeTakeFirst();
      return true;
    }
    return false;
  }

  async copyChannel(
    id: string,
  ): Promise<
    ChannelAndLineup<MarkRequired<ChannelOrmWithRelations, 'fillerShows'>>
  > {
    const channel = await this.channelReadOpsRepo.getChannelOrm(id);
    if (!channel) {
      throw new Error(`Cannot copy channel: channel ID: ${id} not found`);
    }

    const lineup = await this.lineupRepository.loadLineup(id);

    const newChannelId = v4();
    const now = +dayjs();
    const newChannel = this.drizzleDB.transaction((tx) => {
      const maxRow = tx
        .select({ number: Channel.number })
        .from(Channel)
        .orderBy(desc(Channel.number))
        .limit(1)
        .get();

      const maxNumber = maxRow?.number ?? 0;

      const { transcodeConfig: _, ...channelFields } = channel;
      const newChannel = tx
        .insert(Channel)
        .values({
          ...channelFields,
          uuid: newChannelId,
          name: `${channel.name} - Copy`,
          number: maxNumber + 1,
          icon: channel.icon,
          offline: channel.offline,
          watermark: channel.watermark,
          createdAt: now,
          updatedAt: now,
          transcoding: null,
          transcodeConfigId: channel.transcodeConfigId,
        })
        .returning()
        .get();

      const fillerShows = tx
        .insert(ChannelFillerShow)
        .select(
          tx
            .select({
              channelUuid: sql<string>`${newChannelId}`.as('channelUuid'),
              fillerShowUuid: ChannelFillerShow.fillerShowUuid,
              cooldown: ChannelFillerShow.cooldown,
              weight: ChannelFillerShow.weight,
            })
            .from(ChannelFillerShow)
            .where(eq(ChannelFillerShow.channelUuid, channel.uuid)),
        )
        .returning()
        .all();

      tx.insert(ChannelPrograms)
        .select(
          tx
            .select({
              channelUuid: sql<string>`${newChannelId}`.as('channelUuid'),
              programUuid: ChannelPrograms.programUuid,
            })
            .from(ChannelPrograms)
            .where(eq(ChannelPrograms.channelUuid, channel.uuid)),
        )
        .run();

      tx.insert(ChannelFallback)
        .select(
          tx
            .select({
              channelUuid: sql<string>`${newChannelId}`.as('channelUuid'),
              programUuid: ChannelFallback.programUuid,
            })
            .from(ChannelFallback)
            .where(eq(ChannelFallback.channelUuid, channel.uuid)),
        )
        .run();

      return { ...newChannel, fillerShows };
    });

    const newLineup = await this.lineupRepository.saveLineup(
      newChannel.uuid,
      lineup,
    );

    return {
      channel: newChannel,
      lineup: newLineup,
    };
  }

  async deleteChannel(
    channelId: string,
    blockOnLineupUpdates: boolean = false,
  ): Promise<void> {
    let marked = false;
    try {
      await this.lineupRepository.markLineupFileForDeletion(channelId);
      marked = true;

      this.drizzleDB.transaction((tx) => {
        tx.delete(ChannelSubtitlePreferences)
          .where(eq(ChannelSubtitlePreferences.channelId, channelId))
          .run();
        tx.delete(Channel).where(eq(Channel.uuid, channelId)).run();
      });

      const removeRefs = () =>
        this.lineupRepository.removeRedirectReferences(channelId).catch(() => {
          // Errors are logged inside removeRedirectReferences
        });

      if (blockOnLineupUpdates) {
        await removeRefs();
      } else {
        setTimeout(() => {
          removeRefs().catch(() => {});
        });
      }
    } catch (e) {
      if (marked) {
        await this.lineupRepository.restoreLineupFile(channelId);
      }
      throw e;
    }
  }
}
