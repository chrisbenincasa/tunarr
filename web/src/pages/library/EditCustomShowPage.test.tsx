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
import { beforeEach, describe, expect, test, vi } from 'vitest';
import EditCustomShowPage from './EditCustomShowPage.tsx';

const mocks = vi.hoisted(() => ({
  putApiCustomShowsById: vi.fn(),
  getApiMediaSources: vi.fn(),
  syncCustomShow: vi.fn(),
  customShow: undefined as CustomShow | undefined,
  playlists: [] as Playlist[],
  playlistsFailed: false,
}));

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

vi.mock('@/routes/library/playlists_/$showId/edit.tsx', () => ({
  Route: {
    useParams: () => ({ showId: 'show-1' }),
    useNavigate: () => navigateMock,
  },
}));

vi.mock('@/components/channel_config/ChannelLineupList.tsx', () => ({
  default: () => <div>Lineup list</div>,
}));

vi.mock('@/components/custom-shows/CustomShowSortToolsMenu.tsx', () => ({
  CustomShowSortToolsMenu: () => null,
}));

vi.mock('@/components/settings/UnsavedNavigationAlert.tsx', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useCustomShows.ts', () => ({
  customShowQuery: (id: string) => ({
    queryKey: ['custom-shows', id],
    queryFn: () => Promise.resolve(mocks.customShow),
  }),
  useCustomShowWithProgramming: () => [{ data: mocks.customShow }],
}));

vi.mock('@/hooks/media-sources/useMediaSourcePlaylists.ts', () => ({
  useMediaSourcePlaylists: () => ({
    data: { result: mocks.playlists },
    isLoading: false,
    isError: mocks.playlistsFailed,
  }),
}));

vi.mock('@/generated/sdk.gen.ts', () => ({
  putApiCustomShowsById: (...args: unknown[]) =>
    mocks.putApiCustomShowsById(...args),
  getApiMediaSources: (...args: unknown[]) => mocks.getApiMediaSources(...args),
  syncCustomShow: (...args: unknown[]) => mocks.syncCustomShow(...args),
}));

const sampleProgram = makeContentProgram(
  makeMovie({ title: 'Blade Runner' }),
  7_020_000,
  'prog-1',
);

const jellyfinSource: MediaSourceSettings = {
  id: 'ms-jf',
  type: 'jellyfin',
  name: 'My Jellyfin',
  uri: 'http://jellyfin.local',
  accessToken: 'token',
  userId: 'user-1',
  username: null,
  sendPlayStatusUpdates: false,
  libraries: [],
  pathReplacements: [],
};

const syncedShow: CustomShow = {
  id: 'show-1',
  name: 'Synced Sci-Fi',
  contentCount: 1,
  schedulableContentCount: 1,
  totalDuration: 7_020_000,
  isSyncing: false,
  syncMediaSourceId: 'ms-jf',
  syncMediaSourceType: 'jellyfin',
  syncExternalPlaylistId: 'pl-1',
};

const renderPage = () =>
  renderWithProviders(
    <SnackbarProvider>
      <EditCustomShowPage />
    </SnackbarProvider>,
    {
      queryClient: seededQueryClient([
        [getApiStreamSelectionProfilesQueryKey(), []],
        [['settings', 'media-sources'], [jellyfinSource]],
      ]),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.customShow = syncedShow;
  mocks.playlists = [
    {
      type: 'playlist',
      uuid: 'pl-uuid-1',
      externalId: 'pl-1',
      title: 'Sci-Fi Favorites',
      sourceType: 'jellyfin',
      mediaSourceId: 'ms-jf',
      libraryId: 'lib-1',
    },
  ];
  mocks.playlistsFailed = false;
  mocks.getApiMediaSources.mockResolvedValue({ data: [jellyfinSource] });
  setCurrentCustomShow(syncedShow, [
    {
      type: 'custom',
      customShowId: syncedShow.id,
      id: 'prog-1',
      index: 0,
      duration: sampleProgram.duration,
      program: sampleProgram,
    },
  ]);
});

describe('EditCustomShowPage', () => {
  test('submits sync fields with media source type and omits programs when sync is enabled', async () => {
    mocks.putApiCustomShowsById.mockResolvedValue({
      data: { ...syncedShow, name: 'Updated Sci-Fi' },
    });

    const { user } = renderPage();
    await user.click(screen.getByRole('tab', { name: 'General' }));

    const nameInput = screen.getByLabelText('Name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Updated Sci-Fi');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.putApiCustomShowsById).toHaveBeenCalledWith({
        path: { id: 'show-1' },
        body: {
          name: 'Updated Sci-Fi',
          streamSelectionProfileId: null,
          enableSync: true,
          syncMediaSourceId: 'ms-jf',
          syncMediaSourceType: 'jellyfin',
          syncExternalPlaylistId: 'pl-1',
        },
        throwOnError: true,
      }),
    );
  });

  test('clears sync fields to null and sends programs when sync is disabled', async () => {
    mocks.putApiCustomShowsById.mockResolvedValue({
      data: {
        ...syncedShow,
        syncMediaSourceId: null,
        syncMediaSourceType: null,
        syncExternalPlaylistId: null,
      },
    });

    const { user } = renderPage();
    await user.click(screen.getByRole('tab', { name: 'Sync' }));
    await user.click(screen.getByLabelText('Sync with external playlist'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.putApiCustomShowsById).toHaveBeenCalledWith({
        path: { id: 'show-1' },
        body: {
          name: 'Synced Sci-Fi',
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
  });

  test('catches failed save and shows an error snackbar', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.putApiCustomShowsById.mockRejectedValue(new Error('500 failed'));

    const { user } = renderPage();
    await user.click(screen.getByRole('tab', { name: 'General' }));
    await user.type(screen.getByLabelText('Name'), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(
        'Error saving playlist. Check browser console for details.',
      ),
    ).toBeVisible();
    errorSpy.mockRestore();
  });

  test('renders Stream Selection Profile label and help text only once', async () => {
    const { user } = renderPage();
    await user.click(screen.getByRole('tab', { name: 'General' }));

    expect(screen.getAllByText('Stream Selection Profile')).toHaveLength(1);
    expect(
      screen.getAllByText(
        'Chooses audio and subtitle streams for programs scheduled from this playlist.',
      ),
    ).toHaveLength(1);
  });
});
