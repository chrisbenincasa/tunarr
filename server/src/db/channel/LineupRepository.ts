import { globalOptions } from '@/globals.js';
import { FileSystemService } from '@/services/FileSystemService.js';
import { KEYS } from '@/types/inject.js';
import { typedProperty } from '@/types/path.js';
import { jsonSchema } from '@/types/schemas.js';
import type { Nullable } from '@/types/util.js';
import { Timer } from '@/util/Timer.js';
import { asyncPool } from '@/util/asyncPool.js';
import dayjs from '@/util/dayjs.js';
import { fileExists, writeFileAtomic } from '@/util/fsUtil.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { MutexMap } from '@/util/mutexMap.js';
import { seq } from '@tunarr/shared/util';
import type {
  ChannelProgram,
  CondensedChannelProgram,
  CondensedChannelProgramming,
  CondensedContentProgram,
  ContentProgram,
  UpdateChannelRequest,
} from '@tunarr/types';
import type { UpdateChannelProgrammingRequest } from '@tunarr/types/api';
import type { CondensedFillerProgram } from '@tunarr/types/schemas';
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import type { Kysely } from 'kysely';
import {
  chunk,
  drop,
  entries,
  filter,
  forEach,
  groupBy,
  isEmpty,
  isNil,
  isString,
  map,
  mapValues,
  omit,
  omitBy,
  partition,
  reject,
  sum,
  sumBy,
  take,
  uniq,
  uniqBy,
} from 'lodash-es';
import { Low } from 'lowdb';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import type { MarkRequired } from 'ts-essentials';
import { MaterializeLineupCommand } from '../../commands/MaterializeLineupCommand.ts';
import { MaterializeProgramsCommand } from '../../commands/MaterializeProgramsCommand.ts';
import type { IWorkerPool } from '../../interfaces/IWorkerPool.ts';
import type { ChannelLineupLock } from '../../services/ChannelLineupLock.ts';
import { ScheduleValidationError } from '../../types/errors.ts';
import {
  asyncMapToRecord,
  groupByUniqProp,
  isDefined,
  isNonEmptyString,
  mapReduceAsyncSeq,
  run,
  wait,
} from '../../util/index.ts';
import { ProgramConverter } from '../converters/ProgramConverter.ts';
import { LineupProgramRelations } from '../program/programRelations.ts';
import type {
  ContentItem,
  Lineup,
  LineupConfig,
  LineupItem,
} from '../derived_types/Lineup.ts';
import {
  CurrentLineupSchemaVersion,
  isContentItem,
  isOfflineItem,
  isRedirectItem,
  LineupSchema,
  sanitizeLineup,
} from '../derived_types/Lineup.ts';
import type {
  ChannelAndLineup,
  ChannelAndRawLineup,
  UpdateChannelLineupRequest,
} from '../interfaces/IChannelDB.ts';
import { SchemaBackedDbAdapter } from '../json/SchemaBackedJsonDBAdapter.ts';
import { calculateStartTimeOffsets } from '../lineupUtil.ts';
import type { ChannelOrm } from '../schema/Channel.ts';
import { Channel } from '../schema/Channel.ts';
import type { NewChannelProgram } from '../schema/ChannelPrograms.ts';
import { ChannelPrograms } from '../schema/ChannelPrograms.ts';
import type { DB } from '../schema/db.ts';
import type {
  ChannelOrmWithPrograms,
  ChannelOrmWithRelations,
} from '../schema/derivedTypes.ts';
import type { DrizzleDBAccess } from '../schema/index.ts';
import type { ChannelReadOpsRepository } from './ChannelReadOpsRepository.ts';
import { condensedProgramToLineupItem } from './lineupItemConversion.ts';

// Module-level cache shared within this module
const fileDbCache: Record<string | number, Low<Lineup>> = {};
const fileDbLocks = new MutexMap();

const SqliteMaxDepthLimit = 1000;

type ProgramRelationOperation = { operation: 'add' | 'remove'; id: string };

function lineupContentIds(items: readonly LineupItem[]): string[] {
  return uniq(map(filter(items, isContentItem), (item) => item.id));
}

/**
 * The outcome of a lineup update.
 *
 * `materializedPrograms` is present only for schedule-generated updates (time
 * and random slots), where the programs had to be loaded and converted anyway
 * in order to build the lineup. It is handed back so the caller can construct
 * its API response without repeating that work — it is the single most
 * expensive part of the save, and it used to be done twice.
 *
 * Manual lineup edits do not populate it: the request carries program ids
 * rather than program details, so nothing was materialized and the caller has
 * to load the lineup the long way.
 */
export type UpdateLineupResult = {
  channel: ChannelOrm;
  newLineup: LineupItem[];
  materializedPrograms?: Record<string, ContentProgram>;
  // Whether the saved channel rebuilds its schedule each cycle. The caller
  // builds the first cycle, which replaces the lineup saved here.
  rebuildEachCycle: boolean;
};

@injectable()
export class LineupRepository {
  private logger = LoggerFactory.child({
    caller: import.meta,
    className: this.constructor.name,
  });

  private timer = new Timer('trace');

  constructor(
    @inject(KEYS.Database) private db: Kysely<DB>,
    @inject(KEYS.DrizzleDB) private drizzleDB: DrizzleDBAccess,
    @inject(FileSystemService) private fileSystemService: FileSystemService,
    @inject(KEYS.WorkerPoolFactory)
    private workerPoolProvider: () => IWorkerPool,
    @inject(MaterializeLineupCommand)
    private materializeLineupCommand: MaterializeLineupCommand,
    @inject(MaterializeProgramsCommand)
    private materializeProgramsCommand: MaterializeProgramsCommand,
    @inject(ProgramConverter) private programConverter: ProgramConverter,
    @inject(KEYS.ChannelReadOpsRepository)
    private readonly channelReadOps: ChannelReadOpsRepository,
    @inject(KEYS.ChannelLineupLock)
    private readonly lineupLock: ChannelLineupLock,
  ) {}

  async createLineup(channelId: string): Promise<void> {
    const db = await this.getFileDb(channelId);
    await db.write();
  }

  async getFileDb(
    channelId: string,
    forceRead: boolean = false,
  ): Promise<Low<Lineup>> {
    return await fileDbLocks.getOrCreateLock(channelId).then((lock) =>
      lock.runExclusive(async () => {
        const existing = fileDbCache[channelId];
        if (isDefined(existing)) {
          if (forceRead) {
            await existing.read();
          }
          return existing;
        }

        const defaultValue = {
          items: [],
          startTimeOffsets: [],
          lastUpdated: dayjs().valueOf(),
          version: CurrentLineupSchemaVersion,
        };
        const db = new Low<Lineup>(
          new SchemaBackedDbAdapter(
            LineupSchema,
            this.fileSystemService.getChannelLineupPath(channelId),
            defaultValue,
          ),
          defaultValue,
        );
        await db.read();
        fileDbCache[channelId] = db;
        return db;
      }),
    );
  }

  // Bypasses Low
  async saveChannelLineupDirect(channelId: string, lineup: Lineup) {
    const outPath = this.fileSystemService.getChannelLineupPath(channelId);
    await writeFileAtomic(outPath, JSON.stringify(lineup));
  }

  async markLineupFileForDeletion(
    channelId: string,
    isDelete: boolean = true,
  ): Promise<void> {
    const path = join(
      globalOptions().databaseDirectory,
      `channel-lineups/${channelId}.json${isDelete ? '' : '.bak'}`,
    );
    try {
      if (await fileExists(path)) {
        const newPath = isDelete ? `${path}.bak` : path.replace('.bak', '');
        await fs.rename(path, newPath);
      }
      if (isDelete) {
        delete fileDbCache[channelId];
      } else {
        await this.getFileDb(channelId);
      }
    } catch (e) {
      this.logger.error(
        e,
        `Error while trying to ${
          isDelete ? 'mark' : 'unmark'
        } Channel %s lineup json for deletion`,
        channelId,
      );
    }
  }

  async restoreLineupFile(channelId: string): Promise<void> {
    return this.markLineupFileForDeletion(channelId, false);
  }

  async removeRedirectReferences(toChannel: string): Promise<void> {
    const allChannels = await this.drizzleDB.query.channels
      .findMany({
        orderBy: (fields, { asc }) => asc(fields.number),
      })
      .execute();

    const ops = asyncPool(
      reject(allChannels, { uuid: toChannel }),
      (channel) =>
        this.lineupLock.run(channel.uuid, async () => {
          const lineup = await this.loadLineup(channel.uuid);
          let changed = false;
          const newLineup: LineupItem[] = map(lineup.items, (item) => {
            if (item.type === 'redirect' && item.channel === toChannel) {
              changed = true;
              return {
                type: 'offline' as const,
                durationMs: item.durationMs,
              };
            } else {
              return item;
            }
          });
          if (changed) {
            return this.saveLineup(channel.uuid, {
              ...lineup,
              items: newLineup,
            });
          }
          return;
        }),
      { concurrency: 2 },
    );

    for await (const updateResult of ops) {
      if (updateResult.isFailure()) {
        this.logger.error(
          'Error removing redirect references for channel %s from channel %s',
          toChannel,
          updateResult.error.input.uuid,
        );
      }
    }
  }

  async saveLineup(
    channelId: string,
    newLineup: UpdateChannelLineupRequest,
  ): Promise<Lineup> {
    const db = await this.getFileDb(channelId);
    await db.update((data) => {
      LineupRepository.applyUpdateLineupRequest(newLineup, data);
    });

    if (isDefined(newLineup.items)) {
      const newDur = sum(db.data.items.map((item) => item.durationMs));
      await this.updateChannelDuration(channelId, newDur);
    }
    return LineupRepository.snapshotLineup(db.data);
  }

  static applyUpdateLineupRequest(
    newLineup: UpdateChannelLineupRequest,
    data: Lineup,
  ) {
    if (isDefined(newLineup.items)) {
      data.items = newLineup.items;
      data.startTimeOffsets =
        newLineup.startTimeOffsets ??
        calculateStartTimeOffsets(newLineup.items);
    }

    if (isDefined(newLineup.schedule)) {
      if (newLineup.schedule === null) {
        data.schedule = undefined;
      } else {
        data.schedule = newLineup.schedule;
      }
    }

    if (isDefined(newLineup.scheduleSeed)) {
      data.scheduleSeed =
        newLineup.scheduleSeed === null ? undefined : newLineup.scheduleSeed;
    }

    if (isDefined(newLineup.scheduleProgramIds)) {
      data.scheduleProgramIds =
        newLineup.scheduleProgramIds === null
          ? undefined
          : newLineup.scheduleProgramIds;
    }

    if (isDefined(newLineup.onDemandConfig)) {
      data.onDemandConfig =
        newLineup.onDemandConfig === null
          ? undefined
          : newLineup.onDemandConfig;
    }

    if (isDefined(newLineup.rebuildEachCycle)) {
      data.rebuildEachCycle =
        newLineup.rebuildEachCycle === null
          ? undefined
          : newLineup.rebuildEachCycle;
    }

    if (isDefined(newLineup.cycles)) {
      data.cycles = newLineup.cycles === null ? undefined : newLineup.cycles;
    }

    if (isDefined(newLineup.nextCycleSnapshot)) {
      data.nextCycleSnapshot =
        newLineup.nextCycleSnapshot === null
          ? undefined
          : newLineup.nextCycleSnapshot;
    }

    data.version = newLineup?.version ?? data.version;

    data.lastUpdated = dayjs().valueOf();

    const sanitized = sanitizeLineup(data);
    if (sanitized !== data) {
      Object.assign(data, sanitized);
    }
  }

  // A save of unrelated settings must not restart an on-demand channel, so an
  // already-enabled config keeps its cursor and playback state. Only a
  // transition into on-demand creates a fresh one.
  static applyOnDemandRequest(
    onDemand: UpdateChannelRequest['onDemand'],
    data: Pick<
      Lineup,
      'onDemandConfig' | 'rebuildEachCycle' | 'cycles' | 'nextCycleSnapshot'
    >,
  ) {
    if (isNil(onDemand)) {
      return;
    }

    if (!onDemand.enabled) {
      delete data['onDemandConfig'];
      return;
    }

    data.onDemandConfig ??= {
      state: 'paused',
      cursor: 0,
    };

    // The cursor indexes a looping lineup, so the channel stops
    // rebuilding and loops the cycles it has built so far.
    delete data['rebuildEachCycle'];
    delete data['cycles'];
    delete data['nextCycleSnapshot'];
  }

  private updateChannelDuration(id: string, newDur: number): Promise<number> {
    return this.drizzleDB
      .update(Channel)
      .set({ duration: newDur })
      .where(eq(Channel.uuid, id))
      .limit(1)
      .execute()
      .then((_) => _.changes);
  }

  async updateLineupConfig<
    Key extends keyof Omit<
      Lineup,
      'items' | 'startTimeOffsets' | 'pendingPrograms'
    >,
  >(id: string, key: Key, conf: Lineup[Key]): Promise<void> {
    const lineupDb = await this.getFileDb(id);
    return await lineupDb.update((existing) => {
      existing[key] = conf;
    });
  }

  async setChannelPrograms(
    channel: Channel,
    lineup: readonly LineupItem[],
  ): Promise<ChannelOrm | null>;
  async setChannelPrograms(
    channel: string | Channel,
    lineup: readonly LineupItem[],
    startTime?: number,
  ): Promise<ChannelOrm | null>;
  async setChannelPrograms(
    channel: string | Channel,
    lineup: readonly LineupItem[],
    startTime?: number,
  ): Promise<ChannelOrm | null> {
    const loadedChannel = await run(async () => {
      if (isString(channel)) {
        return this.db
          .selectFrom('channel')
          .where('channel.uuid', '=', channel)
          .selectAll()
          .executeTakeFirst();
      } else {
        return channel;
      }
    });

    if (isNil(loadedChannel)) {
      return null;
    }

    const allIds = uniq(map(filter(lineup, isContentItem), 'id'));

    return this.drizzleDB.transaction((tx) => {
      const updatedChannel = tx
        .update(Channel)
        .set({
          duration: sumBy(lineup, typedProperty('durationMs')),
          startTime: isDefined(startTime) ? startTime : undefined,
        })
        .where(eq(Channel.uuid, loadedChannel.uuid))
        .returning()
        .get();

      for (const idChunk of chunk(allIds, 500)) {
        tx.delete(ChannelPrograms)
          .where(
            and(
              eq(ChannelPrograms.channelUuid, loadedChannel.uuid),
              notInArray(ChannelPrograms.programUuid, idChunk),
            ),
          )
          .run();
      }

      for (const idChunk of chunk(allIds, 500)) {
        tx.insert(ChannelPrograms)
          .values(
            map(idChunk, (id) => ({
              programUuid: id,
              channelUuid: loadedChannel.uuid,
            })),
          )
          .onConflictDoNothing()
          .run();
      }

      return updatedChannel ?? null;
    });
  }

  async removeProgramsFromLineup(
    channelId: string,
    programIds: string[],
  ): Promise<void> {
    if (programIds.length === 0) {
      return;
    }

    const idSet = new Set(programIds);
    await this.lineupLock.run(channelId, async () => {
      const lineup = await this.loadLineup(channelId);
      lineup.items = map(lineup.items, (item) => {
        if (isContentItem(item) && idSet.has(item.id)) {
          return {
            type: 'offline',
            durationMs: item.durationMs,
          };
        } else {
          return item;
        }
      });
      await this.saveLineup(channelId, lineup);
    });
  }

  /**
   * Rewrites every reference to the given programs as flex, across all channel
   * lineups. Returns the IDs of the channels that actually changed.
   *
   * Accepts a Set so large callers (the empty-trash drain) can avoid rebuilding
   * one per call.
   */
  async removeProgramsFromAllLineups(
    programIds: ReadonlySet<string> | string[],
  ): Promise<string[]> {
    const programsToRemove =
      programIds instanceof Set ? programIds : new Set(programIds);

    if (programsToRemove.size === 0) {
      return [];
    }

    const lineups = await this.loadAllLineups();

    const changedChannels: string[] = [];
    for (const channelId of Object.keys(lineups)) {
      // Re-read under the lock: the snapshot above is only an enumeration, and
      // another writer may have rewritten the channel since.
      const didChange = await this.lineupLock.run(channelId, async () => {
        const lineup = await this.loadLineup(channelId);
        let changed = false;
        const newLineupItems: LineupItem[] = lineup.items.map((item) => {
          switch (item.type) {
            case 'content': {
              if (programsToRemove.has(item.id)) {
                changed = true;
                return {
                  type: 'offline',
                  durationMs: item.durationMs,
                };
              }
              return item;
            }
            case 'offline':
            case 'redirect':
              return item;
          }
        });

        if (!changed) {
          return false;
        }

        // saveLineup recalculates and persists channel.duration itself.
        await this.saveLineup(channelId, {
          ...lineup,
          items: newLineupItems,
        });
        return true;
      });

      if (didChange) {
        changedChannels.push(channelId);
      }

      // Give the event loop a turn so a large install stays responsive.
      await wait(0);
    }

    return changedChannels;
  }

  async loadAllLineups(): Promise<
    Record<string, { channel: ChannelOrm; lineup: Lineup }>
  > {
    const allChannels = await this.drizzleDB.query.channels
      .findMany({ orderBy: (fields, { asc }) => asc(fields.number) })
      .execute();
    return mapReduceAsyncSeq(
      allChannels,
      async (channel) => ({
        channel,
        lineup: await this.loadLineup(channel.uuid),
      }),
      (prev, { channel, lineup }) => {
        prev[channel.uuid] = { channel, lineup };
        return prev;
      },
      {},
    );
  }

  async loadAllLineupConfigs(
    forceRead: boolean = false,
  ): Promise<Record<string, ChannelAndLineup>> {
    const allChannels = await this.drizzleDB.query.channels
      .findMany({ orderBy: (fields, { asc }) => asc(fields.number) })
      .execute();
    return asyncMapToRecord(
      allChannels,
      async (channel) => ({
        channel,
        lineup: await this.loadLineup(channel.uuid, forceRead),
      }),
      ({ channel }) => channel.uuid,
    );
  }

  async loadAllRawLineups(): Promise<Record<string, ChannelAndRawLineup>> {
    const allChannels = await this.drizzleDB.query.channels
      .findMany({ orderBy: (fields, { asc }) => asc(fields.number) })
      .execute();
    return asyncMapToRecord(
      allChannels,
      async (channel) => {
        if (
          !(await fileExists(
            this.fileSystemService.getChannelLineupPath(channel.uuid),
          ))
        ) {
          await this.createLineup(channel.uuid);
        }

        return {
          channel,
          lineup: jsonSchema.parse(
            JSON.parse(
              (
                await fs.readFile(
                  this.fileSystemService.getChannelLineupPath(channel.uuid),
                )
              ).toString('utf-8'),
            ),
          ),
        };
      },
      ({ channel }) => channel.uuid,
    );
  }

  async loadLineup(
    channelId: string,
    forceRead: boolean = false,
  ): Promise<Lineup> {
    const db = await this.getFileDb(channelId, forceRead);
    return LineupRepository.snapshotLineup(db.data);
  }

  /**
   * Callers hold a lineup across await boundaries (the guide build reads
   * `items` and `startTimeOffsets` interleaved with DB writes), so they must
   * not be handed the cached `Low.data`. Every writer rebinds whole properties
   * on `Low.data` rather than mutating the arrays in place, so a top-level copy
   * is enough to pin a caller to the lineup it actually read.
   */
  private static snapshotLineup(data: Lineup): Lineup {
    return { ...data };
  }

  async loadLineupConfig(channelId: string): Promise<LineupConfig> {
    const db = await this.getFileDb(channelId);
    return {
      lastUpdated: db.data.lastUpdated,
      version: db.data.version,
      onDemandConfig: db.data.onDemandConfig,
      schedule: db.data.schedule,
    };
  }

  async loadChannelAndLineup(
    channelId: string,
  ): Promise<ChannelAndLineup<Channel> | null> {
    const channel = await this.db
      .selectFrom('channel')
      .where('channel.uuid', '=', channelId)
      .selectAll()
      .executeTakeFirst();
    if (isNil(channel)) {
      return null;
    }

    return {
      channel,
      lineup: await this.loadLineup(channelId),
    };
  }

  async loadChannelAndLineupOrm(
    channelId: string,
  ): Promise<ChannelAndLineup<
    MarkRequired<ChannelOrmWithRelations, 'fillerShows'>
  > | null> {
    const channel = await this.channelReadOps.getChannelOrm(channelId);
    if (isNil(channel)) {
      return null;
    }

    return {
      channel,
      lineup: await this.loadLineup(channelId),
    };
  }

  async loadChannelWithProgamsAndLineup(
    channelId: string,
  ): Promise<{ channel: ChannelOrmWithPrograms; lineup: Lineup } | null> {
    const channelsAndPrograms = await this.drizzleDB.query.channels.findFirst({
      where: (fields, { eq }) => eq(fields.uuid, channelId),
      with: {
        channelPrograms: {
          with: {
            program: {
              with: {
                show: { with: { externalIds: true } },
                season: { with: { externalIds: true } },
                artist: { with: { externalIds: true } },
                album: { with: { externalIds: true } },
                externalIds: true,
              },
            },
          },
        },
      },
    });

    if (isNil(channelsAndPrograms)) {
      return null;
    }

    const withoutJoinTable = omit(channelsAndPrograms, 'channelPrograms');
    const channel: ChannelOrmWithPrograms = {
      ...withoutJoinTable,
      programs: channelsAndPrograms.channelPrograms.map((cp) => cp.program),
    };

    return {
      channel,
      lineup: await this.loadLineup(channelId),
    };
  }

  async loadCondensedLineup(
    channelId: string,
    offset: number = 0,
    limit: number = -1,
  ): Promise<CondensedChannelProgramming | null> {
    const lineup = await this.timer.timeAsync('loadLineup', () =>
      this.loadLineup(channelId),
    );

    const len = lineup.items.length;
    const cleanOffset = offset < 0 ? 0 : offset;
    const cleanLimit = limit < 0 ? len : limit;
    const pagedLineup = take(drop(lineup.items, cleanOffset), cleanLimit);

    const channel = await this.timer.timeAsync('select channel', () =>
      this.db
        .selectFrom('channel')
        .where('channel.uuid', '=', channelId)
        .selectAll()
        .executeTakeFirst(),
    );

    if (isNil(channel)) {
      return null;
    }

    const contentItems = filter(pagedLineup, isContentItem);

    const directPrograms = (
      await this.timer.timeAsync('select programs', () =>
        this.drizzleDB.query.channelPrograms.findMany({
          where: (fields, { eq }) => eq(fields.channelUuid, channelId),
          with: {
            program: {
              with: LineupProgramRelations,
            },
          },
        }),
      )
    ).map(({ program }) => program);

    const programsById = groupByUniqProp(
      await this.materializeProgramsCommand.execute(directPrograms),
      'uuid',
    );

    const materializedPrograms = this.timer.timeSync('program convert', () => {
      const ret: Record<string, ContentProgram> = {};
      forEach(uniqBy(contentItems, 'id'), (item) => {
        const program = programsById[item.id];
        if (!program) {
          this.logger.warn(
            'Failed to materialize program with ID %s, this could mean it is missing a media source ID or library ID',
            item.id,
          );
          return;
        }

        const converted =
          this.programConverter.materializedProgramToContentProgram(program);

        if (converted) {
          ret[converted.id] = converted;
        }
      });

      return ret;
    });

    return this.assembleCondensedLineup({
      channel,
      lineup,
      pagedLineup,
      totalPrograms: len,
      materializedPrograms,
      knownProgramIds: new Set([...Object.keys(programsById)]),
      cleanOffset,
      cleanLimit,
    });
  }

  /**
   * Builds a condensed lineup response for a channel whose programs have
   * already been materialized.
   *
   * Skips the two expensive steps in `loadCondensedLineup` — the relational
   * program query and MaterializeProgramsCommand — which together were about
   * 175ms of a 200ms stall on a 2200 item lineup. Everything else is cheap: the
   * lineup itself comes from a file, and the remaining queries are small.
   */
  async condensedLineupFromMaterialized(
    channelId: string,
    materializedPrograms: Record<string, ContentProgram>,
  ): Promise<CondensedChannelProgramming | null> {
    const lineup = await this.loadLineup(channelId);

    const channel = await this.db
      .selectFrom('channel')
      .where('channel.uuid', '=', channelId)
      .selectAll()
      .executeTakeFirst();

    if (isNil(channel)) {
      return null;
    }

    return this.assembleCondensedLineup({
      channel,
      lineup,
      // Copied because the lineup is exposed as readonly; buildCondensedLineup
      // takes a mutable array. Trivial next to the work this call avoids.
      pagedLineup: [...lineup.items],
      totalPrograms: lineup.items.length,
      materializedPrograms,
      knownProgramIds: new Set(Object.keys(materializedPrograms)),
      cleanOffset: 0,
      cleanLimit: lineup.items.length,
    });
  }

  private async assembleCondensedLineup({
    channel,
    lineup,
    pagedLineup,
    totalPrograms,
    materializedPrograms,
    knownProgramIds,
    cleanOffset,
    cleanLimit,
  }: {
    channel: Channel;
    lineup: Lineup;
    pagedLineup: LineupItem[];
    totalPrograms: number;
    materializedPrograms: Record<string, ContentProgram>;
    knownProgramIds: Set<string>;
    cleanOffset: number;
    cleanLimit: number;
  }): Promise<CondensedChannelProgramming> {
    const { lineup: condensedLineup, offsets } = await this.timer.timeAsync(
      'build condensed lineup',
      () => this.buildCondensedLineup(channel, knownProgramIds, pagedLineup),
    );

    let apiOffsets: number[];
    if (lineup.startTimeOffsets) {
      apiOffsets = take(drop(lineup.startTimeOffsets, cleanOffset), cleanLimit);
    } else {
      const scale = sumBy(
        take(lineup.items, cleanOffset - 1),
        (i) => i.durationMs,
      );
      apiOffsets = map(offsets, (o) => o + scale);
    }

    return {
      icon: channel.icon,
      name: channel.name,
      number: channel.number,
      totalPrograms,
      programs: omitBy(materializedPrograms, isNil),
      lineup: condensedLineup,
      startTimeOffsets: apiOffsets,
      schedule: lineup.schedule,
    };
  }

  updateLineup(
    id: string,
    req: UpdateChannelProgrammingRequest,
  ): Promise<Nullable<UpdateLineupResult>> {
    return this.lineupLock.run(id, () => this.updateLineupLocked(id, req));
  }

  private async updateLineupLocked(
    id: string,
    req: UpdateChannelProgrammingRequest,
  ): Promise<Nullable<UpdateLineupResult>> {
    const channel = await this.drizzleDB.query.channels.findFirst({
      where: (fields, { eq }) => eq(fields.uuid, id),
      with: {
        channelPrograms: {
          columns: {
            programUuid: true,
          },
        },
      },
    });

    const lineup = await this.loadLineup(id);

    if (isNil(channel)) {
      return null;
    }

    // `programIds` is what the channel_programs table ends up holding. It
    // defaults to the lineup's own content, and a rebuilding channel widens it
    // to the whole pool its later cycles draw from.
    const updateChannel = (
      lineup: readonly LineupItem[],
      programIds: readonly string[] = lineupContentIds(lineup),
    ) => {
      return this.drizzleDB.transaction((tx) => {
        tx.update(Channel)
          .set({
            duration: sumBy(lineup, typedProperty('durationMs')),
          })
          .where(eq(Channel.uuid, id))
          .run();

        const allNewIds = new Set(programIds);

        const existingIds = new Set([
          ...channel.channelPrograms.map((cp) => cp.programUuid),
        ]);

        const removeOperations: ProgramRelationOperation[] = map(
          reject([...existingIds], (existingId) => allNewIds.has(existingId)),
          (removalId) => ({
            operation: 'remove' as const,
            id: removalId,
          }),
        );

        const addOperations: ProgramRelationOperation[] = map(
          reject([...allNewIds], (newId) => existingIds.has(newId)),
          (addId) => ({
            operation: 'add' as const,
            id: addId,
          }),
        );

        for (const ops of chunk(
          [...addOperations, ...removeOperations],
          SqliteMaxDepthLimit / 2,
        )) {
          const [adds, removes] = partition(
            ops,
            ({ operation }) => operation === 'add',
          );

          if (!isEmpty(removes)) {
            tx.delete(ChannelPrograms)
              .where(
                and(
                  inArray(
                    ChannelPrograms.programUuid,
                    map(removes, typedProperty('id')),
                  ),
                  eq(ChannelPrograms.channelUuid, id),
                ),
              )
              .run();
          }

          if (!isEmpty(adds)) {
            tx.insert(ChannelPrograms)
              .values(
                map(
                  adds,
                  ({ id }) =>
                    ({
                      channelUuid: channel.uuid,
                      programUuid: id,
                    }) satisfies NewChannelProgram,
                ),
              )
              .run();
          }
        }
        return channel;
      });
    };

    const createNewLineup = (
      programs: ChannelProgram[],
      lineupPrograms: ChannelProgram[] = programs,
    ) => {
      return map(lineupPrograms, condensedProgramToLineupItem);
    };

    if (req.type === 'manual') {
      const newLineupItems = await run(async () => {
        const newItems = req.lineup.map(condensedProgramToLineupItem);
        if (req.append) {
          const existingLineup = await this.loadLineup(channel.uuid);
          return [...existingLineup.items, ...newItems];
        } else {
          return newItems;
        }
      });

      // Check the merged lineup, so an append cannot carry forward a stored
      // item that no longer resolves.
      await this.assertProgramsExist(newLineupItems);
      this.assertValidLineup(lineup, newLineupItems, lineup.schedule);

      const updatedChannel = this.timer.timeSync('updateChannel', () =>
        updateChannel(newLineupItems),
      );

      await this.timer.timeAsync('saveLineup', () =>
        this.saveLineup(id, {
          items: newLineupItems,
          scheduleSeed: null,
          scheduleProgramIds: null,
          onDemandConfig: isDefined(lineup.onDemandConfig)
            ? {
                ...lineup.onDemandConfig,
                cursor: 0,
              }
            : undefined,
          // Hand-edited items no longer follow from a schedule, so the
          // channel loops them like any other manual lineup.
          rebuildEachCycle: null,
          cycles: null,
          nextCycleSnapshot: null,
        }),
      );

      return {
        channel: updatedChannel,
        newLineup: newLineupItems,
        rebuildEachCycle: false,
      };
    } else if (req.type === 'time' || req.type === 'random') {
      let programs: ChannelProgram[];
      // Held onto so the caller can build its response without re-querying and
      // re-materializing every program. See UpdateLineupResult.
      let materializedPrograms: Record<string, ContentProgram>;
      let scheduleSeed: number[];
      if (req.type === 'time') {
        const { result } = await this.workerPoolProvider().queueTask({
          type: 'time-slots',
          request: {
            type: 'programs',
            programIds: req.programs,
            schedule: req.schedule,
            seed: req.seed,
            startTime: channel.startTime,
            strictValidation: true,
          },
        });

        scheduleSeed = result.seed;
        materializedPrograms = await this.materializeLineupCommand.execute({
          lineup: result.lineup,
        });
        programs = MaterializeLineupCommand.expandLineup(
          result.lineup,
          materializedPrograms,
        );
      } else {
        const { result } = await this.workerPoolProvider().queueTask({
          type: 'schedule-slots',
          request: {
            type: 'programs',
            programIds: req.programs,
            startTime: channel.startTime,
            schedule: req.schedule,
            seed: req.seed,
            strictValidation: true,
          },
        });
        scheduleSeed = result.seed;
        materializedPrograms = await this.materializeLineupCommand.execute({
          lineup: result.lineup,
        });
        programs = MaterializeLineupCommand.expandLineup(
          result.lineup,
          materializedPrograms,
        );
      }

      const newLineup = createNewLineup(programs);
      this.assertValidLineup(lineup, newLineup, req.schedule);

      // The request carries the toggle only when the editor shows it. Without
      // it the channel keeps whatever it had, and a channel that never set it
      // stays off. An on-demand channel loops its lineup against a cursor, so
      // it never rebuilds.
      const rebuildEachCycle = isDefined(lineup.onDemandConfig)
        ? false
        : (req.rebuildEachCycle ?? lineup.rebuildEachCycle ?? false);

      // Later cycles pick their channel-sourced content out of
      // channel_programs, so a rebuilding channel records the pool the user
      // chose rather than the subset this one pass happened to air. Programs
      // that no longer exist are dropped, because the table keys into them.
      const poolIds = rebuildEachCycle
        ? LineupRepository.slotPoolProgramIds(
            newLineup,
            req.programs,
            await this.findExistingProgramIds(req.programs),
          )
        : lineupContentIds(newLineup);

      const updatedChannel = updateChannel(newLineup, poolIds);
      await this.saveLineup(id, {
        items: newLineup,
        schedule: req.schedule,
        scheduleSeed,
        scheduleProgramIds: req.programs,
        rebuildEachCycle,
        // The new schedule and seed invalidate every cycle built from the old
        // ones. The caller rebuilds from the first cycle.
        cycles: null,
        nextCycleSnapshot: null,
      });

      return {
        channel: updatedChannel,
        newLineup,
        materializedPrograms,
        rebuildEachCycle,
      };
    }

    return null;
  }

  // The saved-lineup schema also runs on write, but by then channel SQL has
  // changed and the cached lineup is already mutated. Check first.
  private assertValidLineup(
    current: Lineup,
    items: LineupItem[],
    schedule: Lineup['schedule'],
  ) {
    const result = LineupSchema.safeParse({
      ...current,
      items,
      startTimeOffsets: calculateStartTimeOffsets(items),
      schedule,
    });

    if (!result.success) {
      const details = result.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      throw new ScheduleValidationError(
        `The new lineup is invalid: ${details}`,
      );
    }
  }

  /**
   * The programs a rebuilding channel's later cycles may draw from. That is
   * the pass the save just generated plus every program the user picked that
   * still exists.
   */
  static slotPoolProgramIds(
    items: readonly LineupItem[],
    requestedIds: readonly string[],
    existingProgramIds: ReadonlySet<string>,
  ): string[] {
    return uniq([
      ...lineupContentIds(items),
      ...requestedIds.filter((programId) => existingProgramIds.has(programId)),
    ]);
  }

  private async findExistingProgramIds(
    ids: readonly string[],
  ): Promise<Set<string>> {
    const found = new Set<string>();
    for (const idChunk of chunk(uniq(ids), 500)) {
      const rows = await this.drizzleDB.query.program.findMany({
        where: (fields, { inArray }) => inArray(fields.uuid, idChunk),
        columns: { uuid: true },
      });
      for (const row of rows) {
        found.add(row.uuid);
      }
    }
    return found;
  }

  private async assertProgramsExist(items: readonly LineupItem[]) {
    const ids = lineupContentIds(items);
    const found = await this.findExistingProgramIds(ids);
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new ScheduleValidationError(
        `The lineup references ${missing.length} program(s) that do not exist: ${missing.slice(0, 10).join(', ')}`,
      );
    }
  }

  private async buildCondensedLineup(
    channel: Channel,
    dbProgramIds: Set<string>,
    lineup: LineupItem[],
  ): Promise<{ lineup: CondensedChannelProgram[]; offsets: number[] }> {
    let lastOffset = 0;
    const offsets: number[] = [];

    const customShowLineupItemsByShowId = mapValues(
      groupBy(
        filter(
          lineup,
          (l): l is MarkRequired<ContentItem, 'customShowId'> =>
            l.type === 'content' &&
            isNonEmptyString(l.customShowId) &&
            isNil(l.customShowIndex),
        ),
        (i) => i.customShowId,
      ),
      (items) => uniqBy(items, 'id'),
    );

    const customShowIndexes: Record<string, Record<string, number>> = {};
    for (const [customShowId, items] of entries(
      customShowLineupItemsByShowId,
    )) {
      customShowIndexes[customShowId] = {};

      const results = await this.db
        .selectFrom('customShowContent')
        .select(['customShowContent.contentUuid', 'customShowContent.index'])
        .where('customShowContent.contentUuid', 'in', map(items, 'id'))
        .where('customShowContent.customShowUuid', '=', customShowId)
        .groupBy('customShowContent.contentUuid')
        .execute();

      const byItemId: Record<string, number> = {};
      for (const { contentUuid, index } of results) {
        byItemId[contentUuid] = index;
      }

      customShowIndexes[customShowId] = byItemId;
    }

    const allChannels = await this.db
      .selectFrom('channel')
      .select(['uuid', 'name', 'number'])
      .execute();

    const channelsById = groupByUniqProp(allChannels, 'uuid');

    const programs = seq.collect(lineup, (item) => {
      let p: CondensedChannelProgram | null = null;
      if (isOfflineItem(item)) {
        p = this.programConverter.offlineLineupItemToProgram(channel, item);
      } else if (isRedirectItem(item)) {
        if (channelsById[item.channel]) {
          p = this.programConverter.redirectLineupItemToProgram(
            item,
            channelsById[item.channel]!,
          );
        } else {
          this.logger.warn(
            'Found dangling redirect program. Bad ID = %s',
            item.channel,
          );
          p = {
            type: 'flex',
            duration: item.durationMs,
          };
        }
      } else if (item.customShowId) {
        p = {
          type: 'custom',
          customShowId: item.customShowId,
          duration: item.durationMs,
          index:
            item.customShowIndex ??
            customShowIndexes[item.customShowId]?.[item.id] ??
            -1,
          id: item.id,
          startOffsetMs: item.startOffsetMs,
        };
      } else if (isNonEmptyString(item.fillerListId)) {
        p = {
          ...item,
          type: 'filler',
          fillerListId: item.fillerListId,
          fillerType: item.fillerType,
          ...(item.fillerSourceType
            ? { fillerSourceType: item.fillerSourceType }
            : {}),
          duration: item.durationMs,
        } satisfies CondensedFillerProgram;
      } else {
        if (dbProgramIds.has(item.id)) {
          p = {
            ...item,
            duration: item.durationMs,
          } satisfies CondensedContentProgram;
        }
      }

      if (p) {
        offsets.push(lastOffset);
        lastOffset += item.durationMs;
      }

      return p;
    });
    return { lineup: programs, offsets };
  }
}
