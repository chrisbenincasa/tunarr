import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Sdk from '../../generated/sdk.gen.ts';
import { useMediaSourcePlaylists } from './useMediaSourcePlaylists.ts';

const mocks = vi.hoisted(() => ({
  plex: vi.fn(),
  jellyfin: vi.fn(),
  emby: vi.fn(),
}));

vi.mock('../../generated/sdk.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  getApiPlexByMediaSourceIdPlaylists: mocks.plex,
  getJellyfinPlaylists: mocks.jellyfin,
  getApiEmbyByMediaSourceIdPlaylists: mocks.emby,
}));

function render(source: Parameters<typeof useMediaSourcePlaylists>[0]) {
  const queryClient = new QueryClient();
  return renderHook(() => useMediaSourcePlaylists(source), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe('useMediaSourcePlaylists', () => {
  beforeEach(() => {
    for (const [type, mock] of Object.entries(mocks)) {
      mock.mockReset().mockResolvedValue({ data: { result: [type] } });
    }
  });

  test.each(['plex', 'jellyfin', 'emby'] as const)(
    'reads %s playlists from that server type only',
    async (type) => {
      const { result } = render({ id: 'source-1', type });

      await waitFor(() =>
        expect(result.current.data).toEqual({ result: [type] }),
      );

      for (const [mockType, mock] of Object.entries(mocks)) {
        expect(mock).toHaveBeenCalledTimes(mockType === type ? 1 : 0);
      }
      expect(mocks[type]).toHaveBeenCalledWith(
        expect.objectContaining({ path: { mediaSourceId: 'source-1' } }),
      );
    },
  );

  test('sends nothing until a source is selected', () => {
    const { result } = render(undefined);

    expect(result.current.fetchStatus).toBe('idle');
  });
});
