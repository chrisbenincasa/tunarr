import { renderWithProviders, screen, waitFor } from '@/test/utils';
import type { JellyfinServerSettings } from '@tunarr/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { JellyfinServerEditDialog } from './JelllyfinServerEditDialog.tsx';

const mutate = vi.fn();

vi.mock('@/hooks/media-sources/useMediaSourceBackendStatus', () => ({
  useMediaSourceBackendStatus: () => ({
    data: { healthy: true },
    isLoading: false,
  }),
}));

vi.mock('@/hooks/media-sources/mediaSourceHooks.ts', () => ({
  useCreateMediaSource: () => ({ mutate: vi.fn() }),
  useUpdateMediaSource: () => ({ mutate }),
}));

vi.mock('@/hooks/jellyfin/useJellyfinLogin.ts', () => ({
  jellyfinLogin: vi.fn(),
}));

// The API never returns the stored token, so an existing source arrives
// without one.
const server: JellyfinServerSettings = {
  id: 'jellyfin-1',
  type: 'jellyfin',
  name: 'MyJellyfin',
  uri: 'http://jellyfin.local:8096',
  accessToken: undefined,
  userId: 'user-1',
  username: null,
  sendPlayStatusUpdates: false,
  pathReplacements: [],
  libraries: [],
};

const UriChangeMessage =
  'A new URL needs a new access token, or your Jellyfin username and password.';

function renderDialog() {
  return renderWithProviders(
    <JellyfinServerEditDialog open onClose={vi.fn()} server={server} />,
  );
}

describe('JellyfinServerEditDialog editing an existing server', () => {
  beforeEach(() => {
    mutate.mockReset();
  });

  test('asks for a credential when only the URL changes', async () => {
    const { user } = renderDialog();

    const url = screen.getByLabelText('URL');
    await user.clear(url);
    await user.type(url, 'http://new-jellyfin.local:8096');

    expect(await screen.findByText(UriChangeMessage)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled(),
    );
    expect(mutate).not.toHaveBeenCalled();
  });

  test('saves a URL change that comes with a new access token', async () => {
    const { user } = renderDialog();

    const url = screen.getByLabelText('URL');
    await user.clear(url);
    await user.type(url, 'http://new-jellyfin.local:8096');
    await user.type(screen.getByLabelText('Access Token'), 'new-token');

    const update = screen.getByRole('button', { name: 'Update' });
    await waitFor(() => expect(update).toBeEnabled());
    expect(screen.queryByText(UriChangeMessage)).not.toBeInTheDocument();

    await user.click(update);

    await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({
      body: {
        uri: 'http://new-jellyfin.local:8096',
        accessToken: 'new-token',
      },
    });
  });

  test('saves other edits without a credential', async () => {
    const { user } = renderDialog();

    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'RenamedJellyfin');

    const update = screen.getByRole('button', { name: 'Update' });
    await waitFor(() => expect(update).toBeEnabled());
    await user.click(update);

    await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({
      body: { name: 'RenamedJellyfin', accessToken: undefined },
    });
    expect(screen.queryByText(UriChangeMessage)).not.toBeInTheDocument();
  });
});
