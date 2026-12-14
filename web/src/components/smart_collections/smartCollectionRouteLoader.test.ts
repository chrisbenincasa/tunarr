import type { QueryClient } from '@tanstack/react-query';
import type { SmartCollection } from '@tunarr/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Route } from '../../routes/library/smart_collections/$id.tsx';
import useStore from '../../store/index.ts';
import { AllSearchRestrictKeys } from '../search/searchFieldRestrict.ts';

async function runLoader(collection: SmartCollection) {
  const ensureQueryData = vi.fn().mockResolvedValue(collection);
  const prefetchInfiniteQuery = vi.fn().mockResolvedValue(undefined);
  const queryClient = {
    ensureQueryData,
    prefetchInfiniteQuery,
  } as unknown as QueryClient;

  const loader = Route.options.loader;
  if (!loader) {
    throw new Error('Expected smart collection route to define a loader');
  }

  const result = await loader({
    context: { queryClient },
    params: { id: collection.uuid },
  } as Parameters<typeof loader>[0]);

  return { result, ensureQueryData, prefetchInfiniteQuery };
}

beforeEach(() => {
  useStore.setState((s) => {
    s.currentSearchRequest = null;
    s.searchRestrictFields = [...AllSearchRestrictKeys];
  });
});

describe('smart collection route loader', () => {
  test('forwards saved searchFields into restrictSearchTo and hydrates store restrict fields', async () => {
    const collection: SmartCollection = {
      uuid: 'coll-restricted',
      name: 'Title & Show Only',
      keywords: 'matrix',
      searchFields: ['title', 'show_title'],
    };

    const { result, prefetchInfiniteQuery } = await runLoader(collection);

    expect(result).toEqual({
      filter: undefined,
      query: 'matrix',
      restrictSearchTo: ['title', 'show_title'],
    });
    expect(prefetchInfiniteQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: [
          'programs',
          'search',
          {
            filter: undefined,
            query: 'matrix',
            restrictSearchTo: ['title', 'show_title'],
          },
          undefined,
          undefined,
        ],
      }),
    );

    const state = useStore.getState();
    expect(state.currentSearchRequest).toEqual({
      filter: undefined,
      query: 'matrix',
      restrictSearchTo: ['title', 'show_title'],
    });
    expect(state.searchRestrictFields).toEqual(['title', 'show_title']);
  });

  test('falls back to unrestricted search and all menu fields when searchFields is null', async () => {
    useStore.setState((s) => {
      s.searchRestrictFields = ['title'];
    });

    const collection: SmartCollection = {
      uuid: 'coll-unrestricted',
      name: 'All Fields',
      keywords: 'matrix',
      searchFields: null,
    };

    const { result, prefetchInfiniteQuery } = await runLoader(collection);

    expect(result).toEqual({
      filter: undefined,
      query: 'matrix',
      restrictSearchTo: undefined,
    });
    expect(prefetchInfiniteQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: [
          'programs',
          'search',
          {
            filter: undefined,
            query: 'matrix',
            restrictSearchTo: undefined,
          },
          undefined,
          undefined,
        ],
      }),
    );

    const state = useStore.getState();
    expect(state.currentSearchRequest).toEqual({
      filter: undefined,
      query: 'matrix',
      restrictSearchTo: undefined,
    });
    expect(state.searchRestrictFields).toEqual([...AllSearchRestrictKeys]);
  });
});
