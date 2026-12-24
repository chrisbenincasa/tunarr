import path from 'node:path';
import { search } from '@tunarr/shared/util';
import tmp from 'tmp-promise';
import { describe, expect, test, vi } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { setGlobalOptionsUnchecked } from '../globals.ts';
import type { MeilisearchService } from '../services/MeilisearchService.ts';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { DBAccess } from './DBAccess.ts';
import {
  parseSmartCollectionSearchFields,
  SmartCollectionsDB,
} from './SmartCollectionsDB.ts';

async function createTestSmartCollectionsDB() {
  const dbDir = await tmp.dir({ unsafeCleanup: true });
  await copyPreMigratedDb(dbDir.path);
  const opts = setGlobalOptionsUnchecked({
    database: dbDir.path,
    log_level: 'silent',
    hide_banner: true,
    verbose: 0,
  });
  await bootstrapTunarr(opts);
  const drizzle = DBAccess.instance.drizzle;
  if (!drizzle) {
    throw new Error('Expected Drizzle DB connection to be initialized');
  }
  const dbPath = path.join(dbDir.path, 'db.db');
  const searchMock = vi.fn().mockResolvedValue({
    type: 'search',
    results: [],
    hits: [],
    processingTimeMs: 0,
    query: '',
    totalHits: 0,
    hitsPerPage: 100,
    page: 1,
    totalPages: 0,
  });
  const searchService = {
    search: searchMock,
  } as unknown as MeilisearchService;

  const db = new SmartCollectionsDB(
    drizzle,
    new search.SearchParser(),
    searchService,
  );

  return {
    db,
    searchMock,
    cleanup: async () => {
      await DBAccess.instance.closeConnection(dbPath);
      await dbDir.cleanup();
    },
  };
}

describe('parseSmartCollectionSearchFields', () => {
  test('parses valid JSON arrays of KeywordSearchField', () => {
    expect(
      parseSmartCollectionSearchFields(JSON.stringify(['title', 'plot'])),
    ).toEqual(['title', 'plot']);
  });

  test('returns undefined for null, empty, malformed, empty array, or unknown fields', () => {
    expect(parseSmartCollectionSearchFields(null)).toBeUndefined();
    expect(parseSmartCollectionSearchFields(undefined)).toBeUndefined();
    expect(parseSmartCollectionSearchFields('')).toBeUndefined();
    expect(parseSmartCollectionSearchFields('not-json')).toBeUndefined();
    expect(parseSmartCollectionSearchFields('[]')).toBeUndefined();
    expect(
      parseSmartCollectionSearchFields(JSON.stringify(['show.title'])),
    ).toBeUndefined();
  });
});

describe('SmartCollectionsDB searchFields persistence', () => {
  test('persists searchFields on insert, passes resolved restrictSearchTo on materialize, and updates/clears cleanly', async () => {
    const { db, searchMock, cleanup } = await createTestSmartCollectionsDB();
    try {
      const inserted = (
        await db.insert({
          name: 'Title & Show Only',
          keywords: 'matrix',
          searchFields: ['title', 'show_title', 'summary', 'plot'],
        })
      ).getOrThrow();

      expect(inserted.searchFields).toEqual([
        'title',
        'show_title',
        'summary',
        'plot',
      ]);

      const loaded = await db.getById(inserted.uuid);
      expect(loaded?.searchFields).toEqual([
        'title',
        'show_title',
        'summary',
        'plot',
      ]);

      await db.materializeSmartCollection(inserted.uuid);
      expect(searchMock).toHaveBeenCalledWith(
        'programs',
        expect.objectContaining({
          query: 'matrix',
          restrictSearchTo: ['title', 'grandparent.title', 'summary', 'plot'],
        }),
      );

      // Partial update without searchFields preserves the saved restriction
      const renamed = (
        await db.update(inserted.uuid, { name: 'Renamed Collection' })
      ).getOrThrow();
      expect(renamed.name).toBe('Renamed Collection');
      expect(renamed.searchFields).toEqual([
        'title',
        'show_title',
        'summary',
        'plot',
      ]);

      // Explicit null clears searchFields back to unrestricted
      const cleared = (
        await db.update(inserted.uuid, { searchFields: null })
      ).getOrThrow();
      expect(cleared.searchFields).toBeNull();

      searchMock.mockClear();
      await db.materializeSmartCollection(inserted.uuid);
      expect(searchMock).toHaveBeenCalledWith(
        'programs',
        expect.objectContaining({
          query: 'matrix',
          restrictSearchTo: undefined,
        }),
      );
    } finally {
      await cleanup();
    }
  });
});

describe('SmartCollectionsDB.getAll', () => {
  test('returns collections sorted by name, ignoring case', async () => {
    const { db, cleanup } = await createTestSmartCollectionsDB();
    try {
      for (const name of ['banana', 'Cherry', 'apple']) {
        (await db.insert({ name, keywords: name })).getOrThrow();
      }

      const names = (await db.getAll()).map((c) => c.name);

      expect(names).toEqual(['apple', 'banana', 'Cherry']);
    } finally {
      await cleanup();
    }
  });
});
