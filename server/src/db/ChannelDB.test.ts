import { faker } from '@faker-js/faker';
import { SaveableChannel } from '@tunarr/types';
import { eq } from 'drizzle-orm';
import tmp from 'tmp-promise';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { mock } from 'ts-mockito';
import { v4 } from 'uuid';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import dayjs from '../util/dayjs.ts';
import { globalOptions, setGlobalOptionsUnchecked } from '../globals.ts';
import { CacheImageService } from '../services/cacheImageService.ts';
import { ChannelLineupLock } from '../services/ChannelLineupLock.ts';
import { FileSystemService } from '../services/FileSystemService.ts';
import { LoggerFactory } from '../util/logging/LoggerFactory.ts';
import { ChannelDB } from './ChannelDB.ts';
import { ProgramConverter } from './converters/ProgramConverter.ts';
import { DBAccess } from './DBAccess.ts';
import { ContentItem } from './derived_types/Lineup.ts';
import type { IChannelDB } from './interfaces/IChannelDB.ts';
import { ChannelPrograms } from './schema/ChannelPrograms.ts';
import { CustomShow } from './schema/CustomShow.ts';
import { CustomShowContent } from './schema/CustomShowContent.ts';
import { FillerShow } from './schema/FillerShow.ts';
import { Program } from './schema/Program.ts';
import { IProgramDB } from './interfaces/IProgramDB.ts';
import { BasicChannelRepository } from './channel/BasicChannelRepository.ts';
import { ChannelProgramRepository } from './channel/ChannelProgramRepository.ts';
import { LineupRepository } from './channel/LineupRepository.ts';
import { ChannelReadOpsRepository } from './channel/ChannelReadOpsRepository.ts';
import { MaterializeLineupCommand } from '../commands/MaterializeLineupCommand.ts';
import { formatChannelNumber } from '../util/channels.ts';

type Fixture = {
  db: string;
  channelDb: IChannelDB;
  drizzle: any;
  defaultTranscodeConfigId: string;
};

const test = baseTest.extend<Fixture>({
  db: async ({}, use) => {
    const dbResult = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dbResult.path);
    const opts = setGlobalOptionsUnchecked({
      database: dbResult.path,
      log_level: 'debug',
      verbose: 0,
    });
    await bootstrapTunarr(opts);
    await use(dbResult.path);
    // Close the database connection before cleanup
    const dbPath = `${dbResult.path}/db.db`;
    await DBAccess.instance.closeConnection(dbPath);
    await dbResult.cleanup();
  },
  channelDb: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;

    const mockWorkerPoolFactory = () =>
      ({
        submit: async (task: any) => {
          if (typeof task === 'function') {
            return await task();
          }
          return task;
        },
        queueTask: async (task: any) => {
          return { result: task };
        },
      }) as any;

    const mockMaterializeLineupCommand = {
      execute: async () => ({}),
    } as any;

    const mockMaterializeProgramsCommand = {
      execute: async (programs: any[]) =>
        programs.map((p: any) => ({ uuid: p.uuid, type: 'movie' })),
    } as any;

    const fileSystemService = new FileSystemService(globalOptions());

    const programConverter = new ProgramConverter(
      LoggerFactory.child({ className: ProgramConverter.name }),
      dbAccess.db!,
    );

    const lineupLock = new ChannelLineupLock();

    const lineupRepo = new LineupRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
      fileSystemService,
      mockWorkerPoolFactory,
      mockMaterializeLineupCommand,
      mockMaterializeProgramsCommand,
      mock<IProgramDB>(),
      programConverter,
      lineupLock,
    );

    const channelReadOpsRepo = new ChannelReadOpsRepository(dbAccess.drizzle!);

    const basicChannelRepo = new BasicChannelRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
      mock(CacheImageService),
      channelReadOpsRepo,
      lineupRepo,
      lineupLock,
    );

    const channelProgramRepo = new ChannelProgramRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
    );

    const channelDb = new ChannelDB(
      basicChannelRepo,
      channelProgramRepo,
      lineupRepo,
      channelReadOpsRepo,
    );

    await use(channelDb);
  },
  drizzle: async ({}, use) => {
    await use(DBAccess.instance.drizzle);
  },
  defaultTranscodeConfigId: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;
    const config = await dbAccess
      .db!.selectFrom('transcodeConfig')
      .select('uuid')
      .where('isDefault', '=', 1)
      .executeTakeFirst();
    if (!config) {
      throw new Error('Default transcode config not found');
    }
    await use(config.uuid);
  },
});

// Helper function to create valid SaveableChannel objects
function createSaveableChannel(
  transcodeConfigId: string,
  overrides?: Partial<SaveableChannel>,
): SaveableChannel {
  return {
    id: v4(),
    name: faker.company.name(),
    number: faker.number.int({ min: 1, max: 999 }),
    startTime: Date.now(),
    duration: 0,
    offline: {
      mode: 'pic' as const,
    },
    guideMinimumDuration: 30000,
    icon: {
      path: '',
      width: 100,
      duration: 0,
      position: 'bottom-right' as const,
    },
    disableFillerOverlay: false,
    groupTitle: '',
    stealth: false,
    streamMode: 'hls' as const,
    transcodeConfigId,
    ...overrides,
  };
}

describe('ChannelDB', () => {
  describe('Channel CRUD Operations', () => {
    test('should create a new channel', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId);

      const result = await channelDb.saveChannel(channelData);

      expect(result.channel.uuid).toBeDefined();
      expect(result.channel.name).toBe(channelData.name);
      expect(result.channel.number).toBe(channelData.number);
      expect(result.lineup.items).toHaveLength(0);
    });

    test('should retrieve channel by UUID', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Test Channel',
        number: 100,
      });

      const created = await channelDb.saveChannel(channelData);
      const retrieved = await channelDb.getChannel(created.channel.uuid);

      expect(retrieved).toBeDefined();
      expect(retrieved?.uuid).toBe(created.channel.uuid);
      expect(retrieved?.name).toBe(channelData.name);
    });

    test('should retrieve channel by number', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelNumber = faker.number.int({ min: 1, max: 999 });
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Test Channel',
        number: channelNumber,
      });

      const created = await channelDb.saveChannel(channelData);
      const retrieved = await channelDb.getChannel(channelNumber);

      expect(retrieved).toBeDefined();
      expect(retrieved?.uuid).toBe(created.channel.uuid);
      expect(retrieved?.number).toBe(channelNumber);
    });

    test('should update an existing channel', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Original Name',
        number: 200,
      });

      const created = await channelDb.saveChannel(channelData);

      const updateData: SaveableChannel = {
        ...channelData,
        name: 'Updated Name',
        number: 201,
      };

      const updated = await channelDb.updateChannel(
        created.channel.uuid,
        updateData,
      );

      expect(updated.channel.uuid).toBe(created.channel.uuid);
      expect(updated.channel.name).toBe('Updated Name');
      expect(updated.channel.number).toBe(201);
    });

    test('rounds an updated start time to the minute', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );

      const startTime = +dayjs().startOf('minute') + 37_123;
      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...createSaveableChannel(defaultTranscodeConfigId),
        id: created.channel.uuid,
        number: created.channel.number,
        startTime,
      });

      expect(updated.channel.startTime).toBe(
        +dayjs(startTime).startOf('minute'),
      );
    });

    test('ignores an updated start time on a channel that rebuilds each cycle', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );
      await channelDb.updateLineupConfig(
        created.channel.uuid,
        'rebuildEachCycle',
        true,
      );

      // The server owns this channel's start time down to the millisecond, so
      // a settings form holding a stale, minute-rounded value cannot move it.
      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...createSaveableChannel(defaultTranscodeConfigId),
        id: created.channel.uuid,
        number: created.channel.number,
        startTime: created.channel.startTime - 24 * 60 * 60 * 1000,
      });

      expect(updated.channel.startTime).toBe(created.channel.startTime);
    });

    test('stops a channel rebuilding when it turns on-demand', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );
      await channelDb.updateLineupConfig(
        created.channel.uuid,
        'rebuildEachCycle',
        true,
      );

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...createSaveableChannel(defaultTranscodeConfigId),
        id: created.channel.uuid,
        number: created.channel.number,
        onDemand: { enabled: true },
      });

      expect(updated.lineup.onDemandConfig).toBeDefined();
      expect(updated.lineup.rebuildEachCycle).toBeUndefined();
      expect(updated.lineup.cycles).toBeUndefined();
    });

    test('should delete a channel', async ({
      channelDb,
      drizzle,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Channel to Delete',
        number: 300,
      });

      const created = await channelDb.saveChannel(channelData);

      await channelDb.deleteChannel(created.channel.uuid);

      const retrieved = await channelDb.getChannel(created.channel.uuid);
      expect(retrieved).toBeUndefined();
    });

    test('should check if channel exists', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Existence Check Channel',
        number: 400,
      });

      const created = await channelDb.saveChannel(channelData);

      const exists = await channelDb.channelExists(created.channel.uuid);
      expect(exists).toBe(true);

      const notExists = await channelDb.channelExists(v4());
      expect(notExists).toBe(false);
    });

    test('should get all channels', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      // Create multiple channels
      for (let i = 0; i < 3; i++) {
        const channelData = createSaveableChannel(defaultTranscodeConfigId, {
          name: `Channel ${i}`,
          number: 500 + i,
        });
        await channelDb.saveChannel(channelData);
      }

      const channels = await channelDb.getAllChannels();
      expect(channels.length).toBeGreaterThanOrEqual(3);
    });

    test('should clear filler collections when updating with an empty list', async ({
      channelDb,
      drizzle,
      defaultTranscodeConfigId,
    }) => {
      const fillerShowId = v4();

      await drizzle.insert(FillerShow).values({
        uuid: fillerShowId,
        name: 'Test Filler',
      });

      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Filler Clear Test Channel',
        fillerCollections: [
          {
            id: fillerShowId,
            weight: 1,
            cooldownSeconds: 0,
          },
        ],
      });

      const created = await channelDb.saveChannel(channelData);

      expect(created.channel.fillerShows).toHaveLength(1);

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        fillerCollections: [],
      });

      expect(updated.channel.fillerShows).toHaveLength(0);
    });
  });

  describe('Channel Lineup Operations', () => {
    test('should save and load lineup', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Lineup Test Channel',
        number: 600,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 30000,
          },
        ],
        startTimeOffsets: [0],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const lineup = await channelDb.loadLineup(created.channel.uuid);

      expect(lineup.items).toHaveLength(1);
      expect(lineup.items[0].type).toBe('offline');
    });

    test('should not hand out the cached lineup by reference', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Lineup Aliasing Channel',
          number: 601,
        }),
      );

      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          { type: 'offline' as const, durationMs: 1000 },
          { type: 'offline' as const, durationMs: 2000 },
          { type: 'offline' as const, durationMs: 3000 },
        ],
        startTimeOffsets: [0, 1000, 3000],
      });

      // A reader takes the lineup and then yields, as the guide build does.
      const readerLineup = await channelDb.loadLineup(created.channel.uuid);
      const itemsAtReadTime = readerLineup.items;
      const offsetsAtReadTime = readerLineup.startTimeOffsets;

      // A writer replaces the lineup while the reader still holds its copy.
      await channelDb.saveLineup(created.channel.uuid, {
        items: [{ type: 'offline' as const, durationMs: 5000 }],
        startTimeOffsets: [0],
      });

      // The reader's view must be the one it read, not the writer's.
      expect(readerLineup.items).toBe(itemsAtReadTime);
      expect(readerLineup.items).toHaveLength(3);
      expect(readerLineup.startTimeOffsets).toBe(offsetsAtReadTime);
      expect(readerLineup.startTimeOffsets).toHaveLength(3);

      // A fresh load sees the write.
      const afterWrite = await channelDb.loadLineup(created.channel.uuid);
      expect(afterWrite).not.toBe(readerLineup);
      expect(afterWrite.items).toHaveLength(1);
    });

    test('should not let a mutated loaded lineup leak into the cache', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Lineup Mutation Channel',
          number: 602,
        }),
      );

      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          { type: 'offline' as const, durationMs: 1000 },
          { type: 'offline' as const, durationMs: 2000 },
        ],
        startTimeOffsets: [0, 1000],
      });

      const lineup = await channelDb.loadLineup(created.channel.uuid);
      lineup.items = [];
      lineup.startTimeOffsets = [];

      const reloaded = await channelDb.loadLineup(created.channel.uuid);
      expect(reloaded.items).toHaveLength(2);
      expect(reloaded.startTimeOffsets).toHaveLength(2);
    });

    test('should still persist removeProgramsFromLineup edits', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Lineup Removal Channel',
          number: 603,
        }),
      );

      const programId = v4();
      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          {
            type: 'content' as const,
            id: programId,
            durationMs: 1000,
          } as ContentItem,
          { type: 'offline' as const, durationMs: 2000 },
        ],
        startTimeOffsets: [0, 1000],
      });

      await channelDb.removeProgramsFromLineup(created.channel.uuid, [
        programId,
      ]);

      const reloaded = await channelDb.loadLineup(created.channel.uuid);
      expect(reloaded.items).toHaveLength(2);
      expect(reloaded.items[0].type).toBe('offline');
      expect(reloaded.items[0].durationMs).toBe(1000);
    });

    test('should keep where a custom show mid-roll segment resumes', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Custom Show Mid-roll Channel',
          number: 604,
        }),
      );

      const programId = v4();
      const customShowId = v4();
      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          {
            type: 'content' as const,
            id: programId,
            customShowId,
            durationMs: 1000,
          },
          {
            type: 'content' as const,
            id: programId,
            customShowId,
            durationMs: 2000,
            startOffsetMs: 1000,
          },
        ],
        startTimeOffsets: [0, 1000],
      });

      const condensed = await channelDb.loadCondensedLineup(
        created.channel.uuid,
      );

      expect(
        condensed?.lineup.map((p) =>
          p.type === 'custom'
            ? { type: p.type, startOffsetMs: p.startOffsetMs }
            : { type: p.type },
        ),
      ).toEqual([
        { type: 'custom', startOffsetMs: undefined },
        { type: 'custom', startOffsetMs: 1000 },
      ]);
    });

    test('should preserve per-occurrence index for repeated custom show entries across save and reload', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Repeated Custom Show Channel',
          number: 605,
        }),
      );

      const repeatedProgramId = v4();
      const otherProgramId = v4();
      const customShowId = v4();

      await drizzle.insert(Program).values([
        {
          uuid: repeatedProgramId,
          duration: 30_000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: 'Repeated Episode',
          year: 2020,
        },
        {
          uuid: otherProgramId,
          duration: 45_000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: 'Other Episode',
          year: 2020,
        },
      ]);

      await drizzle.insert(CustomShow).values({
        uuid: customShowId,
        name: 'Playlist With Repeats',
      });

      await drizzle.insert(CustomShowContent).values([
        {
          customShowUuid: customShowId,
          contentUuid: repeatedProgramId,
          index: 0,
        },
        {
          customShowUuid: customShowId,
          contentUuid: otherProgramId,
          index: 1,
        },
        {
          customShowUuid: customShowId,
          contentUuid: repeatedProgramId,
          index: 208,
        },
      ]);

      await channelDb.updateLineup(created.channel.uuid, {
        type: 'manual',
        lineup: [
          {
            type: 'custom',
            id: repeatedProgramId,
            customShowId,
            index: 0,
            duration: 30_000,
          },
          {
            type: 'custom',
            id: otherProgramId,
            customShowId,
            index: 1,
            duration: 45_000,
          },
          {
            type: 'custom',
            id: repeatedProgramId,
            customShowId,
            index: 208,
            duration: 30_000,
          },
        ],
      });

      // Reload from disk (bypassing cache) to verify persistence in lineup.json
      const diskLineup = await channelDb.loadLineup(created.channel.uuid, true);
      expect(
        diskLineup.items.map((item) =>
          item.type === 'content'
            ? {
                id: item.id,
                customShowId: item.customShowId,
                customShowIndex: item.customShowIndex,
              }
            : null,
        ),
      ).toEqual([
        { id: repeatedProgramId, customShowId, customShowIndex: 0 },
        { id: otherProgramId, customShowId, customShowIndex: 1 },
        { id: repeatedProgramId, customShowId, customShowIndex: 208 },
      ]);

      const condensed = await channelDb.loadCondensedLineup(
        created.channel.uuid,
      );
      expect(
        condensed?.lineup.map((p) =>
          p.type === 'custom'
            ? { id: p.id, customShowId: p.customShowId, index: p.index }
            : null,
        ),
      ).toEqual([
        { id: repeatedProgramId, customShowId, index: 0 },
        { id: otherProgramId, customShowId, index: 1 },
        { id: repeatedProgramId, customShowId, index: 208 },
      ]);
    });

    test('should fall back to DB index lookup for legacy custom show items without customShowIndex', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Legacy Custom Show Channel',
          number: 606,
        }),
      );

      const existingProgramId = v4();
      const missingFromShowProgramId = v4();
      const customShowId = v4();

      await drizzle.insert(Program).values([
        {
          uuid: existingProgramId,
          duration: 30_000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: 'Legacy Episode',
          year: 2020,
        },
        {
          uuid: missingFromShowProgramId,
          duration: 30_000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: 'Removed From Show Episode',
          year: 2020,
        },
      ]);

      await drizzle.insert(CustomShow).values({
        uuid: customShowId,
        name: 'Legacy Playlist',
      });

      await drizzle.insert(CustomShowContent).values([
        {
          customShowUuid: customShowId,
          contentUuid: existingProgramId,
          index: 5,
        },
        {
          customShowUuid: customShowId,
          contentUuid: existingProgramId,
          index: 42,
        },
      ]);

      // Simulate a legacy lineup.json with items lacking customShowIndex,
      // mixed with an item that carries an explicit customShowIndex.
      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          {
            type: 'content' as const,
            id: existingProgramId,
            customShowId,
            durationMs: 30_000,
          },
          {
            type: 'content' as const,
            id: existingProgramId,
            customShowId,
            customShowIndex: 42,
            durationMs: 30_000,
          },
          {
            type: 'content' as const,
            id: missingFromShowProgramId,
            customShowId,
            durationMs: 30_000,
          },
        ],
        startTimeOffsets: [0, 30_000, 60_000],
      });

      const condensed = await channelDb.loadCondensedLineup(
        created.channel.uuid,
      );
      expect(
        condensed?.lineup.map((p) =>
          p.type === 'custom' ? { id: p.id, index: p.index } : null,
        ),
      ).toEqual([
        { id: existingProgramId, index: 5 },
        { id: existingProgramId, index: 42 },
        { id: missingFromShowProgramId, index: -1 },
      ]);
    });

    test('should load channel and lineup together', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Combined Load Channel',
        number: 700,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 60000,
          },
        ],
        startTimeOffsets: [0],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const result = await channelDb.loadChannelAndLineup(created.channel.uuid);

      expect(result).toBeDefined();
      expect(result?.channel.uuid).toBe(created.channel.uuid);
      expect(result?.lineup.items).toHaveLength(1);
    });

    test('addChannelPrograms keeps the rows already there', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );

      const programIds: string[] = [];
      for (let i = 0; i < 3; i++) {
        const programId = v4();
        await drizzle.insert(Program).values({
          uuid: programId,
          duration: 30000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: `Union Movie ${i}`,
          year: 2020 + i,
        });
        programIds.push(programId);
      }

      const [first] = programIds;
      if (first === undefined) {
        throw new Error('expected the inserted programs');
      }

      channelDb.replaceChannelPrograms(created.channel.uuid, [first]);
      // The list overlaps what is already there, which the composite primary
      // key would otherwise reject.
      channelDb.addChannelPrograms(created.channel.uuid, programIds);

      const rows: { programUuid: string }[] = await drizzle
        .select({ programUuid: ChannelPrograms.programUuid })
        .from(ChannelPrograms)
        .where(eq(ChannelPrograms.channelUuid, created.channel.uuid));

      expect(new Set(rows.map((row) => row.programUuid))).toEqual(
        new Set(programIds),
      );
    });

    test('should load condensed lineup with offset and limit', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Condensed Lineup Channel',
        number: 800,
      });

      const created = await channelDb.saveChannel(channelData);

      // Create 10 programs and associate them with the channel
      const programIds: string[] = [];
      for (let i = 0; i < 10; i++) {
        const programId = v4();
        await drizzle.insert(Program).values({
          uuid: programId,
          duration: 30000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: `Test Movie ${i}`,
          year: 2020 + i,
        });

        // Associate program with channel
        await drizzle.insert(ChannelPrograms).values({
          channelUuid: created.channel.uuid,
          programUuid: programId,
        });

        programIds.push(programId);
      }

      // Create lineup with the created programs
      const lineupData = {
        items: programIds.map(
          (id) =>
            ({
              type: 'content' as const,
              id,
              durationMs: 30000,
            }) satisfies ContentItem,
        ),
        startTimeOffsets: Array.from({ length: 10 }, (_, i) => i * 30000),
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      // Load with offset and limit
      const condensed = await channelDb.loadCondensedLineup(
        created.channel.uuid,
        2,
        5,
      );

      expect(condensed).toBeDefined();
      expect(condensed?.lineup).toBeDefined();
      expect(condensed?.lineup.length).toBeLessThanOrEqual(5);
      expect(condensed?.lineup.length).toBeGreaterThan(0);
    });

    test('should update lineup config', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Config Update Channel',
        number: 900,
      });

      const created = await channelDb.saveChannel(channelData);

      // Should not throw
      await expect(
        channelDb.updateLineupConfig(
          created.channel.uuid,
          'channelId',
          created.channel.uuid,
        ),
      ).resolves.not.toThrow();
    });
  });

  describe('Channel Start Time Management', () => {
    test('should update channel start time', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Start Time Channel',
        number: 1000,
        startTime: 1000000,
      });

      const created = await channelDb.saveChannel(channelData);
      const newStartTime = Date.now();

      await channelDb.updateChannelStartTime(
        created.channel.uuid,
        newStartTime,
      );

      const retrieved = await channelDb.getChannel(created.channel.uuid);
      expect(retrieved?.startTime).toBe(newStartTime);
    });

    test('snaps an off-minute start time to the minute when settings are saved', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Rebased Channel',
        number: 1001,
        startTime: 1_760_000_040_000,
      });
      const created = await channelDb.saveChannel(channelData);

      const rebased = 1_760_000_071_234;
      await channelDb.updateChannelStartTime(created.channel.uuid, rebased);

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        startTime: rebased,
        name: 'Renamed',
      });

      expect(updated.channel.name).toBe('Renamed');
      expect(updated.channel.startTime).toBe(1_760_000_040_000);
    });

    test('rounds a new start time to the minute', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Moved Channel',
        number: 1002,
        startTime: 1_760_000_040_000,
      });
      const created = await channelDb.saveChannel(channelData);

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        startTime: 1_760_003_671_234,
      });

      expect(updated.channel.startTime).toBe(1_760_003_640_000);
    });

    test('settings saves do not overwrite the lineup duration', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Duration Channel',
        number: 1003,
      });
      const created = await channelDb.saveChannel(channelData);
      await channelDb.saveLineup(created.channel.uuid, {
        items: [{ type: 'offline', durationMs: 90_000 }],
        schedule: null,
      });

      // A form loaded before the lineup change still holds the old duration.
      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        duration: 1,
      });

      expect(updated.channel.duration).toBe(90_000);
    });

    test('should sync channel duration', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Duration Sync Channel',
        number: 1100,
      });

      const created = await channelDb.saveChannel(channelData);

      // Create lineup
      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 60000,
          },
          {
            type: 'offline' as const,
            durationMs: 120000,
          },
        ],
        startTimeOffsets: [0, 60000],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);
      // await channelDb.du(created.channel.uuid);

      const retrieved = await channelDb.getChannel(created.channel.uuid);
      expect(retrieved?.duration).toBe(180000); // Sum of durations
    });
  });

  describe('Channel Copy Operation', () => {
    test('should copy a channel with new number', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Original Channel',
        number: 1200,
      });

      const created = await channelDb.saveChannel(channelData);

      const copied = await channelDb.copyChannel(created.channel.uuid);

      expect(copied.channel.uuid).not.toBe(created.channel.uuid);
      expect(copied.channel.name).toContain('Copy');
      expect(copied.channel.number).not.toBe(created.channel.number);
    });

    test('should copy channel lineup', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Original with Lineup',
        number: 1300,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 30000,
          },
          {
            type: 'offline' as const,
            durationMs: 60000,
          },
        ],
        startTimeOffsets: [0, 30000],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const copied = await channelDb.copyChannel(created.channel.uuid);

      expect(copied.lineup.items).toHaveLength(2);
      expect(copied.lineup.items[0].durationMs).toBe(30000);
      expect(copied.lineup.items[1].durationMs).toBe(60000);
    });
  });

  describe('Batch Operations', () => {
    test('should load all lineups', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      // Create multiple channels with lineups
      for (let i = 0; i < 3; i++) {
        const channelData = createSaveableChannel(defaultTranscodeConfigId, {
          name: `Batch Channel ${i}`,
          number: 1400 + i,
        });

        const created = await channelDb.saveChannel(channelData);

        const lineupData = {
          items: [
            {
              type: 'offline' as const,
              durationMs: 30000,
            },
          ],
          startTimeOffsets: [0],
        };

        await channelDb.saveLineup(created.channel.uuid, lineupData);
      }

      const allLineups = await channelDb.loadAllLineupConfigs();
      expect(Object.keys(allLineups).length).toBeGreaterThanOrEqual(3);
    });

    test('should load all raw lineups', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Raw Lineup Channel',
        number: 1500,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 30000,
          },
        ],
        startTimeOffsets: [0],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const rawLineups = await channelDb.loadAllRawLineups();
      expect(Object.keys(rawLineups).length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('removeProgramsFromAllLineups', () => {
    async function createProgram(drizzle: any, durationMs: number) {
      const programId = v4();
      await drizzle.insert(Program).values({
        uuid: programId,
        duration: durationMs,
        type: 'movie',
        sourceType: 'plex',
        externalKey: faker.string.alphanumeric({ length: 16 }),
        externalSourceId: faker.string.alphanumeric({ length: 16 }),
        title: faker.word.words(3),
        year: 2020,
      });
      return programId;
    }

    test('rewrites matching content items to flex and leaves the rest alone', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const target = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 810 }),
      );
      const other = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 811 }),
      );

      const trashedId = await createProgram(drizzle, 30000);
      const keptId = await createProgram(drizzle, 45000);

      await channelDb.saveLineup(target.channel.uuid, {
        items: [
          { type: 'content', id: trashedId, durationMs: 30000 },
          { type: 'content', id: keptId, durationMs: 45000 },
          { type: 'offline', durationMs: 5000 },
          {
            type: 'redirect',
            channel: other.channel.uuid,
            durationMs: 10000,
          },
        ],
      });

      const changed = await channelDb.removeProgramsFromAllLineups(
        new Set([trashedId]),
      );

      expect(changed).toEqual([target.channel.uuid]);

      const lineup = await channelDb.loadLineup(target.channel.uuid, true);
      expect(lineup.items).toHaveLength(4);
      expect(lineup.items[0]).toEqual({ type: 'offline', durationMs: 30000 });
      expect(lineup.items[1]).toEqual({
        type: 'content',
        id: keptId,
        durationMs: 45000,
      });
      expect(lineup.items[2].type).toBe('offline');
      expect(lineup.items[3].type).toBe('redirect');

      // Flex preserves durationMs, so total channel duration is unchanged.
      const channel = await channelDb.getChannel(target.channel.uuid);
      expect(channel?.duration).toBe(90000);
    });

    test('does not rewrite lineups of unaffected channels', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const affected = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 820 }),
      );
      const untouched = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 821 }),
      );

      const trashedId = await createProgram(drizzle, 30000);
      const unrelatedId = await createProgram(drizzle, 30000);

      await channelDb.saveLineup(affected.channel.uuid, {
        items: [{ type: 'content', id: trashedId, durationMs: 30000 }],
      });
      await channelDb.saveLineup(untouched.channel.uuid, {
        items: [{ type: 'content', id: unrelatedId, durationMs: 30000 }],
      });

      const before = await channelDb.loadLineup(untouched.channel.uuid, true);

      const changed = await channelDb.removeProgramsFromAllLineups([trashedId]);

      expect(changed).toEqual([affected.channel.uuid]);

      const after = await channelDb.loadLineup(untouched.channel.uuid, true);
      expect(after.items).toEqual(before.items);
      expect(after.lastUpdated).toBe(before.lastUpdated);
    });

    test('is a no-op for an empty id set', async ({ channelDb }) => {
      expect(await channelDb.removeProgramsFromAllLineups([])).toEqual([]);
      expect(await channelDb.removeProgramsFromAllLineups(new Set())).toEqual(
        [],
      );
    });
  });

  describe('channel fallback', () => {
    async function createMovie(drizzle: Fixture['drizzle']) {
      const programId = v4();
      await drizzle.insert(Program).values({
        uuid: programId,
        duration: 30000,
        type: 'movie',
        sourceType: 'plex',
        externalKey: faker.string.alphanumeric({ length: 16 }),
        externalSourceId: faker.string.alphanumeric({ length: 16 }),
        title: faker.word.words(3),
        year: 2020,
      });
      return programId;
    }

    test('saveChannel stores the fallback program', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const programId = await createMovie(drizzle);

      const { channel } = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          number: 820,
          offline: { mode: 'clip' },
          fallbackProgramId: programId,
        }),
      );

      const fallback = await channelDb.getChannelFallbackPrograms(channel.uuid);
      expect(fallback?.uuid).toBe(programId);
    });

    test('updateChannel replaces the fallback program', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const first = await createMovie(drizzle);
      const second = await createMovie(drizzle);
      const saveReq = createSaveableChannel(defaultTranscodeConfigId, {
        number: 821,
        fallbackProgramId: first,
      });
      const { channel } = await channelDb.saveChannel(saveReq);

      await channelDb.updateChannel(channel.uuid, {
        ...saveReq,
        fallbackProgramId: second,
      });

      const fallback = await channelDb.getChannelFallbackPrograms(channel.uuid);
      expect(fallback?.uuid).toBe(second);
    });

    test('updateChannel clears the fallback on null and keeps it when omitted', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const programId = await createMovie(drizzle);
      const saveReq = createSaveableChannel(defaultTranscodeConfigId, {
        number: 822,
      });
      const { channel } = await channelDb.saveChannel({
        ...saveReq,
        fallbackProgramId: programId,
      });

      await channelDb.updateChannel(channel.uuid, saveReq);
      expect(
        (await channelDb.getChannelFallbackPrograms(channel.uuid))?.uuid,
      ).toBe(programId);

      await channelDb.updateChannel(channel.uuid, {
        ...saveReq,
        fallbackProgramId: null,
      });
      expect(
        await channelDb.getChannelFallbackPrograms(channel.uuid),
      ).toBeUndefined();
    });

    test('copyChannel copies the fallback program', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const programId = await createMovie(drizzle);
      const { channel } = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          number: 823,
          fallbackProgramId: programId,
        }),
      );

      const copy = await channelDb.copyChannel(channel.uuid);

      const fallback = await channelDb.getChannelFallbackPrograms(
        copy.channel.uuid,
      );
      expect(fallback?.uuid).toBe(programId);
    });
  });

  describe('Error Handling', () => {
    test('should return undefined for non-existent channel', async ({
      channelDb,
    }) => {
      const nonExistentId = v4();
      const channel = await channelDb.getChannel(nonExistentId);
      expect(channel).toBeUndefined();
    });

    test('should handle delete of non-existent channel', async ({
      channelDb,
    }) => {
      const nonExistentId = v4();
      // Should not throw
      await expect(
        channelDb.deleteChannel(nonExistentId),
      ).resolves.not.toThrow();
    });

    test('should return null for non-existent channel lineup', async ({
      channelDb,
    }) => {
      const nonExistentId = v4();
      const lineup = await channelDb.loadChannelAndLineup(nonExistentId);
      expect(lineup).toBeNull();
    });
  });
});

describe('Channel subchannel numbers', () => {
  test('a plain number and its subchannels coexist; duplicates are rejected', async ({
    channelDb,
    defaultTranscodeConfigId,
  }) => {
    await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId, { number: 5 }),
    );
    await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId, {
        number: 5,
        subNumber: 1,
      }),
    );
    await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId, {
        number: 5,
        subNumber: 2,
      }),
    );

    await expect(
      channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 5 }),
      ),
    ).rejects.toThrow();
    await expect(
      channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          number: 5,
          subNumber: 1,
        }),
      ),
    ).rejects.toThrow();
  });

  test('subchannel 0 is rejected', async ({
    channelDb,
    defaultTranscodeConfigId,
  }) => {
    await expect(
      channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          number: 7,
          subNumber: 0,
        }),
      ),
    ).rejects.toThrow();
  });

  test('channels sort by number, then by subchannel with the plain one first', async ({
    channelDb,
    defaultTranscodeConfigId,
  }) => {
    const rows: Array<{ number: number; subNumber?: number | null }> = [
      { number: 2 },
      { number: 1, subNumber: 10 },
      { number: 1 },
      { number: 1, subNumber: 2 },
      { number: 1, subNumber: 1 },
    ];
    for (const row of rows) {
      await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, row),
      );
    }

    const all = await channelDb.getAllChannels();
    expect(all.map((channel) => formatChannelNumber(channel))).toEqual([
      '1',
      '1.1',
      '1.2',
      '1.10',
      '2',
    ]);
  });

  test('copying a subchannel produces the next plain number', async ({
    channelDb,
    defaultTranscodeConfigId,
  }) => {
    const original = await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId, {
        number: 5,
        subNumber: 1,
      }),
    );

    const copy = await channelDb.copyChannel(original.channel.uuid);
    expect(copy.channel.number).toBe(6);
    expect(copy.channel.subNumber).toBeNull();
  });
});
