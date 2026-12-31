import type { MediaSourceId } from '@tunarr/shared';
import type { Collection, ProgramOrFolder } from '@tunarr/types';
import { v4 } from 'uuid';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalCollectionRepo } from '../../db/ExternalCollectionRepo.ts';
import type { TagRepo } from '../../db/TagRepo.ts';
import type { IProgramDB } from '../../db/interfaces/IProgramDB.ts';
import type { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type { ExternalCollection } from '../../db/schema/ExternalCollection.ts';
import { MediaSourceOrm } from '../../db/schema/MediaSource.ts';
import { MediaSourceLibrary } from '../../db/schema/MediaSourceLibrary.ts';
import type { Tag } from '../../db/schema/Tag.ts';
import type { RemoteSourceType } from '../../db/schema/base.ts';
import type { MediaSourceWithRelations } from '../../db/schema/derivedTypes.ts';
import type { MediaSourceApiFactory } from '../../external/MediaSourceApiFactory.ts';
import { InjectLogger } from '../../util/inject.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import type {
  MeilisearchService,
  ProgramSearchDocument,
  TerminalProgramSearchDocument,
} from '../MeilisearchService.ts';
import { ExternalCollectionScanner } from './ExternalCollectionScanner.ts';

// --- Test double: concrete subclass of the abstract scanner ---

type MockApiClient = Record<string, never>;

class TestCollectionScanner extends ExternalCollectionScanner<MockApiClient> {
  readonly sourceType: RemoteSourceType = 'jellyfin';
  @InjectLogger() declare readonly logger: Logger;

  getApiClient = vi.fn<
    (ms: MediaSourceWithRelations) => Promise<MockApiClient>
  >(() => Promise.resolve({}));
  getAllLibraryCollections =
    vi.fn<
      (client: MockApiClient, libraryId: string) => AsyncIterable<Collection>
    >();
  getCollectionItems =
    vi.fn<
      (
        client: MockApiClient,
        libraryId: string,
        collectionId: string,
      ) => AsyncIterable<ProgramOrFolder>
    >();
}

// --- Factory helpers for test data ---

function makeMediaSourceId(): MediaSourceId {
  return v4() as MediaSourceId;
}

function makeMediaSource(
  libraries: MediaSourceLibrary[] = [],
  overrides: Partial<MediaSourceOrm> = {},
): MediaSourceWithRelations {
  return {
    uuid: makeMediaSourceId(),
    type: 'jellyfin',
    name: 'Test Jellyfin' as never,
    uri: 'http://localhost:8096',
    accessToken: 'token',
    index: 0,
    createdAt: null,
    updatedAt: null,
    clientIdentifier: null,
    sendChannelUpdates: false,
    sendGuideUpdates: false,
    username: null,
    userId: null,
    mediaType: null,
    libraries,
    paths: [],
    replacePaths: [],
    ...overrides,
  };
}

function makeLibrary(
  mediaSourceId: MediaSourceId,
  overrides: Partial<MediaSourceLibrary> = {},
): MediaSourceLibrary {
  return {
    uuid: v4(),
    name: 'Movies',
    mediaType: 'movies',
    mediaSourceId,
    externalKey: 'lib-ext-1',
    enabled: true,
    lastScannedAt: null,
    ...overrides,
  };
}

function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    type: 'collection',
    externalId: v4(),
    title: 'Test Collection',
    sourceType: 'jellyfin',
    uuid: v4(),
    mediaSourceId: v4(),
    libraryId: v4(),
    childType: undefined,
    ...overrides,
  };
}

function makeExternalCollection(
  overrides: Partial<ExternalCollection> = {},
): ExternalCollection {
  return {
    uuid: v4(),
    externalKey: v4(),
    libraryId: v4(),
    mediaSourceId: v4() as MediaSourceId,
    sourceType: 'jellyfin',
    title: 'Test Collection',
    ...overrides,
  };
}

function makeTag(tagName: string): Tag {
  return { uuid: v4(), tag: tagName };
}

function makeMovieItem(externalId = v4()): ProgramOrFolder {
  return { type: 'movie', externalId } as ProgramOrFolder;
}

function makeShowItem(externalId = v4()): ProgramOrFolder {
  return { type: 'show', externalId } as ProgramOrFolder;
}

/** Yields all items from an array as an async iterable */
async function* asyncOf<T>(...items: T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

/**
 * Backs the collection repo mocks with an in-memory table, so scans of
 * several libraries see each other's writes.
 */
function useCollectionTable(
  repo: ExternalCollectionRepo,
  initialRows: ExternalCollection[] = [],
) {
  const rows = new Map(initialRows.map((row) => [row.uuid, { ...row }]));
  vi.mocked(repo.getByMediaSourceId).mockImplementation((mediaSourceId) =>
    Promise.resolve(
      [...rows.values()].filter((row) => row.mediaSourceId === mediaSourceId),
    ),
  );
  vi.mocked(repo.getById).mockImplementation((id) => {
    const row = rows.get(id);
    return Promise.resolve(
      row ? ({ ...row, groupings: [], programs: [] } as never) : undefined,
    );
  });
  vi.mocked(repo.getCollectionByExternalId).mockImplementation(
    (mediaSourceId, externalKey) =>
      Promise.resolve(
        [...rows.values()].find(
          (row) =>
            row.mediaSourceId === mediaSourceId &&
            row.externalKey === externalKey,
        ),
      ),
  );
  vi.mocked(repo.insertCollection).mockImplementation((row) => {
    const duplicate = [...rows.values()].some(
      (existing) =>
        existing.mediaSourceId === row.mediaSourceId &&
        existing.externalKey === row.externalKey,
    );
    if (duplicate) {
      throw new Error(
        'UNIQUE constraint failed: external_collections.media_source_id, external_collections.external_key',
      );
    }
    rows.set(row.uuid, { ...row });
    return Promise.resolve(undefined as never);
  });
  vi.mocked(repo.updateCollectionTitle).mockImplementation((id, title) => {
    const row = rows.get(id);
    if (row) {
      rows.set(id, { ...row, title });
    }
    return Promise.resolve(undefined as never);
  });
  vi.mocked(repo.deleteCollection).mockImplementation((id) => {
    rows.delete(id);
    return Promise.resolve(undefined as never);
  });
  return rows;
}

// --- Mock factory helpers ---

function makeMocks() {
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    trace: vi.fn(),
    child: vi.fn().mockReturnThis(),
  } as unknown as Logger;

  const mediaSourceDB: MediaSourceDB = {
    getById: vi.fn(),
    getLibrary: vi.fn(),
  } as unknown as MediaSourceDB;

  const mediaSourceApiFactory: MediaSourceApiFactory =
    {} as unknown as MediaSourceApiFactory;

  const externalCollectionsRepo: ExternalCollectionRepo = {
    getByMediaSourceId: vi.fn().mockResolvedValue([]),
    insertCollection: vi.fn().mockResolvedValue(undefined),
    updateCollectionTitle: vi.fn().mockResolvedValue(undefined),
    deleteCollection: vi.fn().mockResolvedValue(undefined),
    getById: vi.fn().mockResolvedValue(undefined),
    getCollectionByExternalId: vi.fn().mockResolvedValue(undefined),
    getCollectionProgramGroupings: vi.fn().mockResolvedValue([]),
    getCollectionPrograms: vi.fn().mockResolvedValue([]),
    addPrograms: vi.fn().mockResolvedValue(undefined),
    addProgramGroupings: vi.fn().mockResolvedValue(undefined),
    removePrograms: vi.fn().mockResolvedValue(undefined),
    removeProgramGroupings: vi.fn().mockResolvedValue(undefined),
    getProgramCollectionIdsByTitle: vi.fn().mockResolvedValue(new Map()),
    getGroupingCollectionIdsByTitle: vi.fn().mockResolvedValue(new Map()),
  } as unknown as ExternalCollectionRepo;

  const searchService: MeilisearchService = {
    waitForPendingIndexTasks: vi.fn().mockResolvedValue(undefined),
    getPrograms: vi.fn().mockResolvedValue([]),
    updatePrograms: vi.fn().mockResolvedValue(undefined),
  } as unknown as MeilisearchService;

  const programDB: IProgramDB = {
    lookupByExternalIds: vi.fn().mockResolvedValue([]),
    lookupProgramIdsByExternalIds: vi.fn().mockResolvedValue([]),
    getProgramGroupingsByExternalIds: vi.fn().mockResolvedValue([]),
    lookupProgramGroupingIdsByExternalIds: vi.fn().mockResolvedValue([]),
    getChildren: vi.fn().mockResolvedValue({ results: [], total: 0 }),
    getProgramGroupingDescendants: vi.fn().mockResolvedValue([]),
  } as unknown as IProgramDB;

  const tagRepo: TagRepo = {
    getTagByName: vi.fn().mockResolvedValue(undefined),
    upsertTag: vi.fn(),
    tagPrograms: vi.fn().mockResolvedValue(undefined),
    tagProgramGroupings: vi.fn().mockResolvedValue(undefined),
    untagPrograms: vi.fn().mockResolvedValue(undefined),
    untagProgramGroupings: vi.fn().mockResolvedValue(undefined),
  } as unknown as TagRepo;

  return {
    logger,
    mediaSourceDB,
    mediaSourceApiFactory,
    externalCollectionsRepo,
    searchService,
    programDB,
    tagRepo,
  };
}

// --- Tests ---

describe('ExternalCollectionScanner', () => {
  let mocks: ReturnType<typeof makeMocks>;
  let scanner: TestCollectionScanner;

  beforeEach(() => {
    mocks = makeMocks();
    scanner = new TestCollectionScanner(
      mocks.mediaSourceDB,
      mocks.mediaSourceApiFactory,
      mocks.externalCollectionsRepo,
      mocks.searchService,
      mocks.programDB,
      mocks.tagRepo,
    );
    // Logger is normally injected via @InjectLogger() decorator;
    // assign it manually in tests.
    (scanner as unknown as { logger: Logger }).logger = mocks.logger;
  });

  describe('scan()', () => {
    it('throws when the media source is not found', async () => {
      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(undefined);
      const mediaSourceId = makeMediaSourceId();

      await expect(scanner.scan({ mediaSourceId })).rejects.toThrow(
        `Could not find media source with ID ${mediaSourceId}`,
      );
    });

    it('returns early when there are no enabled libraries', async () => {
      const mediaSource = makeMediaSource([
        makeLibrary(makeMediaSourceId(), { enabled: false }),
      ]);
      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);

      await scanner.scan({ mediaSourceId: mediaSource.uuid });

      expect(scanner.getAllLibraryCollections).not.toHaveBeenCalled();
      expect(
        mocks.externalCollectionsRepo.getByMediaSourceId,
      ).not.toHaveBeenCalled();
    });

    it('scans only enabled libraries when some are disabled', async () => {
      const msId = makeMediaSourceId();
      const enabledLib = makeLibrary(msId, {
        uuid: 'enabled-lib',
        enabled: true,
      });
      const disabledLib = makeLibrary(msId, {
        uuid: 'disabled-lib',
        enabled: false,
      });
      const mediaSource = makeMediaSource([enabledLib, disabledLib], {
        uuid: msId,
      });
      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf());

      await scanner.scan({ mediaSourceId: mediaSource.uuid });

      expect(scanner.getAllLibraryCollections).toHaveBeenCalledOnce();
      expect(scanner.getAllLibraryCollections).toHaveBeenCalledWith(
        expect.anything(),
        enabledLib.externalKey,
      );
    });

    it('inserts a new ExternalCollection and upserts a tag for each discovered collection', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      scanner.getCollectionItems.mockReturnValue(asyncOf());
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.tagRepo.upsertTag).toHaveBeenCalledWith(collection.title);
      expect(
        mocks.externalCollectionsRepo.insertCollection,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          externalKey: collection.externalId,
          libraryId: library.uuid,
          mediaSourceId: msId,
          sourceType: 'jellyfin',
          title: collection.title,
        }),
      );
    });

    it('does not re-insert an ExternalCollection that already exists', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const existingColl = makeExternalCollection({
        externalKey: collection.externalId,
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      vi.mocked(
        mocks.externalCollectionsRepo.getByMediaSourceId,
      ).mockResolvedValue([existingColl]);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      scanner.getCollectionItems.mockReturnValue(asyncOf());
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);

      await scanner.scan({ mediaSourceId: msId });

      expect(
        mocks.externalCollectionsRepo.insertCollection,
      ).not.toHaveBeenCalled();
    });

    it('tags new program items (movies, episodes) added to a collection', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);

      const movieExtId = 'movie-ext-1';
      const programUuid = v4();
      const movieItem = makeMovieItem(movieExtId);

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      scanner.getCollectionItems.mockReturnValue(asyncOf(movieItem));
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
      vi.mocked(
        mocks.programDB.lookupProgramIdsByExternalIds,
      ).mockResolvedValue([
        {
          uuid: programUuid,
          type: 'movie',
          externalIds: [
            {
              sourceType: 'jellyfin',
              externalKey: movieExtId,
              externalSourceId: msId,
            },
          ],
        } as never,
      ]);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.tagRepo.tagPrograms).toHaveBeenCalledWith(tag.uuid, [
        programUuid,
      ]);
      expect(mocks.programDB.lookupByExternalIds).not.toHaveBeenCalled();
      expect(mocks.externalCollectionsRepo.addPrograms).toHaveBeenCalledWith(
        expect.any(String),
        [programUuid],
      );
    });

    it('tags new grouping items (shows, artists) added to a collection', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);

      const showExtId = 'show-ext-1';
      const groupingUuid = v4();
      const showItem = makeShowItem(showExtId);

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      scanner.getCollectionItems.mockReturnValue(asyncOf(showItem));
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
      vi.mocked(
        mocks.programDB.lookupProgramGroupingIdsByExternalIds,
      ).mockResolvedValue([
        {
          uuid: groupingUuid,
          type: 'show',
          externalIds: [
            {
              sourceType: 'jellyfin',
              externalKey: showExtId,
              externalSourceId: msId,
            },
          ],
        } as never,
      ]);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.tagRepo.tagProgramGroupings).toHaveBeenCalledWith(tag.uuid, [
        groupingUuid,
      ]);
      expect(
        mocks.programDB.getProgramGroupingsByExternalIds,
      ).not.toHaveBeenCalled();
      expect(
        mocks.externalCollectionsRepo.addProgramGroupings,
      ).toHaveBeenCalledWith(expect.any(String), [groupingUuid]);
    });

    it('handles mixed-type collections (programs + groupings) from Jellyfin/Emby', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);

      const movieExtId = 'movie-ext-1';
      const showExtId = 'show-ext-1';
      const programUuid = v4();
      const groupingUuid = v4();

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      // Collection contains both a movie (program) and a show (grouping)
      scanner.getCollectionItems.mockReturnValue(
        asyncOf(makeMovieItem(movieExtId), makeShowItem(showExtId)),
      );
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
      vi.mocked(
        mocks.programDB.lookupProgramIdsByExternalIds,
      ).mockResolvedValue([
        {
          uuid: programUuid,
          type: 'movie',
          externalIds: [
            {
              sourceType: 'jellyfin',
              externalKey: movieExtId,
              externalSourceId: msId,
            },
          ],
        } as never,
      ]);
      vi.mocked(
        mocks.programDB.lookupProgramGroupingIdsByExternalIds,
      ).mockResolvedValue([
        {
          uuid: groupingUuid,
          type: 'show',
          externalIds: [
            {
              sourceType: 'jellyfin',
              externalKey: showExtId,
              externalSourceId: msId,
            },
          ],
        } as never,
      ]);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.tagRepo.tagPrograms).toHaveBeenCalledWith(tag.uuid, [
        programUuid,
      ]);
      expect(mocks.externalCollectionsRepo.addPrograms).toHaveBeenCalledWith(
        expect.any(String),
        [programUuid],
      );
      expect(mocks.tagRepo.tagProgramGroupings).toHaveBeenCalledWith(tag.uuid, [
        groupingUuid,
      ]);
      expect(
        mocks.programDB.getProgramGroupingsByExternalIds,
      ).not.toHaveBeenCalled();
      expect(
        mocks.externalCollectionsRepo.addProgramGroupings,
      ).toHaveBeenCalledWith(expect.any(String), [groupingUuid]);
    });

    it('untags programs removed from an existing collection', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);
      const existingColl = makeExternalCollection({
        externalKey: collection.externalId,
        libraryId: library.uuid,
        mediaSourceId: msId,
      });

      const removedProgramUuid = v4();
      const removedProgramExtKey = 'removed-movie-ext';

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      vi.mocked(
        mocks.externalCollectionsRepo.getByMediaSourceId,
      ).mockResolvedValue([existingColl]);
      // Previously this program was in the collection
      vi.mocked(
        mocks.externalCollectionsRepo.getCollectionPrograms,
      ).mockResolvedValue([
        {
          uuid: removedProgramUuid,
          type: 'movie',
          externalKey: removedProgramExtKey,
          externalIds: [
            { sourceType: 'jellyfin', externalKey: removedProgramExtKey },
          ],
        } as never,
      ]);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      // Collection is now empty — program was removed
      scanner.getCollectionItems.mockReturnValue(asyncOf());
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.tagRepo.untagPrograms).toHaveBeenCalledWith(tag.uuid, [
        removedProgramUuid,
      ]);
      expect(mocks.externalCollectionsRepo.removePrograms).toHaveBeenCalledWith(
        existingColl.uuid,
        [removedProgramUuid],
      );
    });

    it('untags groupings removed from an existing collection', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);
      const existingColl = makeExternalCollection({
        externalKey: collection.externalId,
        libraryId: library.uuid,
        mediaSourceId: msId,
      });

      const removedGroupingUuid = v4();
      const removedGroupingExtKey = 'removed-show-ext';

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      vi.mocked(
        mocks.externalCollectionsRepo.getByMediaSourceId,
      ).mockResolvedValue([existingColl]);
      vi.mocked(
        mocks.externalCollectionsRepo.getCollectionProgramGroupings,
      ).mockResolvedValue([
        {
          uuid: removedGroupingUuid,
          type: 'show',
          externalKey: removedGroupingExtKey,
          externalIds: [
            { sourceType: 'jellyfin', externalKey: removedGroupingExtKey },
          ],
        } as never,
      ]);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      scanner.getCollectionItems.mockReturnValue(asyncOf());
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.tagRepo.untagProgramGroupings).toHaveBeenCalledWith(
        tag.uuid,
        [removedGroupingUuid],
      );
      expect(
        mocks.externalCollectionsRepo.removeProgramGroupings,
      ).toHaveBeenCalledWith(existingColl.uuid, [removedGroupingUuid]);
    });

    it('deletes and untags items from collections that no longer exist in the source', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });

      const missingCollectionExtId = 'missing-coll-ext';
      const missingCollUuid = v4();
      const missingColl = makeExternalCollection({
        uuid: missingCollUuid,
        externalKey: missingCollectionExtId,
        libraryId: library.uuid,
        mediaSourceId: msId,
        title: 'Gone Collection',
      });
      const taggedProgramUuid = v4();
      const taggedGroupingUuid = v4();
      const descendantSeasonUuid = v4();
      const descendantEpisodeUuid = v4();
      const tag = makeTag(missingColl.title);

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      vi.mocked(
        mocks.externalCollectionsRepo.getByMediaSourceId,
      ).mockResolvedValue([missingColl]);
      vi.mocked(mocks.tagRepo.getTagByName).mockResolvedValue(tag);
      // API returns no collections now
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf());
      // getById for the missing collection returns it with its programs and groupings
      vi.mocked(mocks.externalCollectionsRepo.getById).mockResolvedValue({
        ...missingColl,
        programs: [{ program: { uuid: taggedProgramUuid, type: 'movie' } }],
        groupings: [{ grouping: { uuid: taggedGroupingUuid, type: 'show' } }],
      } as never);
      vi.mocked(mocks.programDB.getChildren).mockResolvedValue({
        results: [{ uuid: descendantSeasonUuid, type: 'season' } as never],
        total: 1,
      });
      vi.mocked(
        mocks.programDB.getProgramGroupingDescendants,
      ).mockResolvedValue([
        { uuid: descendantEpisodeUuid, type: 'episode' } as never,
      ]);
      vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
        {
          id: taggedProgramUuid,
          tags: [missingColl.title, 'KeepTag'],
          type: 'movie',
        } as TerminalProgramSearchDocument,
        {
          id: taggedGroupingUuid,
          tags: [missingColl.title],
          type: 'show',
        } as ProgramSearchDocument,
        {
          id: descendantSeasonUuid,
          tags: [],
          parent: { id: taggedGroupingUuid, tags: [missingColl.title] },
          type: 'season',
        } as ProgramSearchDocument,
        {
          id: descendantEpisodeUuid,
          tags: [],
          grandparent: { id: taggedGroupingUuid, tags: [missingColl.title] },
          type: 'episode',
        } as TerminalProgramSearchDocument,
      ]);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.tagRepo.untagPrograms).toHaveBeenCalledWith(tag.uuid, [
        taggedProgramUuid,
      ]);
      expect(mocks.tagRepo.untagProgramGroupings).toHaveBeenCalledWith(
        tag.uuid,
        [taggedGroupingUuid],
      );
      expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: taggedProgramUuid,
            tags: ['KeepTag'],
          }),
          expect.objectContaining({
            id: taggedGroupingUuid,
            tags: [],
          }),
          expect.objectContaining({
            id: descendantSeasonUuid,
            parent: expect.objectContaining({ tags: [] }),
          }),
          expect.objectContaining({
            id: descendantEpisodeUuid,
            grandparent: expect.objectContaining({ tags: [] }),
          }),
        ]),
      );
      expect(
        mocks.externalCollectionsRepo.deleteCollection,
      ).toHaveBeenCalledWith(missingCollUuid);
    });

    it('catches errors from individual library scans and continues to the next library', async () => {
      const msId = makeMediaSourceId();
      const failingLib = makeLibrary(msId, {
        uuid: 'failing-lib',
        externalKey: 'fail',
      });
      const successLib = makeLibrary(msId, {
        uuid: 'success-lib',
        externalKey: 'success',
      });
      const mediaSource = makeMediaSource([failingLib, successLib], {
        uuid: msId,
      });

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);

      // First library throws; second returns nothing
      scanner.getAllLibraryCollections.mockImplementation((_, libraryKey) => {
        if (libraryKey === 'fail') {
          return (async function* () {
            throw new Error('Scan failed');
            // eslint-disable-next-line no-unreachable
            yield makeCollection();
          })();
        }
        return asyncOf();
      });

      // Should not throw — error is caught per-library
      await expect(
        scanner.scan({ mediaSourceId: msId }),
      ).resolves.not.toThrow();
      expect(mocks.logger.warn).toHaveBeenCalled();
    });

    it('sends search index updates for newly tagged programs', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({
        libraryId: library.uuid,
        mediaSourceId: msId,
      });
      const tag = makeTag(collection.title);

      const movieExtId = 'movie-ext-1';
      const programUuid = v4();

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(collection));
      scanner.getCollectionItems.mockReturnValue(
        asyncOf(makeMovieItem(movieExtId)),
      );
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
      vi.mocked(
        mocks.programDB.lookupProgramIdsByExternalIds,
      ).mockResolvedValue([
        {
          uuid: programUuid,
          type: 'movie',
          externalIds: [
            {
              sourceType: 'jellyfin',
              externalKey: movieExtId,
              externalSourceId: msId,
            },
          ],
        } as never,
      ]);
      // Return a search doc for the program
      const existingDoc: ProgramSearchDocument = {
        id: programUuid,
        tags: ['ExistingTag'],
        type: 'movie',
        duration: 5400000,
        title: 'A Movie',
      } as TerminalProgramSearchDocument;
      vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
        existingDoc,
      ]);

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: programUuid,
            // New tag is added alongside existing tags
            tags: expect.arrayContaining([collection.title, 'ExistingTag']),
          }),
        ]),
      );
    });

    describe('when a BoxSet comes back through several libraries (#1975)', () => {
      function setup() {
        const msId = makeMediaSourceId();
        const movies = makeLibrary(msId, {
          uuid: 'movies-lib',
          externalKey: 'lib-movies',
        });
        const tv = makeLibrary(msId, { uuid: 'tv-lib', externalKey: 'lib-tv' });
        const mediaSource = makeMediaSource([movies, tv], { uuid: msId });
        const boxSet = makeCollection({
          externalId: 'boxset-ext',
          mediaSourceId: msId,
          title: 'Shared BoxSet',
        });
        const makeRow = (overrides: Partial<ExternalCollection> = {}) =>
          makeExternalCollection({
            externalKey: boxSet.externalId,
            libraryId: tv.uuid,
            mediaSourceId: msId,
            title: boxSet.title,
            ...overrides,
          });

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(
          makeTag(boxSet.title),
        );
        scanner.getCollectionItems.mockImplementation(() => asyncOf());

        return { msId, movies, tv, boxSet, makeRow };
      }

      it('creates one collection row on the first scan', async () => {
        const { msId, movies, boxSet } = setup();
        const rows = useCollectionTable(mocks.externalCollectionsRepo);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(boxSet),
        );

        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.logger.warn).not.toHaveBeenCalled();
        expect([...rows.values()]).toEqual([
          expect.objectContaining({
            externalKey: boxSet.externalId,
            libraryId: movies.uuid,
          }),
        ]);
      });

      it('leaves the row alone on later scans', async () => {
        const { msId, boxSet, makeRow } = setup();
        useCollectionTable(mocks.externalCollectionsRepo, [makeRow()]);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(boxSet),
        );

        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.logger.warn).not.toHaveBeenCalled();
        expect(
          mocks.externalCollectionsRepo.insertCollection,
        ).not.toHaveBeenCalled();
        expect(
          mocks.externalCollectionsRepo.updateCollectionTitle,
        ).not.toHaveBeenCalled();
        expect(
          mocks.externalCollectionsRepo.deleteCollection,
        ).not.toHaveBeenCalled();
      });

      it.each(['movies', 'tv'] as const)(
        'keeps the row when the %s library it is attached to stops returning the BoxSet',
        async (owner) => {
          const { msId, movies, tv, boxSet, makeRow } = setup();
          const ownerLib = owner === 'movies' ? movies : tv;
          const otherLib = owner === 'movies' ? tv : movies;
          const row = makeRow({ libraryId: ownerLib.uuid });
          const rows = useCollectionTable(mocks.externalCollectionsRepo, [row]);
          scanner.getAllLibraryCollections.mockImplementation(
            (_, libraryKey) =>
              libraryKey === otherLib.externalKey ? asyncOf(boxSet) : asyncOf(),
          );

          await scanner.scan({ mediaSourceId: msId });

          expect(
            mocks.externalCollectionsRepo.deleteCollection,
          ).not.toHaveBeenCalled();
          expect([...rows.keys()]).toEqual([row.uuid]);
        },
      );

      it('deletes the row when no library returns the BoxSet', async () => {
        const { msId, makeRow } = setup();
        const row = makeRow();
        const rows = useCollectionTable(mocks.externalCollectionsRepo, [row]);
        scanner.getAllLibraryCollections.mockImplementation(() => asyncOf());

        await scanner.scan({ mediaSourceId: msId });

        expect(
          mocks.externalCollectionsRepo.deleteCollection,
        ).toHaveBeenCalledWith(row.uuid);
        expect(rows.size).toBe(0);
      });

      it('deletes nothing when a library scan fails', async () => {
        const { msId, movies, makeRow } = setup();
        useCollectionTable(mocks.externalCollectionsRepo, [makeRow()]);
        scanner.getAllLibraryCollections.mockImplementation((_, libraryKey) => {
          if (libraryKey === movies.externalKey) {
            return (async function* () {
              throw new Error('Scan failed');
              // eslint-disable-next-line no-unreachable
              yield makeCollection();
            })();
          }
          return asyncOf();
        });

        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.logger.warn).toHaveBeenCalled();
        expect(
          mocks.externalCollectionsRepo.deleteCollection,
        ).not.toHaveBeenCalled();
      });

      it('lists the BoxSet items once per full scan', async () => {
        const { msId, boxSet } = setup();
        useCollectionTable(mocks.externalCollectionsRepo);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(boxSet),
        );

        await scanner.scan({ mediaSourceId: msId });

        expect(scanner.getCollectionItems).toHaveBeenCalledOnce();
      });

      it('lists the BoxSet items again when an earlier library fails after returning it', async () => {
        const { msId, movies, boxSet } = setup();
        useCollectionTable(mocks.externalCollectionsRepo);
        scanner.getAllLibraryCollections.mockImplementation((_, libraryKey) => {
          if (libraryKey === movies.externalKey) {
            return (async function* () {
              yield boxSet;
              throw new Error('Scan failed');
            })();
          }
          return asyncOf(boxSet);
        });

        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.logger.warn).toHaveBeenCalled();
        expect(scanner.getCollectionItems).toHaveBeenCalledTimes(2);
      });

      it('refreshes the stored title when the BoxSet is renamed', async () => {
        const { msId, boxSet, makeRow } = setup();
        const row = makeRow({ title: 'Old Title' });
        const rows = useCollectionTable(mocks.externalCollectionsRepo, [row]);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(boxSet),
        );

        await scanner.scan({ mediaSourceId: msId });

        expect(rows.get(row.uuid)?.title).toBe(boxSet.title);
        expect(
          mocks.externalCollectionsRepo.updateCollectionTitle,
        ).toHaveBeenCalledOnce();
      });
    });

    it('processes a collection listed twice by one library only once', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId);
      const mediaSource = makeMediaSource([library], { uuid: msId });
      const collection = makeCollection({ mediaSourceId: msId });

      vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(
        makeTag(collection.title),
      );
      useCollectionTable(mocks.externalCollectionsRepo);
      scanner.getAllLibraryCollections.mockReturnValue(
        asyncOf(collection, collection),
      );
      scanner.getCollectionItems.mockImplementation(() => asyncOf());

      await scanner.scan({ mediaSourceId: msId });

      expect(mocks.logger.warn).not.toHaveBeenCalled();
      expect(
        mocks.externalCollectionsRepo.insertCollection,
      ).toHaveBeenCalledOnce();
      expect(scanner.getCollectionItems).toHaveBeenCalledOnce();
    });

    describe('incremental collection membership (#2649)', () => {
      function useMembershipStore(
        repo: ExternalCollectionRepo,
        programsByUuid: Map<
          string,
          { uuid: string; type: string; externalKey: string }
        >,
        groupingsByUuid: Map<
          string,
          { uuid: string; type: string; externalKey: string }
        >,
      ) {
        const rows = useCollectionTable(repo);
        const programMembers = new Map<string, Set<string>>();
        const groupingMembers = new Map<string, Set<string>>();

        vi.mocked(repo.addPrograms).mockImplementation((collId, ids) => {
          const set = programMembers.get(collId) ?? new Set<string>();
          for (const id of ids) {
            set.add(id);
          }
          programMembers.set(collId, set);
          return Promise.resolve();
        });
        vi.mocked(repo.addProgramGroupings).mockImplementation(
          (collId, ids) => {
            const set = groupingMembers.get(collId) ?? new Set<string>();
            for (const id of ids) {
              set.add(id);
            }
            groupingMembers.set(collId, set);
            return Promise.resolve();
          },
        );
        vi.mocked(repo.removePrograms).mockImplementation((collId, ids) => {
          const set = programMembers.get(collId);
          if (set) {
            for (const id of ids) {
              set.delete(id);
            }
          }
          return Promise.resolve();
        });
        vi.mocked(repo.removeProgramGroupings).mockImplementation(
          (collId, ids) => {
            const set = groupingMembers.get(collId);
            if (set) {
              for (const id of ids) {
                set.delete(id);
              }
            }
            return Promise.resolve();
          },
        );
        vi.mocked(repo.getCollectionPrograms).mockImplementation((collId) => {
          const set = programMembers.get(collId) ?? new Set<string>();
          return Promise.resolve(
            [...set]
              .map((id) => programsByUuid.get(id))
              .filter(Boolean) as never,
          );
        });
        vi.mocked(repo.getCollectionProgramGroupings).mockImplementation(
          (collId) => {
            const set = groupingMembers.get(collId) ?? new Set<string>();
            return Promise.resolve(
              [...set]
                .map((id) => groupingsByUuid.get(id))
                .filter(Boolean) as never,
            );
          },
        );
        vi.mocked(repo.getById).mockImplementation((id) => {
          const row = rows.get(id);
          if (!row) {
            return Promise.resolve(undefined);
          }
          const programs = [...(programMembers.get(id) ?? [])]
            .map((pid) => programsByUuid.get(pid))
            .filter(Boolean)
            .map((program) => ({ program }));
          const groupings = [...(groupingMembers.get(id) ?? [])]
            .map((gid) => groupingsByUuid.get(gid))
            .filter(Boolean)
            .map((grouping) => ({ grouping }));
          return Promise.resolve({ ...row, programs, groupings } as never);
        });
        vi.mocked(repo.deleteCollection).mockImplementation((id) => {
          rows.delete(id);
          programMembers.delete(id);
          groupingMembers.delete(id);
          return Promise.resolve(undefined as never);
        });
        vi.mocked(repo.getProgramCollectionIdsByTitle).mockImplementation(
          (title, ids) => {
            const idSet = new Set(ids);
            const result = new Map<string, Set<string>>();
            for (const row of rows.values()) {
              if (row.title !== title) {
                continue;
              }
              for (const pid of programMembers.get(row.uuid) ?? []) {
                if (!idSet.has(pid)) {
                  continue;
                }
                const set = result.get(pid) ?? new Set<string>();
                set.add(row.uuid);
                result.set(pid, set);
              }
            }
            return Promise.resolve(result);
          },
        );
        vi.mocked(repo.getGroupingCollectionIdsByTitle).mockImplementation(
          (title, ids) => {
            const idSet = new Set(ids);
            const result = new Map<string, Set<string>>();
            for (const row of rows.values()) {
              if (row.title !== title) {
                continue;
              }
              for (const gid of groupingMembers.get(row.uuid) ?? []) {
                if (!idSet.has(gid)) {
                  continue;
                }
                const set = result.get(gid) ?? new Set<string>();
                set.add(row.uuid);
                result.set(gid, set);
              }
            }
            return Promise.resolve(result);
          },
        );

        return { rows, programMembers, groupingMembers };
      }

      it('skips external ID lookups and search updates on a second sync when unchanged', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const collection = makeCollection({
          externalId: 'coll-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Sci-Fi',
        });
        const tag = makeTag(collection.title);

        const movieUuid = v4();
        const movieExtId = 'movie-ext-1';
        const showUuid = v4();
        const showExtId = 'show-ext-1';

        useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [
              movieUuid,
              { uuid: movieUuid, type: 'movie', externalKey: movieExtId },
            ],
          ]),
          new Map([
            [
              showUuid,
              { uuid: showUuid, type: 'show', externalKey: showExtId },
            ],
          ]),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(collection),
        );
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeMovieItem(movieExtId), makeShowItem(showExtId)),
        );
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: movieUuid,
            type: 'movie',
            externalIds: [{ sourceType: 'jellyfin', externalKey: movieExtId }],
          } as never,
        ]);
        vi.mocked(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: showUuid,
            type: 'show',
            externalIds: [{ sourceType: 'jellyfin', externalKey: showExtId }],
          } as never,
        ]);
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: [],
            type: 'movie',
          } as TerminalProgramSearchDocument,
          {
            id: showUuid,
            tags: [],
            type: 'show',
          } as ProgramSearchDocument,
        ]);

        // First sync: resolves members, tags them, records membership, updates search
        await scanner.scan({ mediaSourceId: msId });

        expect(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).toHaveBeenCalledOnce();
        expect(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).toHaveBeenCalledOnce();
        expect(mocks.searchService.updatePrograms).toHaveBeenCalledOnce();

        // Reset call history before second sync
        vi.mocked(mocks.programDB.lookupProgramIdsByExternalIds).mockClear();
        vi.mocked(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).mockClear();
        vi.mocked(mocks.tagRepo.tagPrograms).mockClear();
        vi.mocked(mocks.tagRepo.tagProgramGroupings).mockClear();
        vi.mocked(mocks.searchService.updatePrograms).mockClear();

        // Second sync over the exact same collection
        await scanner.scan({ mediaSourceId: msId });

        expect(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).not.toHaveBeenCalled();
        expect(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).not.toHaveBeenCalled();
        expect(mocks.tagRepo.tagPrograms).not.toHaveBeenCalled();
        expect(mocks.tagRepo.tagProgramGroupings).not.toHaveBeenCalled();
        expect(mocks.searchService.updatePrograms).not.toHaveBeenCalled();
      });

      it('re-applies search tags for existing members when force is true on scan and scanLibrary', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const collection = makeCollection({
          externalId: 'coll-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Marvel Cinematic Universe',
        });
        const tag = makeTag(collection.title);

        const movieUuid = v4();
        const movieExtId = 'movie-ext-1';
        const showUuid = v4();
        const showExtId = 'show-ext-1';
        const episodeUuid = v4();

        useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [
              movieUuid,
              { uuid: movieUuid, type: 'movie', externalKey: movieExtId },
            ],
          ]),
          new Map([
            [
              showUuid,
              { uuid: showUuid, type: 'show', externalKey: showExtId },
            ],
          ]),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.mediaSourceDB.getLibrary).mockResolvedValue({
          ...library,
          mediaSource,
        } as never);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(collection),
        );
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeMovieItem(movieExtId), makeShowItem(showExtId)),
        );
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: movieUuid,
            type: 'movie',
            externalIds: [{ sourceType: 'jellyfin', externalKey: movieExtId }],
          } as never,
        ]);
        vi.mocked(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: showUuid,
            type: 'show',
            externalIds: [{ sourceType: 'jellyfin', externalKey: showExtId }],
          } as never,
        ]);
        vi.mocked(mocks.programDB.getChildren).mockResolvedValue({
          results: [{ uuid: episodeUuid, type: 'episode' } as never],
          total: 1,
        });

        // Initial sync populates external_collection_programs
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: [],
            type: 'movie',
          } as TerminalProgramSearchDocument,
          {
            id: showUuid,
            tags: [],
            type: 'show',
          } as ProgramSearchDocument,
          {
            id: episodeUuid,
            tags: [],
            type: 'episode',
            grandparent: { id: showUuid, tags: [] },
          } as unknown as TerminalProgramSearchDocument,
        ]);
        await scanner.scan({ mediaSourceId: msId });
        vi.mocked(mocks.searchService.updatePrograms).mockClear();

        // Simulate Meilisearch losing tags (e.g. data.ms rebuild) and run forced scanLibrary
        await scanner.scanLibrary({ libraryId: library.uuid, force: true });

        expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({
              id: movieUuid,
              tags: ['Marvel Cinematic Universe'],
            }),
            expect.objectContaining({
              id: showUuid,
              tags: ['Marvel Cinematic Universe'],
            }),
            expect.objectContaining({
              id: episodeUuid,
              grandparent: expect.objectContaining({
                tags: ['Marvel Cinematic Universe'],
              }),
            }),
          ]),
        );

        vi.mocked(mocks.searchService.updatePrograms).mockClear();

        // Also verify forced full scan() re-applies tags
        await scanner.scan({ mediaSourceId: msId, force: true });

        expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({
              id: movieUuid,
              tags: ['Marvel Cinematic Universe'],
            }),
            expect.objectContaining({
              id: showUuid,
              tags: ['Marvel Cinematic Universe'],
            }),
          ]),
        );
      });

      it('removes tag, membership, and search entry when a program or grouping is removed between syncs', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const collection = makeCollection({
          externalId: 'coll-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const tag = makeTag(collection.title);

        const movieUuid = v4();
        const movieExtId = 'movie-ext-1';
        const showUuid = v4();
        const showExtId = 'show-ext-1';

        const { programMembers, groupingMembers } = useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [
              movieUuid,
              { uuid: movieUuid, type: 'movie', externalKey: movieExtId },
            ],
          ]),
          new Map([
            [
              showUuid,
              { uuid: showUuid, type: 'show', externalKey: showExtId },
            ],
          ]),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(collection),
        );
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: movieUuid,
            type: 'movie',
            externalIds: [{ sourceType: 'jellyfin', externalKey: movieExtId }],
          } as never,
        ]);
        vi.mocked(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: showUuid,
            type: 'show',
            externalIds: [{ sourceType: 'jellyfin', externalKey: showExtId }],
          } as never,
        ]);

        // First sync: both items present
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeMovieItem(movieExtId), makeShowItem(showExtId)),
        );
        await scanner.scan({ mediaSourceId: msId });

        // Reset mocks and prepare search docs with the tag already applied
        vi.mocked(mocks.searchService.updatePrograms).mockClear();
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: [collection.title, 'Other'],
            type: 'movie',
          } as TerminalProgramSearchDocument,
          {
            id: showUuid,
            tags: [collection.title],
            type: 'show',
          } as ProgramSearchDocument,
        ]);

        // Second sync: both items removed from collection
        scanner.getCollectionItems.mockImplementation(() => asyncOf());
        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.tagRepo.untagPrograms).toHaveBeenCalledWith(tag.uuid, [
          movieUuid,
        ]);
        expect(mocks.tagRepo.untagProgramGroupings).toHaveBeenCalledWith(
          tag.uuid,
          [showUuid],
        );
        expect(
          mocks.externalCollectionsRepo.removePrograms,
        ).toHaveBeenCalledWith(expect.any(String), [movieUuid]);
        expect(
          mocks.externalCollectionsRepo.removeProgramGroupings,
        ).toHaveBeenCalledWith(expect.any(String), [showUuid]);
        expect([...programMembers.values()].flatMap((s) => [...s])).toEqual([]);
        expect([...groupingMembers.values()].flatMap((s) => [...s])).toEqual(
          [],
        );
        expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({ id: movieUuid, tags: ['Other'] }),
            expect.objectContaining({ id: showUuid, tags: [] }),
          ]),
        );
      });

      it("keeps the show's collection on episodes when only a season leaves the collection", async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const collection = makeCollection({
          externalId: 'coll-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const tag = makeTag(collection.title);

        const showUuid = v4();
        const seasonUuid = v4();
        const episodeUuid = v4();

        useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [
              episodeUuid,
              { uuid: episodeUuid, type: 'episode', externalKey: 'ep-ext' },
            ],
          ]),
          new Map([
            [showUuid, { uuid: showUuid, type: 'show', externalKey: 'sh-ext' }],
            [
              seasonUuid,
              { uuid: seasonUuid, type: 'season', externalKey: 'se-ext' },
            ],
          ]),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(collection),
        );
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: episodeUuid,
            type: 'episode',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 'ep-ext' }],
          } as never,
        ]);
        vi.mocked(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: showUuid,
            type: 'show',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 'sh-ext' }],
          } as never,
          {
            uuid: seasonUuid,
            type: 'season',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 'se-ext' }],
          } as never,
        ]);
        vi.mocked(mocks.programDB.getChildren).mockImplementation(
          (parentId) =>
            Promise.resolve({
              results:
                parentId === showUuid
                  ? [{ uuid: seasonUuid, type: 'season' }]
                  : [{ uuid: episodeUuid, type: 'episode' }],
              total: 1,
            }) as never,
        );
        vi.mocked(
          mocks.programDB.getProgramGroupingDescendants,
        ).mockImplementation(
          (groupingId) =>
            Promise.resolve(
              groupingId === showUuid
                ? [{ uuid: episodeUuid, type: 'episode' }]
                : [],
            ) as never,
        );

        // First sync lists the show, its season and an episode, as a
        // recursive collection listing did.
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(
            makeShowItem('sh-ext'),
            { type: 'season', externalId: 'se-ext' } as ProgramOrFolder,
            { type: 'episode', externalId: 'ep-ext' } as ProgramOrFolder,
          ),
        );
        await scanner.scan({ mediaSourceId: msId });

        vi.mocked(mocks.searchService.updatePrograms).mockClear();
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: seasonUuid,
            tags: [collection.title],
            parent: { id: showUuid, tags: [collection.title] },
            type: 'season',
          } as ProgramSearchDocument,
          {
            id: episodeUuid,
            tags: [collection.title],
            parent: { id: seasonUuid, tags: [collection.title] },
            grandparent: { id: showUuid, tags: [collection.title] },
            type: 'episode',
          } as TerminalProgramSearchDocument,
        ]);

        // Second sync lists only the show.
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeShowItem('sh-ext')),
        );
        await scanner.scan({ mediaSourceId: msId });

        const updates = vi
          .mocked(mocks.searchService.updatePrograms)
          .mock.calls.flatMap(([partials]) => partials);
        const episodeUpdate = updates.find((u) => u.id === episodeUuid);
        expect(episodeUpdate).toMatchObject({
          tags: [],
          parent: { tags: [] },
        });
        expect(episodeUpdate?.grandparent).toBeUndefined();
        const seasonUpdate = updates.find((u) => u.id === seasonUuid);
        expect(seasonUpdate).toMatchObject({ tags: [] });
        expect(seasonUpdate?.parent).toBeUndefined();
      });

      it('keeps membership separate for same-titled collections on different media sources', async () => {
        const ms1Id = makeMediaSourceId();
        const ms2Id = makeMediaSourceId();
        const lib1 = makeLibrary(ms1Id, { externalKey: 'lib-1' });
        const lib2 = makeLibrary(ms2Id, { externalKey: 'lib-2' });
        const ms1 = makeMediaSource([lib1], { uuid: ms1Id });
        const ms2 = makeMediaSource([lib2], { uuid: ms2Id });

        const coll1 = makeCollection({
          externalId: 'coll-ext-1',
          libraryId: lib1.uuid,
          mediaSourceId: ms1Id,
          title: 'Action',
        });
        const coll2 = makeCollection({
          externalId: 'coll-ext-2',
          libraryId: lib2.uuid,
          mediaSourceId: ms2Id,
          title: 'Action',
        });
        const sharedTag = makeTag('Action');

        const movie1Uuid = v4();
        const movie2Uuid = v4();

        const { rows, programMembers } = useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [
              movie1Uuid,
              { uuid: movie1Uuid, type: 'movie', externalKey: 'm1' },
            ],
            [
              movie2Uuid,
              { uuid: movie2Uuid, type: 'movie', externalKey: 'm2' },
            ],
          ]),
          new Map(),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockImplementation((id) =>
          Promise.resolve(id === ms1Id ? ms1 : ms2),
        );
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(sharedTag);
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockImplementation((ids) => {
          const entries = [...ids];
          if (entries.some(([, msId]) => msId === ms1Id)) {
            return Promise.resolve([
              {
                uuid: movie1Uuid,
                type: 'movie',
                externalIds: [{ sourceType: 'jellyfin', externalKey: 'm1' }],
              } as never,
            ]);
          }
          return Promise.resolve([
            {
              uuid: movie2Uuid,
              type: 'movie',
              externalIds: [{ sourceType: 'jellyfin', externalKey: 'm2' }],
            } as never,
          ]);
        });

        // Sync both sources
        scanner.getAllLibraryCollections.mockImplementation((_, libKey) =>
          asyncOf(libKey === 'lib-1' ? coll1 : coll2),
        );
        scanner.getCollectionItems.mockImplementation((_, __, collExtId) =>
          asyncOf(makeMovieItem(collExtId === 'coll-ext-1' ? 'm1' : 'm2')),
        );
        await scanner.scan({ mediaSourceId: ms1Id });
        await scanner.scan({ mediaSourceId: ms2Id });

        const coll1Row = [...rows.values()].find(
          (r) => r.mediaSourceId === ms1Id,
        );
        const coll2Row = [...rows.values()].find(
          (r) => r.mediaSourceId === ms2Id,
        );
        expect(coll1Row).toBeDefined();
        expect(coll2Row).toBeDefined();
        if (!coll1Row || !coll2Row) {
          throw new Error('Expected both collection rows to exist');
        }
        expect([...(programMembers.get(coll1Row.uuid) ?? [])]).toEqual([
          movie1Uuid,
        ]);
        expect([...(programMembers.get(coll2Row.uuid) ?? [])]).toEqual([
          movie2Uuid,
        ]);

        // Remove movie1 from ms1's "Action" collection
        scanner.getCollectionItems.mockImplementation((_, __, collExtId) =>
          collExtId === 'coll-ext-1' ? asyncOf() : asyncOf(makeMovieItem('m2')),
        );
        await scanner.scan({ mediaSourceId: ms1Id });

        expect([...(programMembers.get(coll1Row.uuid) ?? [])]).toEqual([]);
        expect([...(programMembers.get(coll2Row.uuid) ?? [])]).toEqual([
          movie2Uuid,
        ]);
      });

      it('does not commit membership when a later collection in the same library throws, so retry heals search', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const collA = makeCollection({
          externalId: 'coll-a',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Collection A',
        });
        const collB = makeCollection({
          externalId: 'coll-b',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Collection B',
        });

        const movieUuid = v4();
        const { programMembers } = useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [movieUuid, { uuid: movieUuid, type: 'movie', externalKey: 'm1' }],
          ]),
          new Map(),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockImplementation((name) =>
          Promise.resolve(makeTag(name)),
        );
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: movieUuid,
            type: 'movie',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 'm1' }],
          } as never,
        ]);
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: [],
            type: 'movie',
          } as TerminalProgramSearchDocument,
        ]);

        // First scan: collA enumerates fine, collB throws mid-library
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(collA, collB),
        );
        let shouldFailB = true;
        scanner.getCollectionItems.mockImplementation((_, __, collExtId) => {
          if (collExtId === 'coll-b' && shouldFailB) {
            return (async function* () {
              throw new Error('Jellyfin timeout');
              // eslint-disable-next-line no-unreachable
              yield makeMovieItem();
            })();
          }
          if (collExtId === 'coll-a') {
            return asyncOf(makeMovieItem('m1'));
          }
          return asyncOf();
        });

        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.logger.warn).toHaveBeenCalled();
        expect(mocks.searchService.updatePrograms).not.toHaveBeenCalled();
        expect(
          mocks.externalCollectionsRepo.addPrograms,
        ).not.toHaveBeenCalled();
        expect(mocks.tagRepo.tagPrograms).not.toHaveBeenCalled();
        expect([...programMembers.values()].flatMap((s) => [...s])).toEqual([]);

        // Second scan: collB succeeds; collA's item is still new so search updates are sent
        shouldFailB = false;
        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({
              id: movieUuid,
              tags: ['Collection A'],
            }),
          ]),
        );
        expect(
          mocks.externalCollectionsRepo.addPrograms,
        ).toHaveBeenCalledOnce();
        expect(mocks.tagRepo.tagPrograms).toHaveBeenCalledOnce();
      });

      it('does not commit membership or deletions when searchService.updatePrograms throws, so retry heals search', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const coll = makeCollection({
          externalId: 'coll-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Drama',
        });
        const tag = makeTag(coll.title);
        const movieUuid = v4();

        const { rows, programMembers } = useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [movieUuid, { uuid: movieUuid, type: 'movie', externalKey: 'm1' }],
          ]),
          new Map(),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(tag);
        vi.mocked(mocks.tagRepo.getTagByName).mockResolvedValue(tag);
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: movieUuid,
            type: 'movie',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 'm1' }],
          } as never,
        ]);
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: [],
            type: 'movie',
          } as TerminalProgramSearchDocument,
        ]);

        // 1. Add fails in Meilisearch
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(coll),
        );
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeMovieItem('m1')),
        );
        vi.mocked(mocks.searchService.updatePrograms).mockRejectedValueOnce(
          new Error('Meilisearch down'),
        );

        await scanner.scan({ mediaSourceId: msId });

        expect(
          mocks.externalCollectionsRepo.addPrograms,
        ).not.toHaveBeenCalled();
        expect([...programMembers.values()].flatMap((s) => [...s])).toEqual([]);

        // Retry succeeds
        await scanner.scan({ mediaSourceId: msId });
        expect([...programMembers.values()].flatMap((s) => [...s])).toEqual([
          movieUuid,
        ]);

        // 2. Removal fails in Meilisearch
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: [coll.title],
            type: 'movie',
          } as TerminalProgramSearchDocument,
        ]);
        scanner.getCollectionItems.mockImplementation(() => asyncOf());
        vi.mocked(mocks.searchService.updatePrograms).mockRejectedValueOnce(
          new Error('Meilisearch down'),
        );

        await scanner.scan({ mediaSourceId: msId });

        expect(
          mocks.externalCollectionsRepo.removePrograms,
        ).not.toHaveBeenCalled();
        expect([...programMembers.values()].flatMap((s) => [...s])).toEqual([
          movieUuid,
        ]);

        // 3. Collection deletion fails in Meilisearch
        scanner.getAllLibraryCollections.mockImplementation(() => asyncOf());
        vi.mocked(mocks.searchService.updatePrograms).mockRejectedValueOnce(
          new Error('Meilisearch down'),
        );

        await expect(scanner.scan({ mediaSourceId: msId })).rejects.toThrow(
          'Meilisearch down',
        );
        expect(rows.size).toBe(1);
        expect(
          mocks.externalCollectionsRepo.deleteCollection,
        ).not.toHaveBeenCalled();

        // Retry deletion succeeds
        await scanner.scan({ mediaSourceId: msId });
        expect(rows.size).toBe(0);
        expect(mocks.tagRepo.untagPrograms).toHaveBeenCalledWith(tag.uuid, [
          movieUuid,
        ]);
      });

      it('keeps shared tag when an item is removed from one of two same-titled collections but stays in the other', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const fav1 = makeCollection({
          externalId: 'fav-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const fav2 = makeCollection({
          externalId: 'fav-2',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const sharedTag = makeTag('Favorites');

        const movieUuid = v4();
        const showUuid = v4();
        const { rows, programMembers, groupingMembers } = useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [movieUuid, { uuid: movieUuid, type: 'movie', externalKey: 'm1' }],
          ]),
          new Map([
            [showUuid, { uuid: showUuid, type: 'show', externalKey: 's1' }],
          ]),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(sharedTag);
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: movieUuid,
            type: 'movie',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 'm1' }],
          } as never,
        ]);
        vi.mocked(
          mocks.programDB.lookupProgramGroupingIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: showUuid,
            type: 'show',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 's1' }],
          } as never,
        ]);

        // First sync: both same-titled collections contain movie and show
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(fav1, fav2),
        );
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeMovieItem('m1'), makeShowItem('s1')),
        );
        await scanner.scan({ mediaSourceId: msId });

        vi.mocked(mocks.tagRepo.untagPrograms).mockClear();
        vi.mocked(mocks.tagRepo.untagProgramGroupings).mockClear();
        vi.mocked(mocks.searchService.updatePrograms).mockClear();
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: ['Favorites'],
            type: 'movie',
          } as TerminalProgramSearchDocument,
          {
            id: showUuid,
            tags: ['Favorites'],
            type: 'show',
          } as ProgramSearchDocument,
        ]);

        // Second sync: remove both items from fav1, keep them in fav2
        scanner.getCollectionItems.mockImplementation((_, __, collExtId) =>
          collExtId === 'fav-1'
            ? asyncOf()
            : asyncOf(makeMovieItem('m1'), makeShowItem('s1')),
        );
        await scanner.scan({ mediaSourceId: msId });

        const fav1Row = [...rows.values()].find(
          (r) => r.externalKey === 'fav-1',
        );
        const fav2Row = [...rows.values()].find(
          (r) => r.externalKey === 'fav-2',
        );
        expect(fav1Row).toBeDefined();
        expect(fav2Row).toBeDefined();
        if (!fav1Row || !fav2Row) {
          throw new Error('Expected both collection rows to exist');
        }

        // Membership removed from fav1, preserved in fav2
        expect([...(programMembers.get(fav1Row.uuid) ?? [])]).toEqual([]);
        expect([...(groupingMembers.get(fav1Row.uuid) ?? [])]).toEqual([]);
        expect([...(programMembers.get(fav2Row.uuid) ?? [])]).toEqual([
          movieUuid,
        ]);
        expect([...(groupingMembers.get(fav2Row.uuid) ?? [])]).toEqual([
          showUuid,
        ]);

        // Neither tag relation nor search tag is removed
        expect(mocks.tagRepo.untagPrograms).not.toHaveBeenCalled();
        expect(mocks.tagRepo.untagProgramGroupings).not.toHaveBeenCalled();
        expect(mocks.searchService.updatePrograms).not.toHaveBeenCalled();
      });

      it('untags an item when both same-titled collections remove it in the same scan', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const fav1 = makeCollection({
          externalId: 'fav-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const fav2 = makeCollection({
          externalId: 'fav-2',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const sharedTag = makeTag('Favorites');
        const movieUuid = v4();

        useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [movieUuid, { uuid: movieUuid, type: 'movie', externalKey: 'm1' }],
          ]),
          new Map(),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(sharedTag);
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockResolvedValue([
          {
            uuid: movieUuid,
            type: 'movie',
            externalIds: [{ sourceType: 'jellyfin', externalKey: 'm1' }],
          } as never,
        ]);

        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(fav1, fav2),
        );
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeMovieItem('m1')),
        );
        await scanner.scan({ mediaSourceId: msId });

        vi.mocked(mocks.searchService.updatePrograms).mockClear();
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: movieUuid,
            tags: ['Favorites'],
            type: 'movie',
          } as TerminalProgramSearchDocument,
        ]);

        // Both collections drop m1 in the same scan
        scanner.getCollectionItems.mockImplementation(() => asyncOf());
        await scanner.scan({ mediaSourceId: msId });

        expect(mocks.tagRepo.untagPrograms).toHaveBeenCalledWith(
          sharedTag.uuid,
          [movieUuid],
        );
        expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({ id: movieUuid, tags: [] }),
          ]),
        );
      });

      it('keeps shared tag when one of two same-titled collections is deleted', async () => {
        const msId = makeMediaSourceId();
        const library = makeLibrary(msId);
        const mediaSource = makeMediaSource([library], { uuid: msId });
        const fav1 = makeCollection({
          externalId: 'fav-1',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const fav2 = makeCollection({
          externalId: 'fav-2',
          libraryId: library.uuid,
          mediaSourceId: msId,
          title: 'Favorites',
        });
        const sharedTag = makeTag('Favorites');
        const sharedMovieUuid = v4();
        const onlyFav1MovieUuid = v4();

        useMembershipStore(
          mocks.externalCollectionsRepo,
          new Map([
            [
              sharedMovieUuid,
              { uuid: sharedMovieUuid, type: 'movie', externalKey: 'm-shared' },
            ],
            [
              onlyFav1MovieUuid,
              {
                uuid: onlyFav1MovieUuid,
                type: 'movie',
                externalKey: 'm-only1',
              },
            ],
          ]),
          new Map(),
        );

        vi.mocked(mocks.mediaSourceDB.getById).mockResolvedValue(mediaSource);
        vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(sharedTag);
        vi.mocked(mocks.tagRepo.getTagByName).mockResolvedValue(sharedTag);
        vi.mocked(
          mocks.programDB.lookupProgramIdsByExternalIds,
        ).mockImplementation((ids) => {
          const keys = new Set([...ids].map(([, , key]) => key));
          const out: unknown[] = [];
          if (keys.has('m-shared')) {
            out.push({
              uuid: sharedMovieUuid,
              type: 'movie',
              externalIds: [
                { sourceType: 'jellyfin', externalKey: 'm-shared' },
              ],
            });
          }
          if (keys.has('m-only1')) {
            out.push({
              uuid: onlyFav1MovieUuid,
              type: 'movie',
              externalIds: [{ sourceType: 'jellyfin', externalKey: 'm-only1' }],
            });
          }
          return Promise.resolve(out as never);
        });

        // First sync: fav1 has both movies; fav2 has m-shared
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(fav1, fav2),
        );
        scanner.getCollectionItems.mockImplementation((_, __, collExtId) =>
          collExtId === 'fav-1'
            ? asyncOf(makeMovieItem('m-shared'), makeMovieItem('m-only1'))
            : asyncOf(makeMovieItem('m-shared')),
        );
        await scanner.scan({ mediaSourceId: msId });

        vi.mocked(mocks.tagRepo.untagPrograms).mockClear();
        vi.mocked(mocks.searchService.updatePrograms).mockClear();
        vi.mocked(mocks.searchService.getPrograms).mockResolvedValue([
          {
            id: sharedMovieUuid,
            tags: ['Favorites'],
            type: 'movie',
          } as TerminalProgramSearchDocument,
          {
            id: onlyFav1MovieUuid,
            tags: ['Favorites'],
            type: 'movie',
          } as TerminalProgramSearchDocument,
        ]);

        // Second sync: fav1 is deleted, fav2 still exists with m-shared
        scanner.getAllLibraryCollections.mockImplementation(() =>
          asyncOf(fav2),
        );
        scanner.getCollectionItems.mockImplementation(() =>
          asyncOf(makeMovieItem('m-shared')),
        );
        await scanner.scan({ mediaSourceId: msId });

        // Only m-only1 is untagged; m-shared keeps 'Favorites'
        expect(mocks.tagRepo.untagPrograms).toHaveBeenCalledWith(
          sharedTag.uuid,
          [onlyFav1MovieUuid],
        );
        expect(mocks.searchService.updatePrograms).toHaveBeenCalledWith([
          expect.objectContaining({ id: onlyFav1MovieUuid, tags: [] }),
        ]);
      });
    });
  });

  describe('scanLibrary()', () => {
    it('throws when the library is not found', async () => {
      vi.mocked(mocks.mediaSourceDB.getLibrary).mockResolvedValue(undefined);

      await expect(
        scanner.scanLibrary({ libraryId: 'nonexistent-lib' }),
      ).rejects.toThrow(
        'Could not find media source library with ID nonexistent-lib',
      );
    });

    it('returns early when the library is disabled', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId, { enabled: false });
      vi.mocked(mocks.mediaSourceDB.getLibrary).mockResolvedValue({
        ...library,
        mediaSource: makeMediaSource([], { uuid: msId }),
      } as never);

      await scanner.scanLibrary({ libraryId: library.uuid });

      expect(scanner.getAllLibraryCollections).not.toHaveBeenCalled();
    });

    it('throws when the library belongs to a different source type', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId, { enabled: true });
      vi.mocked(mocks.mediaSourceDB.getLibrary).mockResolvedValue({
        ...library,
        mediaSource: makeMediaSource([], { uuid: msId, type: 'plex' }),
      } as never);

      await expect(
        scanner.scanLibrary({ libraryId: library.uuid }),
      ).rejects.toThrow(/non-jellyfin media source/);
    });

    it('reuses a row another library created and never deletes rows', async () => {
      const msId = makeMediaSourceId();
      const movies = makeLibrary(msId, { uuid: 'movies-lib' });
      const tv = makeLibrary(msId, { uuid: 'tv-lib', externalKey: 'lib-tv' });
      const boxSet = makeCollection({ externalId: 'boxset-ext' });
      const sharedRow = makeExternalCollection({
        externalKey: boxSet.externalId,
        libraryId: movies.uuid,
        mediaSourceId: msId,
        title: boxSet.title,
      });
      const goneRow = makeExternalCollection({
        externalKey: 'gone-ext',
        libraryId: tv.uuid,
        mediaSourceId: msId,
      });
      useCollectionTable(mocks.externalCollectionsRepo, [sharedRow, goneRow]);
      vi.mocked(mocks.mediaSourceDB.getLibrary).mockResolvedValue({
        ...tv,
        mediaSource: makeMediaSource([], { uuid: msId, type: 'jellyfin' }),
      } as never);
      vi.mocked(mocks.tagRepo.upsertTag).mockResolvedValue(
        makeTag(boxSet.title),
      );
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf(boxSet));
      scanner.getCollectionItems.mockImplementation(() => asyncOf());

      await scanner.scanLibrary({ libraryId: tv.uuid });

      expect(
        mocks.externalCollectionsRepo.insertCollection,
      ).not.toHaveBeenCalled();
      expect(
        mocks.externalCollectionsRepo.deleteCollection,
      ).not.toHaveBeenCalled();
    });

    it('scans successfully when library is enabled and type matches', async () => {
      const msId = makeMediaSourceId();
      const library = makeLibrary(msId, { enabled: true });
      vi.mocked(mocks.mediaSourceDB.getLibrary).mockResolvedValue({
        ...library,
        mediaSource: makeMediaSource([], { uuid: msId, type: 'jellyfin' }),
      } as never);
      scanner.getAllLibraryCollections.mockReturnValue(asyncOf());

      await expect(
        scanner.scanLibrary({ libraryId: library.uuid }),
      ).resolves.not.toThrow();

      expect(scanner.getAllLibraryCollections).toHaveBeenCalledOnce();
    });
  });
});
