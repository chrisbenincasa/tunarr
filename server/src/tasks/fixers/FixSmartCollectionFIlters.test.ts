import { bootstrapTunarr } from '@/bootstrap.js';
import { DBAccess } from '@/db/DBAccess.js';
import { SmartCollectionsDB } from '@/db/SmartCollectionsDB.js';
import { Collection } from '@/db/schema/Collection.js';
import type { DrizzleDBAccess } from '@/db/schema/index.js';
import { setGlobalOptionsUnchecked } from '@/globals.js';
import type { CollectionSnapshotSyncService } from '@/services/CollectionSnapshotSyncService.js';
import type { MeilisearchService } from '@/services/MeilisearchService.js';
import { copyPreMigratedDb } from '@/testing/testDbFactory.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { search } from '@tunarr/shared/util';
import { eq } from 'drizzle-orm';
import path from 'node:path';
import tmp from 'tmp-promise';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { FixSmartCollectionFilters } from './FixSmartCollectionFIlters.ts';

describe('FixSmartCollectionFilters', () => {
  let cleanup: () => Promise<void>;
  let drizzle: DrizzleDBAccess;
  let smartCollectionDB: SmartCollectionsDB;

  beforeAll(async () => {
    const dbDir = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dbDir.path);
    const opts = setGlobalOptionsUnchecked({
      database: dbDir.path,
      log_level: 'silent',
      hide_banner: true,
      verbose: 0,
    });
    await bootstrapTunarr(opts);
    const connection = DBAccess.instance.drizzle;
    if (!connection) {
      throw new Error('Expected Drizzle DB connection to be initialized');
    }
    drizzle = connection;
    smartCollectionDB = new SmartCollectionsDB(
      drizzle,
      new search.SearchParser(),
      { search: vi.fn() } as unknown as MeilisearchService,
    );
    Object.defineProperty(smartCollectionDB, 'logger', {
      value: {
        debug: vi.fn(),
        warn: vi.fn(),
      } as unknown as Logger,
    });

    const dbPath = path.join(dbDir.path, 'db.db');
    cleanup = async () => {
      await DBAccess.instance.closeConnection(dbPath);
      await dbDir.cleanup();
    };
  });

  afterAll(async () => {
    await cleanup();
  });

  test('repairs an unparseable filter without double-encoding search_fields', async () => {
    drizzle
      .insert(Collection)
      .values({
        uuid: 'coll-with-fields',
        kind: 'smart',
        name: 'Broken With Fields',
        keywords: '',
        filter: 'plain keyword query',
        searchFields: JSON.stringify(['title', 'plot']),
      })
      .run();

    drizzle
      .insert(Collection)
      .values({
        uuid: 'coll-without-fields',
        kind: 'smart',
        name: 'Broken Without Fields',
        keywords: '',
        filter: 'another plain query',
        searchFields: null,
      })
      .run();

    drizzle
      .insert(Collection)
      .values({
        uuid: 'coll-valid-filter',
        kind: 'smart',
        name: 'Valid Filter',
        keywords: '',
        filter: 'type:movie',
        searchFields: JSON.stringify(['title']),
      })
      .run();

    const collectionSnapshotSyncService = {
      syncCollection: vi.fn(() => Promise.resolve(true)),
    };

    const fixer = new FixSmartCollectionFilters(
      smartCollectionDB,
      new search.SearchParser(),
      collectionSnapshotSyncService as unknown as CollectionSnapshotSyncService,
    );
    Object.defineProperty(fixer, 'logger', {
      value: {
        debug: vi.fn(),
        warn: vi.fn(),
      } as unknown as Logger,
    });

    await fixer.run();

    const rawWithFields = drizzle
      .select()
      .from(Collection)
      .where(eq(Collection.uuid, 'coll-with-fields'))
      .get();
    expect(rawWithFields?.keywords).toBe('plain keyword query');
    expect(rawWithFields?.searchFields).toBe(JSON.stringify(['title', 'plot']));

    const loadedWithFields =
      await smartCollectionDB.getById('coll-with-fields');
    expect(loadedWithFields?.keywords).toBe('plain keyword query');
    expect(loadedWithFields?.searchFields).toEqual(['title', 'plot']);

    expect(collectionSnapshotSyncService.syncCollection).toHaveBeenCalledWith(
      'coll-with-fields',
    );
    expect(collectionSnapshotSyncService.syncCollection).toHaveBeenCalledWith(
      'coll-without-fields',
    );
    expect(
      collectionSnapshotSyncService.syncCollection,
    ).not.toHaveBeenCalledWith('coll-valid-filter');

    const rawWithoutFields = drizzle
      .select()
      .from(Collection)
      .where(eq(Collection.uuid, 'coll-without-fields'))
      .get();
    expect(rawWithoutFields?.keywords).toBe('another plain query');
    expect(rawWithoutFields?.searchFields).toBeNull();

    const rawValid = drizzle
      .select()
      .from(Collection)
      .where(eq(Collection.uuid, 'coll-valid-filter'))
      .get();
    expect(rawValid?.filter).toBe('type:movie');
    expect(rawValid?.keywords).toBe('');
    expect(rawValid?.searchFields).toBe(JSON.stringify(['title']));
  });
});
