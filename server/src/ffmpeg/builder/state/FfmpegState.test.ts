import type { FfmpegVersionResult } from '../../../ffmpegInfo.ts';
import {
  defaultHlsOptions,
  FileOutputLocation,
  HlsDirectOutputFormat,
  HlsOutputFormat,
  MkvOutputFormat,
  Mp4OutputFormat,
  MpegTsOutputFormat,
  NutOutputFormat,
  StdoutOutputLocation,
} from '../constants.ts';
import { FrameSize } from '../types.ts';
import { FfmpegState } from './FfmpegState.ts';
import { FrameState } from './FrameState.ts';

const version: FfmpegVersionResult = {
  versionString: 'unknown',
  isUnknown: true,
};

describe('FfmpegState output isolation', () => {
  test.each([
    ['HLS', HlsOutputFormat],
    ['Direct HLS V2', HlsDirectOutputFormat],
  ] as const)(
    'creating %s does not change existing or subsequent MPEG-TS states',
    (_, makeOutputFormat) => {
      const existing = FfmpegState.defaultWithVersion(version);
      const outputFormat = makeOutputFormat({
        ...defaultHlsOptions,
        segmentBaseDirectory: '/tmp/previous-hls-session',
      });
      const hls = FfmpegState.create({ version, outputFormat });

      expect(hls.outputFormat).toEqual(outputFormat);
      expect(hls.hlsPlaylistPath).toBe(
        '/tmp/previous-hls-session/stream_%v/stream.m3u8',
      );
      expect(MpegTsOutputFormat).toEqual({ type: 'mpegts' });
      for (const state of [
        existing,
        FfmpegState.defaultWithVersion(version),
        FfmpegState.forConcat(version, 'Channel'),
      ]) {
        expect(state.outputFormat).toEqual({ type: 'mpegts' });
        expect(state.hlsPlaylistPath).toBeUndefined();
        expect(state.hlsSegmentTemplate).toBeUndefined();
      }
    },
  );

  test('a file destination does not replace another stream’s stdout destination', () => {
    const existing = FfmpegState.defaultWithVersion(version);
    const outputLocation = FileOutputLocation('/tmp/previous-stream.ts', true);
    const file = FfmpegState.create({ version, outputLocation });

    expect(file.outputLocation).toEqual(outputLocation);
    expect(StdoutOutputLocation).toEqual({ type: 'stdout' });
    expect(existing.outputLocation).toEqual({ type: 'stdout' });
    expect(FfmpegState.defaultWithVersion(version).outputLocation).toEqual({
      type: 'stdout',
    });
  });

  test('states with different HLS options keep their own playlist path', () => {
    const makeState = (segmentBaseDirectory: string) =>
      FfmpegState.create({
        version,
        outputFormat: HlsOutputFormat({
          ...defaultHlsOptions,
          segmentBaseDirectory,
        }),
      });

    const first = makeState('/tmp/first');
    const second = makeState('/tmp/second');

    expect(first.hlsPlaylistPath).toBe('/tmp/first/stream_%v/stream.m3u8');
    expect(second.hlsPlaylistPath).toBe('/tmp/second/stream_%v/stream.m3u8');
  });
});

describe('undefined fields', () => {
  test('FfmpegState keeps its defaults', () => {
    const state = FfmpegState.create({
      version,
      threadCount: undefined,
      vaapiDevice: undefined,
      softwareScalingAlgorithm: undefined,
    });

    expect(state.threadCount).toBeNull();
    expect(state.vaapiDevice).toBeNull();
    expect(state.softwareScalingAlgorithm).toBe('fast_bilinear');
  });

  test('FrameState keeps its defaults', () => {
    const state = new FrameState({
      isAnamorphic: false,
      scaledSize: FrameSize.FHD,
      paddedSize: FrameSize.FHD,
      videoBitrate: undefined,
      videoPreset: undefined,
    });

    expect(state.videoBitrate).toBeNull();
    expect(state.videoPreset).toBeNull();
  });
});

describe('output constants', () => {
  test.each([
    ['MpegTsOutputFormat', MpegTsOutputFormat],
    ['MkvOutputFormat', MkvOutputFormat],
    ['Mp4OutputFormat', Mp4OutputFormat],
    ['NutOutputFormat', NutOutputFormat],
    ['StdoutOutputLocation', StdoutOutputLocation],
  ])('writing to %s throws', (_, constant) => {
    const { type } = constant;

    // Writes the value it already has, so a failure can't break other tests.
    expect(() => Object.assign(constant, { type })).toThrow(TypeError);
  });
});
