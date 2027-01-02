import { faker } from '@faker-js/faker';
import { describe, expect, it, vi } from 'vitest';
import { Result } from '@/types/result.js';
import {
  PlexMovieSchema,
  PlexMusicTrackSchema,
  PlexTvShowSchema,
} from '@tunarr/types/plex';
import { PlexApiClient, selectPlexVideoStream } from './PlexApiClient.js';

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

function makeMinimalPlexClient() {
  const mediaSourceId = faker.string.uuid();
  const libraryId = faker.string.uuid();
  const externalLibraryKey = '1';

  const canonicalizer = {
    getCanonicalId: (item: { ratingKey: string }) =>
      `plex://movie/${item.ratingKey}`,
  };

  const client = new PlexApiClient(canonicalizer as never, {
    mediaSource: {
      uuid: mediaSourceId,
      name: 'Test Plex' as never,
      type: 'plex',
      uri: 'http://localhost:32400',
      accessToken: 'test-token',
      libraries: [
        {
          uuid: libraryId,
          externalKey: externalLibraryKey,
          name: 'Movies',
          type: 'movies',
          mediaSourceId,
        } as never,
      ],
    },
  });

  return { client, mediaSourceId, libraryId, externalLibraryKey };
}

function makePlexMovieMetadata(ratingKey: string, librarySectionID: number) {
  return {
    ratingKey,
    key: `/library/metadata/${ratingKey}`,
    guid: `plex://movie/${ratingKey}`,
    Guid: [{ id: `imdb://tt${ratingKey}` }],
    librarySectionID,
    type: 'movie' as const,
    title: `Movie ${ratingKey}`,
    duration: faker.number.int({ min: 3_600_000, max: 7_200_000 }),
    year: 2024,
    addedAt: Date.now(),
    studio: 'Test Studio',
    Media: [
      {
        id: Number(ratingKey),
        duration: 7_200_000,
        bitrate: 8000,
        width: 1920,
        height: 1080,
        videoResolution: '1080',
        container: 'mkv',
        videoCodec: 'h264',
        audioCodec: 'aac',
        Part: [
          {
            id: Number(ratingKey),
            key: `/library/parts/${ratingKey}/file.mkv`,
            duration: 7_200_000,
            file: `/media/movies/movie_${ratingKey}.mkv`,
            size: 1_000_000_000,
            container: 'mkv',
          },
        ],
      },
    ],
  };
}

/**
 * Serves `allMetadata` the way a Plex server does: honoring
 * X-Plex-Container-Start/Size and returning an empty container once the
 * listing is exhausted. Set `reportTotalSize: false` to model a server that
 * omits totalSize.
 */
function mockPagedItems(
  client: PlexApiClient,
  allMetadata: unknown[],
  { reportTotalSize = true }: { reportTotalSize?: boolean } = {},
) {
  return vi
    .spyOn(client, 'doTypeCheckedGet' as never)
    .mockImplementation(
      (
        _path: string,
        _schema: unknown,
        config: { params: Record<string, unknown> },
      ) => {
        const offset = (config.params['X-Plex-Container-Start'] as number) ?? 0;
        const size = (config.params['X-Plex-Container-Size'] as number) ?? 50;
        const page = allMetadata.slice(offset, offset + size);
        return Promise.resolve(
          Result.success({
            MediaContainer: {
              size: page.length,
              ...(reportTotalSize ? { totalSize: allMetadata.length } : {}),
              Metadata: page,
            },
          }),
        );
      },
    );
}

describe('PlexApiClient', () => {
  describe('getItemChildren', () => {
    it('pages exactly to totalSize when the server reports it', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const librarySectionID = Number(externalLibraryKey);

      // 120 items across three pages of 50.
      const allMetadata = Array.from({ length: 120 }, (_, i) =>
        makePlexMovieMetadata(String(i + 1), librarySectionID),
      );

      const doGetSpy = mockPagedItems(client, allMetadata);

      const result = await client.getItemChildren('playlist-1', 'playlist');

      expect(result.isSuccess()).toBe(true);
      const items = result.get();
      expect(items).toHaveLength(120);

      // 0-49, 50-99, 100-119. totalSize tells us we are done, so no extra
      // request is spent discovering the end of the listing.
      expect(doGetSpy).toHaveBeenCalledTimes(3);
      expect(doGetSpy).toHaveBeenCalledWith(
        '/playlists/playlist-1/items',
        expect.anything(),
        expect.objectContaining({
          params: expect.objectContaining({
            'X-Plex-Container-Start': 0,
            'X-Plex-Container-Size': 50,
          }),
        }),
      );
      expect(doGetSpy).toHaveBeenCalledWith(
        '/playlists/playlist-1/items',
        expect.anything(),
        expect.objectContaining({
          params: expect.objectContaining({
            'X-Plex-Container-Start': 50,
            'X-Plex-Container-Size': 50,
          }),
        }),
      );
      expect(doGetSpy).toHaveBeenCalledWith(
        '/playlists/playlist-1/items',
        expect.anything(),
        expect.objectContaining({
          params: expect.objectContaining({
            'X-Plex-Container-Start': 100,
            'X-Plex-Container-Size': 50,
          }),
        }),
      );
    });

    it('pages until an empty page when the server omits totalSize', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const librarySectionID = Number(externalLibraryKey);
      const allMetadata = Array.from({ length: 120 }, (_, i) =>
        makePlexMovieMetadata(String(i + 1), librarySectionID),
      );

      const doGetSpy = mockPagedItems(client, allMetadata, {
        reportTotalSize: false,
      });

      const result = await client.getItemChildren('playlist-1a', 'playlist');

      // Falling back to the container's `size` here would report a total of 50
      // and stop after the first page.
      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toHaveLength(120);
      // 0-49, 50-99, 100-119, then the empty page at 120 that ends the loop
      expect(doGetSpy).toHaveBeenCalledTimes(4);
      expect(doGetSpy).toHaveBeenCalledWith(
        '/playlists/playlist-1a/items',
        expect.anything(),
        expect.objectContaining({
          params: expect.objectContaining({
            'X-Plex-Container-Start': 120,
            'X-Plex-Container-Size': 50,
          }),
        }),
      );
    });

    it('advances by the returned count when the server serves short pages', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const librarySectionID = Number(externalLibraryKey);
      const allMetadata = Array.from({ length: 45 }, (_, i) =>
        makePlexMovieMetadata(String(i + 1), librarySectionID),
      );

      // A server that caps pages at 20 regardless of X-Plex-Container-Size.
      const doGetSpy = vi
        .spyOn(client, 'doTypeCheckedGet' as never)
        .mockImplementation(
          (
            _path: string,
            _schema: unknown,
            config: { params: Record<string, unknown> },
          ) => {
            const offset =
              (config.params['X-Plex-Container-Start'] as number) ?? 0;
            const page = allMetadata.slice(offset, offset + 20);
            return Promise.resolve(
              Result.success({
                MediaContainer: {
                  size: page.length,
                  totalSize: allMetadata.length,
                  Metadata: page,
                },
              }),
            );
          },
        );

      const result = await client.getItemChildren('playlist-2', 'playlist');

      // Advancing by the requested 50 rather than the returned 20 would have
      // skipped items 21-45 entirely.
      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toHaveLength(45);
      // 0, 20, 40 — totalSize is reached exactly despite the short pages
      expect(doGetSpy).toHaveBeenCalledTimes(3);
    });

    it('fails rather than truncating when a mid-pagination request fails', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const librarySectionID = Number(externalLibraryKey);
      const firstPage = Array.from({ length: 50 }, (_, i) =>
        makePlexMovieMetadata(String(i + 1), librarySectionID),
      );

      vi.spyOn(client, 'doTypeCheckedGet' as never)
        .mockImplementationOnce(() =>
          Promise.resolve(
            Result.success({
              MediaContainer: {
                size: 50,
                totalSize: 150,
                Metadata: firstPage,
              },
            }),
          ),
        )
        .mockImplementationOnce(() =>
          Promise.resolve(Result.forError(new Error('network timeout'))),
        );

      const result = await client.getItemChildren('playlist-3', 'playlist');

      // A truncated listing is indistinguishable from a genuinely short one,
      // and callers overwrite their contents with it. Fail instead.
      expect(result.isFailure()).toBe(true);
      expect(fakeLogger.error).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining('failing rather than returning a truncated'),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });

    it('returns an error when the first request fails', async () => {
      const { client } = makeMinimalPlexClient();

      vi.spyOn(client, 'doTypeCheckedGet' as never).mockImplementation(() =>
        Promise.resolve(Result.forError(new Error('connection refused'))),
      );

      const result = await client.getItemChildren('playlist-4', 'playlist');

      expect(result.isFailure()).toBe(true);
    });

    it('drops items with unmatched librarySectionID and logs debug message', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const matchedLibrary = Number(externalLibraryKey); // library "1" exists
      const unmatchedLibrary = 99; // library "99" does NOT exist

      const metadata = [
        makePlexMovieMetadata('1', matchedLibrary),
        makePlexMovieMetadata('2', unmatchedLibrary),
        makePlexMovieMetadata('3', matchedLibrary),
      ];

      mockPagedItems(client, metadata);

      const result = await client.getItemChildren('playlist-5', 'playlist');

      expect(result.isSuccess()).toBe(true);
      // Only 2 of 3 items match the synced library
      expect(result.get()).toHaveLength(2);
      // Debug log for the dropped item
      expect(fakeLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('no matching library'),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });

    it('drops an item type Tunarr does not model without rejecting its page', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const librarySectionID = Number(externalLibraryKey);
      const metadata = [
        makePlexMovieMetadata('1', librarySectionID),
        // Plex playlists can hold extras/clips, which are not in the
        // PlexMediaNoCollectionPlaylist discriminated union.
        { ratingKey: '2', type: 'clip', title: 'Some Extra', librarySectionID },
        makePlexMovieMetadata('3', librarySectionID),
      ];

      mockPagedItems(client, metadata);

      const result = await client.getItemChildren('playlist-6', 'playlist');

      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toHaveLength(2);
      expect(fakeLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Dropping unsupported Plex item'),
        expect.anything(),
        '2',
        'clip',
        'Some Extra',
        expect.anything(),
      );
    });

    it('keeps paginating past a page containing an unmodeled item', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const librarySectionID = Number(externalLibraryKey);
      const allMetadata: unknown[] = Array.from({ length: 120 }, (_, i) =>
        makePlexMovieMetadata(String(i + 1), librarySectionID),
      );
      // Put the unmodeled item on the third page. Before this fix the whole
      // page failed validation and pagination stopped, yielding 100/120 items.
      allMetadata[100] = {
        ratingKey: '101',
        type: 'clip',
        title: 'Behind the Scenes',
        librarySectionID,
      };

      mockPagedItems(client, allMetadata);

      const result = await client.getItemChildren('playlist-7', 'playlist');

      expect(result.isSuccess()).toBe(true);
      // Only the single unmodeled item is lost, not the rest of its page nor
      // the pages after it.
      expect(result.get()).toHaveLength(119);
    });

    it('stops paginating when the server ignores X-Plex-Container-Start', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();

      const librarySectionID = Number(externalLibraryKey);
      const metadata = [makePlexMovieMetadata('1', librarySectionID)];

      // Never returns an empty page, so only the page cap ends the loop.
      const doGetSpy = vi
        .spyOn(client, 'doTypeCheckedGet' as never)
        .mockImplementation(() =>
          Promise.resolve(
            Result.success({
              MediaContainer: { size: 1, Metadata: metadata },
            }),
          ),
        );

      const result = await client.getItemChildren('playlist-8', 'playlist');

      expect(result.isSuccess()).toBe(true);
      expect(doGetSpy).toHaveBeenCalledTimes(1_000);
      expect(fakeLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Stopped paginating'),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe('getLibrariesRaw', () => {
    it('reads a response without a Directory key as no libraries', async () => {
      const { client } = makeMinimalPlexClient();

      vi.spyOn(client, 'doRequest' as never).mockImplementation(() =>
        Promise.resolve({
          MediaContainer: { size: 0, allowSync: false, title1: 'Plex Library' },
        }),
      );

      const result = await client.getLibrariesRaw();

      expect(result.isSuccess()).toBe(true);
      expect(result.get().MediaContainer.Directory).toEqual([]);
    });
  });

  describe('video stream selection', () => {
    // Broadcast MPEG-TS recordings list one stream per program. Plex reports
    // dimensions only on the program that carries picture, and none on Media.
    function broadcastStreams() {
      return [
        { streamType: 1, codec: 'mpeg2video', index: 6 },
        { streamType: 1, codec: 'mpeg2video', index: 10 },
        {
          streamType: 1,
          codec: 'mpeg2video',
          index: 5,
          height: 480,
          width: 528,
          frameRate: 29.97,
          scanType: 'progressive',
        },
        { streamType: 1, codec: 'mpeg2video', index: 18 },
        { streamType: 2, codec: 'ac3', index: 7, channels: 2 },
      ];
    }

    function broadcastMovie(streams: unknown[]) {
      const metadata = makePlexMovieMetadata('1401', 1);
      const media = metadata.Media[0];
      if (!media) {
        throw new Error('fixture has no Media');
      }
      return PlexMovieSchema.parse({
        ...metadata,
        Media: [
          {
            ...media,
            width: undefined,
            height: undefined,
            container: 'mpegts',
            Part: media.Part.map((part) => ({ ...part, Stream: streams })),
          },
        ],
      });
    }

    it('parses video streams that lack dimensions', () => {
      expect(() => broadcastMovie(broadcastStreams())).not.toThrow();
    });

    it('selects the first video stream with dimensions', () => {
      const selected = selectPlexVideoStream([
        { streamType: 1, codec: 'mpeg2video', index: 6 },
        {
          streamType: 1,
          codec: 'mpeg2video',
          index: 5,
          height: 480,
          width: 528,
        },
        { streamType: 1, codec: 'h264', index: 9, height: 720, width: 1280 },
      ]);
      expect(selected?.index).toBe(5);
    });

    it('selects nothing when no video stream has dimensions', () => {
      expect(
        selectPlexVideoStream([
          { streamType: 1, codec: 'mpeg2video', index: 6, height: 480 },
          { streamType: 1, codec: 'mpeg2video', index: 10, width: 528 },
        ]),
      ).toBeUndefined();
    });

    it('skips video streams with zero dimensions', () => {
      const selected = selectPlexVideoStream([
        { streamType: 1, codec: 'mpeg2video', index: 6, height: 0, width: 0 },
        {
          streamType: 1,
          codec: 'mpeg2video',
          index: 5,
          height: 480,
          width: 528,
        },
      ]);
      expect(selected?.index).toBe(5);
    });

    it('builds the media item from the stream with dimensions', () => {
      const { client } = makeMinimalPlexClient();
      const result = client.plexMediaStreamsInject(
        '1401',
        broadcastMovie(broadcastStreams()),
      );

      expect(result.isSuccess()).toBe(true);
      const videoStreams = result
        .get()
        .streams.filter((stream) => stream.streamType === 'video');
      expect(videoStreams).toHaveLength(1);
      expect(videoStreams[0]?.index).toBe(5);
      expect(result.get().resolution).toEqual({ widthPx: 528, heightPx: 480 });
    });

    it('fails when no video stream has dimensions', () => {
      const { client } = makeMinimalPlexClient();
      const result = client.plexMediaStreamsInject(
        '1401',
        broadcastMovie([
          { streamType: 1, codec: 'mpeg2video', index: 6 },
          { streamType: 2, codec: 'ac3', index: 7, channels: 2 },
        ]),
      );

      if (!result.isFailure()) {
        throw new Error('expected a failure');
      }
      expect(result.error.cause?.message).toBe(
        'Plex item ID = 1401 has no video streams with dimensions',
      );
      expect(fakeLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('none with dimensions'),
        '1401',
        1,
      );
    });

    it('fails when the item has no video streams', () => {
      const { client } = makeMinimalPlexClient();
      const result = client.plexMediaStreamsInject(
        '1401',
        broadcastMovie([
          { streamType: 2, codec: 'ac3', index: 7, channels: 2 },
        ]),
      );

      if (!result.isFailure()) {
        throw new Error('expected a failure');
      }
      expect(result.error.cause?.message).toBe(
        'Plex item ID = 1401 has no video streams',
      );
    });

    it('keeps audio streams when requireVideoStream is false', () => {
      const { client } = makeMinimalPlexClient();
      const result = client.plexMediaStreamsInject(
        '1401',
        broadcastMovie([
          { streamType: 2, codec: 'flac', index: 0, channels: 2 },
        ]),
        false,
      );

      expect(result.isSuccess()).toBe(true);
      expect(result.get().streams).toEqual([
        expect.objectContaining({
          streamType: 'audio',
          codec: 'flac',
          index: 0,
          channels: 2,
        }),
      ]);
    });

    function audioOnlyMovie(partDuration: number | undefined) {
      const movie = broadcastMovie([
        { streamType: 2, codec: 'flac', index: 0, channels: 2 },
      ]);
      return PlexMovieSchema.parse({
        ...movie,
        Media: movie.Media.map((media) => ({
          ...media,
          duration: undefined,
          Part: media.Part.map((part) => ({ ...part, duration: partDuration })),
        })),
      });
    }

    it('uses the part duration when Media has none', () => {
      const { client } = makeMinimalPlexClient();
      const result = client.plexMediaStreamsInject(
        '1401',
        audioOnlyMovie(210_000),
        false,
      );

      expect(result.isSuccess()).toBe(true);
      expect(result.get().duration).toBe(210_000);
    });

    it('fails when neither Media nor Part has a duration', () => {
      const { client } = makeMinimalPlexClient();
      const result = client.plexMediaStreamsInject(
        '1401',
        audioOnlyMovie(undefined),
        false,
      );

      if (!result.isFailure()) {
        throw new Error('expected a failure');
      }
      expect(result.error.cause?.message).toBe(
        'Plex item ID = 1401 has no duration',
      );
    });
  });

  describe('getMusicTrack', () => {
    it('preserves audio streams on tracks without video streams', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();
      const track = PlexMusicTrackSchema.parse({
        ratingKey: '501',
        key: '/library/metadata/501',
        guid: 'plex://track/501',
        librarySectionID: Number(externalLibraryKey),
        type: 'track',
        title: 'Track 501',
        grandparentTitle: 'Artist 1',
        parentTitle: 'Album 1',
        duration: 210_000,
        Media: [
          {
            id: 501,
            duration: 210_000,
            container: 'flac',
            audioCodec: 'flac',
            audioChannels: 2,
            Part: [
              {
                id: 501,
                key: '/library/parts/501/file.flac',
                duration: 210_000,
                file: '/music/Artist/Album/01.flac',
                container: 'flac',
                Stream: [
                  {
                    streamType: 2,
                    codec: 'flac',
                    index: 0,
                    channels: 2,
                    selected: true,
                    displayTitle: 'FLAC (Stereo)',
                  },
                ],
              },
            ],
          },
        ],
      });

      vi.spyOn(client, 'doTypeCheckedGet' as never).mockResolvedValueOnce(
        Result.success({
          MediaContainer: {
            size: 1,
            Metadata: [track],
          },
        }) as never,
      );

      const result = await client.getMusicTrack('501');

      expect(result.isSuccess()).toBe(true);
      const mediaItem = result.get().mediaItem;
      expect(mediaItem?.streams).toEqual([
        expect.objectContaining({
          streamType: 'audio',
          codec: 'flac',
          index: 0,
          channels: 2,
          selected: true,
        }),
      ]);
    });
  });

  describe('stream titles', () => {
    function movieWithStreams(streams: unknown[]) {
      const metadata = makePlexMovieMetadata('1401', 1);
      const media = metadata.Media[0];
      if (!media) {
        throw new Error('fixture has no Media');
      }
      return PlexMovieSchema.parse({
        ...metadata,
        Media: [
          {
            ...media,
            Part: media.Part.map((part) => ({ ...part, Stream: streams })),
          },
        ],
      });
    }

    const video = {
      streamType: 1,
      codec: 'h264',
      index: 0,
      height: 1080,
      width: 1920,
    };

    function streamsOf(streams: unknown[]) {
      const { client } = makeMinimalPlexClient();
      const result = client.plexMediaStreamsInject(
        '1401',
        movieWithStreams(streams),
      );
      if (!result.isSuccess()) {
        throw new Error('expected a success');
      }
      return result.get().streams;
    }

    it("stores the file's track title, not Plex's generated label", () => {
      const streams = streamsOf([
        video,
        {
          streamType: 2,
          codec: 'aac',
          index: 1,
          channels: 2,
          title: 'Commentary by director Barry Levinson',
          displayTitle: 'English (AAC Stereo)',
        },
        {
          streamType: 3,
          codec: 'srt',
          index: 2,
          title: 'English SDH',
          displayTitle: 'English (SRT)',
        },
      ]);

      expect(streams.find((s) => s.streamType === 'audio')?.title).toBe(
        'Commentary by director Barry Levinson',
      );
      expect(streams.find((s) => s.streamType === 'subtitles')?.title).toBe(
        'English SDH',
      );
    });

    it('falls back to the generated label when the track has no title', () => {
      const streams = streamsOf([
        video,
        {
          streamType: 2,
          codec: 'ac3',
          index: 1,
          channels: 6,
          displayTitle: 'English (AC3 5.1)',
        },
        { streamType: 3, codec: 'srt', index: 2, displayTitle: 'English' },
      ]);

      expect(streams.find((s) => s.streamType === 'audio')?.title).toBe(
        'English (AC3 5.1)',
      );
      expect(streams.find((s) => s.streamType === 'subtitles')?.title).toBe(
        'English',
      );
    });

    it('falls back to the generated label when the track title is empty', () => {
      const streams = streamsOf([
        video,
        {
          streamType: 2,
          codec: 'aac',
          index: 1,
          channels: 2,
          title: '',
          displayTitle: 'English (AAC Stereo)',
        },
        {
          streamType: 3,
          codec: 'srt',
          index: 2,
          title: '',
          displayTitle: 'English (SRT)',
        },
      ]);

      expect(streams.find((s) => s.streamType === 'audio')?.title).toBe(
        'English (AAC Stereo)',
      );
      expect(streams.find((s) => s.streamType === 'subtitles')?.title).toBe(
        'English (SRT)',
      );
    });
  });

  describe('search metadata', () => {
    function mockMetadata(client: PlexApiClient, item: unknown) {
      vi.spyOn(client, 'doTypeCheckedGet' as never).mockResolvedValueOnce(
        Result.success({
          MediaContainer: { size: 1, Metadata: [item] },
        }) as never,
      );
    }

    // Plex calls the critic score `rating` on movies.
    it('maps movie countries, collections, and ratings', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();
      mockMetadata(
        client,
        PlexMovieSchema.parse({
          ...makePlexMovieMetadata('601', Number(externalLibraryKey)),
          Country: [{ tag: 'Japan' }, { tag: 'France' }],
          Collection: [{ tag: 'Studio Ghibli' }],
          audienceRating: 8.6,
          rating: 9.7,
        }),
      );

      const result = await client.getMovie('601');

      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toMatchObject({
        countries: [{ name: 'Japan' }, { name: 'France' }],
        collections: [{ name: 'Studio Ghibli' }],
        audienceRating: 8.6,
        criticRating: 9.7,
      });
    });

    it('maps a movie without search metadata to empty values', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();
      mockMetadata(
        client,
        PlexMovieSchema.parse(
          makePlexMovieMetadata('602', Number(externalLibraryKey)),
        ),
      );

      const result = await client.getMovie('602');

      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toMatchObject({
        countries: [],
        collections: [],
        audienceRating: null,
        criticRating: null,
      });
    });

    // Plex reports no critic score for shows.
    it('maps show countries, collections, and audience rating', async () => {
      const { client, externalLibraryKey } = makeMinimalPlexClient();
      mockMetadata(
        client,
        PlexTvShowSchema.parse({
          ratingKey: '701',
          key: '/library/metadata/701/children',
          guid: 'plex://show/701',
          librarySectionID: Number(externalLibraryKey),
          type: 'show',
          title: 'Show 701',
          leafCount: 10,
          addedAt: Date.now(),
          Country: [{ tag: 'United Kingdom' }],
          Collection: [{ tag: 'Sci-Fi Classics' }],
          audienceRating: 7.25,
        }),
      );

      const result = await client.getShow('701');

      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toMatchObject({
        countries: [{ name: 'United Kingdom' }],
        collections: [{ name: 'Sci-Fi Classics' }],
        audienceRating: 7.25,
        criticRating: null,
      });
    });
  });
});
