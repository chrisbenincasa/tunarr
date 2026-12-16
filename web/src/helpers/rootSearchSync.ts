import { isNonEmptyString, search as tunarrSearch } from '@tunarr/shared/util';
import type { KeywordSearchField, SearchRequest } from '@tunarr/types/schemas';
import { KeywordSearchFieldSchema } from '@tunarr/types/schemas';
import { toRestrictSearchRequestParam } from '../components/search/searchFieldRestrict.ts';
import { parseSearchQuery } from '../hooks/useSearchQueryParser.ts';
import type { Nullable } from '../types/util.ts';

export type RootSearchLocationSnapshot = {
  pathname: string;
  query?: string;
};

export type RootSearchStoreState = {
  currentSearchRequest: Nullable<SearchRequest>;
  searchRestrictFields: KeywordSearchField[];
};

export type RootSearchSyncInput = {
  pathname: string;
  query?: string;
  fields?: string;
  previousLocation: RootSearchLocationSnapshot | null;
};

export type RootSearchSyncResult = {
  nextLocation: RootSearchLocationSnapshot;
  searchRequest?: SearchRequest;
};

export function parseFieldsParam(
  raw: string | undefined,
): KeywordSearchField[] | undefined {
  if (!isNonEmptyString(raw)) {
    return;
  }

  const validFields = raw
    .split(',')
    .map((part) => part.trim())
    .filter(
      (part): part is KeywordSearchField =>
        KeywordSearchFieldSchema.safeParse(part).success,
    );

  return validFields.length > 0 ? validFields : undefined;
}

export function syncRootSearchState(
  state: RootSearchStoreState,
  input: RootSearchSyncInput,
): RootSearchSyncResult {
  const parsedFields = parseFieldsParam(input.fields);
  if (parsedFields) {
    state.searchRestrictFields = parsedFields;
  }

  const activeFields = parsedFields ?? state.searchRestrictFields;
  const restrictSearchTo = toRestrictSearchRequestParam(new Set(activeFields));

  const normalizedQuery = isNonEmptyString(input.query)
    ? input.query
    : undefined;
  const nextLocation: RootSearchLocationSnapshot = {
    pathname: input.pathname,
    query: normalizedQuery,
  };
  const isSameSearchQuery =
    input.previousLocation?.pathname === '/search' &&
    input.pathname === '/search' &&
    input.previousLocation.query === normalizedQuery;

  if (!normalizedQuery) {
    if (state.currentSearchRequest) {
      if (!isSameSearchQuery) {
        delete state.currentSearchRequest.query;
        delete state.currentSearchRequest.filter;
      }
      state.currentSearchRequest.restrictSearchTo = restrictSearchTo;
    }

    return { nextLocation };
  }

  if (isSameSearchQuery && state.currentSearchRequest) {
    state.currentSearchRequest.restrictSearchTo = restrictSearchTo;
    return { nextLocation };
  }

  const parseResult = parseSearchQuery(normalizedQuery);
  const searchRequest: SearchRequest = {
    query: '',
    filter: null,
    sort: null,
    restrictSearchTo,
  };

  if (parseResult?.type === 'success') {
    searchRequest.filter = tunarrSearch.parsedSearchToRequest(
      parseResult.query,
    );
    searchRequest.query = null;
  } else {
    searchRequest.query = normalizedQuery;
  }

  state.currentSearchRequest = {
    ...state.currentSearchRequest,
    ...searchRequest,
  };

  return {
    nextLocation,
    searchRequest,
  };
}
