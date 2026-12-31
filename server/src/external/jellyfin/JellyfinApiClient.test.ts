import { Result } from '@/types/result.js';
import {
  JellyfinItem,
  type JellyfinItem as ApiJellyfinItem,
} from '@tunarr/types/jellyfin';
import { describe, expect, it, vi } from 'vitest';
import type { MediaStream } from '../../types/Media.ts';
import movieWithExternalSubtitles from './__fixtures__/movie-with-external-subtitles.json' with { type: 'json' };
import {
  getJellyfinItemPersonMap,
  JellyfinApiClient,
} from './JellyfinApiClient.js';

const mediaSourceUrl = 'http://jellyfin.example';

type JellyfinPersonInput = NonNullable<ApiJellyfinItem['People']>[number];

function person(
  partial: Partial<JellyfinPersonInput> & Pick<JellyfinPersonInput, 'Id'>,
): JellyfinPersonInput {
  return partial as JellyfinPersonInput;
}

describe('getJellyfinItemPersonMap', () => {
  it('omits people with empty, whitespace, or missing names', () => {
    const mapping = getJellyfinItemPersonMap(
      {
        People: [
          person({
            Id: '1',
            Name: 'Alice',
            Type: 'Actor',
            Role: 'Hero',
          }),
          person({ Id: '2', Name: '', Type: 'Actor' }),
          person({ Id: '3', Type: 'Actor' }),
          person({ Id: '4', Name: 'Bob', Type: 'Writer' }),
          person({ Id: '5', Name: '', Type: 'Writer' }),
          person({ Id: '6', Name: 'Carol', Type: 'Director' }),
          person({ Id: '7', Name: '   ', Type: 'Director' }),
        ],
      } as ApiJellyfinItem,
      mediaSourceUrl,
    );

    expect(mapping.actor).toEqual([
      {
        name: 'Alice',
        role: 'Hero',
        thumb: `${mediaSourceUrl}/Items/1/Images/Primary`,
        order: 0,
      },
    ]);
    expect(mapping.writer).toEqual([
      {
        name: 'Bob',
        thumb: `${mediaSourceUrl}/Items/4/Images/Primary`,
      },
    ]);
    expect(mapping.director).toEqual([
      {
        name: 'Carol',
        thumb: `${mediaSourceUrl}/Items/6/Images/Primary`,
      },
    ]);
  });

  it('preserves actor order indexes from the unfiltered people list', () => {
    const mapping = getJellyfinItemPersonMap(
      {
        People: [
          person({ Id: '1', Name: 'Alice', Type: 'Actor' }),
          person({ Id: '2', Name: '', Type: 'Actor' }),
          person({ Id: '3', Name: 'Dave', Type: 'Actor' }),
        ],
      } as ApiJellyfinItem,
      mediaSourceUrl,
    );

    expect(mapping.actor?.map((actor) => [actor.name, actor.order])).toEqual([
      ['Alice', 0],
      ['Dave', 2],
    ]);
  });
});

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

const ITEM_ID = '856ca382f09d9481464c88baca4862f0';

function makeMinimalJellyfinClient(userId: string | null = null) {
  const canonicalizer = {
    getCanonicalId: (item: { Id: string }) => `jellyfin://movie/${item.Id}`,
  };

  return new JellyfinApiClient(canonicalizer as never, {
    mediaSource: {
      uuid: 'media-source-1',
      name: 'Test Jellyfin' as never,
      type: 'jellyfin',
      uri: 'http://localhost:8096',
      accessToken: 'test-token',
      userId,
      libraries: [],
    } as never,
  });
}

async function canonicalizedStreams(): Promise<MediaStream[]> {
  const client = makeMinimalJellyfinClient();
  vi.spyOn(client, 'getRawItem').mockResolvedValue(
    Result.success(movieWithExternalSubtitles as never),
  );

  const result = await client.getMovie(ITEM_ID);
  expect(result.isSuccess()).toBe(true);
  return result.get().mediaItem?.streams ?? [];
}

// Real /Items response for a movie whose two English SRT sidecars are reported
// by Jellyfin as external streams at container indexes 0 and 1, ahead of the
// video (2), audio (3) and five embedded PGS subtitle streams (4-8).
describe('JellyfinApiClient external subtitle canonicalization', () => {
  it('offsets container streams past the leading external streams', async () => {
    const streams = await canonicalizedStreams();

    // Two leading external streams => offset of 2.
    expect(streams.find((s) => s.streamType === 'video')?.index).toBe(0);
    expect(streams.find((s) => s.streamType === 'audio')?.index).toBe(1);
    expect(
      streams.filter((s) => s.streamType === 'subtitles').map((s) => s.index),
    ).toEqual([2, 3, 4, 5, 6]);
  });

  it('records both external subtitles as external_subtitles streams', async () => {
    const streams = await canonicalizedStreams();

    expect(
      streams.filter((s) => s.streamType === 'external_subtitles'),
    ).toHaveLength(2);
  });

  it('gives each external subtitle a delivery route built from its raw index', async () => {
    const streams = await canonicalizedStreams();

    // Jellyfin's /Videos/{itemId}/{mediaSourceId}/Subtitles/{index}/Stream.{format}
    // route takes the raw MediaStream.Index (0 and 1), not the offset-adjusted
    // one -- which is exactly why the adjusted index cannot address these.
    expect(
      streams
        .filter((s) => s.streamType === 'external_subtitles')
        .map((s) => s.externalKey),
    ).toEqual([
      `/Videos/${ITEM_ID}/${ITEM_ID}/Subtitles/0/Stream.srt`,
      `/Videos/${ITEM_ID}/${ITEM_ID}/Subtitles/1/Stream.srt`,
    ]);
  });

  it('records where the subtitle files live on the media source', async () => {
    const streams = await canonicalizedStreams();

    // Usable directly only if Tunarr can see the same storage, which is why it
    // is kept separately from the route above.
    expect(
      streams
        .filter((s) => s.streamType === 'external_subtitles')
        .map((s) => s.fileName),
    ).toEqual([
      '/data/media/movies/The 40 Year Old Virgin (2005)/The 40 Year Old Virgin (2005) {imdb-tt0405422} {edition-Extended} [Bluray-1080p][DTS-HD MA 5.1][h264]-REFRACTiON.en.hi.srt',
      '/data/media/movies/The 40 Year Old Virgin (2005)/The 40 Year Old Virgin (2005) {imdb-tt0405422} {edition-Extended} [Bluray-1080p][DTS-HD MA 5.1][h264]-REFRACTiON.en.srt',
    ]);
  });

  it('collapses both external subtitle indexes to 0, so they cannot be told apart by index', async () => {
    const streams = await canonicalizedStreams();

    // Documents why external subtitles are addressed by delivery path: after
    // the offset is applied both land on 0, colliding with each other and with
    // the video stream.
    expect(
      streams
        .filter((s) => s.streamType === 'external_subtitles')
        .map((s) => s.index),
    ).toEqual([0, 0]);
  });

  it('keeps the hearing-impaired flag that tells the two English sidecars apart', async () => {
    const streams = await canonicalizedStreams();

    // Both sidecars are English SRT and neither is flagged default, so `sdh` is
    // the only thing distinguishing them.
    expect(
      streams
        .filter((s) => s.streamType === 'external_subtitles')
        .map((s) => s.sdh),
    ).toEqual([true, false]);
  });

  it('does not set either location on embedded subtitle streams', async () => {
    const streams = await canonicalizedStreams();

    for (const stream of streams.filter((s) => s.streamType === 'subtitles')) {
      expect(stream.fileName).toBeUndefined();
      expect(stream.externalKey).toBeUndefined();
    }
  });
});

// Fake /Items that replaces collection members with their BoxSet unless the
// request sends collapseBoxSetItems=false. Jellyfin does this when its "Group
// into collections" settings are on, and Jellyfin 12 also does it for any
// request without a user.
function mockJellyfinWithCollection(
  client: JellyfinApiClient,
  standalone: unknown[],
  members: unknown[],
  boxSet: unknown,
) {
  return vi.spyOn(client, 'doTypeCheckedGet' as never).mockImplementation(((
    _path: string,
    _schema: unknown,
    config: { params: Record<string, unknown> },
  ) => {
    const items =
      config.params['collapseBoxSetItems'] === 'false'
        ? [...standalone, ...members]
        : [...standalone, boxSet];
    const start = (config.params['startIndex'] as number | undefined) ?? 0;
    const limit = (config.params['limit'] as number | undefined) ?? 50;
    return Promise.resolve(
      Result.success({
        Items: items.slice(start, start + limit),
        TotalRecordCount: items.length,
        StartIndex: start,
      }),
    );
  }) as never);
}

const boxSet = { Id: 'boxset-1', Name: 'Korean Dramas', Type: 'BoxSet' };

function movie(id: string, name: string) {
  return { ...movieWithExternalSubtitles, Id: id, Name: name };
}

function series(id: string, name: string) {
  return { Id: id, Name: name, Type: 'Series' };
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

describe('JellyfinApiClient library scans with Jellyfin collections', () => {
  it('returns movies that belong to a collection', async () => {
    const client = makeMinimalJellyfinClient();
    mockJellyfinWithCollection(
      client,
      [movie('m1', 'Standalone')],
      [movie('m2', 'Member One'), movie('m3', 'Member Two')],
      boxSet,
    );

    const movies = await collect(client.getMovieLibraryContents('library-1'));

    expect(movies.map((m) => m.title)).toEqual([
      'Standalone',
      'Member One',
      'Member Two',
    ]);
  });

  it('returns shows that belong to a collection', async () => {
    const client = makeMinimalJellyfinClient();
    mockJellyfinWithCollection(
      client,
      [series('s1', 'Standalone')],
      [series('s2', 'Member')],
      boxSet,
    );

    const shows = await collect(client.getTvShowLibraryContents('library-1'));

    expect(shows.map((s) => s.title)).toEqual(['Standalone', 'Member']);
  });
});

// Fake /Items for the children of one BoxSet. A recursive query also returns
// what sits under each member (here, `nested`); a non-recursive one returns
// only the members. Records every request so tests can count them.
function mockJellyfinBoxSetChildren(
  client: JellyfinApiClient,
  boxSetId: string,
  members: unknown[],
  nested: unknown[],
) {
  const requests: Record<string, unknown>[] = [];
  vi.spyOn(client, 'doTypeCheckedGet' as never).mockImplementation(((
    _path: string,
    _schema: unknown,
    config: { params: Record<string, unknown> },
  ) => {
    requests.push(config.params);
    const items =
      config.params['parentId'] !== boxSetId
        ? []
        : config.params['recursive'] === 'false'
          ? members
          : [...members, ...nested];
    const start = (config.params['startIndex'] as number | undefined) ?? 0;
    const limit = (config.params['limit'] as number | undefined) ?? 50;
    return Promise.resolve(
      Result.success({
        Items: items.slice(start, start + limit),
        TotalRecordCount: items.length,
        StartIndex: start,
      }),
    );
  }) as never);
  return requests;
}

describe('JellyfinApiClient collection items', () => {
  it('requests each page of a collection once', async () => {
    const client = makeMinimalJellyfinClient();
    const requests = mockJellyfinBoxSetChildren(
      client,
      'boxset-1',
      Array.from({ length: 120 }, (_, i) => series(`s${i}`, `Show ${i}`)),
      [],
    );

    const items = await collect(client.getCollectionItems('boxset-1', 50));

    expect(items).toHaveLength(120);
    expect(requests.map((params) => params['startIndex'])).toEqual([
      0, 50, 100,
    ]);
  });

  it('returns only the direct members of a collection', async () => {
    const client = makeMinimalJellyfinClient();
    const requests = mockJellyfinBoxSetChildren(
      client,
      'boxset-1',
      [series('s1', 'Member Show'), movie('m1', 'Member Movie')],
      [series('nested-1', 'Not A Member')],
    );

    const items = await collect(client.getCollectionItems('boxset-1'));

    expect(items.map((item) => item.externalId)).toEqual(['s1', 'm1']);
    expect(requests.every((params) => params['recursive'] === 'false')).toBe(
      true,
    );
  });

  it('stops when a page comes back empty', async () => {
    const client = makeMinimalJellyfinClient();
    const requests: Record<string, unknown>[] = [];
    vi.spyOn(client, 'doTypeCheckedGet' as never).mockImplementation(((
      _path: string,
      _schema: unknown,
      config: { params: Record<string, unknown> },
    ) => {
      requests.push(config.params);
      // Reports more items than it ever returns.
      return Promise.resolve(
        Result.success({ Items: [], TotalRecordCount: 500, StartIndex: 0 }),
      );
    }) as never);

    const items = await collect(client.getCollectionItems('boxset-1', 50));

    expect(items).toEqual([]);
    expect(requests).toHaveLength(1);
  });
});

// Jellyfin 12 answers /Artists/AlbumArtists with a total of 0 and no items when
// the request sends includeItemTypes=MusicArtist. Only that endpoint lists
// artists, so any other path gets no items.
function mockJellyfinAlbumArtists(
  client: JellyfinApiClient,
  artists: unknown[],
) {
  return vi.spyOn(client, 'doTypeCheckedGet' as never).mockImplementation(((
    path: string,
    _schema: unknown,
    config: { params: Record<string, unknown> },
  ) => {
    const matching =
      path === '/Artists/AlbumArtists' &&
      config.params['includeItemTypes'] === undefined
        ? artists
        : [];
    const start = (config.params['startIndex'] as number | undefined) ?? 0;
    const limit = (config.params['limit'] as number | undefined) ?? 50;
    return Promise.resolve(
      Result.success({
        Items: matching.slice(start, start + limit),
        TotalRecordCount: matching.length,
        StartIndex: start,
      }),
    );
  }) as never);
}

describe('JellyfinApiClient music library scans', () => {
  it('returns every album artist, not only the first page', async () => {
    const client = makeMinimalJellyfinClient();
    mockJellyfinAlbumArtists(
      client,
      Array.from({ length: 120 }, (_, i) => ({
        Id: `artist-${i}`,
        Name: `Artist ${i}`,
        Type: 'MusicArtist',
      })),
    );

    const artists = await collect(
      client.getMusicLibraryContents('library-1', 50),
    );

    expect(artists).toHaveLength(120);
  });
});

describe('JellyfinApiClient whole-millisecond duration flooring', () => {
  // 14,781,257,330 ticks = 1,478,125.733 ms -> must floor to 1,478,125 ms.
  const fractionalTicks = 14_781_257_330;
  const expectedMs = 1_478_125;

  const baseMediaSources = [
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

  it('floors movie duration, mediaItem duration, and chapter timestamps', async () => {
    const client = makeMinimalJellyfinClient();
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
      Result.success({
        ...movieWithExternalSubtitles,
        Id: 'movie-1',
        Name: 'Fractional Movie',
        Type: 'Movie',
        RunTimeTicks: fractionalTicks,
        MediaSources: baseMediaSources,
        Chapters: [
          { Name: 'Intro', StartPositionTicks: 12_345_678 },
          { Name: 'Main', StartPositionTicks: 500_009_999 },
        ],
      } as never),
    );

    const result = await client.getMovie('movie-1');
    expect(result.isSuccess()).toBe(true);
    const parsed = result.get();
    expect(parsed.duration).toBe(expectedMs);
    expect(parsed.mediaItem?.duration).toBe(expectedMs);
    expect(parsed.mediaItem?.chapters).toEqual([
      {
        chapterType: 'chapter',
        index: 0,
        title: 'Intro',
        startTime: 1_234,
        endTime: 50_000,
      },
      {
        chapterType: 'chapter',
        index: 1,
        title: 'Main',
        startTime: 50_000,
        endTime: expectedMs,
      },
    ]);
  });

  it('floors episode duration', async () => {
    const client = makeMinimalJellyfinClient();
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
      Result.success({
        Id: 'ep-1',
        Name: 'Pilot',
        Type: 'Episode',
        RunTimeTicks: fractionalTicks,
        MediaSources: baseMediaSources,
      } as never),
    );

    const result = await client.getEpisode('ep-1');
    expect(result.isSuccess()).toBe(true);
    expect(result.get().duration).toBe(expectedMs);
    expect(result.get().mediaItem?.duration).toBe(expectedMs);
  });

  it('floors music track duration', async () => {
    const client = makeMinimalJellyfinClient();
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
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
    const client = makeMinimalJellyfinClient();
    vi.spyOn(client, 'doTypeCheckedGet' as never).mockImplementation(((
      _path: string,
      _schema: unknown,
      config: { params: Record<string, unknown> },
    ) => {
      const type = config.params['includeItemTypes'];
      const start = (config.params['startIndex'] as number | undefined) ?? 0;
      const limit = (config.params['limit'] as number | undefined) ?? 50;
      const items = [
        {
          Id: 'vid-1',
          Name: 'Clip',
          Type: type,
          RunTimeTicks: fractionalTicks,
          MediaSources: baseMediaSources,
        },
      ];
      return Promise.resolve(
        Result.success({
          Items: items.slice(start, start + limit),
          TotalRecordCount: items.length,
          StartIndex: start,
        }),
      );
    }) as never);

    const musicVideos = await collect(
      client.getMusicVideoLibraryContents('lib-mv'),
    );
    const otherVideos = await collect(
      client.getOtherVideoLibraryContents('lib-ov'),
    );

    expect(musicVideos).toHaveLength(1);
    expect(musicVideos[0]?.duration).toBe(expectedMs);
    expect(otherVideos).toHaveLength(1);
    expect(otherVideos[0]?.duration).toBe(expectedMs);
  });
});

describe('JellyfinApiClient other video metadata', () => {
  it('maps Overview to summary', async () => {
    const client = makeMinimalJellyfinClient();
    const video = JellyfinItem.parse({
      ...movieWithExternalSubtitles,
      Id: 'other-video-1',
      Name: 'Filler Clip',
      Type: 'Video',
      Overview: 'A Jellyfin overview',
    });

    vi.spyOn(client, 'doTypeCheckedGet' as never).mockImplementation(((
      _path: string,
      _schema: unknown,
      config: { params: Record<string, unknown> },
    ) => {
      const startIndex =
        (config.params['startIndex'] as number | undefined) ?? 0;
      const limit = (config.params['limit'] as number | undefined) ?? 50;
      // The count request asks for limit 0; pagination then fetches 0..totalPages.
      const items = limit > 0 && startIndex === 0 ? [video] : [];
      return Promise.resolve(
        Result.success({
          Items: items,
          TotalRecordCount: 1,
          StartIndex: startIndex,
        }),
      );
    }) as never);

    const videos = await collect(
      client.getOtherVideoLibraryContents('library-1'),
    );

    expect(videos).toHaveLength(1);
    expect(videos[0]?.summary).toBe('A Jellyfin overview');
  });
});

describe('JellyfinApiClient search metadata', () => {
  it('requests country and rating fields in library scans', async () => {
    const client = makeMinimalJellyfinClient();
    const get = mockJellyfinWithCollection(
      client,
      [movie('m1', 'Standalone')],
      [],
      boxSet,
    );

    await collect(client.getMovieLibraryContents('library-1'));

    // The scan also sends a limit=0 request that only reads the total count.
    const itemRequests = (
      get.mock.calls as unknown as [
        string,
        unknown,
        { params: { limit: number; fields?: string } },
      ][]
    )
      .map(([, , config]) => config.params)
      .filter(({ limit }) => limit > 0);

    expect(itemRequests).not.toHaveLength(0);
    for (const { fields } of itemRequests) {
      expect(fields?.split(',')).toEqual(
        expect.arrayContaining([
          'ProductionLocations',
          'CommunityRating',
          'CriticRating',
        ]),
      );
    }
  });

  it('maps movie countries and ratings from the real /Items response', async () => {
    const client = makeMinimalJellyfinClient();
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
      Result.success(movieWithExternalSubtitles as never),
    );

    const result = await client.getMovie(ITEM_ID);

    expect(result.isSuccess()).toBe(true);
    expect(result.get()).toMatchObject({
      countries: [{ name: 'United States of America' }],
      collections: [],
      audienceRating: 6.428,
      criticRating: 85,
    });
  });

  it('maps show countries and ratings', async () => {
    const client = makeMinimalJellyfinClient();
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
      Result.success({
        Id: 'series-1',
        Name: 'Series One',
        Type: 'Series',
        ProductionLocations: ['United Kingdom', 'Ireland'],
        CommunityRating: 8.1,
        CriticRating: 92,
      } as never),
    );

    const result = await client.getShow('series-1');

    expect(result.isSuccess()).toBe(true);
    expect(result.get()).toMatchObject({
      countries: [{ name: 'United Kingdom' }, { name: 'Ireland' }],
      collections: [],
      audienceRating: 8.1,
      criticRating: 92,
    });
  });

  it('maps a show without search metadata to empty values', async () => {
    const client = makeMinimalJellyfinClient();
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
      Result.success({
        Id: 'series-2',
        Name: 'Series Two',
        Type: 'Series',
      } as never),
    );

    const result = await client.getShow('series-2');

    expect(result.isSuccess()).toBe(true);
    expect(result.get()).toMatchObject({
      countries: [],
      collections: [],
      audienceRating: null,
      criticRating: null,
    });
  });
});

describe('JellyfinApiClient playlists', () => {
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
  function mockPages(
    client: JellyfinApiClient,
    items: unknown[],
    failAt?: number,
  ) {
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
    const client = makeMinimalJellyfinClient('user-1');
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
    const client = makeMinimalJellyfinClient('user-1');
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
    const client = makeMinimalJellyfinClient('user-1');
    mockPages(
      client,
      [...Array(120).keys()].map((i) => audio(`t${i}`)),
      50,
    );

    expect((await client.getPlaylistItems('p1')).isFailure()).toBe(true);
  });

  it('fails when a response does not match the schema', async () => {
    const client = makeMinimalJellyfinClient('user-1');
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
    const client = makeMinimalJellyfinClient('user-1');
    mockPages(client, [
      { Id: 'series-1', Name: 'A Show', Type: 'Series', MediaType: 'Unknown' },
      { Id: 'photo-1', Name: 'A Photo', Type: 'Photo', MediaType: 'Photo' },
      audio('t1'),
    ]);

    const items = (await client.getPlaylistItems('p1')).get();

    expect(items.map((i) => i.externalId)).toEqual(['t1']);
  });

  it('fails without a request when the media source has no user', async () => {
    const client = makeMinimalJellyfinClient();
    const requests = mockPages(client, []);

    expect((await client.getPlaylists()).isFailure()).toBe(true);
    expect((await client.getPlaylistItems('p1')).isFailure()).toBe(true);
    expect(requests).toEqual([]);
  });

  it('sends the user when it reads ancestors', async () => {
    const client = makeMinimalJellyfinClient('user-1');
    const requests = mockPages(client, []);

    await client.getItemAncestors('t1');

    expect(requests).toEqual([
      { path: '/Items/t1/Ancestors', params: { userId: 'user-1' } },
    ]);
  });

  it('joins the album and the album artist to a track', async () => {
    const client = makeMinimalJellyfinClient('user-1');
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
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
    const client = makeMinimalJellyfinClient('user-1');
    vi.spyOn(client, 'getRawItem').mockResolvedValue(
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
