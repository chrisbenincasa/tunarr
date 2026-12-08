import type { GetApiMediaSourcesResponse } from '../../web/src/generated/types.gen.ts';

type MediaSourceSettings = GetApiMediaSourcesResponse[number];

// Display-only Plex and Jellyfin servers for media source screenshots. The
// capture page serves these from a route handler, so the server never sees
// them.

const SCANNED_AT = Date.UTC(2026, 11, 7, 14, 30);

function library(
  id: string,
  name: string,
  mediaType: MediaSourceSettings['libraries'][number]['mediaType'],
  type: 'plex' | 'jellyfin',
  enabled: boolean,
): MediaSourceSettings['libraries'][number] {
  return {
    id,
    name,
    mediaType,
    lastScannedAt: enabled ? SCANNED_AT : undefined,
    externalKey: id,
    type,
    enabled,
    isLocked: false,
  };
}

export const REMOTE_SOURCES: MediaSourceSettings[] = [
  {
    id: 'd0c5d0c5-0000-4000-8000-000000000001',
    type: 'plex',
    name: 'Living Room Plex',
    uri: 'http://192.168.1.20:32400',
    accessToken: 'docs-screenshot-token',
    userId: null,
    username: null,
    sendPlayStatusUpdates: false,
    sendGuideUpdates: false,
    index: 0,
    pathReplacements: [{ serverPath: '/data/media', localPath: '/media' }],
    libraries: [
      library(
        'd0c5d0c5-1000-4000-8000-000000000001',
        'Movies',
        'movies',
        'plex',
        true,
      ),
      library(
        'd0c5d0c5-1000-4000-8000-000000000002',
        'TV Shows',
        'shows',
        'plex',
        true,
      ),
      library(
        'd0c5d0c5-1000-4000-8000-000000000003',
        'Cartoons',
        'shows',
        'plex',
        false,
      ),
      library(
        'd0c5d0c5-1000-4000-8000-000000000004',
        'Music',
        'tracks',
        'plex',
        false,
      ),
      library(
        'd0c5d0c5-1000-4000-8000-000000000005',
        'Commercials',
        'other_videos',
        'plex',
        false,
      ),
    ],
  },
  {
    id: 'd0c5d0c5-0000-4000-8000-000000000002',
    type: 'jellyfin',
    name: 'Jellyfin',
    uri: 'http://192.168.1.21:8096',
    accessToken: 'docs-screenshot-token',
    userId: null,
    username: null,
    sendPlayStatusUpdates: false,
    pathReplacements: [],
    libraries: [
      library(
        'd0c5d0c5-2000-4000-8000-000000000001',
        'Movies',
        'movies',
        'jellyfin',
        true,
      ),
      library(
        'd0c5d0c5-2000-4000-8000-000000000002',
        'Shows',
        'shows',
        'jellyfin',
        false,
      ),
    ],
  },
];
