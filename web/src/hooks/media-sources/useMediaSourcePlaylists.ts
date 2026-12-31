import { useQuery } from '@tanstack/react-query';
import type { RemoteMediaSourceSettings } from '@tunarr/types';
import {
  getApiEmbyByMediaSourceIdPlaylists,
  getApiPlexByMediaSourceIdPlaylists,
  getJellyfinPlaylists,
} from '../../generated/sdk.gen.ts';

type PlaylistSource = Pick<RemoteMediaSourceSettings, 'id' | 'type'>;

async function fetchPlaylists({ id, type }: PlaylistSource) {
  const options = {
    path: { mediaSourceId: id },
    throwOnError: true,
  } as const;

  switch (type) {
    case 'plex':
      return (await getApiPlexByMediaSourceIdPlaylists(options)).data;
    case 'jellyfin':
      return (await getJellyfinPlaylists(options)).data;
    case 'emby':
      return (await getApiEmbyByMediaSourceIdPlaylists(options)).data;
  }
}

export function useMediaSourcePlaylists(source: PlaylistSource | undefined) {
  return useQuery({
    queryKey: [source?.type, source?.id, 'playlists'],
    queryFn: () => {
      if (!source) {
        throw new Error('Cannot fetch playlists without a media source');
      }
      return fetchPlaylists(source);
    },
    enabled: !!source,
  });
}
