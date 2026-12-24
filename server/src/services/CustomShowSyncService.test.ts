import type { CustomShowDB } from '@/db/CustomShowDB.js';
import type { IProgramDB } from '@/db/interfaces/IProgramDB.js';
import type { MediaSourceDB } from '@/db/mediaSourceDB.js';
import type { MediaSourceId, MediaSourceName } from '@/db/schema/base.js';
import type { MediaSourceApiFactory } from '@/external/MediaSourceApiFactory.js';
import { Result } from '@/types/result.js';
import type { MutexMap } from '@/util/mutexMap.js';
import { faker } from '@faker-js/faker';
import type {
  CondensedContentProgram,
  Movie,
  TerminalProgram,
} from '@tunarr/types';
import { tag } from '@tunarr/types';
import { describe, expect, it, vi } from 'vitest';
import { CustomShowSyncService } from './CustomShowSyncService.js';
import type { GenericMediaSourceScannerFactory } from './scanner/MediaSourceScanner.js';

const { fakeLogger } = vi.hoisted(() => {
  const fakeLogger = {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    child: () => fakeLogger,
  };
  return { fakeLogger };
});

// Suppress background task scheduling
vi.mock('@/services/Scheduler.js', () => ({
  GlobalScheduler: { scheduleOneOffTask: vi.fn(), removeTask: vi.fn() },
}));
vi.mock('@/tasks/TaskQueue.js', () => ({
  PlexTaskQueue: {
    pause: vi.fn(),
    resume: vi.fn(),
    add: vi.fn().mockResolvedValue(undefined),
  },
  JellyfinTaskQueue: {
    pause: vi.fn(),
    resume: vi.fn(),
    add: vi.fn().mockResolvedValue(undefined),
  },
}));
// Suppress logger
vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: { child: () => fakeLogger, root: fakeLogger },
}));

// Mock PlexHierarchyTraversal so we can control expandAncestors behavior
const mockExpandAncestors = vi.fn();
vi.mock('./PlexItemEnumerator.ts', () => ({
  PlexHierarchyTraversal: class {
    expandAncestors = mockExpandAncestors;
  },
}));

function makeMovie(
  mediaSourceId: MediaSourceId,
  libraryId: string,
  overrides?: Partial<Movie>,
): Movie {
  return {
    uuid: faker.string.uuid(),
    sourceType: 'plex',
    type: 'movie',
    title: faker.word.words(3),
    originalTitle: null,
    sortTitle: faker.word.words(3),
    year: faker.date.past().getFullYear(),
    releaseDate: null,
    releaseDateString: null,
    rating: null,
    summary: null,
    plot: null,
    tagline: null,
    identifiers: [],
    tags: [],
    createdAt: null,
    artwork: [],
    state: 'ok',
    canonicalId: faker.string.uuid(),
    externalId: faker.string.alphanumeric(10),
    mediaSourceId,
    libraryId,
    duration: faker.number.int({ min: 60_000, max: 7_200_000 }),
    ...overrides,
  };
}

function makeMocks() {
  const mediaSourceId = tag<MediaSourceId>(faker.string.uuid());
  const libraryId = faker.string.uuid();

  const customShowDB = {
    getShow: vi.fn(),
    upsertCustomShowContent: vi.fn().mockResolvedValue(undefined),
    updateLastSyncedAt: vi.fn().mockResolvedValue(undefined),
    getSyncedShows: vi.fn(),
  } as unknown as CustomShowDB;

  const mediaSourceApiFactory = {
    getPlexApiClientById: vi.fn(),
  } as unknown as MediaSourceApiFactory;

  const locks: MutexMap = {
    runWithLockId: vi.fn((_id: string, cb: () => Promise<unknown>) => cb()),
    isLocked: vi.fn().mockReturnValue(false),
  } as unknown as MutexMap;

  const mockScanner = {
    scanSingle: vi.fn().mockResolvedValue(Result.success(undefined)),
  };

  const scannerFactory = vi.fn().mockReturnValue(mockScanner);

  const programDB = {
    lookupByExternalIds: vi.fn().mockResolvedValue([]),
  } as unknown as IProgramDB;

  const mediaSourceDB = {
    getById: vi.fn().mockResolvedValue({
      uuid: mediaSourceId,
      type: 'plex',
      name: tag<MediaSourceName>('Test Plex'),
      libraries: [
        {
          uuid: libraryId,
          name: 'Movies',
          mediaSourceId,
          externalKey: 'library-ext-1',
          mediaType: 'movies',
          enabled: true,
          lastScannedAt: null,
        },
      ],
      paths: [],
      replacePaths: [],
    }),
  } as unknown as MediaSourceDB;

  const service = new CustomShowSyncService(
    customShowDB,
    mediaSourceApiFactory,
    locks,
    scannerFactory as unknown as GenericMediaSourceScannerFactory,
    programDB,
    mediaSourceDB,
  );
  // Inject fake logger
  Object.defineProperty(service, 'logger', { value: fakeLogger });

  return {
    service,
    customShowDB,
    mediaSourceApiFactory,
    locks,
    mockScanner,
    scannerFactory,
    programDB,
    mediaSourceDB,
    mediaSourceId,
    libraryId,
  };
}

describe('CustomShowSyncService', () => {
  describe('syncShow', () => {
    it('scans missing programs via the scanner and persists them to the DB and search index', async () => {
      const {
        service,
        customShowDB,
        mediaSourceApiFactory,
        mockScanner,
        scannerFactory,
        programDB,
        mediaSourceId,
        libraryId,
      } = makeMocks();

      const customShowId = faker.string.uuid();
      const playlistId = faker.string.alphanumeric(8);

      // Two movies that do NOT exist in Tunarr yet
      const movie1 = makeMovie(mediaSourceId, libraryId);
      const movie2 = makeMovie(mediaSourceId, libraryId);

      vi.mocked(customShowDB.getShow).mockResolvedValue({
        uuid: customShowId,
        name: 'Test Show',
        syncMediaSourceId: mediaSourceId,
        syncMediaSourceType: 'plex',
        syncExternalPlaylistId: playlistId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastSyncedAt: null,
        content: [],
      });

      const plexClient = {
        getItemChildren: vi.fn().mockResolvedValue(Result.success([])),
      };
      vi.mocked(mediaSourceApiFactory.getPlexApiClientById).mockResolvedValue(
        plexClient as never,
      );

      // Bypass the real playlist fetch by spying on the private method
      const fetchSpy = vi
        .spyOn(service as never, 'fetchPlaylistPrograms' as never)
        .mockResolvedValue([movie1, movie2] as never);

      // After scanning, the programs should be looked up in the DB
      // Simulate that they now exist (scanner persisted them)
      const dbUuid1 = faker.string.uuid();
      const dbUuid2 = faker.string.uuid();
      vi.mocked(programDB.lookupByExternalIds).mockResolvedValue([
        {
          uuid: dbUuid1,
          sourceType: 'plex',
          externalSourceId: mediaSourceId,
          mediaSourceId: mediaSourceId,
          externalKey: movie1.externalId,
          externalIds: [],
        },
        {
          uuid: dbUuid2,
          sourceType: 'plex',
          externalSourceId: mediaSourceId,
          mediaSourceId: mediaSourceId,
          externalKey: movie2.externalId,
          externalIds: [],
        },
      ] as never);

      await service.syncShow(customShowId);

      // 1. Scanner was created for the correct source/library type
      expect(scannerFactory).toHaveBeenCalledWith('plex', 'movies');

      // 2. scanSingle was called once per movie with the correct library + externalId
      expect(mockScanner.scanSingle).toHaveBeenCalledTimes(2);
      expect(mockScanner.scanSingle).toHaveBeenCalledWith(
        expect.objectContaining({
          library: expect.objectContaining({ uuid: libraryId }),
          externalId: movie1.externalId,
        }),
      );
      expect(mockScanner.scanSingle).toHaveBeenCalledWith(
        expect.objectContaining({
          library: expect.objectContaining({ uuid: libraryId }),
          externalId: movie2.externalId,
        }),
      );

      // 3. lookupByExternalIds was called to resolve DB UUIDs
      expect(programDB.lookupByExternalIds).toHaveBeenCalledTimes(1);

      // 4. Custom show content was upserted with the DB UUIDs (not the original ones)
      expect(customShowDB.upsertCustomShowContent).toHaveBeenCalledWith(
        customShowId,
        expect.arrayContaining([
          expect.objectContaining({
            id: dbUuid1,
            type: 'content',
          } satisfies Partial<CondensedContentProgram>),
          expect.objectContaining({
            id: dbUuid2,
            type: 'content',
          } satisfies Partial<CondensedContentProgram>),
        ]),
      );

      fetchSpy.mockRestore();
    });

    it('groups episodes by show and scans once per show', async () => {
      const {
        service,
        customShowDB,
        mediaSourceApiFactory,
        mockScanner,
        scannerFactory,
        programDB,
        mediaSourceId,
        libraryId,
      } = makeMocks();

      const customShowId = faker.string.uuid();
      const showExternalId = faker.string.alphanumeric(8);

      const makeEpisode = (
        seasonNum: number,
        epNum: number,
      ): TerminalProgram => ({
        uuid: faker.string.uuid(),
        sourceType: 'plex',
        type: 'episode',
        title: `Episode ${epNum}`,
        originalTitle: null,
        sortTitle: `Episode ${epNum}`,
        year: 2024,
        releaseDate: null,
        releaseDateString: null,
        summary: null,
        plot: null,
        tagline: null,
        identifiers: [],
        tags: [],
        createdAt: null,
        artwork: [],
        state: 'ok',
        canonicalId: faker.string.uuid(),
        externalId: faker.string.alphanumeric(10),
        mediaSourceId,
        libraryId,
        duration: faker.number.int({ min: 1_200_000, max: 3_600_000 }),
        seasonNumber: seasonNum,
        episodeNumber: epNum,
        show: {
          uuid: faker.string.uuid(),
          sourceType: 'plex',
          type: 'show',
          title: 'Test Show',
          sortTitle: 'Test Show',
          originalTitle: null,
          year: 2024,
          identifiers: [],
          tags: [],
          artwork: [],
          externalId: showExternalId,
        },
      });

      const ep1 = makeEpisode(1, 1);
      const ep2 = makeEpisode(1, 2);
      const ep3 = makeEpisode(2, 1);

      vi.mocked(customShowDB.getShow).mockResolvedValue({
        uuid: customShowId,
        name: 'Episode Show',
        syncMediaSourceId: mediaSourceId,
        syncMediaSourceType: 'plex',
        syncExternalPlaylistId: 'playlist-1',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastSyncedAt: null,
        content: [],
      });

      const fetchSpy = vi
        .spyOn(service as never, 'fetchPlaylistPrograms' as never)
        .mockResolvedValue([ep1, ep2, ep3] as never);

      // All episodes resolve to DB records
      vi.mocked(programDB.lookupByExternalIds).mockResolvedValue(
        [ep1, ep2, ep3].map((ep) => ({
          uuid: ep.uuid,
          sourceType: 'plex',
          externalSourceId: mediaSourceId,
          mediaSourceId: mediaSourceId,
          externalKey: ep.externalId,
          externalIds: [],
        })) as never,
      );

      await service.syncShow(customShowId);

      // Scanner factory should have been called for shows (not movies)
      expect(scannerFactory).toHaveBeenCalledWith('plex', 'shows');

      // All 3 episodes share the same show, so scanSingle should be called once
      expect(mockScanner.scanSingle).toHaveBeenCalledTimes(1);
      expect(mockScanner.scanSingle).toHaveBeenCalledWith(
        expect.objectContaining({
          externalId: showExternalId,
        }),
      );

      // All 3 episodes should appear in upserted content
      expect(customShowDB.upsertCustomShowContent).toHaveBeenCalledWith(
        customShowId,
        expect.arrayContaining([
          expect.objectContaining({ id: ep1.uuid, type: 'content' }),
          expect.objectContaining({ id: ep2.uuid, type: 'content' }),
          expect.objectContaining({ id: ep3.uuid, type: 'content' }),
        ]),
      );

      fetchSpy.mockRestore();
    });

    it('clears the show and logs a warning when playlist returns 0 items', async () => {
      const { service, customShowDB, mediaSourceApiFactory, mockScanner } =
        makeMocks();

      const customShowId = faker.string.uuid();

      vi.mocked(customShowDB.getShow).mockResolvedValue({
        uuid: customShowId,
        name: 'Empty Show',
        syncMediaSourceId: faker.string.uuid(),
        syncMediaSourceType: 'plex',
        syncExternalPlaylistId: 'playlist-empty',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastSyncedAt: null,
        content: [],
      });

      const fetchSpy = vi
        .spyOn(service as never, 'fetchPlaylistPrograms' as never)
        .mockResolvedValue([] as never);

      await service.syncShow(customShowId);

      // No scanning should occur
      expect(mockScanner.scanSingle).not.toHaveBeenCalled();

      expect(customShowDB.upsertCustomShowContent).toHaveBeenCalledWith(
        customShowId,
        [],
      );

      // Warning logged about 0 items
      expect(fakeLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('0 items'),
        expect.anything(),
        expect.anything(),
      );

      fetchSpy.mockRestore();
    });

    it('continues scanning remaining programs when one scanSingle fails', async () => {
      const {
        service,
        customShowDB,
        mockScanner,
        programDB,
        mediaSourceId,
        libraryId,
      } = makeMocks();

      const customShowId = faker.string.uuid();
      const movie1 = makeMovie(mediaSourceId, libraryId);
      const movie2 = makeMovie(mediaSourceId, libraryId);

      vi.mocked(customShowDB.getShow).mockResolvedValue({
        uuid: customShowId,
        name: 'Partial Fail',
        syncMediaSourceId: mediaSourceId,
        syncMediaSourceType: 'plex',
        syncExternalPlaylistId: 'playlist-x',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastSyncedAt: null,
        content: [],
      });

      vi.spyOn(
        service as never,
        'fetchPlaylistPrograms' as never,
      ).mockResolvedValue([movie1, movie2] as never);

      // First call fails, second succeeds
      mockScanner.scanSingle
        .mockResolvedValueOnce(Result.failure('scan error'))
        .mockResolvedValueOnce(Result.success(undefined));

      const dbUuid2 = faker.string.uuid();
      vi.mocked(programDB.lookupByExternalIds).mockResolvedValue([
        {
          uuid: dbUuid2,
          sourceType: 'plex',
          externalSourceId: mediaSourceId,
          mediaSourceId: mediaSourceId,
          externalKey: movie2.externalId,
          externalIds: [],
        },
      ] as never);

      await service.syncShow(customShowId);

      // Both programs should have been attempted
      expect(mockScanner.scanSingle).toHaveBeenCalledTimes(2);

      // Content is still upserted — movie2 got a DB UUID, movie1 keeps its original
      expect(customShowDB.upsertCustomShowContent).toHaveBeenCalledTimes(1);
    });
  });

  describe('playlist ordering', () => {
    it('preserves original playlist order even when expandAncestors returns items in a different order', async () => {
      const {
        service,
        customShowDB,
        mediaSourceApiFactory,
        programDB,
        mediaSourceId,
        libraryId,
      } = makeMocks();

      const customShowId = faker.string.uuid();
      const playlistId = faker.string.alphanumeric(8);

      // Three movies in a specific playlist order
      const movie1 = makeMovie(mediaSourceId, libraryId);
      const movie2 = makeMovie(mediaSourceId, libraryId);
      const movie3 = makeMovie(mediaSourceId, libraryId);

      vi.mocked(customShowDB.getShow).mockResolvedValue({
        uuid: customShowId,
        name: 'Ordered Show',
        syncMediaSourceId: mediaSourceId,
        syncMediaSourceType: 'plex',
        syncExternalPlaylistId: playlistId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastSyncedAt: null,
        content: [],
      });

      // The Plex client returns items in the playlist's native order: 1, 2, 3
      const plexClient = {
        getItemChildren: vi
          .fn()
          .mockResolvedValue(Result.success([movie1, movie2, movie3])),
      };
      vi.mocked(mediaSourceApiFactory.getPlexApiClientById).mockResolvedValue(
        plexClient as never,
      );

      // expandAncestors returns items in a SHUFFLED order: 3, 1, 2
      mockExpandAncestors.mockResolvedValue([movie3, movie1, movie2]);

      // All programs resolve to DB records
      const dbUuid1 = faker.string.uuid();
      const dbUuid2 = faker.string.uuid();
      const dbUuid3 = faker.string.uuid();
      vi.mocked(programDB.lookupByExternalIds).mockResolvedValue([
        {
          uuid: dbUuid1,
          sourceType: 'plex',
          mediaSourceId,
          externalKey: movie1.externalId,
          externalIds: [],
        },
        {
          uuid: dbUuid2,
          sourceType: 'plex',
          mediaSourceId,
          externalKey: movie2.externalId,
          externalIds: [],
        },
        {
          uuid: dbUuid3,
          sourceType: 'plex',
          mediaSourceId,
          externalKey: movie3.externalId,
          externalIds: [],
        },
      ] as never);

      await service.syncShow(customShowId);

      // The upserted content MUST preserve the original playlist order: 1, 2, 3
      // (not the shuffled expandAncestors order: 3, 1, 2)
      expect(customShowDB.upsertCustomShowContent).toHaveBeenCalledWith(
        customShowId,
        [
          expect.objectContaining({ id: dbUuid1, type: 'content' }),
          expect.objectContaining({ id: dbUuid2, type: 'content' }),
          expect.objectContaining({ id: dbUuid3, type: 'content' }),
        ],
      );
    });

    it('reflects new playlist order when the underlying Plex playlist is reordered', async () => {
      const {
        service,
        customShowDB,
        mediaSourceApiFactory,
        programDB,
        mediaSourceId,
        libraryId,
      } = makeMocks();

      const customShowId = faker.string.uuid();
      const playlistId = faker.string.alphanumeric(8);

      const movie1 = makeMovie(mediaSourceId, libraryId);
      const movie2 = makeMovie(mediaSourceId, libraryId);
      const movie3 = makeMovie(mediaSourceId, libraryId);

      const dbUuid1 = faker.string.uuid();
      const dbUuid2 = faker.string.uuid();
      const dbUuid3 = faker.string.uuid();

      vi.mocked(customShowDB.getShow).mockResolvedValue({
        uuid: customShowId,
        name: 'Reorder Show',
        syncMediaSourceId: mediaSourceId,
        syncMediaSourceType: 'plex',
        syncExternalPlaylistId: playlistId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastSyncedAt: null,
        content: [],
      });

      vi.mocked(programDB.lookupByExternalIds).mockResolvedValue([
        {
          uuid: dbUuid1,
          sourceType: 'plex',
          mediaSourceId,
          externalKey: movie1.externalId,
          externalIds: [],
        },
        {
          uuid: dbUuid2,
          sourceType: 'plex',
          mediaSourceId,
          externalKey: movie2.externalId,
          externalIds: [],
        },
        {
          uuid: dbUuid3,
          sourceType: 'plex',
          mediaSourceId,
          externalKey: movie3.externalId,
          externalIds: [],
        },
      ] as never);

      const plexClient = {
        getItemChildren: vi.fn(),
      };
      vi.mocked(mediaSourceApiFactory.getPlexApiClientById).mockResolvedValue(
        plexClient as never,
      );

      // First sync: playlist order is 1, 2, 3
      plexClient.getItemChildren.mockResolvedValue(
        Result.success([movie1, movie2, movie3]),
      );
      // expandAncestors returns in same order (no shuffle this time)
      mockExpandAncestors.mockResolvedValue([movie1, movie2, movie3]);

      await service.syncShow(customShowId);

      expect(customShowDB.upsertCustomShowContent).toHaveBeenLastCalledWith(
        customShowId,
        [
          expect.objectContaining({ id: dbUuid1, type: 'content' }),
          expect.objectContaining({ id: dbUuid2, type: 'content' }),
          expect.objectContaining({ id: dbUuid3, type: 'content' }),
        ],
      );

      // Second sync: user reordered the Plex playlist to 3, 1, 2
      plexClient.getItemChildren.mockResolvedValue(
        Result.success([movie3, movie1, movie2]),
      );
      mockExpandAncestors.mockResolvedValue([movie3, movie1, movie2]);

      await service.syncShow(customShowId);

      // The custom show content must now reflect the new order: 3, 1, 2
      expect(customShowDB.upsertCustomShowContent).toHaveBeenLastCalledWith(
        customShowId,
        [
          expect.objectContaining({ id: dbUuid3, type: 'content' }),
          expect.objectContaining({ id: dbUuid1, type: 'content' }),
          expect.objectContaining({ id: dbUuid2, type: 'content' }),
        ],
      );
    });
  });

  describe.each(['jellyfin', 'emby'] as const)('%s playlists', (sourceType) => {
    const libraries = [
      { uuid: 'movies-uuid', externalKey: 'movies-key' },
      { uuid: 'shows-uuid', externalKey: 'shows-key' },
      { uuid: 'music-uuid', externalKey: 'music-key' },
    ];

    function setup(
      items: TerminalProgram[],
      ancestors: Record<string, string>,
    ) {
      const mocks = makeMocks();
      const { customShowDB, mediaSourceDB, programDB, mediaSourceId } = mocks;

      vi.mocked(customShowDB.getShow).mockResolvedValue({
        uuid: 'custom-show',
        name: 'Synced',
        syncMediaSourceId: mediaSourceId,
        syncMediaSourceType: sourceType,
        syncExternalPlaylistId: 'playlist-1',
        content: [],
      } as never);
      vi.mocked(mediaSourceDB.getById).mockResolvedValue({
        uuid: mediaSourceId,
        type: sourceType,
        libraries,
      } as never);

      for (const item of items) {
        item.mediaSourceId = mediaSourceId;
      }

      const client = {
        getPlaylistItems: vi.fn().mockResolvedValue(Result.success(items)),
        getItemAncestors: vi.fn((id: string) =>
          Promise.resolve(Result.success([{ Id: ancestors[id] ?? 'unknown' }])),
        ),
      };
      Object.assign(mocks.mediaSourceApiFactory, {
        [sourceType === 'jellyfin'
          ? 'getJellyfinApiClientForMediaSource'
          : 'getEmbyApiClientForMediaSource']: vi
          .fn()
          .mockResolvedValue(client),
      });

      vi.mocked(programDB.lookupByExternalIds).mockImplementation(((
        ids: Set<readonly [string, string, string]>,
      ) =>
        Promise.resolve(
          [...ids].map(([type, sourceId, externalKey]) => ({
            uuid: `db-${externalKey}`,
            sourceType: type,
            mediaSourceId: sourceId,
            externalKey,
          })),
        )) as never);

      return { ...mocks, client };
    }

    function item(fields: Record<string, unknown>) {
      return {
        uuid: faker.string.uuid(),
        sourceType,
        libraryId: '',
        duration: 1_000,
        ...fields,
      } as unknown as TerminalProgram;
    }

    it('keeps playlist order and scans once per show and artist', async () => {
      const show = { externalId: 'show1' };
      const track = {
        type: 'track',
        artist: { externalId: 'artist1' },
        album: { externalId: 'album1' },
      };
      const { service, customShowDB, mockScanner, scannerFactory } = setup(
        [
          item({ type: 'episode', externalId: 'e2', show }),
          item({ ...track, externalId: 't1' }),
          item({ type: 'movie', externalId: 'm1' }),
          item({ type: 'episode', externalId: 'e1', show }),
          item({ ...track, externalId: 't2' }),
          item({ type: 'movie', externalId: 'm1' }),
        ],
        { show1: 'shows-key', album1: 'music-key', m1: 'movies-key' },
      );

      await service.syncShow('custom-show');

      const scanned = mockScanner.scanSingle.mock.calls.map(([req]) => [
        (req as { library: { uuid: string } }).library.uuid,
        (req as { externalId: string }).externalId,
      ]);
      expect(scanned.filter(([library]) => library !== 'movies-uuid')).toEqual([
        ['shows-uuid', 'show1'],
        ['music-uuid', 'artist1'],
      ]);
      expect(scanned).toContainEqual(['movies-uuid', 'm1']);
      expect(scannerFactory).toHaveBeenCalledWith(sourceType, 'tracks');

      const [, content] =
        vi.mocked(customShowDB.upsertCustomShowContent).mock.calls[0] ?? [];
      expect(content?.map(({ id }) => id)).toEqual([
        'db-e2',
        'db-t1',
        'db-m1',
        'db-e1',
        'db-t2',
        'db-m1',
      ]);
    });

    it('does not scan items from a library Tunarr does not know', async () => {
      const { service, mockScanner } = setup(
        [
          item({ type: 'movie', externalId: 'm1' }),
          item({ type: 'movie', externalId: 'm2' }),
        ],
        { m2: 'movies-key' },
      );

      await service.syncShow('custom-show');

      expect(mockScanner.scanSingle).toHaveBeenCalledTimes(1);
      expect(mockScanner.scanSingle).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'm2' }),
      );
    });

    it('leaves the show alone when the playlist cannot be read', async () => {
      const { service, customShowDB, client } = setup([], {});
      client.getPlaylistItems.mockResolvedValue(
        Result.failure(new Error('server went away')),
      );

      await expect(service.syncShow('custom-show')).rejects.toThrow(
        'server went away',
      );

      expect(customShowDB.upsertCustomShowContent).not.toHaveBeenCalled();
      expect(customShowDB.updateLastSyncedAt).not.toHaveBeenCalled();
    });
  });
});
