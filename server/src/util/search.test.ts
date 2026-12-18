import { search as tunarrSearch } from '@tunarr/shared/util';
import {
  KeywordSearchFields,
  SearchRequestSchema,
} from '@tunarr/types/schemas';
import {
  findDanglingSearchDocumentIds,
  resolveRestrictSearchFields,
} from './search.ts';

const movie = (id: string) => ({ id, type: 'movie' as const });
const show = (id: string) => ({ id, type: 'show' as const });

describe('findDanglingSearchDocumentIds', () => {
  test('returns the documents whose program row is gone', () => {
    const docs = [movie('kept'), movie('deleted')];

    expect(
      findDanglingSearchDocumentIds(docs, new Set(['kept']), new Set()),
    ).toEqual(['deleted']);
  });

  test('checks groupings against the grouping rows', () => {
    const docs = [show('kept-show'), show('deleted-show')];

    // A grouping id among the program rows does not count as present.
    expect(
      findDanglingSearchDocumentIds(
        docs,
        new Set(['deleted-show']),
        new Set(['kept-show']),
      ),
    ).toEqual(['deleted-show']);
  });

  test('returns nothing when every document has a row', () => {
    const docs = [movie('a'), show('b')];

    expect(
      findDanglingSearchDocumentIds(docs, new Set(['a']), new Set(['b'])),
    ).toEqual([]);
  });
});

describe('findDanglingSearchDocumentIds type routing', () => {
  test.each([
    'movie',
    'episode',
    'track',
    'music_video',
    'other_video',
  ] as const)('checks a %s against the program rows', (type) => {
    const docs = [{ id: 'x', type }];

    expect(
      findDanglingSearchDocumentIds(docs, new Set(['x']), new Set()),
    ).toEqual([]);
    expect(
      findDanglingSearchDocumentIds(docs, new Set(), new Set(['x'])),
    ).toEqual(['x']);
  });

  test.each(['show', 'season', 'artist', 'album'] as const)(
    'checks a %s against the grouping rows',
    (type) => {
      const docs = [{ id: 'x', type }];

      expect(
        findDanglingSearchDocumentIds(docs, new Set(), new Set(['x'])),
      ).toEqual([]);
      expect(
        findDanglingSearchDocumentIds(docs, new Set(['x']), new Set()),
      ).toEqual(['x']);
    },
  );
});

describe('resolveRestrictSearchFields', () => {
  test('maps every KeywordSearchField to its index attribute and matches virtualFieldToIndexField', () => {
    const resolved = resolveRestrictSearchFields(KeywordSearchFields);

    expect(resolved).toEqual([
      'title',
      'grandparent.title',
      'parent.title',
      'actors.name',
      'director.name',
      'writer.name',
      'tagline',
      'summary',
      'plot',
    ]);

    for (const field of KeywordSearchFields) {
      const expected = tunarrSearch.virtualFieldToIndexField[field] ?? field;
      expect(resolveRestrictSearchFields([field])).toEqual([expected]);
    }
  });

  test('deduplicates repeated fields and returns undefined for empty input', () => {
    expect(resolveRestrictSearchFields(['title', 'title', 'plot'])).toEqual([
      'title',
      'plot',
    ]);
    expect(resolveRestrictSearchFields([])).toBeUndefined();
    expect(resolveRestrictSearchFields(undefined)).toBeUndefined();
  });

  test('SearchRequestSchema validates restrictSearchTo and rejects empty or unknown fields', () => {
    expect(
      SearchRequestSchema.safeParse({
        query: 'matrix',
        restrictSearchTo: ['title', 'summary', 'plot'],
      }).success,
    ).toBe(true);

    expect(
      SearchRequestSchema.safeParse({
        query: 'matrix',
        restrictSearchTo: [],
      }).success,
    ).toBe(false);

    expect(
      SearchRequestSchema.safeParse({
        query: 'matrix',
        restrictSearchTo: ['show.title'],
      }).success,
    ).toBe(false);
  });
});
