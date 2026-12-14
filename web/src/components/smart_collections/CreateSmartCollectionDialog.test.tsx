import { renderWithProviders, screen } from '@/test/utils';
import type { SmartCollection } from '@tunarr/types';
import { SnackbarProvider } from 'notistack';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { CreateSmartCollectionDialog } from './CreateSmartCollectionDialog.tsx';

const createMutate = vi.fn();
const updateMutate = vi.fn();
let existingCollections: SmartCollection[] = [];

vi.mock('../../hooks/smartCollectionHooks.ts', () => ({
  useSmartCollections: () => ({ data: existingCollections }),
  useCreateSmartCollection: () => ({ mutate: createMutate }),
  useUpdateSmartCollection: () => ({ mutate: updateMutate }),
}));

beforeEach(() => {
  createMutate.mockClear();
  updateMutate.mockClear();
  existingCollections = [
    {
      uuid: 'coll-1',
      name: 'Existing Collection',
      keywords: 'old',
      filterString: '',
      searchFields: ['title', 'plot'],
    },
  ];
});

describe('CreateSmartCollectionDialog', () => {
  test('sends searchFields when creating a new smart collection', async () => {
    const { user } = renderWithProviders(
      <SnackbarProvider>
        <CreateSmartCollectionDialog
          onClose={vi.fn()}
          initialQuery={{
            keywords: 'matrix',
            searchFields: ['title', 'plot'],
          }}
        />
      </SnackbarProvider>,
    );

    await user.type(screen.getByLabelText('Name'), 'Sci-Fi');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(createMutate).toHaveBeenCalledWith({
      body: {
        name: 'Sci-Fi',
        filter: undefined,
        keywords: 'matrix',
        searchFields: ['title', 'plot'],
      },
      throwOnError: true,
    });
    expect(updateMutate).not.toHaveBeenCalled();
  });

  test('sends null searchFields when creating an unrestricted smart collection', async () => {
    const { user } = renderWithProviders(
      <SnackbarProvider>
        <CreateSmartCollectionDialog
          onClose={vi.fn()}
          initialQuery={{
            keywords: 'matrix',
          }}
        />
      </SnackbarProvider>,
    );

    await user.type(screen.getByLabelText('Name'), 'All Fields');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(createMutate).toHaveBeenCalledWith({
      body: {
        name: 'All Fields',
        filter: undefined,
        keywords: 'matrix',
        searchFields: null,
      },
      throwOnError: true,
    });
  });

  test('sends searchFields when updating an existing smart collection', async () => {
    const { user } = renderWithProviders(
      <SnackbarProvider>
        <CreateSmartCollectionDialog
          onClose={vi.fn()}
          initialQuery={{
            keywords: 'matrix',
            searchFields: ['title'],
          }}
        />
      </SnackbarProvider>,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(
      screen.getByRole('option', { name: 'Existing Collection' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateMutate).toHaveBeenCalledWith({
      path: { id: 'coll-1' },
      body: {
        filter: undefined,
        keywords: 'matrix',
        searchFields: ['title'],
      },
    });
    expect(createMutate).not.toHaveBeenCalled();
  });

  test('sends null searchFields when updating an existing collection to clear restrictions', async () => {
    const { user } = renderWithProviders(
      <SnackbarProvider>
        <CreateSmartCollectionDialog
          onClose={vi.fn()}
          initialQuery={{
            keywords: 'matrix',
            searchFields: null,
          }}
        />
      </SnackbarProvider>,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(
      screen.getByRole('option', { name: 'Existing Collection' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateMutate).toHaveBeenCalledWith({
      path: { id: 'coll-1' },
      body: {
        filter: undefined,
        keywords: 'matrix',
        searchFields: null,
      },
    });
  });
});
