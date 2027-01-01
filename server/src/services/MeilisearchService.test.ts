import type { Movie } from '@tunarr/types';
import { SearchFilter } from '@tunarr/types/api';
import { MeilisearchApiError } from 'meilisearch';
import { instance, mock, when } from 'ts-mockito';
import { describe, expect, test, vi } from 'vitest';
import type { ISettingsDB } from '../db/interfaces/ISettingsDB.ts';
import { MediaSourceDB } from '../db/mediaSourceDB.ts';
import type { ServerOptions } from '../globals.ts';
import type { HasMediaSourceAndLibraryId } from '../types/Media.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import { FileSystemService } from './FileSystemService.ts';
import {
  buildMeilisearchIndexSettings,
  extractPartialProgramSummaryAndPlot,
  extractProgramSummaryAndPlot,
  getStreamTitleFields,
  getSubtitleLanguages,
  MeilisearchService,
  programRatingAndOriginFields,
  ProgramsIndex,
  ratingAndOriginFields,
  scopeFilter,
} from './MeilisearchService.js';
import { SearchParser } from './search/SearchParser.ts';

describe('MeilisearchService.getPrograms', () => {
  function mockDocuments() {
    const getDocuments = vi.fn();
    const service = Object.create(
      MeilisearchService.prototype,
    ) as MeilisearchService;
    vi.spyOn(service, 'client').mockReturnValue({
      index: () => ({ getDocuments }),
    } as unknown as ReturnType<MeilisearchService['client']>);
    return { service, getDocuments };
  }

  test('fetches only matching IDs in one request for a scanner batch', async () => {
    const { service, getDocuments } = mockDocuments();
    const ids = ['missing', 'ok'];
    getDocuments.mockResolvedValue({ results: [{ id: 'missing' }], total: 1 });

    await expect(
      service.getPrograms(ids, {
        idsOnly: true,
        filter: {
          type: 'value',
          fieldSpec: {
            key: 'state',
            type: 'faceted_string',
            op: '=',
            value: ['missing'],
          },
        },
      }),
    ).resolves.toEqual([{ id: 'missing' }]);
    expect(getDocuments).toHaveBeenCalledExactlyOnceWith({
      ids,
      fields: ['id'],
      filter: "state = 'missing'",
      offset: 0,
      limit: 2,
    });
  });

  test('returns full documents from each page by default', async () => {
    const { service, getDocuments } = mockDocuments();
    const docs = [
      { id: 'first', title: 'First' },
      { id: 'second', title: 'Second' },
    ];
    const ids = docs.map(({ id }) => id);
    getDocuments
      .mockResolvedValueOnce({ results: docs.slice(0, 1), total: 2 })
      .mockResolvedValueOnce({ results: docs.slice(1), total: 2 });

    await expect(service.getPrograms(ids)).resolves.toEqual(docs);
    expect(getDocuments.mock.calls).toEqual([
      [{ ids, offset: 0, limit: 2, filter: '' }],
      [{ ids, offset: 1, limit: 2, filter: '' }],
    ]);
  });

  test('skips the request for an empty ID list', async () => {
    const { service, getDocuments } = mockDocuments();

    await expect(service.getPrograms([], { idsOnly: true })).resolves.toEqual(
      [],
    );
    expect(getDocuments).not.toHaveBeenCalled();
  });

  test('treats a missing index as empty and propagates other errors', async () => {
    const { service, getDocuments } = mockDocuments();
    const missingIndex = new MeilisearchApiError(
      new Response(null, { status: 404 }),
      {
        code: 'index_not_found',
        message: 'Index not found',
        type: 'invalid_request',
        link: '',
      },
    );
    const timeout = new Error('Request timed out');
    getDocuments
      .mockRejectedValueOnce(missingIndex)
      .mockRejectedValueOnce(timeout);

    await expect(
      service.getPrograms(['id'], { idsOnly: true }),
    ).resolves.toEqual([]);
    await expect(service.getPrograms(['id'], { idsOnly: true })).rejects.toBe(
      timeout,
    );
  });
});

describe('MeilisearchService.facetSearch', () => {
  function mockFacetSearch() {
    const mediaSourceDB = mock(MediaSourceDB);
    when(mediaSourceDB.getAll()).thenResolve([]);
    const service = new MeilisearchService(
      instance(mock<ServerOptions>()),
      instance(mock<ISettingsDB>()),
      instance(mock(ChildProcessHelper)),
      instance(mock(FileSystemService)),
      new SearchParser(instance(mediaSourceDB)),
    );
    const searchForFacetValues = vi.fn().mockResolvedValue({ facetHits: [] });
    vi.spyOn(service, 'client').mockReturnValue({
      index: () => ({ searchForFacetValues }),
    } as unknown as ReturnType<MeilisearchService['client']>);
    return { service, searchForFacetValues };
  }

  test('expands a summary filter to plot, like search does', async () => {
    const { service, searchForFacetValues } = mockFacetSearch();

    await service.facetSearch('programs', {
      facetName: 'genres.name',
      libraryId: 'library-1',
      filter: {
        type: 'value',
        fieldSpec: {
          key: 'summary',
          name: '',
          type: 'string',
          op: 'contains',
          value: ['space'],
        },
      },
    });

    expect(searchForFacetValues).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        filter: expect.stringMatching(
          /^\(.*summary CONTAINS .*space.* OR plot CONTAINS .*space.*\) AND libraryId = /i,
        ),
      }),
    );
  });
});

// Mock index configuration for testing
const mockIndex = {
  name: 'programs',
  primaryKey: 'id',
  filterable: [
    'title',
    'type',
    'genres.name',
    'duration',
    'originalReleaseDate',
    'originalReleaseYear',
    'libraryId',
    'mediaSourceId',
    'externalIds.sourceId',
    'grandparent.id',
    'parent.id',
    'state',
    'tags',
  ],
  sortable: ['title', 'duration', 'originalReleaseDate'],
  caseSensitiveFilters: [
    'libraryId',
    'mediaSourceId',
    'externalIds.sourceId',
    'grandparent.id',
    'parent.id',
  ],
};

describe('MeilisearchService.buildFilterExpression', () => {
  describe('string field filters', () => {
    test('single string equality', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: '=',
          value: ['The Matrix'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("title = 'The Matrix'");
    });

    test('single string with quotes', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: '=',
          value: [`Bob's Burgers`],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("title = 'Bob\\\'s Burgers'");
    });

    test('single string with "in" operator maps to equality', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: 'in',
          value: ['The Matrix'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("title = 'The Matrix'");
    });

    test('single string with "not in" operator maps to inequality', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: 'not in',
          value: ['The Matrix'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("title != 'The Matrix'");
    });

    test('multiple strings with "in" operator', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: 'in',
          value: ['The Matrix', 'Inception', 'Interstellar', `Bob's Burgers`],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "title IN ['The Matrix', 'Inception', 'Interstellar', 'Bob\\\'s Burgers']",
      );
    });

    test('multiple strings with "not in" operator', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: 'not in',
          value: ['The Matrix', 'Inception'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("title NOT IN ['The Matrix', 'Inception']");
    });

    test('filters out empty strings from array', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: 'in',
          value: ['The Matrix', '', 'Inception'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("title IN ['The Matrix', 'Inception']");
    });

    test('returns empty string when all values are empty strings', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: 'in',
          value: ['', ''],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('');
    });
  });

  describe('track title filters', () => {
    test.each([
      ['contains', "audioTitles CONTAINS 'Commentary'"],
      ['not contains', "audioTitles NOT CONTAINS 'Commentary'"],
    ] as const)('%s', (op, expected) => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'audioTitles',
          name: 'audio_title',
          type: 'string',
          op,
          value: ['Commentary'],
        },
      };

      expect(MeilisearchService.buildFilterExpression(mockIndex, filter)).toBe(
        expected,
      );
    });
  });

  describe('faceted string filters', () => {
    test('single faceted string', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'genres.name',
          name: 'Genre',
          type: 'faceted_string',
          op: 'in',
          value: ['comedy'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("genres.name = 'comedy'");
    });

    test('multiple faceted strings', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'genres.name',
          name: 'Genre',
          type: 'faceted_string',
          op: 'in',
          value: ['comedy', 'horror', 'action'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("genres.name IN ['comedy', 'horror', 'action']");
    });
  });

  describe('case-sensitive field encoding', () => {
    test('encodes case-sensitive field values', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'libraryId',
          name: 'Library ID',
          type: 'string',
          op: '=',
          value: ['abc123'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      // Should encode the value using base32 encoding (lowercase alphanumeric)
      expect(result).toMatch(/^libraryId = '[a-z0-9]+'$/);
      expect(result).not.toBe("libraryId = 'abc123'");
    });

    test('encodes case-sensitive field values in arrays', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'mediaSourceId',
          name: 'Media Source ID',
          type: 'string',
          op: 'in',
          value: ['source1', 'source2'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      // Should encode all values (lowercase alphanumeric)
      expect(result).toMatch(/^mediaSourceId IN \['[a-z0-9]+', '[a-z0-9]+'\]$/);
      expect(result).not.toContain('source1');
      expect(result).not.toContain('source2');
    });

    test('does not encode non-case-sensitive fields', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: '=',
          value: ['test'],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("title = 'test'");
    });
  });

  describe('numeric field filters', () => {
    test('numeric equality', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'duration',
          name: 'Duration',
          type: 'numeric',
          op: '=',
          value: 3600,
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('duration = 3600');
    });

    test('numeric greater than', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'duration',
          name: 'Duration',
          type: 'numeric',
          op: '>',
          value: 1800,
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('duration > 1800');
    });

    test('numeric less than or equal', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'duration',
          name: 'Duration',
          type: 'numeric',
          op: '<=',
          value: 7200,
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('duration <= 7200');
    });

    test('numeric range', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'duration',
          name: 'Duration',
          type: 'numeric',
          op: 'to',
          value: [1800, 7200],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('duration 1800 TO 7200');
    });

    test('numeric season (seasonIndex)', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'seasonIndex',
          name: 'season',
          type: 'numeric',
          op: '>=',
          value: 1,
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('seasonIndex >= 1');
    });
  });

  describe('date field filters', () => {
    test('date equality', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'originalReleaseDate',
          name: 'Release Date',
          type: 'date',
          op: '=',
          value: 1609459200000, // 2021-01-01 in milliseconds
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('originalReleaseDate = 1609459200000');
    });

    test('date greater than', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'originalReleaseDate',
          name: 'Release Date',
          type: 'date',
          op: '>',
          value: 1609459200000,
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('originalReleaseDate > 1609459200000');
    });

    test('date range', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'originalReleaseDate',
          name: 'Release Date',
          type: 'date',
          op: 'to',
          value: [1609459200000, 1640995200000],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('originalReleaseDate 1609459200000 TO 1640995200000');
    });
  });

  describe('operator nodes', () => {
    test('AND operator with two conditions', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['movie'],
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'duration',
              name: 'Duration',
              type: 'numeric',
              op: '>',
              value: 3600,
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("type = 'movie' AND duration > 3600");
    });

    test('OR operator with two conditions', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'or',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['movie'],
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['episode'],
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("type = 'movie' OR type = 'episode'");
    });

    test('AND operator with multiple conditions', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['movie'],
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'duration',
              name: 'Duration',
              type: 'numeric',
              op: '>',
              value: 3600,
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'originalReleaseYear',
              name: 'Release Year',
              type: 'numeric',
              op: '>=',
              value: 2020,
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "type = 'movie' AND duration > 3600 AND originalReleaseYear >= 2020",
      );
    });

    test('empty children array returns empty string', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('');
    });
  });

  describe('nested operator nodes', () => {
    test('nested AND within OR', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'or',
        children: [
          {
            type: 'op',
            op: 'and',
            children: [
              {
                type: 'value',
                fieldSpec: {
                  key: 'type',
                  name: 'Type',
                  type: 'string',
                  op: '=',
                  value: ['movie'],
                },
              },
              {
                type: 'value',
                fieldSpec: {
                  key: 'duration',
                  name: 'Duration',
                  type: 'numeric',
                  op: '>',
                  value: 3600,
                },
              },
            ],
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['episode'],
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "(type = 'movie' AND duration > 3600) OR type = 'episode'",
      );
    });

    test('complex nested structure', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'op',
            op: 'or',
            children: [
              {
                type: 'value',
                fieldSpec: {
                  key: 'type',
                  name: 'Type',
                  type: 'string',
                  op: '=',
                  value: ['movie'],
                },
              },
              {
                type: 'value',
                fieldSpec: {
                  key: 'type',
                  name: 'Type',
                  type: 'string',
                  op: '=',
                  value: ['episode'],
                },
              },
            ],
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'duration',
              name: 'Duration',
              type: 'numeric',
              op: '>',
              value: 1800,
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "(type = 'movie' OR type = 'episode') AND duration > 1800",
      );
    });

    test('deeply nested structure', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'op',
            op: 'or',
            children: [
              {
                type: 'op',
                op: 'and',
                children: [
                  {
                    type: 'value',
                    fieldSpec: {
                      key: 'type',
                      name: 'Type',
                      type: 'string',
                      op: '=',
                      value: ['movie'],
                    },
                  },
                  {
                    type: 'value',
                    fieldSpec: {
                      key: 'originalReleaseYear',
                      name: 'Release Year',
                      type: 'numeric',
                      op: '>=',
                      value: 2020,
                    },
                  },
                ],
              },
              {
                type: 'value',
                fieldSpec: {
                  key: 'type',
                  name: 'Type',
                  type: 'string',
                  op: '=',
                  value: ['episode'],
                },
              },
            ],
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'duration',
              name: 'Duration',
              type: 'numeric',
              op: '>',
              value: 1800,
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "((type = 'movie' AND originalReleaseYear >= 2020) OR type = 'episode') AND duration > 1800",
      );
    });
  });

  describe('edge cases', () => {
    test('handles single value array with empty string', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'title',
          name: 'Title',
          type: 'string',
          op: 'in',
          value: [''],
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('');
    });

    test('operator with single child', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['movie'],
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe("type = 'movie'");
    });

    test('operator with empty filter values', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'title',
              name: 'Title',
              type: 'string',
              op: 'in',
              value: [''],
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['movie'],
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      // First child returns empty string, but is still included with operator
      expect(result).toBe("type = 'movie'");
    });

    test('all operator children produce empty strings', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'title',
              name: 'Title',
              type: 'string',
              op: 'in',
              value: [''],
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'title',
              name: 'Title',
              type: 'string',
              op: 'in',
              value: [''],
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      // When all children are empty, we get the operator between empty strings
      expect(result).toBe('');
    });

    test('handles zero as numeric value', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'duration',
          name: 'Duration',
          type: 'numeric',
          op: '=',
          value: 0,
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('duration = 0');
    });

    test('handles negative numeric values', () => {
      const filter: SearchFilter = {
        type: 'value',
        fieldSpec: {
          key: 'duration',
          name: 'Duration',
          type: 'numeric',
          op: '>',
          value: -100,
        },
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe('duration > -100');
    });
  });

  describe('real-world scenarios', () => {
    test('search for comedy or horror movies longer than 90 minutes', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['movie'],
            },
          },
          {
            type: 'op',
            op: 'or',
            children: [
              {
                type: 'value',
                fieldSpec: {
                  key: 'genres.name',
                  name: 'Genre',
                  type: 'faceted_string',
                  op: 'in',
                  value: ['comedy', 'horror'],
                },
              },
            ],
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'duration',
              name: 'Duration',
              type: 'numeric',
              op: '>',
              value: 5400000, // 90 minutes in milliseconds
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "type = 'movie' AND genres.name IN ['comedy', 'horror'] AND duration > 5400000",
      );
    });

    test('search for recent TV shows with specific tags', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['episode'],
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'originalReleaseYear',
              name: 'Release Year',
              type: 'numeric',
              op: '>=',
              value: 2020,
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'tags',
              name: 'Tags',
              type: 'faceted_string',
              op: 'in',
              value: ['trending', 'award-winner'],
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "type = 'episode' AND originalReleaseYear >= 2020 AND tags IN ['trending', 'award-winner']",
      );
    });

    test('search excluding specific content', () => {
      const filter: SearchFilter = {
        type: 'op',
        op: 'and',
        children: [
          {
            type: 'value',
            fieldSpec: {
              key: 'type',
              name: 'Type',
              type: 'string',
              op: '=',
              value: ['movie'],
            },
          },
          {
            type: 'value',
            fieldSpec: {
              key: 'genres.name',
              name: 'Genre',
              type: 'faceted_string',
              op: 'not in',
              value: ['horror', 'thriller'],
            },
          },
        ],
      };

      const result = MeilisearchService.buildFilterExpression(
        mockIndex,
        filter,
      );
      expect(result).toBe(
        "type = 'movie' AND genres.name NOT IN ['horror', 'thriller']",
      );
    });
  });
});

describe('ProgramsIndex settings and movie plot indexing', () => {
  test('buildMeilisearchIndexSettings includes searchableAttributes in priority order', () => {
    const settings = buildMeilisearchIndexSettings(ProgramsIndex);

    expect(settings.searchableAttributes).toEqual([
      'title',
      'grandparent.title',
      'parent.title',
      'actors.name',
      'director.name',
      'writer.name',
      'tagline',
      'summary',
      'plot',
      'genres.name',
      'studio.name',
      'tags',
    ]);
    expect(settings.searchableAttributes).not.toContain('id');
    expect(settings.searchableAttributes).not.toContain('titleReverse');
    expect(settings.searchableAttributes).not.toContain('mediaSourceId');
    expect(settings.searchableAttributes).not.toContain('libraryId');
    expect(settings.searchableAttributes).not.toContain('videoCodec');
  });

  test('extractProgramSummaryAndPlot preserves movie plot for Jellyfin/Emby/local movies', () => {
    expect(
      extractProgramSummaryAndPlot({
        type: 'movie',
        summary: null,
        plot: 'A hacker discovers reality is a simulation.',
      }),
    ).toEqual({
      summary: null,
      plot: 'A hacker discovers reality is a simulation.',
    });

    expect(
      extractProgramSummaryAndPlot({
        type: 'episode',
        summary: 'Episode summary',
        plot: null,
      }),
    ).toEqual({
      summary: 'Episode summary',
      plot: null,
    });

    expect(
      extractProgramSummaryAndPlot({
        type: 'track',
      }),
    ).toEqual({
      summary: null,
      plot: null,
    });
  });

  test('extractPartialProgramSummaryAndPlot leaves undefined movie plot untouched', () => {
    expect(
      extractPartialProgramSummaryAndPlot({
        type: 'movie',
      }),
    ).toEqual({
      summary: undefined,
      plot: undefined,
    });

    expect(
      extractPartialProgramSummaryAndPlot({
        type: 'movie',
        plot: 'Updated plot',
      }),
    ).toEqual({
      summary: undefined,
      plot: 'Updated plot',
    });
  });
});

describe('getStreamTitleFields', () => {
  test('puts audio and subtitle track titles on the search document fields', () => {
    expect(
      getStreamTitleFields([
        { streamType: 'video', title: 'Main video' },
        { streamType: 'audio', title: 'English' },
        { streamType: 'audio', title: 'Commentary' },
        { streamType: 'audio', title: 'English' },
        { streamType: 'subtitles', title: 'English SDH' },
        { streamType: 'external_subtitles', title: 'Signs & Songs' },
        { streamType: 'subtitles', title: '' },
        { streamType: 'audio' },
      ]),
    ).toEqual({
      audioTitles: ['English', 'Commentary'],
      subtitleTitles: ['English SDH', 'Signs & Songs'],
    });
  });

  test('returns empty lists when the program has no streams', () => {
    expect(getStreamTitleFields(undefined)).toEqual({
      audioTitles: [],
      subtitleTitles: [],
    });
  });
});

describe('getSubtitleLanguages', () => {
  test('includes embedded, external, and sidecar subtitles once each', () => {
    expect(
      getSubtitleLanguages(
        [
          { streamType: 'audio', languageCodeISO6392: 'jpn' },
          { streamType: 'subtitles', languageCodeISO6392: 'eng' },
          { streamType: 'external_subtitles', languageCodeISO6392: 'spa' },
          { streamType: 'subtitles', languageCodeISO6392: null },
        ],
        [{ language: 'fre' }, { language: 'eng' }],
      ),
    ).toEqual(['eng', 'spa', 'fra']);
  });

  test('handles a program with no streams or sidecars', () => {
    expect(getSubtitleLanguages(undefined, null)).toEqual([]);
  });
});

describe('scopeFilter', () => {
  test('returns the clause alone when there is no filter', () => {
    expect(scopeFilter(undefined, 'libraryId = "abc"')).toBe(
      'libraryId = "abc"',
    );
    expect(scopeFilter('', 'libraryId = "abc"')).toBe('libraryId = "abc"');
  });

  test('parenthesizes the filter so a top-level OR stays in scope', () => {
    expect(
      scopeFilter(
        'summary CONTAINS "x" OR plot CONTAINS "x"',
        'libraryId = "abc"',
      ),
    ).toBe('(summary CONTAINS "x" OR plot CONTAINS "x") AND libraryId = "abc"');
  });

  test('nests when library and media source scopes both apply', () => {
    const library = scopeFilter('a = 1 OR b = 2', 'libraryId = "lib"');
    expect(scopeFilter(library, 'mediaSourceId = "ms"')).toBe(
      '((a = 1 OR b = 2) AND libraryId = "lib") AND mediaSourceId = "ms"',
    );
  });
});

describe('programRatingAndOriginFields', () => {
  const origin = {
    audienceRating: 8.1,
    criticRating: 92,
    countries: [{ name: 'Japan' }],
    collections: [{ name: 'Ghibli' }],
  };

  test('reads a movie its own values', () => {
    expect(programRatingAndOriginFields({ type: 'movie', ...origin })).toEqual(
      origin,
    );
  });

  test('defaults a movie with no values to null and empty', () => {
    expect(programRatingAndOriginFields({ type: 'movie' })).toEqual({
      audienceRating: null,
      criticRating: null,
      countries: [],
      collections: [],
    });
  });

  test('gives an episode all four values from its show, collections included', () => {
    expect(
      programRatingAndOriginFields({
        type: 'episode',
        season: { show: origin },
      }),
    ).toEqual(origin);
  });

  test('defaults an episode without a loaded show', () => {
    expect(programRatingAndOriginFields({ type: 'episode' })).toEqual({
      audienceRating: null,
      criticRating: null,
      countries: [],
      collections: [],
    });
  });

  test.each(['track', 'other_video', 'music_video'] as const)(
    'leaves a %s empty',
    (type) => {
      expect(programRatingAndOriginFields({ type })).toEqual({
        audienceRating: null,
        criticRating: null,
        countries: [],
        collections: [],
      });
    },
  );
});

describe('ratingAndOriginFields', () => {
  test("copies a show's values into its document", () => {
    const show = {
      audienceRating: 8.4,
      criticRating: null,
      countries: [{ name: 'Japan' }],
      collections: [{ name: 'Anime' }],
    };

    expect(ratingAndOriginFields(show)).toEqual(show);
  });

  test('defaults a missing source to null and empty', () => {
    expect(ratingAndOriginFields(undefined)).toEqual({
      audienceRating: null,
      criticRating: null,
      countries: [],
      collections: [],
    });
  });
});

describe('MeilisearchService movie documents', () => {
  const service = new MeilisearchService(
    instance(mock<ServerOptions>()),
    instance(mock<ISettingsDB>()),
    instance(mock(ChildProcessHelper)),
    instance(mock(FileSystemService)),
    instance(mock(SearchParser)),
  );

  function makeMovie(
    overrides: Partial<Movie>,
  ): Movie & HasMediaSourceAndLibraryId {
    return {
      uuid: '00000000-0000-4000-8000-000000000001',
      type: 'movie',
      sourceType: 'jellyfin',
      externalId: 'ext-1',
      canonicalId: 'canonical-1',
      mediaSourceId: 'media-source-1',
      libraryId: 'library-1',
      identifiers: [],
      title: 'Spirited Away',
      sortTitle: 'spirited away',
      originalTitle: null,
      tags: [],
      year: 2001,
      releaseDate: null,
      releaseDateString: null,
      summary: null,
      plot: null,
      tagline: null,
      rating: 'PG',
      artwork: [],
      state: 'ok',
      duration: 60_000,
      ...overrides,
    };
  }

  test("indexes a movie's plot so the summary filter can match it", () => {
    const document = service['convertProgramToSearchDocument'](
      makeMovie({ plot: 'A girl wanders into a world of spirits.' }),
    );

    expect(document.plot).toBe('A girl wanders into a world of spirits.');
    expect(document.summary).toBeNull();
  });

  test("indexes a movie's ratings, countries, and collections", () => {
    const document = service['convertProgramToSearchDocument'](
      makeMovie({
        audienceRating: 8.6,
        criticRating: 97,
        countries: [{ name: 'Japan' }],
        collections: [{ name: 'Ghibli' }],
      }),
    );

    expect(document).toMatchObject({
      audienceRating: 8.6,
      criticRating: 97,
      countries: [{ name: 'Japan' }],
      collections: [{ name: 'Ghibli' }],
    });
  });

  test("indexes a movie's plot, summary, and tagline on partial updates", () => {
    const partialDoc = service['convertPartialProgramToSearchDocument']({
      uuid: '00000000-0000-4000-8000-000000000001',
      type: 'movie',
      summary: 'Updated summary',
      plot: 'Updated plot',
      tagline: 'Updated tagline',
    });

    expect(partialDoc.summary).toBe('Updated summary');
    expect(partialDoc.plot).toBe('Updated plot');
    expect(partialDoc.tagline).toBe('Updated tagline');
  });
});

describe('MeilisearchService.buildFilterableAttributes', () => {
  test('returns plain filterable list when equalityFilterable is omitted or empty', () => {
    expect(
      MeilisearchService.buildFilterableAttributes({
        filterable: ['title', 'type'],
      }),
    ).toEqual(['title', 'type']);

    expect(
      MeilisearchService.buildFilterableAttributes({
        filterable: ['title', 'type'],
        equalityFilterable: [],
      }),
    ).toEqual(['title', 'type']);
  });

  test('appends granular equality-only rule for large text fields', () => {
    expect(
      MeilisearchService.buildFilterableAttributes({
        filterable: ['title', 'type'],
        equalityFilterable: ['summary', 'plot', 'tagline'],
      }),
    ).toEqual([
      'title',
      'type',
      {
        attributePatterns: ['summary', 'plot', 'tagline'],
        features: {
          facetSearch: false,
          filter: {
            equality: true,
            comparison: false,
          },
        },
      },
    ]);
  });
});
