import { describe, expect, test, vi } from 'vitest';
import type { IProgramDB } from '../db/interfaces/IProgramDB.ts';
import type { ProgramWithRelationsOrm } from '../db/schema/derivedTypes.ts';
import type { SmartCollectionsDB } from '../db/SmartCollectionsDB.ts';
import type { ProgramSearchDocument } from './MeilisearchService.ts';
import { SmartCollectionMaterializer } from './SmartCollectionMaterializer.ts';

function makeProgram(
  uuid: string,
  overrides: Partial<ProgramWithRelationsOrm> = {},
): ProgramWithRelationsOrm {
  return {
    uuid,
    title: `Program ${uuid}`,
    duration: 60_000,
    mediaSourceId: 'media-source-1',
    state: 'ok',
    type: 'movie',
    ...overrides,
  } as unknown as ProgramWithRelationsOrm;
}

describe('SmartCollectionMaterializer', () => {
  test('expands shows/seasons, passes movies through, dedupes, and drops programs without mediaSourceId', async () => {
    const showEp1 = makeProgram('ep-1', { type: 'episode' });
    const showEp2 = makeProgram('ep-2', {
      type: 'episode',
      mediaSourceId: null,
    });
    const movie1 = makeProgram('movie-1', { type: 'movie' });
    const movieNoSource = makeProgram('movie-2', {
      type: 'movie',
      mediaSourceId: null,
    });

    const docs: ProgramSearchDocument[] = [
      { id: 'show-1', type: 'show' } as ProgramSearchDocument,
      { id: 'ep-1', type: 'episode' } as ProgramSearchDocument,
      { id: 'movie-1', type: 'movie' } as ProgramSearchDocument,
      { id: 'movie-2', type: 'movie' } as ProgramSearchDocument,
    ];

    const smartCollectionsDB = {
      materializeSmartCollection: vi.fn().mockResolvedValue(docs),
    } as unknown as SmartCollectionsDB;

    const programDB = {
      getProgramGroupingDescendants: vi
        .fn()
        .mockResolvedValue([showEp1, showEp2]),
      getProgramsByIds: vi.fn().mockResolvedValue([movie1, movieNoSource]),
    } as unknown as IProgramDB;

    const materializer = new SmartCollectionMaterializer(
      smartCollectionsDB,
      programDB,
    );

    const result = await materializer.materialize(['coll-1']);

    expect(result['coll-1']?.map((p) => p.uuid)).toEqual(['ep-1', 'movie-1']);
    expect(programDB.getProgramsByIds).toHaveBeenCalledWith([
      'movie-1',
      'movie-2',
    ]);
  });

  test('excludes missing programs only when excludeMissing is true', async () => {
    const okMovie = makeProgram('movie-ok', { state: 'ok' });
    const missingMovie = makeProgram('movie-missing', { state: 'missing' });

    const docs: ProgramSearchDocument[] = [
      { id: 'movie-ok', type: 'movie' } as ProgramSearchDocument,
      { id: 'movie-missing', type: 'movie' } as ProgramSearchDocument,
    ];

    const smartCollectionsDB = {
      materializeSmartCollection: vi.fn().mockResolvedValue(docs),
    } as unknown as SmartCollectionsDB;

    const programDB = {
      getProgramGroupingDescendants: vi.fn().mockResolvedValue([]),
      getProgramsByIds: vi.fn().mockResolvedValue([okMovie, missingMovie]),
    } as unknown as IProgramDB;

    const materializer = new SmartCollectionMaterializer(
      smartCollectionsDB,
      programDB,
    );

    const withMissing = await materializer.materialize(['coll-1']);
    expect(withMissing['coll-1']?.map((p) => p.uuid)).toEqual([
      'movie-ok',
      'movie-missing',
    ]);

    const withoutMissing = await materializer.materialize(['coll-1'], {
      excludeMissing: true,
    });
    expect(withoutMissing['coll-1']?.map((p) => p.uuid)).toEqual(['movie-ok']);
  });

  test('keeps a direct episode match when another collection matches its show', async () => {
    const ep1 = makeProgram('ep-1', { type: 'episode' });
    const ep2 = makeProgram('ep-2', { type: 'episode' });

    const smartCollectionsDB = {
      materializeSmartCollection: vi
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(
            id === 'show-coll'
              ? ([{ id: 'show-1', type: 'show' }] as ProgramSearchDocument[])
              : ([{ id: 'ep-1', type: 'episode' }] as ProgramSearchDocument[]),
          ),
        ),
    } as unknown as SmartCollectionsDB;

    const programDB = {
      getProgramGroupingDescendants: vi.fn().mockResolvedValue([ep1, ep2]),
      getProgramsByIds: vi.fn().mockResolvedValue([]),
    } as unknown as IProgramDB;

    const materializer = new SmartCollectionMaterializer(
      smartCollectionsDB,
      programDB,
    );

    const result = await materializer.materialize(['show-coll', 'ep-coll']);

    expect(result['show-coll']?.map((p) => p.uuid)).toEqual(['ep-1', 'ep-2']);
    expect(result['ep-coll']?.map((p) => p.uuid)).toEqual(['ep-1']);
    expect(programDB.getProgramsByIds).toHaveBeenCalledWith([]);
  });

  test('returns empty object when given no collection IDs', async () => {
    const smartCollectionsDB = {
      materializeSmartCollection: vi.fn(),
    } as unknown as SmartCollectionsDB;
    const programDB = {} as unknown as IProgramDB;

    const materializer = new SmartCollectionMaterializer(
      smartCollectionsDB,
      programDB,
    );

    expect(await materializer.materialize([])).toEqual({});
    expect(
      smartCollectionsDB.materializeSmartCollection,
    ).not.toHaveBeenCalled();
  });
});
