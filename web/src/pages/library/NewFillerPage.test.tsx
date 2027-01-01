import { getApiStreamSelectionProfilesQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import { setCurrentFillerList } from '@/store/fillerListEditor/action.ts';
import { makeContentProgram, makeMovie } from '@/test/programFixtures.ts';
import { navigateMock } from '@/test/routerMock.tsx';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import type { FillerList } from '@tunarr/types';
import { SnackbarProvider } from 'notistack';
import { Suspense } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NewFillerPage } from './NewFillerPage.tsx';

const mocks = vi.hoisted(() => ({
  postApiFillerLists: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

vi.mock('@/components/channel_config/ChannelLineupList.tsx', () => ({
  default: () => <div>Filler lineup list</div>,
}));

vi.mock('@/generated/sdk.gen.ts', () => ({
  postApiFillerLists: (...args: unknown[]) => mocks.postApiFillerLists(...args),
}));

const draftFiller: FillerList = {
  id: 'draft-filler-1',
  name: 'Bumpers',
  contentCount: 1,
};

const sampleProgram = makeContentProgram(
  makeMovie({ title: 'Bumper 1' }),
  15_000,
  'prog-1',
);

const renderPage = () =>
  renderWithProviders(
    <SnackbarProvider>
      <Suspense fallback={null}>
        <NewFillerPage />
      </Suspense>
    </SnackbarProvider>,
    {
      queryClient: seededQueryClient([
        [getApiStreamSelectionProfilesQueryKey(), []],
      ]),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
  setCurrentFillerList(draftFiller, [sampleProgram]);
});

describe('NewFillerPage', () => {
  test('creates a filler list and navigates back to the fillers list', async () => {
    mocks.postApiFillerLists.mockResolvedValue({ data: { id: 'created-1' } });

    const { user } = renderPage();
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(mocks.postApiFillerLists).toHaveBeenCalledWith({
        body: {
          name: 'Bumpers',
          programs: [expect.objectContaining({ id: 'prog-1' })],
          streamSelectionProfileId: null,
        },
        throwOnError: true,
      }),
    );
    expect(navigateMock).toHaveBeenCalledWith({ to: '/library/fillers' });
  });

  test('catches failed create, shows error snackbar, and does not navigate', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.postApiFillerLists.mockRejectedValue(new Error('network error'));

    const { user } = renderPage();
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(
      await screen.findByText(
        'Error creating filler list. Check browser console for details.',
      ),
    ).toBeVisible();
    expect(navigateMock).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
