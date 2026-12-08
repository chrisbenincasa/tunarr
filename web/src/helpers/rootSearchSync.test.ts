import type { KeywordSearchField, SearchFilter } from '@tunarr/types/schemas';
import { describe, expect, test } from 'vitest';
import {
  AllSearchRestrictKeys,
  DefaultSearchRestrictKeys,
} from '../components/search/searchFieldRestrict.ts';
import type { RootSearchStoreState } from './rootSearchSync.ts';
import { parseFieldsParam, syncRootSearchState } from './rootSearchSync.ts';

function makeState(
  overrides?: Partial<RootSearchStoreState>,
): RootSearchStoreState {
  return {
    currentSearchRequest: null,
    searchRestrictFields: [...DefaultSearchRestrictKeys],
    ...overrides,
  };
}

describe('parseFieldsParam', () => {
  test('returns undefined for empty or missing input', () => {
    expect(parseFieldsParam(undefined)).toBeUndefined();
    expect(parseFieldsParam('')).toBeUndefined();
    expect(parseFieldsParam('   ')).toBeUndefined();
  });

  test('parses valid comma-separated fields and ignores unknown values', () => {
    expect(parseFieldsParam('title, summary, bogus, plot')).toEqual([
      'title',
      'summary',
      'plot',
    ]);
  });

  test('returns undefined when all values are invalid', () => {
    expect(parseFieldsParam('unknown,invalid')).toBeUndefined();
  });
});

describe('syncRootSearchState', () => {
  test('preserves active keyword and filter when changing fields on /search', () => {
    const filter: SearchFilter = {
      type: 'value',
      fieldSpec: {
        key: 'originalReleaseYear',
        name: 'year',
        op: '=',
        type: 'numeric',
        value: 1999,
      },
    };
    const state = makeState({
      currentSearchRequest: {
        query: 'matrix',
        filter,
        restrictSearchTo: [...DefaultSearchRestrictKeys],
      },
    });

    const result = syncRootSearchState(state, {
      pathname: '/search',
      fields: 'title,summary,plot',
      previousLocation: { pathname: '/search', hasQuery: false },
    });

    expect(result.searchRequest).toBeUndefined();
    expect(result.nextLocation).toEqual({
      pathname: '/search',
      hasQuery: false,
    });
    expect(state.searchRestrictFields).toEqual(['title', 'summary', 'plot']);
    expect(state.currentSearchRequest).toEqual({
      query: 'matrix',
      filter,
      restrictSearchTo: ['title', 'summary', 'plot'],
    });
  });

  test('preserves active keyword when Select All clears the fields URL param on /search', () => {
    const state = makeState({
      searchRestrictFields: [...AllSearchRestrictKeys],
      currentSearchRequest: {
        query: 'matrix',
        restrictSearchTo: ['title'],
      },
    });

    syncRootSearchState(state, {
      pathname: '/search',
      fields: undefined,
      previousLocation: { pathname: '/search', hasQuery: false },
    });

    expect(state.currentSearchRequest).toEqual({
      query: 'matrix',
      restrictSearchTo: undefined,
    });
  });

  test('clears query and filter when navigating away from /search while keeping restrictSearchTo', () => {
    const state = makeState({
      searchRestrictFields: ['title'],
      currentSearchRequest: {
        query: 'matrix',
        filter: {
          type: 'value',
          fieldSpec: {
            key: 'originalReleaseYear',
            name: 'year',
            op: '=',
            type: 'numeric',
            value: 1999,
          },
        },
        restrictSearchTo: ['title'],
      },
    });

    syncRootSearchState(state, {
      pathname: '/media_sources/123',
      previousLocation: { pathname: '/search', hasQuery: false },
    });

    expect(state.currentSearchRequest).toEqual({
      restrictSearchTo: ['title'],
    });
  });

  test('clears query and filter when dropping a URL query param on /search', () => {
    const state = makeState({
      searchRestrictFields: ['title'],
      currentSearchRequest: {
        query: 'matrix',
        restrictSearchTo: ['title'],
      },
    });

    syncRootSearchState(state, {
      pathname: '/search',
      query: undefined,
      previousLocation: { pathname: '/search', hasQuery: true },
    });

    expect(state.currentSearchRequest).toEqual({
      restrictSearchTo: ['title'],
    });
  });

  test('hydrates searchRequest and searchRestrictFields from query and fields params', () => {
    const state = makeState();

    const result = syncRootSearchState(state, {
      pathname: '/search',
      query: 'matrix',
      fields: 'title,summary',
      previousLocation: null,
    });

    const expectedFields: KeywordSearchField[] = ['title', 'summary'];
    expect(state.searchRestrictFields).toEqual(expectedFields);
    expect(result.nextLocation).toEqual({
      pathname: '/search',
      hasQuery: true,
    });
    expect(result.searchRequest).toEqual({
      query: 'matrix',
      filter: null,
      sort: null,
      restrictSearchTo: ['title', 'summary', 'plot'],
    });
    expect(state.currentSearchRequest).toEqual(result.searchRequest);
  });
});
