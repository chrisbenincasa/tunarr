import { afterEach, describe, expect, test, vi } from 'vitest';
import type {
  CollectionWithContent,
  ICollectionDB,
} from '../db/interfaces/ICollectionDB.ts';
import type { ProgramWithRelationsOrm } from '../db/schema/derivedTypes.ts';
import { CollectionSnapshotSyncService } from './CollectionSnapshotSyncService.ts';
import type { MeilisearchService } from './MeilisearchService.ts';
import { MediaSourceProgressService } from './scanner/MediaSourceProgressService.ts';
import type { SmartCollectionMaterializer } from './SmartCollectionMaterializer.ts';

function makeCollection(
  overrides: Partial<CollectionWithContent> = {},
): CollectionWithContent {
  return {
    uuid: 'coll-1',
    name: 'Trailers',
    kind: 'smart',
    filter: 'genre:trailer',
    keywords: null,
    lastSyncedAt: null,
    createdAt: 0,
    updatedAt: 0,
    streamSelectionProfileId: null,
    content: [],
    ...overrides,
  };
}

describe('CollectionSnapshotSyncService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('syncCollection writes materialized program IDs and updates lastSyncedAt', async () => {
    const collectionDB = {
      getCollection: vi.fn().mockResolvedValue(makeCollection()),
      replaceCollectionContent: vi.fn(),
    } as unknown as ICollectionDB;

    const materializer = {
      materialize: vi.fn().mockResolvedValue({
        'coll-1': [
          { uuid: 'prog-1' } as ProgramWithRelationsOrm,
          { uuid: 'prog-2' } as ProgramWithRelationsOrm,
        ],
      }),
    } as unknown as SmartCollectionMaterializer;

    const searchService = {
      waitForPendingIndexTasks: vi.fn().mockResolvedValue(undefined),
    } as unknown as MeilisearchService;

    const progressService = new MediaSourceProgressService();
    const service = new CollectionSnapshotSyncService(
      collectionDB,
      materializer,
      searchService,
      progressService,
    );

    const ok = await service.syncCollection('coll-1');

    expect(ok).toBe(true);
    expect(searchService.waitForPendingIndexTasks).toHaveBeenCalledTimes(1);
    expect(materializer.materialize).toHaveBeenCalledWith(['coll-1'], {
      excludeMissing: true,
      throwOnParseError: true,
    });
    expect(collectionDB.replaceCollectionContent).toHaveBeenCalledWith(
      'coll-1',
      ['prog-1', 'prog-2'],
      expect.any(Date),
    );
  });

  test('syncCollection clears snapshot when search returns no matches', async () => {
    const collectionDB = {
      getCollection: vi.fn().mockResolvedValue(makeCollection()),
      replaceCollectionContent: vi.fn(),
    } as unknown as ICollectionDB;

    const materializer = {
      materialize: vi.fn().mockResolvedValue({}),
    } as unknown as SmartCollectionMaterializer;

    const searchService = {
      waitForPendingIndexTasks: vi.fn().mockResolvedValue(undefined),
    } as unknown as MeilisearchService;

    const service = new CollectionSnapshotSyncService(
      collectionDB,
      materializer,
      searchService,
      new MediaSourceProgressService(),
    );

    const ok = await service.syncCollection('coll-1');

    expect(ok).toBe(true);
    expect(collectionDB.replaceCollectionContent).toHaveBeenCalledWith(
      'coll-1',
      [],
      expect.any(Date),
    );
  });

  test('syncCollection preserves existing snapshot when search or parse fails', async () => {
    const collectionDB = {
      getCollection: vi.fn().mockResolvedValue(makeCollection()),
      replaceCollectionContent: vi.fn(),
    } as unknown as ICollectionDB;

    const materializer = {
      materialize: vi.fn().mockRejectedValue(new Error('Meilisearch down')),
    } as unknown as SmartCollectionMaterializer;

    const searchService = {
      waitForPendingIndexTasks: vi.fn().mockResolvedValue(undefined),
    } as unknown as MeilisearchService;

    const service = new CollectionSnapshotSyncService(
      collectionDB,
      materializer,
      searchService,
      new MediaSourceProgressService(),
    );

    const ok = await service.syncCollection('coll-1');

    expect(ok).toBe(false);
    expect(collectionDB.replaceCollectionContent).not.toHaveBeenCalled();
  });

  test('syncCollection skips manual collections', async () => {
    const collectionDB = {
      getCollection: vi
        .fn()
        .mockResolvedValue(makeCollection({ kind: 'manual' })),
      replaceCollectionContent: vi.fn(),
    } as unknown as ICollectionDB;

    const materializer = {
      materialize: vi.fn(),
    } as unknown as SmartCollectionMaterializer;

    const searchService = {
      waitForPendingIndexTasks: vi.fn(),
    } as unknown as MeilisearchService;

    const service = new CollectionSnapshotSyncService(
      collectionDB,
      materializer,
      searchService,
      new MediaSourceProgressService(),
    );

    const ok = await service.syncCollection('coll-1');

    expect(ok).toBe(false);
    expect(materializer.materialize).not.toHaveBeenCalled();
    expect(collectionDB.replaceCollectionContent).not.toHaveBeenCalled();
  });

  test('startScanListener debounces multiple scanEnd events into one trigger', () => {
    vi.useFakeTimers();

    const progressService = new MediaSourceProgressService();
    const service = new CollectionSnapshotSyncService(
      {} as unknown as ICollectionDB,
      {} as unknown as SmartCollectionMaterializer,
      {} as unknown as MeilisearchService,
      progressService,
    );

    const onTrigger = vi.fn();
    service.startScanListener(onTrigger, 30_000);

    progressService.scanEnded('lib-1');
    vi.advanceTimersByTime(10_000);
    progressService.scanEnded('lib-2');
    vi.advanceTimersByTime(20_000);
    expect(onTrigger).not.toHaveBeenCalled();

    vi.advanceTimersByTime(10_000);
    expect(onTrigger).toHaveBeenCalledTimes(1);

    service.stopScanListener();
    progressService.scanEnded('lib-3');
    vi.advanceTimersByTime(60_000);
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test('syncAllSmartCollections returns early without waiting for search when no collections match', async () => {
    const collectionDB = {
      getSmartCollections: vi.fn().mockResolvedValue([]),
      getCollection: vi.fn(),
      replaceCollectionContent: vi.fn(),
    } as unknown as ICollectionDB;

    const materializer = {
      materialize: vi.fn(),
    } as unknown as SmartCollectionMaterializer;

    const searchService = {
      waitForPendingIndexTasks: vi.fn().mockResolvedValue(undefined),
    } as unknown as MeilisearchService;

    const service = new CollectionSnapshotSyncService(
      collectionDB,
      materializer,
      searchService,
      new MediaSourceProgressService(),
    );

    await service.syncAllSmartCollections({ onlyUnsynced: true });

    expect(collectionDB.getSmartCollections).toHaveBeenCalledWith(true);
    expect(searchService.waitForPendingIndexTasks).not.toHaveBeenCalled();
    expect(materializer.materialize).not.toHaveBeenCalled();
  });

  test('syncAllSmartCollections aborts without modifying snapshots if search wait fails', async () => {
    const coll1 = makeCollection({ uuid: 'coll-1', name: 'Trailers' });
    const collectionDB = {
      getSmartCollections: vi.fn().mockResolvedValue([coll1]),
      getCollection: vi.fn(),
      replaceCollectionContent: vi.fn(),
    } as unknown as ICollectionDB;

    const materializer = {
      materialize: vi.fn(),
    } as unknown as SmartCollectionMaterializer;

    const searchService = {
      waitForPendingIndexTasks: vi
        .fn()
        .mockRejectedValue(new Error('Search unavailable')),
    } as unknown as MeilisearchService;

    const service = new CollectionSnapshotSyncService(
      collectionDB,
      materializer,
      searchService,
      new MediaSourceProgressService(),
    );

    await service.syncAllSmartCollections();

    expect(collectionDB.getSmartCollections).toHaveBeenCalledWith(false);
    expect(searchService.waitForPendingIndexTasks).toHaveBeenCalledTimes(1);
    expect(collectionDB.getCollection).not.toHaveBeenCalled();
    expect(materializer.materialize).not.toHaveBeenCalled();
    expect(collectionDB.replaceCollectionContent).not.toHaveBeenCalled();
  });

  test('syncAllSmartCollections waits for index once and syncs every collection', async () => {
    const coll1 = makeCollection({ uuid: 'coll-1', name: 'Trailers' });
    const coll2 = makeCollection({ uuid: 'coll-2', name: 'Bumpers' });
    const collectionDB = {
      getSmartCollections: vi.fn().mockResolvedValue([coll1, coll2]),
      getCollection: vi
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(id === 'coll-1' ? coll1 : coll2),
        ),
      replaceCollectionContent: vi.fn(),
    } as unknown as ICollectionDB;

    const materializer = {
      materialize: vi
        .fn()
        .mockRejectedValueOnce(new Error('Bad query'))
        .mockResolvedValueOnce({
          'coll-2': [{ uuid: 'prog-2' } as ProgramWithRelationsOrm],
        }),
    } as unknown as SmartCollectionMaterializer;

    const searchService = {
      waitForPendingIndexTasks: vi.fn().mockResolvedValue(undefined),
    } as unknown as MeilisearchService;

    const service = new CollectionSnapshotSyncService(
      collectionDB,
      materializer,
      searchService,
      new MediaSourceProgressService(),
    );

    await service.syncAllSmartCollections({ onlyUnsynced: true });

    expect(collectionDB.getSmartCollections).toHaveBeenCalledWith(true);
    // Waits once upfront; individual syncCollection calls skip the per-collection wait.
    expect(searchService.waitForPendingIndexTasks).toHaveBeenCalledTimes(1);
    expect(materializer.materialize).toHaveBeenCalledTimes(2);
    expect(collectionDB.replaceCollectionContent).toHaveBeenCalledTimes(1);
    expect(collectionDB.replaceCollectionContent).toHaveBeenCalledWith(
      'coll-2',
      ['prog-2'],
      expect.any(Date),
    );
  });
});
