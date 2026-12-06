import { buildProbeHintFromJson } from '@/stream/remote/RemoteStreamResolver.js';
import { describe, expect, test } from 'vitest';
import {
  formatStreamlinkProbeError,
  parseFfprobeJson,
  validateRemoteUrlSyntax,
} from './RemoteStreamProbeService.ts';

describe('RemoteStreamProbeService helpers', () => {
  test('parseFfprobeJson extracts stream metadata and builds valid ETV ProbeHint', () => {
    const raw = JSON.stringify({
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

    const parsed = parseFfprobeJson(raw);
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
    expect(
      validateRemoteUrlSyntax('https://example.com/live.m3u8', 'raw').valid,
    ).toBe(true);
    expect(
      validateRemoteUrlSyntax('rtsp://camera.local/stream', 'raw').valid,
    ).toBe(true);
    expect(validateRemoteUrlSyntax('file:///etc/passwd', 'raw').valid).toBe(
      false,
    );
    expect(validateRemoteUrlSyntax('not-a-url', 'yt-dlp').valid).toBe(false);
    expect(
      validateRemoteUrlSyntax('https://twitch.tv/{{channel}}', 'streamlink')
        .valid,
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
