import { Result } from '@/types/result.js';
import type { EmbyItem, EmbyMediaStream } from '@tunarr/types/emby';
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

function makeMinimalEmbyClient() {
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
      userId: 'user-1',
      libraries: [],
    } as never,
  });
}

const ITEM_ID = 'emby-movie-1';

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
