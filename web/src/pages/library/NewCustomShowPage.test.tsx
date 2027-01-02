import { getApiStreamSelectionProfilesQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import { setCurrentCustomShow } from '@/store/customShowEditor/actions.ts';
import { makeContentProgram, makeMovie } from '@/test/programFixtures.ts';
import { navigateMock } from '@/test/routerMock.tsx';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import type { CustomShow, MediaSourceSettings, Playlist } from '@tunarr/types';
import { SnackbarProvider } from 'notistack';
import { Suspense } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NewCustomShowPage } from './NewCustomShowPage.tsx';

const mocks = vi.hoisted(() => ({
  createCustomShow: vi.fn(),
  getApiMediaSources: vi.fn(),
  playlists: [] as Playlist[],
}));

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

vi.mock('@/components/channel_config/ChannelLineupList.tsx', () => ({
  default: () => <div>Lineup list</div>,
}));

vi.mock('@/components/custom-shows/CustomShowSortToolsMenu.tsx', () => ({
  CustomShowSortToolsMenu: () => null,
}));

vi.mock('@/hooks/media-sources/useMediaSourcePlaylists.ts', () => ({
  useMediaSourcePlaylists: () => ({
    data: { result: mocks.playlists },
    isLoading: false,
    isError: false,
  }),
}));

vi.mock('@/generated/sdk.gen.ts', () => ({
  createCustomShow: (...args: unknown[]) => mocks.createCustomShow(...args),
  getApiMediaSources: (...args: unknown[]) => mocks.getApiMediaSources(...args),
}));

const sampleProgram = makeContentProgram(
  makeMovie({ title: 'Alien' }),
  7_020_000,
  'prog-1',
);

const embySource: MediaSourceSettings = {
  id: 'ms-emby',
  type: 'emby',
  name: 'My Emby',
  uri: 'http://emby.local',
  accessToken: 'token',
  userId: 'user-1',
  username: null,
  sendPlayStatusUpdates: false,
  libraries: [],
  pathReplacements: [],
};

const draftShow: CustomShow = {
  id: 'draft-1',
  name: 'New Sci-Fi',
  contentCount: 1,
  schedulableContentCount: 1,
  totalDuration: 7_020_000,
  isSyncing: false,
};

const renderPage = () =>
  renderWithProviders(
    <SnackbarProvider>
      <Suspense fallback={null}>
        <NewCustomShowPage />
      </Suspense>
    </SnackbarProvider>,
    {
      queryClient: seededQueryClient([
        [getApiStreamSelectionProfilesQueryKey(), []],
        [['settings', 'media-sources'], [embySource]],
      ]),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.playlists = [
    {
      type: 'playlist',
      uuid: 'pl-emby-uuid-1',
      externalId: 'pl-emby-1',
      title: 'Emby Sci-Fi',
      sourceType: 'emby',
      mediaSourceId: 'ms-emby',
      libraryId: 'lib-1',
    },
  ];
  mocks.getApiMediaSources.mockResolvedValue({ data: [embySource] });
  setCurrentCustomShow(draftShow, [
    {
      type: 'custom',
      customShowId: draftShow.id,
      id: 'prog-1',
      index: 0,
      duration: sampleProgram.duration,
      program: sampleProgram,
    },
  ]);
});

describe('NewCustomShowPage', () => {
  test('creates a manual playlist with programs and null sync fields', async () => {
    mocks.createCustomShow.mockResolvedValue({
      data: { id: 'created-1' },
    });

    const { user } = renderPage();
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(mocks.createCustomShow).toHaveBeenCalledWith({
        body: {
          name: 'New Sci-Fi',
          streamSelectionProfileId: null,
          programs: [
            expect.objectContaining({ id: 'prog-1', type: 'content' }),
          ],
          enableSync: false,
          syncMediaSourceId: null,
          syncMediaSourceType: null,
          syncExternalPlaylistId: null,
        },
        throwOnError: true,
      }),
    );
    expect(navigateMock).toHaveBeenCalledWith({ to: '/library/playlists' });
  });

  test('creates a synced playlist with Emby source type and omits programs', async () => {
    mocks.createCustomShow.mockResolvedValue({
      data: { id: 'created-2' },
    });

    const { user } = renderPage();
    await user.click(screen.getByRole('tab', { name: 'Sync' }));
    await user.click(screen.getByLabelText('Sync with external playlist'));

    const sourceInput = screen.getByRole('combobox');
    await user.click(sourceInput);
    await user.click(screen.getByRole('option', { name: 'My Emby' }));

    const comboboxes = screen.getAllByRole('combobox');
    const playlistInput = comboboxes[1];
    if (!playlistInput) {
      throw new Error('Expected playlist combobox to be rendered');
    }
    await user.click(playlistInput);
    await user.click(screen.getByRole('option', { name: 'Emby Sci-Fi' }));

    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(mocks.createCustomShow).toHaveBeenCalledWith({
        body: {
          name: 'New Sci-Fi',
          streamSelectionProfileId: null,
          enableSync: true,
          syncMediaSourceId: 'ms-emby',
          syncMediaSourceType: 'emby',
          syncExternalPlaylistId: 'pl-emby-1',
        },
        throwOnError: true,
      }),
    );
  });

  test('catches failed create, shows error snackbar, and does not navigate', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createCustomShow.mockRejectedValue(new Error('network error'));

    const { user } = renderPage();
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(
      await screen.findByText(
        'Error creating playlist. Check browser console for details.',
      ),
    ).toBeVisible();
    expect(navigateMock).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
