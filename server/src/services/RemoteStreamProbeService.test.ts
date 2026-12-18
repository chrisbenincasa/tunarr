import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import { buildProbeHintFromJson } from '@/stream/remote/RemoteStreamResolver.js';
import { Result } from '@/types/result.js';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  RemoteStreamProbeService,
  formatStreamlinkProbeError,
  parseFfprobeJson,
  validateRemoteUrlSyntax,
} from './RemoteStreamProbeService.ts';
import type { RemoteStreamToolService } from './RemoteStreamToolService.ts';

const sampleFfprobeJson = JSON.stringify({
  format: {
    duration: '634.52',
    format_name: 'mpegts',
  },
  streams: [
    {
      index: 0,
      codec_type: 'video',
      codec_name: 'h264',
      width: 1920,
      height: 1080,
      pix_fmt: 'yuv420p',
    },
    {
      index: 1,
      codec_type: 'audio',
      codec_name: 'aac',
      channels: 2,
    },
  ],
});

function makeService(overrides?: {
  ytDlpAvailable?: boolean;
  streamlinkAvailable?: boolean;
  resolveUrlsResult?: Result<string[]>;
}) {
  const settingsDB = {
    ffmpegSettings: () => ({ ffprobeExecutablePath: '/usr/bin/ffprobe' }),
  } as unknown as ISettingsDB;

  const toolService = {
    isAvailable: vi.fn((tool: 'yt-dlp' | 'streamlink') =>
      tool === 'yt-dlp'
        ? (overrides?.ytDlpAvailable ?? true)
        : (overrides?.streamlinkAvailable ?? true),
    ),
    getToolPath: vi.fn((tool: 'yt-dlp' | 'streamlink') =>
      tool === 'yt-dlp' ? '/usr/bin/yt-dlp' : '/usr/bin/streamlink',
    ),
    resolveUrls: vi.fn(() =>
      Promise.resolve(
        overrides?.resolveUrlsResult ??
          Result.success(['https://cdn.example/resolved.mp4']),
      ),
    ),
  } as unknown as RemoteStreamToolService;

  return {
    service: new RemoteStreamProbeService(settingsDB, toolService),
    toolService,
  };
}

function makeFakeChildProcess() {
  const proc = new EventEmitter() as EventEmitter & {
    stdin: PassThrough;
    stdout: PassThrough;
    stderr: PassThrough;
    killed: boolean;
    kill: ReturnType<typeof vi.fn>;
  };
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.killed = false;
  proc.kill = vi.fn(() => {
    proc.killed = true;
    return true;
  });
  return proc;
}

describe('RemoteStreamProbeService helpers', () => {
  test('parseFfprobeJson extracts stream metadata and builds valid ETV ProbeHint', () => {
    const parsed = parseFfprobeJson(sampleFfprobeJson);
    expect(parsed.result).toEqual({
      durationMs: 634_520,
      videoCodec: 'h264',
      audioCodec: 'aac',
      width: 1920,
      height: 1080,
      pixFmt: 'yuv420p',
      audioChannels: 2,
    });
    expect(parsed.probeHint).toEqual({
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
      format_name: 'mpegts',
      duration_ms: 634_520,
    });

    // Verify round-trip compatibility with buildProbeHintFromJson
    const cached = JSON.stringify({
      ...parsed.result,
      probedAt: Date.now(),
      probeHint: parsed.probeHint,
    });
    expect(buildProbeHintFromJson(cached)).toEqual(parsed.probeHint);
  });

  test('parseFfprobeJson converts fractional seconds without float truncation noise', () => {
    const parsed = parseFfprobeJson(
      JSON.stringify({ format: { duration: '2.01' }, streams: [] }),
    );
    expect(parsed.result.durationMs).toBe(2010);
  });

  test('parseFfprobeJson rejects malformed ffprobe payload via Zod', () => {
    expect(() =>
      parseFfprobeJson(JSON.stringify({ streams: 'not-an-array' })),
    ).toThrow();
  });

  test('parseFfprobeJson omits probeHint video entry when pix_fmt is missing', () => {
    const raw = JSON.stringify({
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'h264',
          width: 1280,
          height: 720,
        },
      ],
    });

    const parsed = parseFfprobeJson(raw);
    expect(parsed.result.videoCodec).toBe('h264');
    expect(parsed.probeHint).toBeUndefined();
  });

  test('validateRemoteUrlSyntax accepts valid protocols and rejects bad URLs and templates', () => {
    expect(validateRemoteUrlSyntax('https://example.com/live.m3u8').valid).toBe(
      true,
    );
    expect(validateRemoteUrlSyntax('rtsp://camera.local/stream').valid).toBe(
      true,
    );
    expect(validateRemoteUrlSyntax('file:///etc/passwd').valid).toBe(false);
    expect(validateRemoteUrlSyntax('rtmp://live.example/app/key')).toEqual({
      valid: false,
      error: expect.stringContaining('RTMP streams are not supported'),
    });
    expect(validateRemoteUrlSyntax('not-a-url').valid).toBe(false);
    expect(validateRemoteUrlSyntax('https://twitch.tv/{{channel}}').valid).toBe(
      false,
    );
    expect(
      validateRemoteUrlSyntax('https://example.com/{{SECRET}}.m3u8').valid,
    ).toBe(false);
  });

  test('formatStreamlinkProbeError includes both ffprobe and streamlink stderr', () => {
    expect(
      formatStreamlinkProbeError({
        probeCode: 1,
        probeStderr: 'pipe:0: Invalid data found when processing input\n',
        streamlinkStderr: 'error: No playable streams found on this URL\n',
      }),
    ).toBe(
      'ffprobe exited with code 1 | ffprobe: pipe:0: Invalid data found when processing input | streamlink: error: No playable streams found on this URL',
    );

    expect(
      formatStreamlinkProbeError({
        timedOut: true,
        probeStderr: '',
        streamlinkStderr: '[cli][info] Opening stream: 1080p\n',
      }),
    ).toBe(
      'Streamlink probe timed out | streamlink: [cli][info] Opening stream: 1080p',
    );
  });
});

describe('RemoteStreamProbeService.validateUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('falls back to GET when HEAD returns 403 or 405', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 206 }));

    const { service } = makeService();
    const res = await service.validateUrl(
      'https://cdn.example/live.m3u8',
      'raw',
    );

    expect(res).toEqual({ valid: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('HEAD');
    expect(fetchSpy.mock.calls[1]?.[1]?.method).toBe('GET');
  });

  test('checks HTTP reachability for yt-dlp and streamlink URLs too', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    const { service } = makeService();
    const res = await service.validateUrl(
      'https://twitch.tv/nonexistent',
      'streamlink',
    );

    expect(res).toEqual({ valid: false, error: 'URL returned HTTP 404' });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  test('returns error when required tool is unavailable', async () => {
    const { service } = makeService({ ytDlpAvailable: false });
    const res = await service.validateUrl(
      'https://youtube.com/watch?v=123',
      'yt-dlp',
    );

    expect(res).toEqual({
      valid: false,
      error: 'yt-dlp is not installed on this server',
    });
  });
});

describe('RemoteStreamProbeService.probe', () => {
  test('rejects disallowed URL schemes before spawning ffprobe', async () => {
    const { service } = makeService();
    const execFile = vi.fn();
    service.setRunnersForTesting({ execFile });

    const res = await service.probe({
      provider: 'raw',
      streamUrl: 'file:///etc/passwd',
      qualityPreference: null,
    });

    expect(res.isFailure()).toBe(true);
    expect(execFile).not.toHaveBeenCalled();
  });

  test('rejects ETV template tokens in raw URLs before spawning ffprobe', async () => {
    const { service } = makeService();
    const execFile = vi.fn();
    service.setRunnersForTesting({ execFile });

    const res = await service.probe({
      provider: 'raw',
      streamUrl: 'https://example.com/{{SECRET}}.m3u8',
      qualityPreference: null,
    });

    expect(res.isFailure()).toBe(true);
    expect(execFile).not.toHaveBeenCalled();
  });

  test('probes a raw URL via ffprobe', async () => {
    const { service } = makeService();
    const execFile = vi.fn(() =>
      Promise.resolve({ stdout: sampleFfprobeJson, stderr: '' }),
    );
    service.setRunnersForTesting({ execFile });

    const res = await service.probe({
      provider: 'raw',
      streamUrl: 'https://cdn.example/video.mp4',
      qualityPreference: null,
    });

    expect(res.isSuccess()).toBe(true);
    expect(res.get().result).toMatchObject({
      durationMs: 634_520,
      videoCodec: 'h264',
      audioCodec: 'aac',
    });
    expect(execFile).toHaveBeenCalledWith(
      '/usr/bin/ffprobe',
      expect.arrayContaining(['-v', 'error', 'https://cdn.example/video.mp4']),
      expect.any(Object),
    );
  });

  test('probes a yt-dlp URL, mapping metadata and converting duration with secondsToWholeMs', async () => {
    const { service } = makeService();
    const execFile = vi
      .fn()
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          title: 'Demo Video',
          description: 'A test video',
          thumbnail: 'https://img.example/thumb.jpg',
          duration: 2.01,
        }),
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: sampleFfprobeJson,
        stderr: '',
      });
    service.setRunnersForTesting({ execFile });

    const res = await service.probe({
      provider: 'yt-dlp',
      streamUrl: 'https://youtube.com/watch?v=abc',
      qualityPreference: null,
    });

    expect(res.isSuccess()).toBe(true);
    expect(res.get().result).toMatchObject({
      title: 'Demo Video',
      description: 'A test video',
      thumbnailUrl: 'https://img.example/thumb.jpg',
      durationMs: 2010,
      videoCodec: 'h264',
    });
  });

  test('probes a streamlink URL and cleans up both processes on success', async () => {
    const { service } = makeService();
    const sl = makeFakeChildProcess();
    const probe = makeFakeChildProcess();
    let call = 0;
    const spawnFn = vi.fn(() => {
      const proc = call++ === 0 ? sl : probe;
      if (call === 2) {
        queueMicrotask(() => {
          probe.stdout.emit('data', Buffer.from(sampleFfprobeJson));
          probe.emit('close', 0);
        });
      }
      return proc as unknown as ChildProcess;
    });
    service.setRunnersForTesting({ spawn: spawnFn as never });

    const res = await service.probe({
      provider: 'streamlink',
      streamUrl: 'https://twitch.tv/livechan',
      qualityPreference: '720p',
    });

    expect(res.isSuccess()).toBe(true);
    expect(res.get().result.videoCodec).toBe('h264');
    expect(sl.kill).toHaveBeenCalledWith('SIGTERM');
    expect(probe.kill).toHaveBeenCalledWith('SIGTERM');
  });

  test('surfaces streamlink stderr when streamlink fails (e.g. offline channel)', async () => {
    const { service } = makeService();
    const sl = makeFakeChildProcess();
    const probe = makeFakeChildProcess();
    let call = 0;
    const spawnFn = vi.fn(() => {
      const proc = call++ === 0 ? sl : probe;
      if (call === 2) {
        queueMicrotask(() => {
          sl.stderr.emit(
            'data',
            Buffer.from('error: No playable streams found on this URL'),
          );
          probe.stderr.emit('data', Buffer.from('pipe:0: Invalid data found'));
          probe.emit('close', 1);
        });
      }
      return proc as unknown as ChildProcess;
    });
    service.setRunnersForTesting({ spawn: spawnFn as never });

    const res = await service.probe({
      provider: 'streamlink',
      streamUrl: 'https://twitch.tv/offlinechan',
      qualityPreference: null,
    });

    expect(res.isFailure()).toBe(true);
    expect(res.error.cause?.message ?? res.error.message).toContain(
      'No playable streams found on this URL',
    );
  });
});
