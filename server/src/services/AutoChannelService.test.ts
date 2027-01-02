import type { ChannelDB } from '@/db/ChannelDB.js';
import type { SmartCollectionsDB } from '@/db/SmartCollectionsDB.js';
import type { TranscodeConfigDB } from '@/db/TranscodeConfigDB.js';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import { findBadRequestError, GenericBadRequestError } from '@/types/errors.js';
import { Result } from '@/types/result.js';
import type { AutoChannelCreateRequest } from '@tunarr/types/api';
import { BuiltInPresets } from '@tunarr/shared/channel-templates';
import {
  AutoChannelCreateRequestSchema,
  ContentPreviewResponseSchema,
} from '@tunarr/types/api';
import { describe, expect, test, vi } from 'vitest';
import { AutoChannelService } from './AutoChannelService.ts';
import type { ChannelLineupLock } from './ChannelLineupLock.ts';
import type { CollectionSnapshotSyncService } from './CollectionSnapshotSyncService.ts';
import type { MeilisearchService } from './MeilisearchService.ts';
import type { SlotCycleBoundaryService } from './scheduling/SlotCycleBoundaryService.ts';

vi.mock('@/services/Scheduler.js', () => ({
  GlobalScheduler: {
    getScheduledJob: () => ({ runNow: () => Promise.resolve() }),
  },
}));

vi.mock('@/db/converters/channelConverters.js', () => ({
  dbChannelToApiChannel: (channel: { uuid: string }) => ({ id: channel.uuid }),
}));

function collectionId(n: number) {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

const DefaultConfigId = '5f0e7c2a-3b1d-4e8f-9a6c-1d2b3c4d5e6f';
const ChannelId = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

type ServiceOptions = {
  defaultConfig?: Partial<TranscodeConfigOrm> | null;
  programs?: { id: string }[];
  existingNumbers?: number[];
  searchPages?: { type: string; duration?: number; id?: string }[][];
};

function makeService(opts: ServiceOptions = {}) {
  const defaultConfig =
    opts.defaultConfig === null
      ? undefined
      : (opts.defaultConfig ?? { uuid: DefaultConfigId });
  const programs = opts.programs ?? [{ id: 'p1' }, { id: 'p2' }];

  let collectionCount = 0;
  const smartCollectionsDB = {
    insert: vi.fn(() =>
      Promise.resolve(
        Result.success({ uuid: collectionId(++collectionCount) }),
      ),
    ),
    materializeSmartCollection: vi.fn(() => Promise.resolve(programs)),
    delete: vi.fn(() => Promise.resolve()),
  };
  const channelDB = {
    getAllChannels: vi.fn(() =>
      Promise.resolve(
        (opts.existingNumbers ?? []).map((number) => ({ number })),
      ),
    ),
    saveChannel: vi.fn(() => Promise.resolve({ channel: { uuid: ChannelId } })),
    updateLineup: vi.fn(() => Promise.resolve()),
    deleteChannel: vi.fn(() => Promise.resolve()),
    loadChannelAndLineupOrm: vi.fn(() => Promise.resolve({ uuid: ChannelId })),
  };
  const transcodeConfigDB = {
    getDefaultConfig: vi.fn(() => Promise.resolve(defaultConfig)),
  };

  const pages = opts.searchPages ?? [];
  const searchService = {
    search: vi.fn((_index: string, req: { paging: { page: number } }) =>
      Promise.resolve({ results: pages[req.paging.page] ?? [] }),
    ),
  };

  const lineupLock = {
    run: vi.fn((_channelId: string, cb: () => Promise<unknown>) => cb()),
  };
  const slotCycleBoundaryService = {
    initializeChannel: vi.fn(() => Promise.resolve()),
  };
  const collectionSnapshotSyncService = {
    syncCollection: vi.fn(() => Promise.resolve(true)),
  };

  const service = new AutoChannelService(
    searchService as unknown as MeilisearchService,
    smartCollectionsDB as unknown as SmartCollectionsDB,
    channelDB as unknown as ChannelDB,
    transcodeConfigDB as unknown as TranscodeConfigDB,
    lineupLock as unknown as ChannelLineupLock,
    slotCycleBoundaryService as unknown as SlotCycleBoundaryService,
    collectionSnapshotSyncService as unknown as CollectionSnapshotSyncService,
  );

  return {
    service,
    smartCollectionsDB,
    collectionSnapshotSyncService,
    channelDB,
    searchService,
    lineupLock,
    slotCycleBoundaryService,
  };
}

const shuffleRequest: AutoChannelCreateRequest = {
  presetId: '24-7-shuffle',
  contentAssignments: { all: { query: {} } },
  channelNumber: 7,
};

const weightedMixRequest = (
  queries: Record<
    string,
    AutoChannelCreateRequest['contentAssignments'][string]
  >,
): AutoChannelCreateRequest => ({
  presetId: 'weighted-mix',
  contentAssignments: queries,
  dynamicParams: {
    type: 'weighted_mix',
    groups: Object.keys(queries).map((role) => ({ role, weight: 1 })),
  },
});

const Hour = 60 * 60 * 1000;

function classicTvDayRequest(startTimes: number[]): AutoChannelCreateRequest {
  const roles = startTimes.map((_, i) => `block_${i + 1}`);
  return {
    presetId: 'classic-tv-day',
    contentAssignments: Object.fromEntries(
      roles.map((role) => [
        role,
        { query: { filterString: 'genre = "News"' } },
      ]),
    ),
    dynamicParams: {
      type: 'classic_tv_day',
      blocks: roles.map((role, i) => ({ role, startTime: startTimes[i] ?? 0 })),
    },
  };
}

describe('AutoChannelCreateRequestSchema', () => {
  test.each([0.5, -1, 24 * Hour])(
    'rejects a Classic TV Day start time of %s',
    (startTime) => {
      const request = classicTvDayRequest([startTime]);
      expect(AutoChannelCreateRequestSchema.safeParse(request).success).toBe(
        false,
      );
    },
  );

  test.each([0, -3, 2.5])('rejects a channel number of %s', (channelNumber) => {
    expect(
      AutoChannelCreateRequestSchema.safeParse({
        ...shuffleRequest,
        channelNumber,
      }).success,
    ).toBe(false);
  });

  test('accepts a start time within the day', () => {
    const request = classicTvDayRequest([23 * Hour + 59 * 60 * 1000]);
    expect(AutoChannelCreateRequestSchema.safeParse(request).success).toBe(
      true,
    );
  });
});

describe('AutoChannelService.createChannel', () => {
  test('creates the collection, channel, and lineup', async () => {
    const {
      service,
      smartCollectionsDB,
      collectionSnapshotSyncService,
      channelDB,
    } = makeService();

    const channel = await service.createChannel(shuffleRequest);

    expect(channel).toEqual({ id: ChannelId });
    expect(smartCollectionsDB.insert).toHaveBeenCalledOnce();
    expect(collectionSnapshotSyncService.syncCollection).toHaveBeenCalledWith(
      collectionId(1),
    );
    expect(channelDB.saveChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        number: 7,
        transcodeConfigId: DefaultConfigId,
      }),
    );
    expect(channelDB.updateLineup).toHaveBeenCalledWith(
      ChannelId,
      expect.objectContaining({ programs: ['p1', 'p2'] }),
    );
    expect(smartCollectionsDB.delete).not.toHaveBeenCalled();
  });

  test('picks the lowest free channel number when none is given', async () => {
    const { service, channelDB } = makeService({ existingNumbers: [1, 2, 4] });

    await service.createChannel({
      ...shuffleRequest,
      channelNumber: undefined,
    });

    expect(channelDB.saveChannel).toHaveBeenCalledWith(
      expect.objectContaining({ number: 3 }),
    );
  });

  test('fails before writing anything when no default config exists', async () => {
    const { service, smartCollectionsDB, channelDB } = makeService({
      defaultConfig: null,
    });

    await expect(service.createChannel(shuffleRequest)).rejects.toThrow(
      'No default transcode config exists',
    );

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
    expect(channelDB.saveChannel).not.toHaveBeenCalled();
  });

  test('rejects a taken channel number before writing anything', async () => {
    const { service, smartCollectionsDB, channelDB } = makeService({
      existingNumbers: [7],
    });

    await expect(service.createChannel(shuffleRequest)).rejects.toThrow(
      'Channel with number 7 already exists',
    );

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
    expect(channelDB.saveChannel).not.toHaveBeenCalled();
  });

  test('reports invalid input as a bad request', async () => {
    const { service } = makeService({ existingNumbers: [7] });

    await expect(service.createChannel(shuffleRequest)).rejects.toBeInstanceOf(
      GenericBadRequestError,
    );
  });

  test('does not report a missing default config as a bad request', async () => {
    const { service } = makeService({ defaultConfig: null });

    const err: unknown = await service
      .createChannel(shuffleRequest)
      .catch((e: unknown) => e);
    expect(findBadRequestError(err)).toBeUndefined();
  });

  test('rejects a missing required role before writing anything', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel({ ...shuffleRequest, contentAssignments: {} }),
    ).rejects.toThrow('Missing content assignment');

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test('rejects an unparsable filter before writing anything', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel({
        ...shuffleRequest,
        contentAssignments: { all: { query: { filterString: 'genre = (' } } },
      }),
    ).rejects.toThrow('Could not parse filter');

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test('rejects a dynamic role with an empty query', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel(
        weightedMixRequest({
          group_1: { query: { filterString: 'genre = "Comedy"' } },
          group_2: { query: {} },
        }),
      ),
    ).rejects.toThrow('needs a content filter');

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test.each(
    BuiltInPresets.filter((p) =>
      p.contentRequirements.some((req) => req.pickerHint),
    ).map((p) => [p.id]),
  )(
    'rejects an empty query for the %s picker role before writing anything',
    async (presetId) => {
      const { service, smartCollectionsDB } = makeService();
      const preset = BuiltInPresets.find((p) => p.id === presetId);
      const roles = preset?.contentRequirements ?? [];

      await expect(
        service.createChannel({
          presetId,
          contentAssignments: Object.fromEntries(
            roles.map((req) => [req.role, { query: {} }]),
          ),
        }),
      ).rejects.toThrow('needs a content filter');

      expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
    },
  );

  test('lets the 24/7 Shuffle role span the whole library', async () => {
    const { service, smartCollectionsDB } = makeService();

    await service.createChannel(shuffleRequest);

    expect(smartCollectionsDB.insert).toHaveBeenCalledWith(
      expect.objectContaining({ filter: undefined }),
    );
  });

  test('rejects a dynamic role that matches no programs', async () => {
    const { service, smartCollectionsDB, channelDB } = makeService({
      programs: [],
    });

    await expect(
      service.createChannel(
        weightedMixRequest({
          group_1: { query: { filterString: 'genre = "Comedy"' } },
        }),
      ),
    ).rejects.toThrow('needs at least 1');

    expect(smartCollectionsDB.delete).toHaveBeenCalledWith(collectionId(1));
    expect(channelDB.saveChannel).not.toHaveBeenCalled();
  });

  test('passes a zero seed to the lineup', async () => {
    const { service, channelDB } = makeService();

    await service.createChannel({ ...shuffleRequest, seed: 0 });

    expect(channelDB.updateLineup).toHaveBeenCalledWith(
      ChannelId,
      expect.objectContaining({ seed: [0] }),
    );
  });

  test('accepts dynamic roles that each select content', async () => {
    const { service, smartCollectionsDB } = makeService();

    await service.createChannel(
      weightedMixRequest({
        group_1: { query: { filterString: 'genre = "Comedy"' } },
        group_2: { query: { libraryIds: ['lib-1'] } },
      }),
    );

    expect(smartCollectionsDB.insert).toHaveBeenCalledTimes(2);
  });

  test('rejects Classic TV Day blocks that share a start time', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel({
        presetId: 'classic-tv-day',
        contentAssignments: {
          morning: { query: { filterString: 'genre = "News"' } },
          evening: { query: { filterString: 'genre = "Drama"' } },
        },
        dynamicParams: {
          type: 'classic_tv_day',
          blocks: [
            { role: 'morning', startTime: 3_600_000 },
            { role: 'evening', startTime: 3_600_000 },
          ],
        },
      }),
    ).rejects.toThrow('cannot start at the same time');

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test('rejects dynamicParams on a fixed preset before writing anything', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel({
        presetId: 'genre-channel',
        contentAssignments: {
          content: { query: { filterString: 'genre = "News"' } },
          x: { query: { filterString: 'genre = "News"' } },
        },
        dynamicParams: {
          type: 'weighted_mix',
          groups: [{ role: 'x', weight: 1 }],
        },
      }),
    ).rejects.toThrow('Preset "genre-channel" does not take dynamicParams');

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test('rejects dynamicParams of the wrong type for the preset', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel({
        ...classicTvDayRequest([0, 12 * Hour]),
        presetId: 'weighted-mix',
      }),
    ).rejects.toThrow(
      'Preset "weighted-mix" needs dynamicParams of type weighted_mix, not classic_tv_day',
    );

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test('rejects a dynamic preset without dynamicParams', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel({
        presetId: 'weighted-mix',
        contentAssignments: {
          group_1: { query: { filterString: 'genre = "Comedy"' } },
        },
      }),
    ).rejects.toThrow(
      'Preset "weighted-mix" needs dynamicParams of type weighted_mix',
    );

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test('rejects a content assignment that dynamicParams never uses', async () => {
    const { service, smartCollectionsDB } = makeService();
    const request = weightedMixRequest({
      group_1: { query: { filterString: 'genre = "Comedy"' } },
    });

    await expect(
      service.createChannel({
        ...request,
        contentAssignments: {
          ...request.contentAssignments,
          extra: { query: { filterString: 'genre = "Drama"' } },
        },
      }),
    ).rejects.toThrow(
      'Preset "weighted-mix" does not use content assignments for roles: extra',
    );

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test('rejects a content assignment that a fixed preset never uses', async () => {
    const { service, smartCollectionsDB } = makeService();

    await expect(
      service.createChannel({
        ...shuffleRequest,
        contentAssignments: {
          all: { query: {} },
          extra: { query: { filterString: 'genre = "Drama"' } },
        },
      }),
    ).rejects.toThrow(
      'Preset "24-7-shuffle" does not use content assignments for roles: extra',
    );

    expect(smartCollectionsDB.insert).not.toHaveBeenCalled();
  });

  test.each(
    BuiltInPresets.filter((p) => !p.dynamicRequirements).map((p) => [p.id, p]),
  )('creates a channel from the %s preset', async (_id, preset) => {
    const { service, channelDB } = makeService();

    await service.createChannel({
      presetId: preset.id,
      contentAssignments: Object.fromEntries(
        preset.contentRequirements.map((req) => [
          req.role,
          { query: { filterString: 'genre = "News"' } },
        ]),
      ),
    });

    expect(channelDB.updateLineup).toHaveBeenCalledOnce();
  });

  test('builds a Classic TV Day schedule the strict validator accepts', async () => {
    const { service, channelDB } = makeService();

    await service.createChannel(classicTvDayRequest([0, 12 * Hour]));

    expect(channelDB.updateLineup).toHaveBeenCalledWith(
      ChannelId,
      expect.objectContaining({
        type: 'time',
        schedule: expect.objectContaining({ padMs: 1 }) as unknown,
      }),
    );
  });

  test('rolls back when a block starts outside the day', async () => {
    const { service, smartCollectionsDB, channelDB } = makeService();

    await expect(
      service.createChannel(classicTvDayRequest([0, 25 * Hour])),
    ).rejects.toThrow('Invalid schedule');

    expect(smartCollectionsDB.delete).toHaveBeenCalledTimes(2);
    expect(channelDB.saveChannel).not.toHaveBeenCalled();
  });

  test('deletes its collections when a role has too few programs', async () => {
    const { service, smartCollectionsDB, channelDB } = makeService({
      programs: [],
    });

    await expect(service.createChannel(shuffleRequest)).rejects.toThrow(
      'needs at least 1',
    );

    expect(smartCollectionsDB.delete).toHaveBeenCalledWith(collectionId(1));
    expect(channelDB.saveChannel).not.toHaveBeenCalled();
  });

  test('deletes the channel and collections when the lineup fails', async () => {
    const { service, smartCollectionsDB, channelDB } = makeService();
    channelDB.updateLineup.mockRejectedValueOnce(new Error('bad schedule'));

    await expect(service.createChannel(shuffleRequest)).rejects.toThrow(
      'bad schedule',
    );

    expect(channelDB.deleteChannel).toHaveBeenCalledWith(ChannelId);
    expect(smartCollectionsDB.delete).toHaveBeenCalledWith(collectionId(1));
  });

  test.each([
    ['random', shuffleRequest],
    ['time', classicTvDayRequest([0, 12 * Hour])],
  ] as const)(
    'turns on rebuild each cycle for a %s slot channel',
    async (type, request) => {
      const { service, channelDB, lineupLock, slotCycleBoundaryService } =
        makeService();

      await service.createChannel(request);

      expect(channelDB.updateLineup).toHaveBeenCalledWith(
        ChannelId,
        expect.objectContaining({ type, rebuildEachCycle: true }),
      );
      expect(lineupLock.run).toHaveBeenCalledWith(
        ChannelId,
        expect.any(Function),
      );
      expect(slotCycleBoundaryService.initializeChannel).toHaveBeenCalledWith(
        ChannelId,
      );
      expect(channelDB.updateLineup.mock.invocationCallOrder[0]).toBeLessThan(
        slotCycleBoundaryService.initializeChannel.mock
          .invocationCallOrder[0] ?? 0,
      );
    },
  );

  test('skips the first cycle build when the lineup fails', async () => {
    const { service, channelDB, slotCycleBoundaryService } = makeService();
    channelDB.updateLineup.mockRejectedValueOnce(new Error('bad schedule'));

    await expect(service.createChannel(shuffleRequest)).rejects.toThrow(
      'bad schedule',
    );

    expect(slotCycleBoundaryService.initializeChannel).not.toHaveBeenCalled();
  });

  test('deletes the channel and collections when the first cycle fails', async () => {
    const { service, smartCollectionsDB, channelDB, slotCycleBoundaryService } =
      makeService();
    slotCycleBoundaryService.initializeChannel.mockRejectedValueOnce(
      new Error('worker failed'),
    );

    await expect(service.createChannel(shuffleRequest)).rejects.toThrow(
      'worker failed',
    );

    expect(channelDB.deleteChannel).toHaveBeenCalledWith(ChannelId);
    expect(smartCollectionsDB.delete).toHaveBeenCalledWith(collectionId(1));
  });
});

describe('AutoChannelService.previewContent', () => {
  test('counts only terminal programs', async () => {
    const { service } = makeService({
      searchPages: [
        [
          { id: 'm1', type: 'movie', duration: 1000 },
          { id: 's1', type: 'show' },
          { id: 'e1', type: 'episode', duration: 500 },
        ],
      ],
    });

    const preview = await service.previewContent({});

    expect(preview.totalPrograms).toBe(2);
    expect(preview.totalDurationMs).toBe(1500);
    expect(preview.byType).toMatchObject({ movie: 1, episode: 1, track: 0 });
    expect(preview.sampleIds).toEqual(['m1', 'e1']);
  });

  test('counts every program type, so the response passes its schema', async () => {
    const { service } = makeService({
      searchPages: [[{ id: 'm1', type: 'movie', duration: 1000 }]],
    });

    const preview = await service.previewContent({});

    expect(ContentPreviewResponseSchema.safeParse(preview).success).toBe(true);
  });

  test('scopes the search filter to the query', async () => {
    const { service, searchService } = makeService();

    await service.previewContent({
      filterString: 'genre = "Comedy"',
      programTypes: ['movie'],
    });

    const filter = searchService.search.mock.calls[0]?.[1];
    expect(filter).toMatchObject({
      filter: {
        type: 'op',
        op: 'and',
        children: [
          { type: 'value', fieldSpec: { key: 'genres.name' } },
          { type: 'value', fieldSpec: { key: 'type', value: ['movie'] } },
        ],
      },
    });
  });

  test('stops paging at 10,000 results', async () => {
    const page = Array.from({ length: 100 }, (_, i) => ({
      id: `m${i}`,
      type: 'movie',
      duration: 1,
    }));
    const { service, searchService } = makeService({
      searchPages: Array.from({ length: 200 }, () => page),
    });

    const preview = await service.previewContent({});

    expect(searchService.search).toHaveBeenCalledTimes(100);
    expect(preview.totalPrograms).toBe(10_000);
  });
});
