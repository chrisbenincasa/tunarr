import { describe, expect, test, vi } from 'vitest';
import { MeilisearchService } from './MeilisearchService.ts';

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => collectStrings(item));
  }

  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap((item) => collectStrings(item));
  }

  return [];
}

function createHarness() {
  const addDocuments = vi.fn((_docs: unknown[]) =>
    Promise.resolve({ taskUid: 1 }),
  );
  const updateDocuments = vi.fn((_docs: unknown[]) =>
    Promise.resolve({ taskUid: 2 }),
  );
  const waitForTask = vi.fn(() => Promise.resolve({ status: 'succeeded' }));

  const service = Object.create(
    MeilisearchService.prototype,
  ) as MeilisearchService;
  Object.defineProperty(service, 'logger', {
    value: { error: vi.fn(), warn: vi.fn(), debug: vi.fn(), info: vi.fn() },
  });
  vi.spyOn(service, 'client').mockReturnValue({
    index: () => ({ addDocuments, updateDocuments }),
    tasks: { waitForTask },
  } as unknown as ReturnType<MeilisearchService['client']>);

  return { service, addDocuments, updateDocuments };
}

function makeShow(title: string) {
  return {
    uuid: 'show-1',
    releaseDate: null,
    year: 2023,
    summary: null,
    plot: null,
    tagline: null,
    title,
    sortTitle: title,
    rating: null,
    genres: [],
    actors: [],
    libraryId: 'library-1',
    mediaSourceId: 'source-1',
    identifiers: [],
    tags: [],
    studios: [],
    createdAt: null,
  } as unknown as Parameters<MeilisearchService['indexShow']>[0];
}

describe('MeilisearchService well formed documents', () => {
  test('indexShow builds a well formed titleReverse for a title with an emoji', async () => {
    const { service, addDocuments } = createHarness();

    await service.indexShow(makeShow('2023🎁'));

    const doc = addDocuments.mock.calls.at(0)?.[0].at(0) as
      | Record<string, unknown>
      | undefined;
    expect(doc?.['title']).toBe('2023🎁');
    expect(doc?.['titleReverse']).toBe('🎁3202');
  });

  test('indexShow sends no lone surrogate in any string when the title already has one', async () => {
    const { service, addDocuments } = createHarness();

    await service.indexShow(makeShow('Broken\uD83C title'));

    const doc = addDocuments.mock.calls.at(0)?.[0].at(0);
    const strings = collectStrings(doc);
    expect(strings.length).toBeGreaterThan(0);
    expect(strings.every((value) => value.isWellFormed())).toBe(true);
  });

  test.each(['add', 'update'] as const)(
    'writeDocumentsInBatches cleans nested strings before an %s',
    async (operation) => {
      const { service, addDocuments, updateDocuments } = createHarness();

      await service.writeDocumentsInBatches(
        'programs',
        [
          { id: 'a', title: 'Fine' },
          {
            id: 'b',
            title: 'Bad\uDF81',
            externalIds: [{ id: 'x\uD83C', source: 'plex' }],
          },
        ],
        operation,
      );

      const sent = operation === 'add' ? addDocuments : updateDocuments;
      expect(sent).toHaveBeenCalledTimes(1);
      const strings = collectStrings(sent.mock.calls.at(0)?.[0]);
      expect(strings).toContain('Fine');
      expect(strings.every((value) => value.isWellFormed())).toBe(true);
    },
  );
});
