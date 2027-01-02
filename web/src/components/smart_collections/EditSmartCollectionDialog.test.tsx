import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import { getApiSmartCollectionsByIdQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import { QueryClient } from '@tanstack/react-query';
import type { SmartCollection } from '@tunarr/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { EditSmartCollectionDialog } from './EditSmartCollectionDialog.tsx';

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  onSuccess: undefined as (() => void) | undefined,
  queryFn: vi.fn(),
}));

vi.mock('../../hooks/smartCollectionHooks.ts', () => ({
  useUpdateSmartCollection: (opts?: { onSuccess?: () => void }) => {
    mocks.onSuccess = opts?.onSuccess;
    return { mutate: mocks.mutate };
  },
}));

vi.mock(
  '../../generated/@tanstack/react-query.gen.ts',
  async (importOriginal) => ({
    ...(await importOriginal<typeof Gen>()),
    getApiSmartCollectionsByIdOptions: (opts: { path: { id: string } }) => ({
      queryKey: getApiSmartCollectionsByIdQueryKey(opts),
      queryFn: () => mocks.queryFn(opts),
    }),
  }),
);

const collection: SmartCollection = {
  uuid: 'coll-1',
  name: '90s Sci-Fi',
  keywords: 'sci-fi',
  filterString: '',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.onSuccess = undefined;
});

describe('EditSmartCollectionDialog', () => {
  test('shows a progress bar while loading', () => {
    mocks.queryFn.mockReturnValue(new Promise(() => {}));
    renderWithProviders(
      <EditSmartCollectionDialog id="coll-1" onClose={vi.fn()} />,
    );

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  test('shows an error alert when loading fails', async () => {
    mocks.queryFn.mockRejectedValue(new Error('network error'));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderWithProviders(
      <EditSmartCollectionDialog id="coll-1" onClose={vi.fn()} />,
      { queryClient },
    );

    expect(
      await screen.findByText('Failed to load Smart Collection'),
    ).toBeVisible();
  });

  test('validates empty name, submits rename, and closes on success', async () => {
    const onClose = vi.fn();
    mocks.mutate.mockImplementation(() => {
      mocks.onSuccess?.();
    });

    const queryClient = seededQueryClient([
      [
        getApiSmartCollectionsByIdQueryKey({ path: { id: 'coll-1' } }),
        collection,
      ],
    ]);

    const { user } = renderWithProviders(
      <EditSmartCollectionDialog id="coll-1" onClose={onClose} />,
      { queryClient },
    );

    expect(
      screen.getByText('Editing Smart Collection "90s Sci-Fi"'),
    ).toBeVisible();
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeDisabled();

    const nameInput = screen.getByLabelText('Name');
    await user.clear(nameInput);
    expect(screen.getByText('Name is required.')).toBeVisible();
    expect(saveButton).toBeDisabled();

    await user.type(nameInput, 'Classic Sci-Fi');
    expect(saveButton).toBeEnabled();

    await user.click(saveButton);
    await waitFor(() =>
      expect(mocks.mutate).toHaveBeenCalledWith({
        path: { id: 'coll-1' },
        body: { name: 'Classic Sci-Fi' },
      }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });
});
