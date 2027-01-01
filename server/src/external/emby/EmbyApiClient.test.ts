import { Result } from '@/types/result.js';
import {
  EmbyItemSchema,
  type EmbyItem,
  type EmbyMediaStream,
} from '@tunarr/types/emby';
import { describe, expect, it, vi } from 'vitest';
import type { MediaStream } from '../../types/Media.ts';
import { EmbyApiClient } from './EmbyApiClient.ts';

const { fakeLogger } = vi.hoisted(() => {
  const fakeLogger = {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    child: () => fakeLogger,
  };
  return { fakeLogger };
});

vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: { child: () => fakeLogger, root: fakeLogger },
}));

vi.mock('@/util/version.js', () => ({
  getTunarrVersion: () => '1.0.0-test',
}));

const ITEM_ID = 'emby-movie-1';

function makeMinimalEmbyClient(userId: string | null = 'user-1') {
  const canonicalizer = {
    getCanonicalId: (item: { Id: string }) => `emby://item/${item.Id}`,
  };

  return new EmbyApiClient(canonicalizer as never, {
    mediaSource: {
      uuid: 'media-source-emby-1',
      name: 'Test Emby' as never,
      type: 'emby',
      uri: 'http://localhost:8096',
      accessToken: 'test-token',
      userId,
      libraries: [],
    } as never,
  });
}

describe('EmbyApiClient whole-millisecond duration flooring', () => {
  // 14,781,257,330 ticks = 1,478,125.733 ms -> must floor to 1,478,125 ms.
  const fractionalTicks = 14_781_257_330;
  const expectedMs = 1_478_125;

  const videoMediaSources = [
    {
      Id: 'source-1',
      Path: '/media/item.mkv',
      RunTimeTicks: fractionalTicks,
      MediaStreams: [
        {
          Type: 'Video',
          Index: 0,
          Codec: 'h264',
          Width: 1920,
          Height: 1080,
          AspectRatio: '16:9',
          IsExternal: false,
        },
      ],
    },
  ];

  it('floors movie duration and mediaItem duration', async () => {
    const client = makeMinimalEmbyClient();
    vi.spyOn(client, 'getItem').mockResolvedValue(
      Result.success({
        Id: 'movie-1',
        Name: 'Fractional Movie',
        Type: 'Movie',
        RunTimeTicks: fractionalTicks,
        MediaSources: videoMediaSources,
      } as never),
    );

    const result = await client.getMovie('movie-1');
    expect(result.isSuccess()).toBe(true);
    expect(result.get().duration).toBe(expectedMs);
    expect(result.get().mediaItem?.duration).toBe(expectedMs);
  });

  it('floors episode duration', async () => {
    const client = makeMinimalEmbyClient();
    vi.spyOn(client, 'getItem').mockResolvedValue(
      Result.success({
        Id: 'ep-1',
        Name: 'Pilot',
        Type: 'Episode',
        RunTimeTicks: fractionalTicks,
        MediaSources: videoMediaSources,
      } as never),
    );

    const result = await client.getEpisode('ep-1');
    expect(result.isSuccess()).toBe(true);
    expect(result.get().duration).toBe(expectedMs);
  });

  it('floors music track duration', async () => {
    const client = makeMinimalEmbyClient();
    vi.spyOn(client, 'getItem').mockResolvedValue(
      Result.success({
        Id: 'track-1',
        Name: 'Song',
        Type: 'Audio',
        RunTimeTicks: fractionalTicks,
        MediaSources: [
          {
            Id: 'source-1',
            Path: '/media/song.flac',
            RunTimeTicks: fractionalTicks,
            MediaStreams: [
              {
                Type: 'Audio',
                Index: 0,
                Codec: 'flac',
                IsExternal: false,
              },
            ],
          },
        ],
      } as never),
    );

    const result = await client.getMusicTrack('track-1');
    expect(result.isSuccess()).toBe(true);
    expect(result.get().duration).toBe(expectedMs);
  });

  it('floors music video and other video durations', async () => {
    const client = makeMinimalEmbyClient();
    const getItemSpy = vi.spyOn(client, 'getItem');

    getItemSpy.mockResolvedValueOnce(
      Result.success({
        Id: 'mv-1',
        Name: 'Music Video',
        Type: 'MusicVideo',
        RunTimeTicks: fractionalTicks,
        MediaSources: videoMediaSources,
      } as never),
    );
    const mvResult = await client.getMusicVideo('mv-1');
    expect(mvResult.isSuccess()).toBe(true);
    expect(mvResult.get().duration).toBe(expectedMs);

    getItemSpy.mockResolvedValueOnce(
      Result.success({
        Id: 'ov-1',
        Name: 'Other Video',
        Type: 'Video',
        RunTimeTicks: fractionalTicks,
        MediaSources: videoMediaSources,
      } as never),
    );
    const ovResult = await client.getVideo('ov-1');
    expect(ovResult.isSuccess()).toBe(true);
    expect(ovResult.get().duration).toBe(expectedMs);
  });
});

function movieWithStreams(streams: EmbyMediaStream[]): EmbyItem {
  return {
    Id: ITEM_ID,
    Name: 'Rain Man',
    Type: 'Movie',
    RunTimeTicks: 80_000_000_000,
    MediaSources: [
      {
        Id: 'source-1',
        Protocol: 'File',
        Path: '/movies/Rain Man (1988).mkv',
        RunTimeTicks: 80_000_000_000,
        MediaStreams: [
          {
            Type: 'Video',
            Index: 0,
            Codec: 'h264',
            Width: 1920,
            Height: 1080,
          },
          ...streams,
        ],
      },
    ],
  };
}

async function canonicalizedStreams(
  streams: EmbyMediaStream[],
): Promise<MediaStream[]> {
  const client = makeMinimalEmbyClient();
  vi.spyOn(client, 'getItem').mockResolvedValue(
    Result.success(movieWithStreams(streams)),
  );

  const result = await client.getMovie(ITEM_ID);
  if (!result.isSuccess()) {
    throw new Error('expected a success');
  }
  return result.get().mediaItem?.streams ?? [];
}

describe('EmbyApiClient stream titles', () => {
  it("stores the file's track title for audio and subtitles", async () => {
    const streams = await canonicalizedStreams([
      {
        Type: 'Audio',
        Index: 1,
        Codec: 'aac',
        Channels: 2,
        Language: 'eng',
        Title: 'Commentary by director Barry Levinson',
        DisplayTitle: 'English AAC stereo',
      },
      {
        Type: 'Subtitle',
        Index: 2,
        Codec: 'srt',
        Language: 'eng',
        Title: 'English SDH',
        DisplayTitle: 'English (SRT)',
      },
    ]);

    expect(streams.find((s) => s.streamType === 'audio')?.title).toBe(
      'Commentary by director Barry Levinson',
    );
    expect(streams.find((s) => s.streamType === 'subtitles')?.title).toBe(
      'English SDH',
    );
  });

  it('falls back to the display title when the track has no title', async () => {
    const streams = await canonicalizedStreams([
      {
        Type: 'Audio',
        Index: 1,
        Codec: 'ac3',
        Channels: 6,
        DisplayTitle: 'English AC3 5.1',
      },
      {
        Type: 'Subtitle',
        Index: 2,
        Codec: 'srt',
        DisplayTitle: 'English (SRT)',
      },
    ]);

    expect(streams.find((s) => s.streamType === 'audio')?.title).toBe(
      'English AC3 5.1',
    );
    expect(streams.find((s) => s.streamType === 'subtitles')?.title).toBe(
      'English (SRT)',
    );
  });

  it('falls back to the display title when the track title is empty', async () => {
    const streams = await canonicalizedStreams([
      {
        Type: 'Audio',
        Index: 1,
        Codec: 'aac',
        Channels: 2,
        Title: '',
        DisplayTitle: 'English AAC stereo',
      },
      {
        Type: 'Subtitle',
        Index: 2,
        Codec: 'srt',
        Title: '',
        DisplayTitle: 'English (SRT)',
      },
    ]);

    expect(streams.find((s) => s.streamType === 'audio')?.title).toBe(
      'English AAC stereo',
    );
    expect(streams.find((s) => s.streamType === 'subtitles')?.title).toBe(
      'English (SRT)',
    );
  });
});

describe('EmbyApiClient other video metadata', () => {
  it('maps Overview to summary', async () => {
    const client = makeMinimalEmbyClient();
    vi.spyOn(client, 'doTypeCheckedGet' as never).mockResolvedValue(
      Result.success({
        Items: [
          EmbyItemSchema.parse({
            Id: 'other-video-1',
            Name: 'Filler Clip',
            Type: 'Video',
            RunTimeTicks: 60_000 * 10_000,
            Overview: 'An Emby overview',
            MediaSources: [
              {
                Protocol: 'File',
                Path: '/media/filler.mkv',
                MediaStreams: [
                  {
                    Type: 'Video',
                    Index: 0,
                    Codec: 'h264',
                    Width: 1920,
                    Height: 1080,
                  },
                ],
              },
            ],
          }),
        ],
        TotalRecordCount: 1,
        StartIndex: 0,
      }) as never,
    );

    const result = await client.getVideo('other-video-1');

    expect(result.isSuccess()).toBe(true);
    expect(result.get().summary).toBe('An Emby overview');
  });
});

describe('EmbyApiClient playlists', () => {
  const audio = (id: string, extra: Record<string, unknown> = {}) => ({
    Id: id,
    Name: `Song ${id}`,
    Type: 'Audio',
    MediaType: 'Audio',
    RunTimeTicks: 10_000_000,
    MediaSources: [
      {
        Id: 'source-1',
        Path: '/media/song.flac',
        RunTimeTicks: 10_000_000,
        MediaStreams: [
          { Type: 'Audio', Index: 0, Codec: 'flac', IsExternal: false },
        ],
      },
    ],
    ...extra,
  });

  type Request = { path: string; params: Record<string, unknown> };

  // Serves `items` in pages, and fails the request that starts at `failAt`.
  // Replaces only the HTTP call, so responses still go through the schema.
  function mockPages(client: EmbyApiClient, items: unknown[], failAt?: number) {
    const requests: Request[] = [];
    vi.spyOn(client, 'doRequest' as never).mockImplementation(((config: {
      url: string;
      params: Record<string, unknown>;
    }) => {
      requests.push({ path: config.url, params: config.params });
      const start = (config.params['startIndex'] as number | undefined) ?? 0;
      const limit =
        (config.params['limit'] as number | undefined) ?? items.length;
      if (start === failAt) {
        return Promise.reject(new Error('boom'));
      }
      return Promise.resolve({
        Items: items.slice(start, start + limit),
        TotalRecordCount: items.length,
      });
    }) as never);
    return requests;
  }

  it('lists playlists without photo and book playlists', async () => {
    const client = makeMinimalEmbyClient();
    const requests = mockPages(client, [
      {
        Id: 'p1',
        Name: 'Movies',
        Type: 'Playlist',
        MediaType: 'Video',
        ChildCount: 3,
      },
      { Id: 'p2', Name: 'Photos', Type: 'Playlist', MediaType: 'Photo' },
      { Id: 'p3', Name: 'Books', Type: 'Playlist', MediaType: 'Book' },
      { Id: 'p4', Name: 'Songs', Type: 'Playlist', MediaType: 'Audio' },
    ]);

    const playlists = (await client.getPlaylists()).get().result;

    expect(playlists.map((p) => [p.externalId, p.title, p.childCount])).toEqual(
      [
        ['p1', 'Movies', 3],
        ['p4', 'Songs', undefined],
      ],
    );
    expect(requests[0]?.params).toMatchObject({
      userId: 'user-1',
      includeItemTypes: 'Playlist',
    });
  });

  it('reads every page of a playlist in order and keeps repeated items', async () => {
    const client = makeMinimalEmbyClient();
    const ids = [...Array(120).keys()].map((i) => `t${i}`).concat('t0');
    const requests = mockPages(
      client,
      ids.map((id) => audio(id)),
    );

    const items = (await client.getPlaylistItems('p1')).get();

    expect(items.map((i) => i.externalId)).toEqual(ids);
    expect(requests.map((r) => [r.path, r.params['startIndex']])).toEqual([
      ['/Playlists/p1/Items', 0],
      ['/Playlists/p1/Items', 50],
      ['/Playlists/p1/Items', 100],
    ]);
  });

  it('fails the whole read when a later page fails', async () => {
    const client = makeMinimalEmbyClient();
    mockPages(
      client,
      [...Array(120).keys()].map((i) => audio(`t${i}`)),
      50,
    );

    expect((await client.getPlaylistItems('p1')).isFailure()).toBe(true);
  });

  it('fails when a response does not match the schema', async () => {
    const client = makeMinimalEmbyClient();
    mockPages(client, [{ Name: 'No ID', Type: 'Audio', MediaType: 'Audio' }]);

    for (const result of [
      await client.getPlaylists(),
      await client.getPlaylistItems('p1'),
    ]) {
      expect(result.isFailure() && result.error).toMatchObject({
        type: 'parse_error',
      });
    }
  });

  it('drops items that are not playable programs', async () => {
    const client = makeMinimalEmbyClient();
    mockPages(client, [
      { Id: 'series-1', Name: 'A Show', Type: 'Series', MediaType: 'Unknown' },
      { Id: 'photo-1', Name: 'A Photo', Type: 'Photo', MediaType: 'Photo' },
      audio('t1'),
    ]);

    const items = (await client.getPlaylistItems('p1')).get();

    expect(items.map((i) => i.externalId)).toEqual(['t1']);
  });

  it('fails without a request when the media source has no user', async () => {
    const client = makeMinimalEmbyClient(null);
    const requests = mockPages(client, []);

    expect((await client.getPlaylists()).isFailure()).toBe(true);
    expect((await client.getPlaylistItems('p1')).isFailure()).toBe(true);
    expect(requests).toEqual([]);
  });

  it('sends the user when it reads ancestors', async () => {
    const client = makeMinimalEmbyClient();
    const requests = mockPages(client, []);

    await client.getItemAncestors('t1');

    expect(requests).toEqual([
      { path: '/Items/t1/Ancestors', params: { userId: 'user-1' } },
    ]);
  });

  // With a user, Emby returns nothing for an artist or album ID unless the
  // request names the type.
  it('names the item type when it looks up an artist or album', async () => {
    const client = makeMinimalEmbyClient();
    const requests = mockPages(client, []);

    await client.getMusicArtist('artist-1');
    await client.getMusicAlbum('album-1');

    expect(
      requests.map(({ params }) => [params['ids'], params['includeItemTypes']]),
    ).toEqual([
      ['artist-1', 'MusicArtist'],
      ['album-1', 'MusicAlbum'],
    ]);
  });

  it('joins the album and the album artist to a track', async () => {
    const client = makeMinimalEmbyClient();
    vi.spyOn(client, 'getItem').mockResolvedValue(
      Result.success(
        audio('t1', {
          Album: 'An Album',
          AlbumId: 'album-1',
          AlbumArtists: [{ Id: 'album-artist', Name: 'Band' }],
          ArtistItems: [{ Id: 'guest', Name: 'Guest' }],
        }) as never,
      ),
    );

    const track = (await client.getMusicTrack('t1')).get();

    expect(track.artist).toMatchObject({
      externalId: 'album-artist',
      title: 'Band',
    });
    expect(track.album).toMatchObject({
      externalId: 'album-1',
      title: 'An Album',
    });
  });

  it('uses the track artist when there is no album artist', async () => {
    const client = makeMinimalEmbyClient();
    vi.spyOn(client, 'getItem').mockResolvedValue(
      Result.success(
        audio('t1', {
          AlbumArtists: [],
          ArtistItems: [{ Id: 'solo', Name: 'Solo' }],
        }) as never,
      ),
    );

    const track = (await client.getMusicTrack('t1')).get();

    expect(track.artist?.externalId).toBe('solo');
    expect(track.album).toBeUndefined();
  });
});
