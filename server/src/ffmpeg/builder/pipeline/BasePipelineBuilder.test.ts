import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration.js';
import { FileStreamSource, HttpStreamSource } from '../../../stream/types.ts';
import {
  EmptyFfmpegCapabilities,
  FfmpegCapabilities,
} from '../capabilities/FfmpegCapabilities.ts';
import {
  defaultHlsOptions,
  HlsDirectOutputFormat,
  HlsOutputFormat,
  HlsWrapperDtsDeltaThresholdSeconds,
} from '../constants.ts';
import { AudioVolumeFilter } from '../filter/AudioVolumeFilter.ts';
import { LoudnormFilter } from '../filter/LoudnormFilter.ts';
import {
  PixelFormatYuv420P,
  PixelFormatYuv420P10Le,
} from '../format/PixelFormat.ts';
import { AudioInputSource } from '../input/AudioInputSource.ts';
import { ConcatInputSource } from '../input/ConcatInputSource.ts';
import { SubtitlesInputSource } from '../input/SubtitlesInputSource.ts';
import { VideoInputSource } from '../input/VideoInputSource.ts';
import {
  AudioStream,
  ExternalSubtitleStream,
  SubtitleMethods,
  VideoStream,
} from '../MediaStream.ts';
import { AudioState } from '../state/AudioState.ts';
import { DefaultPipelineOptions, FfmpegState } from '../state/FfmpegState.ts';
import { FrameState } from '../state/FrameState.ts';
import { FrameSize } from '../types.ts';
import { BasePipelineBuilder } from './BasePipelineBuilder.ts';

dayjs.extend(duration);

class NoopPipelineBuilder extends BasePipelineBuilder {
  protected setupVideoFilters(): void {}
}

describe('BasePipelineBuilder', () => {
  const audio = AudioInputSource.withStream(
    new FileStreamSource('/path/to/song.flac'),
    AudioStream.create({
      channels: 2,
      codec: 'flac',
      index: 0,
    }),
    AudioState.create({
      audioBitrate: 192,
      audioBufferSize: 192 * 2,
      audioChannels: 2,
      audioVolume: 150,
    }),
  );

  const video = VideoInputSource.withStream(
    new FileStreamSource('/path/to/video.mkv'),
    VideoStream.create({
      codec: 'h264',
      displayAspectRatio: '16:9',
      frameSize: FrameSize.withDimensions(1920, 900),
      index: 0,
      pixelFormat: new PixelFormatYuv420P(),
      providedSampleAspectRatio: null,
    }),
  );

  const state = FfmpegState.create({
    version: {
      versionString: 'n7.0.2-15-g0458a86656-20240904',
      majorVersion: 7,
      minorVersion: 0,
      patchVersion: 2,
      isUnknown: false,
    },
  });

  const frameState = new FrameState({
    isAnamorphic: false,
    paddedSize: FrameSize.FHD,
    scaledSize: FrameSize.FHD,
  });

  test('set audio volume filter', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        audioVolume: 150,
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const volumeFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof AudioVolumeFilter,
    );

    expect(volumeFilter).toBeDefined();
    expect(volumeFilter?.filter).toEqual(`volume=1.500`);
  });

  test('ignore invalid audio volume filter', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        audioVolume: -100,
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const volumeFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof AudioVolumeFilter,
    );

    expect(volumeFilter).toBeUndefined();
  });

  test('add loudnorm filter when loudnormConfig is set', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        loudnormConfig: { i: -24, lra: 7, tp: -2 },
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const loudnormFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof LoudnormFilter,
    );

    expect(loudnormFilter).toBeDefined();
    expect(loudnormFilter?.filter).toEqual(
      'loudnorm=I=-24:LRA=7:TP=-2,aresample=48000',
    );
  });

  test('add loudnorm filter with custom offset gain', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        loudnormConfig: { i: -16, lra: 11, tp: -1, offsetGain: 3 },
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const loudnormFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof LoudnormFilter,
    );

    expect(loudnormFilter).toBeDefined();
    expect(loudnormFilter?.filter).toEqual(
      'loudnorm=I=-16:LRA=11:TP=-1:offset=3,aresample=48000',
    );
  });

  test('use custom sample rate in loudnorm filter when audioSampleRate is set', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        audioSampleRate: 44.1,
        loudnormConfig: { i: -24, lra: 7, tp: -2 },
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const loudnormFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof LoudnormFilter,
    );

    expect(loudnormFilter).toBeDefined();
    expect(loudnormFilter?.filter).toEqual(
      'loudnorm=I=-24:LRA=7:TP=-2,aresample=44100',
    );
  });

  test('do not add loudnorm filter when audio encoder is copy', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioEncoder: 'copy',
        loudnormConfig: { i: -24, lra: 7, tp: -2 },
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const loudnormFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof LoudnormFilter,
    );

    expect(loudnormFilter).toBeUndefined();
  });

  test.each([
    { desc: 'i too low', config: { i: -70.1, lra: 7, tp: -2 } },
    { desc: 'i too high', config: { i: -4.9, lra: 7, tp: -2 } },
    { desc: 'lra too low', config: { i: -24, lra: 0.9, tp: -2 } },
    { desc: 'lra too high', config: { i: -24, lra: 50.1, tp: -2 } },
    { desc: 'tp too low', config: { i: -24, lra: 7, tp: -9.1 } },
    { desc: 'tp too high', config: { i: -24, lra: 7, tp: 0.1 } },
  ])('do not add loudnorm filter when $desc', ({ config }) => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        loudnormConfig: config,
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const loudnormFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof LoudnormFilter,
    );

    expect(loudnormFilter).toBeUndefined();
  });

  test.each([
    { desc: 'i at lower bound', config: { i: -70, lra: 7, tp: -2 } },
    { desc: 'i at upper bound', config: { i: -5, lra: 7, tp: -2 } },
    { desc: 'lra at lower bound', config: { i: -24, lra: 1, tp: -2 } },
    { desc: 'lra at upper bound', config: { i: -24, lra: 50, tp: -2 } },
    { desc: 'tp at lower bound', config: { i: -24, lra: 7, tp: -9 } },
    { desc: 'tp at upper bound', config: { i: -24, lra: 7, tp: 0 } },
  ])('add loudnorm filter when $desc', ({ config }) => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        loudnormConfig: config,
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const loudnormFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof LoudnormFilter,
    );

    expect(loudnormFilter).toBeDefined();
  });

  test('do not add loudnorm filter when loudnormConfig is not set', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);

    const loudnormFilter = result.inputs.audioInput?.filterSteps.find(
      (step) => step instanceof LoudnormFilter,
    );

    expect(loudnormFilter).toBeUndefined();
  });

  test('always add channel count for Opus', () => {
    const audio = AudioInputSource.withStream(
      new FileStreamSource('/path/to/movie.mkv'),
      AudioStream.create({
        channels: 6,
        codec: 'ac3',
        index: 0,
      }),
      AudioState.create({
        audioEncoder: 'libopus',
        audioChannels: 6,
      }),
    );

    const pipeline = new NoopPipelineBuilder(
      video,
      audio,
      null,
      null,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(state, frameState, DefaultPipelineOptions);
    const commandArgs = result.getCommandArgs();
    const channelIdx = commandArgs?.indexOf('-ac');
    expect(channelIdx).toBeDefined();
    expect(commandArgs?.at(channelIdx + 1)).toBe('6');
  });

  // Fresh video/audio input sources per seek test: BasePipelineBuilder
  // mutates the input sources it's given (addOptions), so reusing the
  // describe-level `video`/`audio` here would leak `-ss` flags added by
  // one test's build() into another test's assertions.
  function makeVideo() {
    return VideoInputSource.withStream(
      new FileStreamSource('/path/to/video.mkv'),
      VideoStream.create({
        codec: 'h264',
        displayAspectRatio: '16:9',
        frameSize: FrameSize.withDimensions(1920, 900),
        index: 0,
        pixelFormat: new PixelFormatYuv420P(),
        providedSampleAspectRatio: null,
      }),
    );
  }

  test.each([
    ['h264', true, true, true],
    ['h264', false, true, false],
    ['h264', undefined, true, false],
    ['hevc', true, true, false],
    ['h264', true, false, false],
  ] as const)(
    'copy timing with %s interlaced=%s direct=%s',
    (codec, interlaced, direct, repair) => {
      const input = makeVideo();
      const stream = input.streams[0];
      if (!stream) throw new Error('Missing test video');
      stream.codec = codec;
      stream.interlaced = interlaced;
      const args = new NoopPipelineBuilder(
        input,
        null,
        null,
        null,
        null,
        EmptyFfmpegCapabilities,
      )
        .build(
          FfmpegState.create({
            version: state.version,
            copyAllStreams: true,
            outputFormat: direct
              ? HlsDirectOutputFormat(defaultHlsOptions)
              : HlsOutputFormat(defaultHlsOptions),
          }),
          frameState,
          DefaultPipelineOptions,
        )
        .getCommandArgs();
      expect(args).toContain('copy');
      if (direct) expect(args).toContain('-copyts');
      const flags = args[args.indexOf('-fflags') + 1];
      if (repair) {
        expect(flags).toBe('+genpts+discardcorrupt');
        expect(args).toContain('-bsf:v:0');
        expect(args[args.indexOf('-bsf:v:0') + 1]).toContain('setts=pts=');
      } else {
        expect(flags).toBe('+genpts+discardcorrupt+igndts');
        expect(args).not.toContain('-bsf:v:0');
      }
    },
  );

  function makeAudio() {
    return AudioInputSource.withStream(
      new FileStreamSource('/path/to/song.flac'),
      AudioStream.create({
        channels: 2,
        codec: 'flac',
        index: 0,
      }),
      AudioState.create({
        audioBitrate: 192,
        audioBufferSize: 192 * 2,
        audioChannels: 2,
        audioVolume: 150,
      }),
    );
  }

  test('apply the stream seek offset to an external sidecar subtitle input on the hls (transcode) output', () => {
    const seekState = FfmpegState.create({
      version: state.version,
      start: dayjs.duration(90_000),
      outputFormat: HlsOutputFormat(defaultHlsOptions),
    });

    const subtitle = new SubtitlesInputSource(
      new FileStreamSource('/path/to/movie.srt'),
      [new ExternalSubtitleStream('subrip', SubtitleMethods.Convert)],
      SubtitleMethods.Convert,
    );

    const pipeline = new NoopPipelineBuilder(
      makeVideo(),
      makeAudio(),
      null,
      subtitle,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(
      seekState,
      frameState,
      DefaultPipelineOptions,
    );
    const commandArgs = result.getCommandArgs();

    const subtitleInputIdx = commandArgs.indexOf('/path/to/movie.srt');
    expect(subtitleInputIdx).toBeGreaterThan(0);
    expect(commandArgs[subtitleInputIdx - 1]).toBe('-i');
    expect(commandArgs[subtitleInputIdx - 2]).toBe('90000ms');
    expect(commandArgs[subtitleInputIdx - 3]).toBe('-ss');
    expect(commandArgs[subtitleInputIdx - 4]).toBe('1');
    expect(commandArgs[subtitleInputIdx - 5]).toBe('-seek_timestamp');
  });

  test('do not seek the external sidecar subtitle input on the hls_direct_v2 output', () => {
    const seekState = FfmpegState.create({
      version: state.version,
      start: dayjs.duration(90_000),
      outputFormat: HlsDirectOutputFormat(defaultHlsOptions),
    });

    const subtitle = new SubtitlesInputSource(
      new FileStreamSource('/path/to/movie.srt'),
      [new ExternalSubtitleStream('subrip', SubtitleMethods.Convert)],
      SubtitleMethods.Convert,
    );

    const pipeline = new NoopPipelineBuilder(
      makeVideo(),
      makeAudio(),
      null,
      subtitle,
      null,
      EmptyFfmpegCapabilities,
    );

    const result = pipeline.build(
      seekState,
      frameState,
      DefaultPipelineOptions,
    );
    const commandArgs = result.getCommandArgs();

    const subtitleInputIdx = commandArgs.indexOf('/path/to/movie.srt');
    expect(subtitleInputIdx).toBeGreaterThan(0);
    expect(commandArgs[subtitleInputIdx - 1]).toBe('-i');
    expect(commandArgs).not.toContain('-seek_timestamp');
    expect(commandArgs[subtitleInputIdx - 2]).not.toBe('-ss');

    // video/audio are still seeked (subtitle is not, so only 2 -ss flags)
    const seekCount = commandArgs.filter((arg) => arg === '-ss').length;
    expect(seekCount).toBe(2);
  });

  describe('AV1 software decoder selection', () => {
    function buildAv1(binaryCapabilities: FfmpegCapabilities) {
      const av1Video = VideoInputSource.withStream(
        new FileStreamSource('/path/to/video.mkv'),
        VideoStream.create({
          codec: 'av1',
          displayAspectRatio: '16:9',
          frameSize: FrameSize.withDimensions(1920, 1036),
          index: 0,
          pixelFormat: new PixelFormatYuv420P10Le(),
          providedSampleAspectRatio: null,
        }),
      );

      const pipeline = new NoopPipelineBuilder(
        av1Video,
        makeAudio(),
        null,
        null,
        null,
        binaryCapabilities,
      );

      return pipeline
        .build(state, frameState, DefaultPipelineOptions)
        .getCommandArgs();
    }

    function decoderArg(args: string[]) {
      const inputIdx = args.indexOf('/path/to/video.mkv');
      const codecIdx = args.lastIndexOf('-c:v', inputIdx);
      return codecIdx >= 0 ? args[codecIdx + 1] : undefined;
    }

    // libaom-av1 is both an encoder and a decoder; libdav1d only decodes.
    const libaomEncoder = new Map([
      ['libaom-av1', { ffmpegName: 'libaom-av1', name: 'libaom AV1' }],
    ]);

    test.each([
      [['libdav1d', 'libaom-av1', 'av1'], 'libdav1d'],
      [['libaom-av1', 'av1'], 'libaom-av1'],
      [['av1'], 'av1'],
      [[], 'av1'],
    ])('decoders %j selects %s', (decoders, expected) => {
      const capabilities = new FfmpegCapabilities(
        new Set(),
        libaomEncoder,
        new Set(),
        new Set(),
        new Set(decoders),
      );

      expect(decoderArg(buildAv1(capabilities))).toBe(expected);
    });

    test('does not treat an encoder as an available decoder', () => {
      const capabilities = new FfmpegCapabilities(
        new Set(),
        libaomEncoder,
        new Set(),
        new Set(),
        new Set(),
      );

      expect(decoderArg(buildAv1(capabilities))).toBe('av1');
    });
  });

  describe('hlsWrap', () => {
    // The wrapper reads Tunarr's own HLS, whose timeline is continuous across
    // programmes. A video gap longer than ffmpeg's default 10s threshold (video
    // ending before the padded audio) must be kept, not closed up on the video
    // stream only, or the picture runs ahead of the sound.
    test('raises the timestamp discontinuity threshold before the input', () => {
      const concatInput = new ConcatInputSource(
        new HttpStreamSource(
          'http://localhost:8000/stream/channels/abc.m3u8?mode=hls',
        ),
        FrameSize.FHD,
      );
      const pipeline = new NoopPipelineBuilder(
        null,
        null,
        null,
        null,
        concatInput,
        EmptyFfmpegCapabilities,
      );

      const args = pipeline
        .hlsWrap(concatInput, FfmpegState.forConcat(state.version, 'Test'))
        .getCommandArgs();

      const idx = args.indexOf('-dts_delta_threshold');
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(args[idx + 1]).toBe(
        HlsWrapperDtsDeltaThresholdSeconds.toString(10),
      );
      // ffmpeg's default for HLS input; at or below it the gap is closed up
      expect(HlsWrapperDtsDeltaThresholdSeconds).toBeGreaterThan(10);
      expect(idx).toBeLessThan(args.indexOf('-i'));
    });

    // The wrapper stream-copies HLS whose DTS are correct and are written
    // straight to the output, so they must not be ignored and rebuilt
    // (igndts); the transcode inputs keep the flag.
    test('keeps the input DTS when copying', () => {
      const concatInput = new ConcatInputSource(
        new HttpStreamSource(
          'http://localhost:8000/stream/channels/abc.m3u8?mode=hls',
        ),
        FrameSize.FHD,
      );
      const pipeline = new NoopPipelineBuilder(
        null,
        null,
        null,
        null,
        concatInput,
        EmptyFfmpegCapabilities,
      );

      const args = pipeline
        .hlsWrap(concatInput, FfmpegState.forConcat(state.version, 'Test'))
        .getCommandArgs();

      const flags = args[args.indexOf('-fflags') + 1];
      expect(flags).toBe('+genpts+discardcorrupt');
      expect(args.indexOf('-fflags')).toBeLessThan(args.indexOf('-i'));
    });

    test('transcode pipelines still ignore input DTS', () => {
      const pipeline = new NoopPipelineBuilder(
        video,
        null,
        null,
        null,
        null,
        EmptyFfmpegCapabilities,
      );

      const args = pipeline
        .build(state, frameState, DefaultPipelineOptions)
        .getCommandArgs();

      expect(args[args.indexOf('-fflags') + 1]).toContain('igndts');
    });

    // concat() also stream-copies (mpegts_concat), through the concat demuxer.
    // It deliberately keeps igndts: the DTS rebuild problem was only observed
    // and tested on the HLS wrapper. Pinned so a change here is a decision.
    test('concat still ignores input DTS', () => {
      const concatInput = new ConcatInputSource(
        new HttpStreamSource(
          'http://localhost:8000/ffmpeg/playlist?channel=abc&mode=mpegts',
        ),
        FrameSize.FHD,
      );
      const pipeline = new NoopPipelineBuilder(
        null,
        null,
        null,
        null,
        concatInput,
        EmptyFfmpegCapabilities,
      );

      const args = pipeline
        .concat(concatInput, FfmpegState.forConcat(state.version, 'Test'))
        .getCommandArgs();

      expect(args[args.indexOf('-fflags') + 1]).toBe(
        '+genpts+discardcorrupt+igndts',
      );
    });
  });
});
