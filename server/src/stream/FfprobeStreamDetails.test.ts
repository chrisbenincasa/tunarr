import { instance, mock, when } from 'ts-mockito';
import { describe, expect, test } from 'vitest';
import type { FfmpegInfo } from '../ffmpeg/ffmpegInfo.ts';
import type { FfprobeAudioStream } from '../types/ffmpeg.ts';
import { FfprobeMediaInfoSchema } from '../types/ffmpeg.ts';
import {
  audioStreamDetailsFromProbe,
  FfprobeStreamDetails,
  secondsToWholeMs,
} from './FfprobeStreamDetails.ts';

describe('video scan type from ffprobe', () => {
  test.each([
    ['tt', 'interlaced'],
    ['bb', 'interlaced'],
    ['tb', 'interlaced'],
    ['bt', 'interlaced'],
    ['interlaced', 'interlaced'],
    ['progressive', 'progressive'],
    ['unknown', 'unknown'],
    ['unrecognized', 'unknown'],
    [undefined, 'unknown'],
  ] as const)('maps field_order %s to %s', async (fieldOrder, scanType) => {
    const probe = FfprobeMediaInfoSchema.parse({
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          coded_width: 1920,
          coded_height: 1080,
          field_order: fieldOrder,
        },
      ],
      format: {
        nb_streams: 1,
        format_name: 'mpegts',
        duration: 60,
        size: 1,
        bit_rate: 1,
      },
    });
    const path = '/video.ts';
    const info = mock<FfmpegInfo>();
    when(info.probeFile(path)).thenResolve(probe);
    const result = await new FfprobeStreamDetails(instance(info)).getStream({
      path,
    });
    expect(result.get().streamDetails.videoDetails?.[0].scanType).toBe(
      scanType,
    );
  });
});

describe('secondsToWholeMs', () => {
  test('strips float noise from the seconds conversion', () => {
    expect(secondsToWholeMs(8.021)).toBe(8021);
  });

  test('rounds sub-millisecond precision down', () => {
    expect(secondsToWholeMs(1548.021999)).toBe(1_548_021);
  });

  test('returns integers across a range of millisecond inputs', () => {
    for (let ms = 1_000_000; ms < 1_010_000; ms++) {
      expect(secondsToWholeMs(ms / 1000)).toBe(ms);
    }
  });
});

describe('audioStreamDetailsFromProbe', () => {
  const probe = FfprobeMediaInfoSchema.parse({
    streams: [
      {
        index: 1,
        codec_type: 'audio',
        codec_name: 'aac',
        channels: 2,
        disposition: { default: 1, forced: 0 },
        tags: { language: 'jpn' },
      },
      {
        index: 2,
        codec_type: 'audio',
        codec_name: 'aac',
        channels: 6,
        disposition: { default: 0, forced: 0 },
        tags: { language: 'eng' },
      },
    ],
    format: {
      nb_streams: 2,
      format_name: 'matroska',
      duration: 60,
      size: 1,
      bit_rate: 1,
    },
  });
  const audio = probe.streams.filter(
    (stream): stream is FfprobeAudioStream => stream.codec_type === 'audio',
  );

  test('keeps the channel count', () => {
    expect(
      audio.map(audioStreamDetailsFromProbe).map((s) => s.channels),
    ).toEqual([2, 6]);
  });

  test('reads the default flag from the disposition', () => {
    expect(
      audio.map(audioStreamDetailsFromProbe).map((s) => s.default),
    ).toEqual([true, false]);
  });
});
