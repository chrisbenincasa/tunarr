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

  test('keeps an episode in one collection when another collection matches its show', async () => {
    const docsByCollection: Record<string, ProgramSearchDocument[]> = {
      shows: [{ id: 'show-1', type: 'show' } as ProgramSearchDocument],
      episodes: [
        { id: 'ep-1', type: 'episode' } as ProgramSearchDocument,
        { id: 'movie-1', type: 'movie' } as ProgramSearchDocument,
      ],
    };

    const smartCollectionsDB = {
      materializeSmartCollection: vi.fn((id: string) =>
        Promise.resolve(docsByCollection[id] ?? []),
      ),
    } as unknown as SmartCollectionsDB;

    const programDB = {
      getProgramGroupingDescendants: vi
        .fn()
        .mockResolvedValue([makeProgram('ep-1'), makeProgram('ep-2')]),
      getProgramsByIds: vi.fn((ids: string[]) =>
        Promise.resolve(ids.map((id) => makeProgram(id))),
      ),
    } as unknown as IProgramDB;

    const materializer = new SmartCollectionMaterializer(
      smartCollectionsDB,
      programDB,
    );

    const result = await materializer.materialize(['shows', 'episodes']);
    expect(
      Object.fromEntries(
        Object.entries(result).map(([id, programs]) => [
          id,
          programs.map((program) => program.uuid).sort(),
        ]),
      ),
    ).toEqual({
      shows: ['ep-1', 'ep-2'],
      episodes: ['ep-1', 'movie-1'],
    });
  });

  test('adds an episode once when a collection matches both it and its show', async () => {
    const smartCollectionsDB = {
      materializeSmartCollection: vi
        .fn()
        .mockResolvedValue([
          { id: 'show-1', type: 'show' } as ProgramSearchDocument,
          { id: 'ep-1', type: 'episode' } as ProgramSearchDocument,
        ]),
    } as unknown as SmartCollectionsDB;

    const programDB = {
      getProgramGroupingDescendants: vi
        .fn()
        .mockResolvedValue([makeProgram('ep-1'), makeProgram('ep-2')]),
      getProgramsByIds: vi.fn((ids: string[]) =>
        Promise.resolve(ids.map((id) => makeProgram(id))),
      ),
    } as unknown as IProgramDB;

    const materializer = new SmartCollectionMaterializer(
      smartCollectionsDB,
      programDB,
    );

    const result = await materializer.materialize(['both']);
    expect(result['both']?.map((p) => p.uuid).sort()).toEqual(['ep-1', 'ep-2']);
  });
});
