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
import { beforeEach, describe, expect, test, vi } from 'vitest';
import EditFillerPage from './EditFillerPage.tsx';

const mocks = vi.hoisted(() => ({
  putApiFillerListsById: vi.fn(),
  fillerList: undefined as FillerList | undefined,
}));

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

vi.mock('@/routes/library/fillers_/$fillerId/edit.tsx', () => ({
  Route: {
    useParams: () => ({ fillerId: 'filler-1' }),
    useNavigate: () => navigateMock,
  },
}));

vi.mock('@/components/channel_config/ChannelLineupList.tsx', () => ({
  default: () => <div>Filler lineup list</div>,
}));

vi.mock('@/components/settings/UnsavedNavigationAlert.tsx', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useFillerLists.ts', () => ({
  useFillerListWithProgramming: () => [{ data: mocks.fillerList }],
}));

vi.mock('@/generated/sdk.gen.ts', () => ({
  putApiFillerListsById: (...args: unknown[]) =>
    mocks.putApiFillerListsById(...args),
}));

const sampleFiller: FillerList = {
  id: 'filler-1',
  name: '90s Commercials',
  contentCount: 1,
};

const sampleProgram = makeContentProgram(
  makeMovie({ title: 'Ad Break 1' }),
  30_000,
  'prog-1',
);

const renderPage = () =>
  renderWithProviders(
    <SnackbarProvider>
      <EditFillerPage />
    </SnackbarProvider>,
    {
      queryClient: seededQueryClient([
        [getApiStreamSelectionProfilesQueryKey(), []],
      ]),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fillerList = sampleFiller;
  setCurrentFillerList(sampleFiller, [sampleProgram]);
});

describe('EditFillerPage', () => {
  test('submits updated filler list payload and renders profile label/help once', async () => {
    mocks.putApiFillerListsById.mockResolvedValue({
      data: { ...sampleFiller, name: 'Retro Commercials' },
    });

    const { user } = renderPage();
    await user.click(screen.getByRole('tab', { name: 'General' }));

    expect(screen.getAllByText('Stream Selection Profile')).toHaveLength(1);
    expect(
      screen.getAllByText(
        'Chooses audio and subtitle streams when programs from this list play as filler.',
      ),
    ).toHaveLength(1);

    const nameInput = screen.getByLabelText('Name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Retro Commercials');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.putApiFillerListsById).toHaveBeenCalledWith({
        path: { id: 'filler-1' },
        body: {
          name: 'Retro Commercials',
          programs: [expect.objectContaining({ id: 'prog-1' })],
          streamSelectionProfileId: null,
        },
        throwOnError: true,
      }),
    );
  });

  test('catches failed save and shows an error snackbar', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.putApiFillerListsById.mockRejectedValue(new Error('save failed'));

    const { user } = renderPage();
    await user.click(screen.getByRole('tab', { name: 'General' }));
    await user.type(screen.getByLabelText('Name'), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(
        'Error saving filler list. Check browser console for details.',
      ),
    ).toBeVisible();
    errorSpy.mockRestore();
  });
});
