import { loadCatalog } from '@/i18n.ts';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Sdk from '../generated/sdk.gen.ts';
import {
  useCreateSmartCollection,
  useDeleteSmartCollection,
} from './smartCollectionHooks.ts';

const mocks = vi.hoisted(() => ({
  enqueueSnackbar: vi.fn(),
  postApiSmartCollections: vi.fn(),
  deleteApiSmartCollectionsById: vi.fn(),
}));

vi.mock('notistack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: mocks.enqueueSnackbar }),
}));

vi.mock('../generated/sdk.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  postApiSmartCollections: mocks.postApiSmartCollections,
  deleteApiSmartCollectionsById: mocks.deleteApiSmartCollectionsById,
}));

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return (
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </I18nProvider>
  );
}

describe('smart collection messages in Italian', () => {
  beforeEach(async () => {
    mocks.enqueueSnackbar.mockReset();
    await loadCatalog('it');
  });

  afterEach(async () => {
    await loadCatalog('en');
  });

  test('confirms a new collection by name', async () => {
    mocks.postApiSmartCollections.mockResolvedValue({
      data: { uuid: 'collection-1', name: 'Film anni 80', filter: '' },
    });
    const { result } = renderHook(() => useCreateSmartCollection(), {
      wrapper,
    });

    act(() => {
      result.current.mutate({ body: { name: 'Film anni 80', keywords: '' } });
    });

    await waitFor(() =>
      expect(mocks.enqueueSnackbar).toHaveBeenCalledWith({
        variant: 'success',
        message: 'Raccolta smart “Film anni 80” creata',
      }),
    );
  });

  test('confirms a deleted collection', async () => {
    mocks.deleteApiSmartCollectionsById.mockResolvedValue({ data: undefined });
    const { result } = renderHook(() => useDeleteSmartCollection(), {
      wrapper,
    });

    act(() => {
      result.current.mutate({ path: { id: 'collection-1' } });
    });

    await waitFor(() =>
      expect(mocks.enqueueSnackbar).toHaveBeenCalledWith({
        variant: 'success',
        message: 'Raccolta smart eliminata',
      }),
    );
  });
});
