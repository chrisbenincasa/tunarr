import type { ProgramStreamLineupItem } from '@/db/derived_types/StreamLineup.js';
import { REMOTE_MEDIA_SOURCE_ID } from '@/db/derived_types/StreamLineup.js';
import type { RemoteProgramSourceDB } from '@/db/RemoteProgramSourceDB.js';
import type { RemoteStreamToolService } from '@/services/RemoteStreamToolService.js';
import { Result } from '@/types/result.js';
import { describe, expect, test, vi } from 'vitest';
import { toPlayoutItem } from '../etv/EtvNextPlayoutItemMapper.ts';
import {
  HttpStreamSource,
  RtspStreamSource,
  ScriptStreamSource,
} from '../types.ts';
import {
  RemoteStreamResolver,
  buildProbeHintFromJson,
  containsEtvTemplate,
  resolveRemoteStreamShape,
} from './RemoteStreamResolver.ts';
import { RemoteUrlCache } from './RemoteUrlCache.ts';

const validProbeHintJson = JSON.stringify({
  video: [
    {
      stream_index: 0,
      codec: 'h264',
      width: 1920,
      height: 1080,
      pix_fmt: 'yuv420p',
    },
  ],
  audio: [
    {
      stream_index: 1,
      codec: 'aac',
      channels: 2,
    },
  ],
});

function makeRemoteLineupItem(
  overrides: Partial<ProgramStreamLineupItem> = {},
): ProgramStreamLineupItem {
  return {
    type: 'program',
    duration: 600_000,
    streamDuration: 480_000,
    startOffset: 120_000,
    programBeginMs: 1_700_000_000_000,
    infiniteLoop: false,
    program: {
      uuid: 'prog-remote-1',
      sourceType: 'remote_stream',
      type: 'remote_stream',
      mediaSourceId: REMOTE_MEDIA_SOURCE_ID,
      title: 'Test Remote',
      duration: 600_000,
      externalKey: 'prog-remote-1',
      externalSourceId: 'remote_stream',
      state: 'ok',
      externalIds: [],
    } as unknown as ProgramStreamLineupItem['program'],
    ...overrides,
  };
}

describe('RemoteStreamResolver pure helpers', () => {
  test('containsEtvTemplate detects {{ tokens', () => {
    expect(containsEtvTemplate('https://example.com/{{VAR}}')).toBe(true);
    expect(containsEtvTemplate('https://example.com/watch?v=123')).toBe(false);
  });

  test('buildProbeHintFromJson accepts valid hints and omits incomplete ones', () => {
    const hint = buildProbeHintFromJson(validProbeHintJson);
    expect(hint?.video?.[0]?.pix_fmt).toBe('yuv420p');
    expect(hint?.audio?.[0]?.channels).toBe(2);

    // Missing pix_fmt -> omitted
    expect(
      buildProbeHintFromJson(
        JSON.stringify({
          video: [
            { stream_index: 0, codec: 'h264', width: 1920, height: 1080 },
          ],
        }),
      ),
    ).toBeUndefined();

    // Invalid JSON -> omitted
    expect(buildProbeHintFromJson('{not json')).toBeUndefined();
    expect(buildProbeHintFromJson(null)).toBeUndefined();
  });

  test('resolveRemoteStreamShape gives raw rtsp:// URLs an RTSP source', () => {
    for (const durationBehavior of ['live', 'finite'] as const) {
      const shape = resolveRemoteStreamShape({
        source: {
          provider: 'raw',
          durationBehavior,
          streamUrl: 'RTSP://camera.local:554/stream1',
          qualityPreference: null,
          lastProbeResult: null,
        },
      });
      expect(shape?.source).toBeInstanceOf(RtspStreamSource);
      expect(shape?.source.path).toBe('RTSP://camera.local:554/stream1');
    }

    const httpWithRtspPath = resolveRemoteStreamShape({
      source: {
        provider: 'raw',
        durationBehavior: 'live',
        streamUrl: 'http://camera.local/rtsp://not-the-scheme',
        qualityPreference: null,
        lastProbeResult: null,
      },
    });
    expect(httpWithRtspPath?.source).toBeInstanceOf(HttpStreamSource);
  });

  test('resolveRemoteStreamShape maps all Plan 2.1 rows and rejects disallowed pairs', () => {
    // raw + finite
    const rawFinite = resolveRemoteStreamShape({
      source: {
        provider: 'raw',
        durationBehavior: 'finite',
        streamUrl: 'https://cdn.example/video.mp4',
        qualityPreference: null,
        lastProbeResult: null,
      },
    });
    expect(rawFinite?.isLive).toBe(false);
    expect(rawFinite?.source).toBeInstanceOf(HttpStreamSource);
    expect(rawFinite?.source.path).toBe('https://cdn.example/video.mp4');

    // raw + live
    const rawLive = resolveRemoteStreamShape({
      source: {
        provider: 'raw',
        durationBehavior: 'live',
        streamUrl: 'https://cdn.example/live.m3u8',
        qualityPreference: null,
        lastProbeResult: null,
      },
    });
    expect(rawLive?.isLive).toBe(true);
    expect(rawLive?.source).toBeInstanceOf(HttpStreamSource);

    // yt-dlp + finite (split video + audio)
    const ytSplit = resolveRemoteStreamShape({
      source: {
        provider: 'yt-dlp',
        durationBehavior: 'finite',
        streamUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
        qualityPreference: '298+140',
        lastProbeResult: null,
      },
      resolvedUrls: [
        'https://rr1.googlevideo.com/video',
        'https://rr1.googlevideo.com/audio',
      ],
    });
    expect(ytSplit?.isLive).toBe(false);
    expect(ytSplit?.source.path).toBe('https://rr1.googlevideo.com/video');
    expect(ytSplit?.audioSource?.path).toBe(
      'https://rr1.googlevideo.com/audio',
    );

    // streamlink + live with probe hint
    const slLive = resolveRemoteStreamShape({
      source: {
        provider: 'streamlink',
        durationBehavior: 'live',
        streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
        qualityPreference: '720p',
        lastProbeResult: validProbeHintJson,
      },
      streamlinkPath: '/usr/bin/streamlink',
    });
    expect(slLive?.isLive).toBe(true);
    expect(slLive?.source).toBeInstanceOf(ScriptStreamSource);
    expect((slLive?.source as ScriptStreamSource).command).toBe(
      '/usr/bin/streamlink',
    );
    expect((slLive?.source as ScriptStreamSource).args).toEqual([
      '--stdout',
      '--',
      'https://www.youtube.com/watch?v=4xDzrJKXOOY',
      '720p',
    ]);
    expect(slLive?.probeHint?.video?.[0]?.codec).toBe('h264');

    // Disallowed: yt-dlp + live
    expect(
      resolveRemoteStreamShape({
        source: {
          provider: 'yt-dlp',
          durationBehavior: 'live',
          streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
          qualityPreference: null,
          lastProbeResult: null,
        },
        resolvedUrls: ['https://rr1.googlevideo.com/live'],
      }),
    ).toBeUndefined();

    // Disallowed: streamlink + finite (Rule 2.2: v1 ships no finite script)
    expect(
      resolveRemoteStreamShape({
        source: {
          provider: 'streamlink',
          durationBehavior: 'finite',
          streamUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
          qualityPreference: 'best',
          lastProbeResult: null,
        },
        streamlinkPath: '/usr/bin/streamlink',
      }),
    ).toBeUndefined();

    // Disallowed: ETV {{ template token in raw or yt-dlp HTTP URL
    expect(
      resolveRemoteStreamShape({
        source: {
          provider: 'raw',
          durationBehavior: 'live',
          streamUrl: 'https://example.com/{{SECRET}}.m3u8',
          qualityPreference: null,
          lastProbeResult: null,
        },
      }),
    ).toBeUndefined();

    expect(
      resolveRemoteStreamShape({
        source: {
          provider: 'yt-dlp',
          durationBehavior: 'finite',
          streamUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
          qualityPreference: null,
          lastProbeResult: null,
        },
        resolvedUrls: ['https://rr1.googlevideo.com/{{SECRET}}'],
      }),
    ).toBeUndefined();

    // Disallowed: ETV {{ template token in streamlink URL
    expect(
      resolveRemoteStreamShape({
        source: {
          provider: 'streamlink',
          durationBehavior: 'live',
          streamUrl: 'https://example.com/{{SECRET}}',
          qualityPreference: 'best',
          lastProbeResult: null,
        },
        streamlinkPath: '/usr/bin/streamlink',
      }),
    ).toBeUndefined();
  });
});

describe('RemoteStreamResolver caching & EtvNextPlayoutItemMapper integration', () => {
  test('caches yt-dlp resolved URLs across callbacks', async () => {
    const expireSec = Math.floor((Date.now() + 2 * 60 * 60 * 1000) / 1000);
    const resolveUrls = vi.fn(async () =>
      Result.success([
        `https://rr1.googlevideo.com/v?expire=${expireSec}`,
        `https://rr1.googlevideo.com/a?expire=${expireSec}`,
      ]),
    );
    const mockDb = {
      getByProgramId: vi.fn(async () => ({
        program: { uuid: 'prog-remote-1' },
        source: {
          provider: 'yt-dlp',
          durationBehavior: 'finite',
          streamUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
          qualityPreference: '298+140',
          lastProbeResult: null,
        },
      })),
    } as unknown as RemoteProgramSourceDB;
    const mockTools = {
      resolveUrls,
      isAvailable: vi.fn(() => true),
      getToolPath: vi.fn(() => '/usr/local/bin/yt-dlp'),
    } as unknown as RemoteStreamToolService;

    const resolver = new RemoteStreamResolver(
      mockDb,
      mockTools,
      new RemoteUrlCache(),
    );
    const item = makeRemoteLineupItem();

    const first = await resolver.resolve(item);
    const second = await resolver.resolve(item);

    expect(first?.source.path).toContain('/v?');
    expect(second?.audioSource?.path).toContain('/a?');
    expect(resolveUrls).toHaveBeenCalledTimes(1);
  });

  test('returns undefined when remote_program_source row is missing', async () => {
    const mockDb = {
      getByProgramId: vi.fn(async () => undefined),
    } as unknown as RemoteProgramSourceDB;
    const mockTools = {
      resolveUrls: vi.fn(),
      isAvailable: vi.fn(() => true),
      getToolPath: vi.fn(() => '/usr/bin/streamlink'),
    } as unknown as RemoteStreamToolService;

    const resolver = new RemoteStreamResolver(
      mockDb,
      mockTools,
      new RemoteUrlCache(),
    );

    const result = await resolver.resolve(makeRemoteLineupItem());
    expect(result).toBeUndefined();
    expect(mockTools.resolveUrls).not.toHaveBeenCalled();
  });

  test('returns undefined for unsupported yt-dlp + live combination without calling yt-dlp', async () => {
    const mockDb = {
      getByProgramId: vi.fn(async () => ({
        program: { uuid: 'prog-remote-1' },
        source: {
          provider: 'yt-dlp',
          durationBehavior: 'live',
          streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
          qualityPreference: null,
          lastProbeResult: null,
        },
      })),
    } as unknown as RemoteProgramSourceDB;
    const mockTools = {
      resolveUrls: vi.fn(),
      isAvailable: vi.fn(() => true),
      getToolPath: vi.fn(() => '/usr/local/bin/yt-dlp'),
    } as unknown as RemoteStreamToolService;

    const resolver = new RemoteStreamResolver(
      mockDb,
      mockTools,
      new RemoteUrlCache(),
    );

    const result = await resolver.resolve(makeRemoteLineupItem());
    expect(result).toBeUndefined();
    expect(mockTools.resolveUrls).not.toHaveBeenCalled();
  });

  test('returns undefined when yt-dlp resolveUrls fails and does not cache the failure', async () => {
    const resolveUrls = vi.fn(async () =>
      Result.failure(new Error('yt-dlp exited with code 1')),
    );
    const mockDb = {
      getByProgramId: vi.fn(async () => ({
        program: { uuid: 'prog-remote-1' },
        source: {
          provider: 'yt-dlp',
          durationBehavior: 'finite',
          streamUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
          qualityPreference: '298+140',
          lastProbeResult: null,
        },
      })),
    } as unknown as RemoteProgramSourceDB;
    const mockTools = {
      resolveUrls,
      isAvailable: vi.fn(() => true),
      getToolPath: vi.fn(() => '/usr/local/bin/yt-dlp'),
    } as unknown as RemoteStreamToolService;

    const resolver = new RemoteStreamResolver(
      mockDb,
      mockTools,
      new RemoteUrlCache(),
    );
    const item = makeRemoteLineupItem();

    expect(await resolver.resolve(item)).toBeUndefined();
    expect(await resolver.resolve(item)).toBeUndefined();
    expect(resolveUrls).toHaveBeenCalledTimes(2);
  });

  test('returns undefined for unsupported streamlink + finite combination', async () => {
    const mockDb = {
      getByProgramId: vi.fn(async () => ({
        program: { uuid: 'prog-remote-1' },
        source: {
          provider: 'streamlink',
          durationBehavior: 'finite',
          streamUrl: 'https://www.twitch.tv/test',
          qualityPreference: 'best',
          lastProbeResult: null,
        },
      })),
    } as unknown as RemoteProgramSourceDB;
    const mockTools = {
      resolveUrls: vi.fn(),
      isAvailable: vi.fn(() => true),
      getToolPath: vi.fn(() => '/usr/bin/streamlink'),
    } as unknown as RemoteStreamToolService;

    const resolver = new RemoteStreamResolver(
      mockDb,
      mockTools,
      new RemoteUrlCache(),
    );

    const result = await resolver.resolve(makeRemoteLineupItem());
    expect(result).toBeUndefined();
    expect(mockTools.isAvailable).not.toHaveBeenCalled();
  });

  test('returns undefined when streamlink is unavailable', async () => {
    const mockDb = {
      getByProgramId: vi.fn(async () => ({
        program: { uuid: 'prog-remote-1' },
        source: {
          provider: 'streamlink',
          durationBehavior: 'live',
          streamUrl: 'https://www.twitch.tv/test',
          qualityPreference: '720p',
          lastProbeResult: null,
        },
      })),
    } as unknown as RemoteProgramSourceDB;
    const mockTools = {
      resolveUrls: vi.fn(),
      isAvailable: vi.fn(() => false),
      getToolPath: vi.fn(() => undefined),
    } as unknown as RemoteStreamToolService;

    const resolver = new RemoteStreamResolver(
      mockDb,
      mockTools,
      new RemoteUrlCache(),
    );

    const result = await resolver.resolve(makeRemoteLineupItem());
    expect(result).toBeUndefined();
    expect(mockTools.isAvailable).toHaveBeenCalledWith('streamlink');
  });

  test('resolves streamlink live source with -- option terminator', async () => {
    const mockDb = {
      getByProgramId: vi.fn(async () => ({
        program: { uuid: 'prog-remote-1' },
        source: {
          provider: 'streamlink',
          durationBehavior: 'live',
          streamUrl: 'https://www.twitch.tv/test',
          qualityPreference: '720p',
          lastProbeResult: null,
        },
      })),
    } as unknown as RemoteProgramSourceDB;
    const mockTools = {
      resolveUrls: vi.fn(),
      isAvailable: vi.fn(() => true),
      getToolPath: vi.fn(() => '/usr/bin/streamlink'),
    } as unknown as RemoteStreamToolService;

    const resolver = new RemoteStreamResolver(
      mockDb,
      mockTools,
      new RemoteUrlCache(),
    );

    const result = await resolver.resolve(makeRemoteLineupItem());
    expect(result?.isLive).toBe(true);
    expect(result?.source).toBeInstanceOf(ScriptStreamSource);
    expect((result?.source as ScriptStreamSource).args).toEqual([
      '--stdout',
      '--',
      'https://www.twitch.tv/test',
      '720p',
    ]);
  });

  test('toPlayoutItem maps split HTTP tracks, live HTTP, and script sources', () => {
    const lineupItem = makeRemoteLineupItem();
    const resolution = { widthPx: 1920, heightPx: 1080 };

    // Split finite HTTP tracks carry in_point_ms / out_point_ms on both tracks
    const splitMapped = toPlayoutItem({
      id: 'split-1',
      startMs: lineupItem.programBeginMs,
      lineupItem,
      resolution,
      stream: {
        source: new HttpStreamSource('https://rr1.googlevideo.com/v'),
        audioSource: new HttpStreamSource('https://rr1.googlevideo.com/a'),
        isLive: false,
      },
    });
    expect(splitMapped.item.source).toBeUndefined();
    expect(splitMapped.item.tracks?.video?.source).toEqual({
      source_type: 'http',
      uri: 'https://rr1.googlevideo.com/v',
      in_point_ms: 120_000,
      out_point_ms: 600_000,
    });
    expect(splitMapped.item.tracks?.audio?.source).toEqual({
      source_type: 'http',
      uri: 'https://rr1.googlevideo.com/a',
      in_point_ms: 120_000,
      out_point_ms: 600_000,
    });

    // Live HTTP omits in_point_ms / out_point_ms and sets is_live: true
    const liveHttpMapped = toPlayoutItem({
      id: 'live-http-1',
      startMs: lineupItem.programBeginMs,
      lineupItem,
      resolution,
      stream: {
        source: new HttpStreamSource('https://cdn.example/live.m3u8'),
        isLive: true,
      },
    });
    expect(liveHttpMapped.item.source).toEqual({
      source_type: 'http',
      uri: 'https://cdn.example/live.m3u8',
      is_live: true,
    });

    // Live script source with probe_hint
    const hint = buildProbeHintFromJson(validProbeHintJson);
    const scriptMapped = toPlayoutItem({
      id: 'script-1',
      startMs: lineupItem.programBeginMs,
      lineupItem,
      resolution,
      stream: {
        source: new ScriptStreamSource('/usr/bin/streamlink', [
          '--stdout',
          'https://www.youtube.com/watch?v=4xDzrJKXOOY',
          'best',
        ]),
        isLive: true,
        probeHint: hint,
      },
    });
    expect(scriptMapped.item.source).toEqual({
      source_type: 'script',
      command: '/usr/bin/streamlink',
      args: ['--stdout', 'https://www.youtube.com/watch?v=4xDzrJKXOOY', 'best'],
      is_live: true,
      probe_hint: hint,
    });
  });

  test('toPlayoutItem maps an RTSP source without a seek range', () => {
    const lineupItem = makeRemoteLineupItem();
    const hint = buildProbeHintFromJson(validProbeHintJson);

    const mapped = toPlayoutItem({
      id: 'rtsp-1',
      startMs: lineupItem.programBeginMs,
      lineupItem,
      resolution: { widthPx: 1920, heightPx: 1080 },
      stream: {
        source: new RtspStreamSource('rtsp://camera.local:554/stream1'),
        isLive: true,
        probeHint: hint,
      },
    });

    expect(mapped.item.source).toEqual({
      source_type: 'rtsp',
      uri: 'rtsp://camera.local:554/stream1',
      probe_hint: hint,
    });
  });
});
