import type { ContentBackedStreamLineupItem } from '@/db/derived_types/StreamLineup.ts';
import type {
  ISettingsDB,
  ReadableFfmpegSettings,
} from '@/db/interfaces/ISettingsDB.ts';
import type { ChannelOrm } from '@/db/schema/Channel.ts';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.ts';
import {
  AudioFormats,
  HlsDirectOutputFormat,
  HlsOutputFormat,
  MpegTsOutputFormat,
  VideoFormats,
  VideoPresets,
  defaultHlsOptions,
} from '@/ffmpeg/builder/constants.ts';
import type { PipelineBuilder } from '@/ffmpeg/builder/pipeline/PipelineBuilder.ts';
import type { PipelineBuilderFactory } from '@/ffmpeg/builder/pipeline/PipelineBuilderFactory.ts';
import { FrameState } from '@/ffmpeg/builder/state/FrameState.ts';
import { FfmpegState } from '@/ffmpeg/builder/state/FfmpegState.ts';
import type { FfmpegInfo, FfmpegVersionResult } from '@/ffmpeg/ffmpegInfo.ts';
import type { StreamSelector } from '@/ffmpeg/StreamSelector.ts';
import type { ChannelAssetResolver } from '@/services/ChannelAssetResolver.ts';
import type { FeatureFlagService } from '@/services/FeatureFlagService.ts';
import type { SessionConcatStreamMode } from '@tunarr/types/schemas';
import type { StreamDetails, SubtitleStreamDetails } from '@/stream/types.ts';
import { FileStreamSource, HttpStreamSource } from '@/stream/types.ts';
import type { SubtitlesInputSource } from '@/ffmpeg/builder/input/SubtitlesInputSource.ts';
import type { VideoInputSource } from '@/ffmpeg/builder/input/VideoInputSource.ts';
import {
  AudioInputSource,
  NullAudioInputSource,
} from '@/ffmpeg/builder/input/AudioInputSource.ts';
import type { FfprobeMediaInfo } from '@/types/ffmpeg.ts';
import {
  StillImageStream,
  SubtitleMethods,
} from '@/ffmpeg/builder/MediaStream.ts';
import { InfiniteLoopInputOption } from '@/ffmpeg/builder/options/input/InfiniteLoopInputOption.ts';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration.js';
import { describe, expect, test, vi } from 'vitest';
import { FfmpegStreamFactory } from './FfmpegStreamFactory.ts';

vi.mock('@/util/serverUtil.ts', () => ({
  makeLocalUrl: (path: string) => `http://localhost:8000${path}`,
}));

dayjs.extend(duration);

const mockFfmpegVersion: FfmpegVersionResult = {
  versionString: '7.0',
  majorVersion: 7,
  minorVersion: 0,
  patchVersion: 0,
  isUnknown: false,
};

function makeTranscodeConfig(
  overrides: Partial<TranscodeConfigOrm> = {},
): TranscodeConfigOrm {
  return {
    uuid: 'test-uuid',
    name: 'Test',
    threadCount: 0,
    hardwareAccelerationMode: 'none',
    vaapiDriver: 'system',
    vaapiDevice: null,
    resolution: { widthPx: 1920, heightPx: 1080 },
    videoFormat: 'h264',
    videoProfile: null,
    videoPreset: null,
    videoBitDepth: 8,
    videoBitRate: 2000,
    videoBufferSize: 4000,
    audioChannels: 2,
    audioFormat: 'aac',
    audioBitRate: 192,
    audioBufferSize: 384,
    audioSampleRate: 48,
    audioVolumePercent: 100,
    audioLoudnormConfig: null,
    fillerAudioVolumePercent: null,
    fillerAudioLoudnormConfig: null,
    normalizeFrameRate: false,
    deinterlaceVideo: true,
    disableChannelOverlay: false,
    errorScreen: 'pic',
    errorScreenAudio: 'silent',
    isDefault: true,
    disableHardwareDecoder: false,
    disableHardwareEncoding: false,
    disableHardwareFilters: false,
    ...overrides,
  } as TranscodeConfigOrm;
}

function makeChannel(overrides: Partial<ChannelOrm> = {}): ChannelOrm {
  return {
    uuid: 'channel-uuid',
    name: 'Test Channel',
    number: 1,
    streamMode: 'hls',
    subtitlesEnabled: false,
    offline: { mode: 'pic' },
    duration: 0,
    groupTitle: null,
    stealth: false,
    fillerCollections: [],
    fillerRepeatCooldownMs: 0,
    transcodeConfigId: null,
    icon: null,
    startTime: 0,
    ...overrides,
  } as ChannelOrm;
}

function makeFfmpegSettings(): ReadableFfmpegSettings {
  return {
    configVersion: 5,
    ffmpegExecutablePath: '/usr/bin/ffmpeg',
    ffprobeExecutablePath: '/usr/bin/ffprobe',
    enableLogging: false,
    enableFileLogging: false,
    logLevel: 'warning',
    languagePreferences: {
      preferences: [{ iso6391: 'en', iso6392: 'eng', displayName: 'English' }],
    },
    scalingAlgorithm: 'bicubic',
    deinterlaceFilter: 'none',
    hlsDirectOutputFormat: 'mpegts',
    enableSubtitleExtraction: false,
  } as ReadableFfmpegSettings;
}

function makeStreamDetails(): StreamDetails {
  return {
    duration: dayjs.duration({ seconds: 30 }),
    videoDetails: [
      {
        codec: 'h264',
        profile: 'Main',
        width: 1920,
        height: 1080,
        framerate: 24,
        pixelFormat: 'yuv420p',
        bitDepth: 8,
        streamIndex: 0,
        sampleAspectRatio: '1:1',
        displayAspectRatio: '16:9',
        anamorphic: false,
        bitrate: 5000,
        isAttachedPic: false,
        colorRange: null,
        colorSpace: null,
        colorTransfer: null,
        colorPrimaries: null,
      },
    ],
    audioDetails: [
      {
        codec: 'aac',
        channels: 2,
        index: 1,
      },
    ],
  };
}

function makeLineupItem(
  type: ContentBackedStreamLineupItem['type'] = 'program',
): ContentBackedStreamLineupItem {
  return {
    type,
    streamDuration: 30000,
    programBeginMs: 0,
    duration: 30000,
    infiniteLoop: false,
    program: {
      uuid: 'program-uuid',
      mediaSourceId: 'source-id',
      externalIds: [],
    },
  } as ContentBackedStreamLineupItem;
}

/**
 * Creates a mock PipelineBuilderFactory that intercepts PipelineBuilder.build()
 * to capture the FrameState for assertion.
 */
function createCapturingPipelineBuilderFactory(): {
  factory: PipelineBuilderFactory;
  getCapturedFrameState: () => FrameState | undefined;
  getCapturedFfmpegState: () => FfmpegState | undefined;
  getCapturedHwAccel: () => string | undefined;
  getCapturedSubtitleInput: () => SubtitlesInputSource | null | undefined;
  getCapturedVideoInput: () => VideoInputSource | undefined;
  getCapturedAudioInput: () => AudioInputSource | null | undefined;
} {
  let capturedFrameState: FrameState | undefined;
  let capturedFfmpegState: FfmpegState | undefined;
  let capturedHwAccel: string | undefined;
  let capturedSubtitleInput: SubtitlesInputSource | null | undefined;
  let capturedVideoInput: VideoInputSource | undefined;
  let capturedAudioInput: AudioInputSource | null | undefined;

  const factory: PipelineBuilderFactory = () => {
    const builderProxy: Record<string, unknown> = {};
    for (const method of ['setWatermarkInputSource', 'setConcatInputSource']) {
      builderProxy[method] = vi.fn().mockReturnValue(builderProxy);
    }

    builderProxy.setVideoInputSource = vi.fn((input: VideoInputSource) => {
      capturedVideoInput = input;
      return builderProxy;
    });

    builderProxy.setAudioInputSource = vi.fn(
      (input: AudioInputSource | null) => {
        capturedAudioInput = input;
        return builderProxy;
      },
    );

    builderProxy.setSubtitleInputSource = vi.fn(
      (input: SubtitlesInputSource | null) => {
        capturedSubtitleInput = input;
        return builderProxy;
      },
    );

    builderProxy.setHardwareAccelerationMode = vi.fn((mode: string) => {
      capturedHwAccel = mode;
      return builderProxy;
    });

    builderProxy.build = vi.fn().mockResolvedValue({
      build: (ffmpegState: FfmpegState, frameState: FrameState) => {
        capturedFfmpegState = ffmpegState;
        capturedFrameState = frameState;
        return {
          getCommandArgs: () => [],
          getCommandEnvironment: () => ({}),
          inputs: {},
          steps: [],
          setInputs: vi.fn(),
        };
      },
    } as unknown as PipelineBuilder);

    return builderProxy as ReturnType<PipelineBuilderFactory>;
  };

  return {
    factory,
    getCapturedFrameState: () => capturedFrameState,
    getCapturedFfmpegState: () => capturedFfmpegState,
    getCapturedHwAccel: () => capturedHwAccel,
    getCapturedSubtitleInput: () => capturedSubtitleInput,
    getCapturedVideoInput: () => capturedVideoInput,
    getCapturedAudioInput: () => capturedAudioInput,
  };
}

function makeMockFfmpegInfo(
  probeFile: FfmpegInfo['probeFile'] = vi.fn().mockResolvedValue(undefined),
): FfmpegInfo {
  return {
    getVersion: vi.fn().mockResolvedValue(mockFfmpegVersion),
    probeFile,
  } as unknown as FfmpegInfo;
}

function makeMockSettingsDB(
  ffmpegSettings: ReadableFfmpegSettings,
): ISettingsDB {
  return {
    systemSettings: vi.fn().mockReturnValue({
      logging: { logsDirectory: null },
    }),
    ffmpegSettings: vi.fn().mockReturnValue(ffmpegSettings),
  } as unknown as ISettingsDB;
}

function makeMockFeatureFlagService(
  flags: Record<string, boolean> = {},
): FeatureFlagService {
  return {
    get: vi.fn((flag: string) => flags[flag] ?? false),
    getAll: vi.fn().mockReturnValue(flags),
  } as unknown as FeatureFlagService;
}

function makeMockStreamSelector(
  subtitleStream: SubtitleStreamDetails | null = null,
): StreamSelector {
  return {
    selectAudioAndSubtitleStreams: vi.fn().mockImplementation(async () => ({
      audioStream: { index: 1, codec: 'aac', channels: 2 },
      subtitleStream,
    })),
    selectSubtitleStream: vi
      .fn()
      .mockImplementation(async () => subtitleStream),
  } as unknown as StreamSelector;
}

function makeMockChannelAssetResolver(): ChannelAssetResolver {
  return {
    resolveImageAsset: vi.fn((raw: string | undefined) => Promise.resolve(raw)),
    resolveSoundtrackAsset: vi.fn((raw: string | undefined) =>
      Promise.resolve(raw),
    ),
  } as unknown as ChannelAssetResolver;
}

describe('FfmpegStreamFactory', () => {
  describe('videoPreset wiring into FrameState', () => {
    test('createStreamSession passes videoPreset=veryfast for software h264', async () => {
      const config = makeTranscodeConfig({
        hardwareAccelerationMode: 'none',
        videoFormat: 'h264',
      });
      const { factory, getCapturedFrameState } =
        createCapturingPipelineBuilderFactory();

      const ffmpegSettings = makeFfmpegSettings();
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(ffmpegSettings),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        config,
        makeChannel(),
      );

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: makeStreamDetails(),
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: MpegTsOutputFormat,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      const frameState = getCapturedFrameState();
      expect(frameState).toBeDefined();
      expect(frameState!.videoPreset).toBe(VideoPresets.VeryFast);
    });

    test('createStreamSession passes videoPreset=veryfast for software hevc', async () => {
      const config = makeTranscodeConfig({
        hardwareAccelerationMode: 'none',
        videoFormat: 'hevc',
      });
      const { factory, getCapturedFrameState } =
        createCapturingPipelineBuilderFactory();

      const ffmpegSettings = makeFfmpegSettings();
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(ffmpegSettings),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        config,
        makeChannel(),
      );

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: makeStreamDetails(),
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: MpegTsOutputFormat,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      const frameState = getCapturedFrameState();
      expect(frameState).toBeDefined();
      expect(frameState!.videoPreset).toBe(VideoPresets.VeryFast);
    });

    test('createStreamSession does not set videoPreset for hardware-accelerated encoding', async () => {
      const config = makeTranscodeConfig({
        hardwareAccelerationMode: 'cuda',
        videoFormat: 'h264',
      });
      const { factory, getCapturedFrameState } =
        createCapturingPipelineBuilderFactory();

      const ffmpegSettings = makeFfmpegSettings();
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(ffmpegSettings),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        config,
        makeChannel(),
      );

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: makeStreamDetails(),
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: MpegTsOutputFormat,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      const frameState = getCapturedFrameState();
      expect(frameState).toBeDefined();
      expect(frameState!.videoPreset).toBeNull();
    });

    test('createPlaceholderSession (error) wires videoPreset into FrameState', async () => {
      const config = makeTranscodeConfig({
        hardwareAccelerationMode: 'none',
        videoFormat: 'h264',
        errorScreen: 'testsrc',
      });
      const { factory, getCapturedFrameState } =
        createCapturingPipelineBuilderFactory();

      const ffmpegSettings = makeFfmpegSettings();
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(ffmpegSettings),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        config,
        makeChannel(),
      );

      await sut.createPlaceholderSession({
        kind: 'error',
        title: 'Test Error',
        duration: dayjs.duration({ seconds: 10 }),
        outputFormat: MpegTsOutputFormat,
        realtime: true,
      });

      const frameState = getCapturedFrameState();
      expect(frameState).toBeDefined();
      // calculateForErrorStream doesn't compute a videoPreset, so it should be null
      expect(frameState!.videoPreset).toBeNull();
    });

    test('createPlaceholderSession (offline) wires videoPreset into FrameState', async () => {
      const config = makeTranscodeConfig({
        hardwareAccelerationMode: 'none',
        videoFormat: 'h264',
      });
      const { factory, getCapturedFrameState } =
        createCapturingPipelineBuilderFactory();

      const ffmpegSettings = makeFfmpegSettings();
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(ffmpegSettings),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        config,
        makeChannel(),
      );

      await sut.createPlaceholderSession({
        kind: 'offline',
        duration: dayjs.duration({ seconds: 10 }),
        outputFormat: MpegTsOutputFormat,
      });

      const frameState = getCapturedFrameState();
      expect(frameState).toBeDefined();
      // calculateForErrorStream (used by offline) doesn't set videoPreset
      expect(frameState!.videoPreset).toBeNull();
    });

    test('createPlaceholderSession (offline) applies software deinterlace + scaling filters', async () => {
      const config = makeTranscodeConfig({
        hardwareAccelerationMode: 'none',
        videoFormat: 'h264',
      });
      const { factory, getCapturedFfmpegState } =
        createCapturingPipelineBuilderFactory();

      const ffmpegSettings = {
        ...makeFfmpegSettings(),
        deinterlaceFilter: 'yadif=0',
        scalingAlgorithm: 'lanczos',
      };
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(ffmpegSettings),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        config,
        makeChannel(),
      );

      await sut.createPlaceholderSession({
        kind: 'offline',
        duration: dayjs.duration({ seconds: 10 }),
        outputFormat: MpegTsOutputFormat,
      });

      const ffmpegState = getCapturedFfmpegState();
      expect(ffmpegState).toBeDefined();
      // Mirrors the error session: reuse the configured ffmpegSettings,
      // not the FfmpegState class defaults.
      expect(ffmpegState!.softwareDeinterlaceFilter).toBe('yadif=0');
      expect(ffmpegState!.softwareScalingAlgorithm).toBe('lanczos');
    });
  });

  describe('passthrough mode (HlsDirectV2 / remux)', () => {
    const hlsDirectV2Format = HlsDirectOutputFormat(defaultHlsOptions);

    function createPassthroughSut(
      configOverrides: Partial<TranscodeConfigOrm> = {},
      streamDetails?: StreamDetails,
    ) {
      const config = makeTranscodeConfig(configOverrides);
      const capturing = createCapturingPipelineBuilderFactory();

      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(makeFfmpegSettings()),
        capturing.factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        config,
        makeChannel(),
      );

      return {
        sut,
        ...capturing,
        streamDetails: streamDetails ?? makeStreamDetails(),
      };
    }

    test('HlsDirectV2 does not crash (playbackParams is null)', async () => {
      const { sut, getCapturedFrameState, streamDetails } =
        createPassthroughSut();

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: streamDetails,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: hlsDirectV2Format,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      expect(getCapturedFrameState()).toBeDefined();
    });

    test('remux mode does not crash (playbackParams is null)', async () => {
      const { sut, getCapturedFrameState, streamDetails } =
        createPassthroughSut();

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: streamDetails,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: MpegTsOutputFormat,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
          encoding: { mode: 'remux' },
        },
        lineupItem: makeLineupItem(),
      });

      expect(getCapturedFrameState()).toBeDefined();
    });

    test('HlsDirectV2 sets passthrough defaults in FrameState', async () => {
      const { sut, getCapturedFrameState, streamDetails } =
        createPassthroughSut();

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: streamDetails,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: hlsDirectV2Format,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      const frameState = getCapturedFrameState()!;
      expect(frameState.videoFormat).toBe(VideoFormats.Copy);
      // videoPreset falls back to DefaultFrameState (null) because lodash
      // merge skips the undefined value passed in passthrough mode.
      expect(frameState.videoPreset).toBeNull();
      expect(frameState.deinterlace).toBe(false);
      expect(frameState.videoBitrate).toBeNull();
      expect(frameState.videoBufferSize).toBeNull();
      expect(frameState.frameRate).toBeNull();
      expect(frameState.videoTrackTimescale).toBe(90000);
    });

    test('passthrough forces hardware acceleration to none', async () => {
      const { sut, getCapturedHwAccel, streamDetails } = createPassthroughSut({
        hardwareAccelerationMode: 'cuda',
      });

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: streamDetails,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: hlsDirectV2Format,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      expect(getCapturedHwAccel()).toBe('none');
    });

    test('passthrough sets copyAllStreams and zeroes threadCount in FfmpegState', async () => {
      const { sut, getCapturedFfmpegState, streamDetails } =
        createPassthroughSut({ threadCount: 4 });

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: streamDetails,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: hlsDirectV2Format,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      const ffmpegState = getCapturedFfmpegState()!;
      expect(ffmpegState.copyAllStreams).toBe(true);
      expect(ffmpegState.threadCount).toBe(0);
      expect(ffmpegState.vaapiDevice).toBeNull();
      expect(ffmpegState.vaapiDriver).toBeNull();
      // lodash merge skips undefined, so FfmpegState class defaults are kept.
      expect(ffmpegState.softwareDeinterlaceFilter).toBe('yadif=1');
      expect(ffmpegState.softwareScalingAlgorithm).toBe('fast_bilinear');
    });

    test('passthrough builds audio codec overrides for DTS/TrueHD', async () => {
      const details = makeStreamDetails();
      details.audioDetails = [
        { codec: AudioFormats.Aac, channels: 2, index: 1 },
        { codec: AudioFormats.Dca, channels: 6, index: 2 },
        { codec: AudioFormats.TrueHd, channels: 8, index: 3 },
      ];

      const { sut, getCapturedFfmpegState } = createPassthroughSut({}, details);

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: hlsDirectV2Format,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      const ffmpegState = getCapturedFfmpegState()!;
      expect(ffmpegState.audioCodecOverrides).toEqual([
        { outputIndex: 1, codec: AudioFormats.Ac3 },
        { outputIndex: 2, codec: AudioFormats.Ac3 },
      ]);
    });

    test('passthrough uses source video dimensions for FrameState sizes', async () => {
      const details = makeStreamDetails();
      details.videoDetails = [
        {
          ...details.videoDetails![0],
          width: 3840,
          height: 2160,
        },
      ];

      const { sut, getCapturedFrameState } = createPassthroughSut(
        { resolution: { widthPx: 1920, heightPx: 1080 } },
        details,
      );

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: hlsDirectV2Format,
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      const frameState = getCapturedFrameState()!;
      // In passthrough, scaled/padded sizes come from the source, not the
      // transcode config resolution (1920x1080).
      expect(frameState.scaledSize.width).toBe(3840);
      expect(frameState.scaledSize.height).toBe(2160);
      expect(frameState.paddedSize.width).toBe(3840);
      expect(frameState.paddedSize.height).toBe(2160);
    });
  });

  describe('filler audio levels', () => {
    const channelLoudnorm = { i: -24, lra: 7, tp: -2 };
    const fillerLoudnorm = { i: -30, lra: 7, tp: -2 };

    async function captureAudioState(
      type: ContentBackedStreamLineupItem['type'],
    ) {
      const { factory, getCapturedAudioInput } =
        createCapturingPipelineBuilderFactory();
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(makeFfmpegSettings()),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        makeTranscodeConfig({
          audioVolumePercent: 100,
          audioLoudnormConfig: channelLoudnorm,
          fillerAudioVolumePercent: 50,
          fillerAudioLoudnormConfig: fillerLoudnorm,
        }),
        makeChannel(),
      );

      await sut.createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: makeStreamDetails(),
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          // A fresh object, because FfmpegState mutates the shared constant.
          outputFormat: { type: 'mpegts' as const },
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(type),
      });

      return getCapturedAudioInput()?.desiredState;
    }

    test('programs use the channel levels', async () => {
      const state = await captureAudioState('program');

      expect(state?.audioVolume).toBe(100);
      expect(state?.loudnormConfig).toEqual(channelLoudnorm);
    });

    test.each(['commercial', 'fallback'] as const)(
      '%s items use the filler levels',
      async (type) => {
        const state = await captureAudioState(type);

        expect(state?.audioVolume).toBe(50);
        expect(state?.loudnormConfig).toEqual(fillerLoudnorm);
      },
    );
  });

  describe('audio renditions', () => {
    function makeMultiAudioStreamDetails(
      defaults: [boolean, boolean] = [false, false],
    ): StreamDetails {
      return {
        ...makeStreamDetails(),
        audioDetails: [
          {
            codec: 'aac',
            channels: 2,
            index: 1,
            language: 'Japanese',
            languageCodeISO6392: 'jpn',
            default: defaults[0],
          },
          {
            codec: 'aac',
            channels: 2,
            index: 2,
            language: 'English',
            languageCodeISO6392: 'eng',
            default: defaults[1],
          },
        ],
      };
    }

    function makeSut() {
      return new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(makeFfmpegSettings()),
        createCapturingPipelineBuilderFactory().factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        makeTranscodeConfig(),
        makeChannel(),
      );
    }

    test('transcode mode advertises no audio renditions', async () => {
      const result = await makeSut().createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: makeMultiAudioStreamDetails(),
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: HlsOutputFormat(defaultHlsOptions),
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls',
        },
        lineupItem: makeLineupItem(),
      });

      expect(result?.renditions.audio).toEqual([]);
    });

    test('passthrough mode advertises every source audio track', async () => {
      const result = await makeSut().createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details: makeMultiAudioStreamDetails(),
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: HlsDirectOutputFormat(defaultHlsOptions),
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls_direct_v2',
        },
        lineupItem: makeLineupItem(),
      });

      expect(result?.renditions.audio.map((r) => r.language)).toEqual([
        'jpn',
        'eng',
      ]);
    });

    function createPassthroughSession(details: StreamDetails) {
      return makeSut().createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/video.ts'),
          details,
        },
        options: {
          startTime: dayjs.duration(0),
          duration: dayjs.duration({ seconds: 30 }),
          outputFormat: HlsDirectOutputFormat(defaultHlsOptions),
          ptsOffset: 0,
          realtime: true,
          streamMode: 'hls_direct_v2',
        },
        lineupItem: makeLineupItem(),
      });
    }

    test('passthrough mode defaults to the first track when none is flagged', async () => {
      const result = await createPassthroughSession(
        makeMultiAudioStreamDetails(),
      );

      expect(result?.renditions.audio.map((r) => r.default)).toEqual([
        true,
        false,
      ]);
    });

    test('passthrough mode defaults only to the source-flagged track', async () => {
      const result = await createPassthroughSession(
        makeMultiAudioStreamDetails([false, true]),
      );

      expect(result?.renditions.audio.map((r) => r.default)).toEqual([
        false,
        true,
      ]);
    });

    test('passthrough mode marks one default when several tracks are flagged', async () => {
      const result = await createPassthroughSession(
        makeMultiAudioStreamDetails([true, true]),
      );

      expect(result?.renditions.audio.map((r) => r.default)).toEqual([
        true,
        false,
      ]);
    });
  });

  describe('offline fallback soundtrack', () => {
    function makeProbe(streams: FfprobeMediaInfo['streams']): FfprobeMediaInfo {
      return {
        streams,
        format: {
          nb_streams: streams.length,
          format_name: 'mp3',
          duration: 180,
          size: 1000,
          bit_rate: 128000,
        },
      };
    }

    const coverArt = {
      index: 0,
      codec_type: 'video',
      codec_name: 'mjpeg',
      width: 500,
      height: 500,
      coded_width: 500,
      coded_height: 500,
    } as FfprobeMediaInfo['streams'][number];

    const coverArtAndAudio = makeProbe([
      coverArt,
      {
        index: 1,
        codec_type: 'audio',
        codec_name: 'mp3',
        channels: 2,
      } as FfprobeMediaInfo['streams'][number],
    ]);

    async function runOffline(
      soundtrack: string | undefined,
      probeFile: FfmpegInfo['probeFile'],
    ) {
      const { factory, getCapturedAudioInput, getCapturedFrameState } =
        createCapturingPipelineBuilderFactory();
      const sut = new FfmpegStreamFactory(
        makeMockFfmpegInfo(probeFile),
        makeMockSettingsDB(makeFfmpegSettings()),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        makeTranscodeConfig(),
        makeChannel({ offline: { mode: 'pic', soundtrack } }),
      );

      await sut.createPlaceholderSession({
        kind: 'offline',
        duration: dayjs.duration({ minutes: 30 }),
        outputFormat: MpegTsOutputFormat,
      });

      return {
        audioInput: getCapturedAudioInput(),
        frameState: getCapturedFrameState(),
      };
    }

    test('loops the soundtrack from its probed audio stream', async () => {
      const url = 'http://localhost:8000/uploads/audio/theme.mp3';
      const probeFile = vi.fn().mockResolvedValue(coverArtAndAudio);

      const { audioInput, frameState } = await runOffline(url, probeFile);

      expect(probeFile).toHaveBeenCalledWith(url, expect.any(Number));
      expect(audioInput?.source).toBeInstanceOf(HttpStreamSource);
      expect(audioInput?.path).toBe(`cache:${url}`);
      expect(audioInput?.streams[0]?.index).toBe(1);
      expect(frameState?.infiniteLoop).toBe(true);
    });

    test('reads a local path as a file source', async () => {
      const { audioInput } = await runOffline(
        '/media/theme.mp3',
        vi.fn().mockResolvedValue(coverArtAndAudio),
      );

      expect(audioInput?.source).toBeInstanceOf(FileStreamSource);
      expect(audioInput?.path).toBe('/media/theme.mp3');
    });

    test('uses placeholder audio when no soundtrack is set', async () => {
      const probeFile = vi.fn();

      const { audioInput } = await runOffline(undefined, probeFile);

      expect(probeFile).not.toHaveBeenCalled();
      expect(audioInput).toBeInstanceOf(NullAudioInputSource);
    });

    test('uses placeholder audio when the probe fails', async () => {
      const { audioInput } = await runOffline(
        '/media/missing.mp3',
        vi.fn().mockRejectedValue(new Error('No such file')),
      );

      expect(audioInput).toBeInstanceOf(NullAudioInputSource);
    });

    test('uses placeholder audio when the file has no audio stream', async () => {
      const videoOnly = makeProbe([coverArt]);

      const { audioInput } = await runOffline(
        '/media/cover.jpg',
        vi.fn().mockResolvedValue(videoOnly),
      );

      expect(audioInput).toBeInstanceOf(NullAudioInputSource);
    });
  });

  describe('audio-only programs', () => {
    function makeAudioOnlyStreamDetails(
      placeholderImage?: HttpStreamSource,
    ): StreamDetails {
      return {
        ...makeStreamDetails(),
        videoDetails: undefined,
        audioOnly: true,
        placeholderImage,
      };
    }

    function makeSut(factory: PipelineBuilderFactory) {
      return new FfmpegStreamFactory(
        makeMockFfmpegInfo(),
        makeMockSettingsDB(makeFfmpegSettings()),
        factory,
        makeMockFeatureFlagService(),
        makeMockStreamSelector(),
        makeMockChannelAssetResolver(),
        makeTranscodeConfig(),
        makeChannel(),
      );
    }

    const options = {
      startTime: dayjs.duration(0),
      duration: dayjs.duration({ seconds: 30 }),
      outputFormat: HlsOutputFormat(defaultHlsOptions),
      ptsOffset: 0,
      realtime: true,
      streamMode: 'hls',
    } as const;

    test('loops the placeholder image as the video input', async () => {
      const { factory, getCapturedVideoInput } =
        createCapturingPipelineBuilderFactory();
      const placeholder = new HttpStreamSource(
        'http://localhost:8000/images/generic-music-screen.png',
      );

      const result = await makeSut(factory).createStreamSession({
        stream: {
          source: new HttpStreamSource('http://example.com/track.flac'),
          details: makeAudioOnlyStreamDetails(placeholder),
        },
        options,
        lineupItem: makeLineupItem(),
      });

      expect(result).not.toBeNull();
      const videoInput = getCapturedVideoInput();
      expect(videoInput?.source).toBe(placeholder);
      expect(videoInput?.streams[0]).toBeInstanceOf(StillImageStream);
      expect(videoInput?.hasInputOption(InfiniteLoopInputOption)).toBe(true);
    });

    test('rejects an audio-only stream without a placeholder image', async () => {
      const { factory } = createCapturingPipelineBuilderFactory();

      await expect(
        makeSut(factory).createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/track.flac'),
            details: makeAudioOnlyStreamDetails(),
          },
          options,
          lineupItem: makeLineupItem(),
        }),
      ).rejects.toThrow('Streams with no video are not currently supported.');
    });
  });

  describe('subtitle handling', () => {
    const textSubtitleStream: SubtitleStreamDetails = {
      type: 'embedded',
      codec: 'subrip',
      index: 2,
      default: true,
      forced: false,
      sdh: false,
      language: 'English',
      languageCodeISO6392: 'eng',
      title: 'English SRT',
    };

    const imageSubtitleStream: SubtitleStreamDetails = {
      type: 'embedded',
      codec: 'hdmv_pgs_subtitle',
      index: 3,
      default: false,
      forced: false,
      sdh: false,
      language: 'English',
      languageCodeISO6392: 'eng',
      title: 'English PGS',
    };

    const externalSubtitleStream: SubtitleStreamDetails = {
      type: 'external',
      codec: 'subrip',
      default: false,
      forced: false,
      sdh: false,
      language: 'Spanish',
      languageCodeISO6392: 'spa',
      path: 'http://example.com/subs.srt',
      title: 'Spanish SRT',
    };

    describe('non-passthrough modes (HLS, mpegts, etc.)', () => {
      test('uses sidecar (Convert) when webvttSidecarEnabled and text-based subtitle', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(textSubtitleStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details: makeStreamDetails(),
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: { type: 'mpegts' as const },
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(subtitleInput!.method).toBe(SubtitleMethods.Convert);
        expect(result!.renditions.subtitle).toEqual({
          language: 'eng',
          languageName: 'English',
          default: true,
          forced: false,
          title: 'English SRT',
        });
      });

      test('uses burn-in when webvttSidecarEnabled is false', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: false }),
          makeMockStreamSelector(textSubtitleStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details: makeStreamDetails(),
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: { type: 'mpegts' as const },
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(subtitleInput!.method).toBe(SubtitleMethods.Burn);
        expect(result!.renditions.subtitle).toBeUndefined();
      });

      test('falls back to burn-in for image-based subtitles even when sidecar enabled', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(imageSubtitleStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details: makeStreamDetails(),
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: { type: 'mpegts' as const },
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(subtitleInput!.method).toBe(SubtitleMethods.Burn);
        expect(result!.renditions.subtitle).toBeUndefined();
      });

      test('applies the selected subtitle regardless of the legacy subtitlesEnabled flag', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(textSubtitleStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: false }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details: makeStreamDetails(),
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: { type: 'mpegts' as const },
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        // Stream selection profiles own subtitles; the channel flag is unused.
        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(result).toBeDefined();
      });

      test('skips subtitles when stream selector returns no subtitle', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(null),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details: makeStreamDetails(),
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: { type: 'mpegts' as const },
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).toBeNull();
        expect(result!.renditions.subtitle).toBeUndefined();
      });

      test('handles external subtitle streams with sidecar', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(externalSubtitleStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details: makeStreamDetails(),
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: { type: 'mpegts' as const },
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(subtitleInput!.method).toBe(SubtitleMethods.Convert);
        expect(result!.renditions.subtitle).toEqual({
          language: 'spa',
          languageName: 'Spanish',
          default: false,
          forced: false,
          title: 'Spanish SRT',
        });
      });

      test('extracted embedded subtitle uses stream index 0, not the original container index', async () => {
        // Simulates the bug from issue #1904: an embedded subtitle at index 2
        // in the source MKV is extracted to a standalone .srt file. The stream
        // selector returns it with type still set to 'embedded' and the
        // original container index. The pipeline should treat this as external
        // (index 0) since the .srt only has one stream, but without the fix it
        // creates an EmbeddedSubtitleStream with index 2, producing the wrong
        // ffmpeg map (e.g. -map 2:2 instead of -map 2:0).
        const extractedEmbeddedStream: SubtitleStreamDetails = {
          type: 'embedded',
          codec: 'subrip',
          index: 2,
          default: true,
          forced: false,
          sdh: false,
          language: 'English',
          languageCodeISO6392: 'eng',
          title: 'English SRT',
          // Path is a local file, different from the video source — this means
          // the subtitle has been extracted and is no longer embedded.
          path: '/tmp/cache/subtitles/ab/cd/abcdef1234.srt',
        };

        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(extractedEmbeddedStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details: makeStreamDetails(),
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: { type: 'mpegts' as const },
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(subtitleInput!.method).toBe(SubtitleMethods.Convert);
        // The subtitle source path should be the extracted file, not the video
        expect(subtitleInput!.path).toBe(
          '/tmp/cache/subtitles/ab/cd/abcdef1234.srt',
        );
        // Critical: the stream must be treated as external with index 0, since
        // the standalone .srt only has one stream. Using the original container
        // index (2) would produce -map 2:2 which matches nothing.
        const stream = subtitleInput!.streams[0];
        expect(stream.inputKind).toBe('external');
        expect(stream.index).toBe(0);
      });
    });

    describe('passthrough mode (remux / HlsDirectV2)', () => {
      const hlsDirectV2Format = HlsDirectOutputFormat(defaultHlsOptions);

      test('uses sidecar (Convert) for text-based subtitles', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();
        const details = makeStreamDetails();
        details.subtitleDetails = [textSubtitleStream];
        const streamSelector = makeMockStreamSelector(textSubtitleStream);

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService(),
          streamSelector,
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details,
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: hlsDirectV2Format,
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        // Passthrough muxes embedded text subs straight from the container, so
        // it must tell the selector to skip extraction.
        expect(streamSelector.selectSubtitleStream).toHaveBeenCalledWith(
          expect.objectContaining({ hints: { preferTextBased: true } }),
        );

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(subtitleInput!.method).toBe(SubtitleMethods.Convert);
        expect(result!.renditions.subtitle).toEqual({
          language: 'eng',
          languageName: 'English',
          default: true,
          forced: false,
          title: 'English SRT',
        });
      });

      test('still selects subtitles when the source has no audio streams', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();
        const details = makeStreamDetails();
        details.subtitleDetails = [textSubtitleStream];
        details.audioDetails = undefined;

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(textSubtitleStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details,
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: hlsDirectV2Format,
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(subtitleInput!.method).toBe(SubtitleMethods.Convert);
      });

      test('skips image-based subtitles (cannot sidecar or burn)', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();
        const details = makeStreamDetails();
        details.subtitleDetails = [imageSubtitleStream];

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService(),
          makeMockStreamSelector(),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details,
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: hlsDirectV2Format,
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).toBeNull();
        expect(result!.renditions.subtitle).toBeUndefined();
      });

      test('applies the selected subtitle regardless of the legacy subtitlesEnabled flag', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();
        const details = makeStreamDetails();
        details.subtitleDetails = [textSubtitleStream];

        // The selector returns a usable subtitle, so the assertion shows
        // whether the channel flag still suppresses it.
        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService({ webvttSidecarEnabled: true }),
          makeMockStreamSelector(textSubtitleStream),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: false }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details,
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: hlsDirectV2Format,
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        // Stream selection profiles own subtitles; the channel flag is unused.
        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).not.toBeNull();
        expect(result).toBeDefined();
      });

      test('skips subtitles when no subtitle details in stream', async () => {
        const config = makeTranscodeConfig();
        const capturing = createCapturingPipelineBuilderFactory();
        const details = makeStreamDetails();
        // No subtitleDetails set

        const sut = new FfmpegStreamFactory(
          makeMockFfmpegInfo(),
          makeMockSettingsDB(makeFfmpegSettings()),
          capturing.factory,
          makeMockFeatureFlagService(),
          makeMockStreamSelector(),
          makeMockChannelAssetResolver(),
          config,
          makeChannel({ subtitlesEnabled: true }),
        );

        const result = await sut.createStreamSession({
          stream: {
            source: new HttpStreamSource('http://example.com/video.ts'),
            details,
          },
          options: {
            startTime: dayjs.duration(0),
            duration: dayjs.duration({ seconds: 30 }),
            outputFormat: hlsDirectV2Format,
            ptsOffset: 0,
            realtime: true,
            streamMode: 'hls',
          },
          lineupItem: makeLineupItem(),
        });

        const subtitleInput = capturing.getCapturedSubtitleInput();
        expect(subtitleInput).toBeNull();
        expect(result!.renditions.subtitle).toBeUndefined();
      });
    });
  });
});

/**
 * A builder factory that records which concat pipeline the factory asked for.
 *
 * `hlsWrap` copies every stream through to MPEG-TS; `concat` builds a full
 * encode. Which one a mode gets is the whole question here, and it is
 * invisible from the returned session.
 */
function createConcatRecordingBuilderFactory(): {
  factory: PipelineBuilderFactory;
  getCalledMethod: () => 'hlsWrap' | 'concat' | undefined;
} {
  let calledMethod: 'hlsWrap' | 'concat' | undefined;

  const pipeline = {
    getCommandArgs: () => [],
    getCommandEnvironment: () => ({}),
    inputs: {},
    steps: [],
    setInputs: vi.fn(),
  };

  const factory: PipelineBuilderFactory = () => {
    const builderProxy: Record<string, unknown> = {};
    for (const method of [
      'setVideoInputSource',
      'setAudioInputSource',
      'setWatermarkInputSource',
      'setSubtitleInputSource',
      'setConcatInputSource',
      'setHardwareAccelerationMode',
    ]) {
      builderProxy[method] = vi.fn().mockReturnValue(builderProxy);
    }

    builderProxy.build = vi.fn().mockResolvedValue({
      hlsWrap: () => {
        calledMethod = 'hlsWrap';
        return pipeline;
      },
      concat: () => {
        calledMethod = 'concat';
        return pipeline;
      },
    } as unknown as PipelineBuilder);

    return builderProxy as ReturnType<PipelineBuilderFactory>;
  };

  return { factory, getCalledMethod: () => calledMethod };
}

function runConcatSession(mode: SessionConcatStreamMode) {
  const { factory, getCalledMethod } = createConcatRecordingBuilderFactory();
  const sut = new FfmpegStreamFactory(
    makeMockFfmpegInfo(),
    makeMockSettingsDB(makeFfmpegSettings()),
    factory,
    makeMockFeatureFlagService(),
    makeMockStreamSelector(),
    makeMockChannelAssetResolver(),
    makeTranscodeConfig(),
    makeChannel(),
  );

  return sut
    .createConcatSession('http://localhost:8000/stream.m3u8', {
      mode,
      outputFormat: MpegTsOutputFormat,
    })
    .then(() => getCalledMethod());
}

describe('createConcatSession', () => {
  test.each([
    'hls_concat',
    'hls_direct_concat',
    'hls_direct_v2_concat',
    'etv_next_concat',
  ] as const)('remuxes a %s child rather than re-encoding it', async (mode) => {
    await expect(runConcatSession(mode)).resolves.toBe('hlsWrap');
  });

  test('encodes an mpegts_concat child, which has no HLS to wrap', async () => {
    await expect(runConcatSession('mpegts_concat')).resolves.toBe('concat');
  });
});

describe('watermark resolution defense-in-depth', () => {
  test('resolves options.watermark through ChannelAssetResolver and falls back to default logo when rejected', async () => {
    let capturedWatermark: { path: string } | null = null;
    const factory: PipelineBuilderFactory = () => {
      const proxy: Record<string, unknown> = {};
      for (const method of [
        'setVideoInputSource',
        'setAudioInputSource',
        'setSubtitleInputSource',
        'setConcatInputSource',
        'setHardwareAccelerationMode',
      ]) {
        proxy[method] = vi.fn().mockReturnValue(proxy);
      }
      proxy.setWatermarkInputSource = vi.fn((src: { path: string } | null) => {
        capturedWatermark = src;
        return proxy;
      });
      proxy.build = vi.fn().mockResolvedValue({
        build: vi.fn().mockReturnValue({
          getCommandArgs: () => [],
          getCommandEnvironment: () => ({}),
        }),
      } as unknown as PipelineBuilder);
      return proxy as ReturnType<PipelineBuilderFactory>;
    };

    const channelAssetResolver = {
      resolveImageAsset: vi.fn().mockResolvedValue(undefined),
      resolveSoundtrackAsset: vi.fn().mockResolvedValue(undefined),
    } as unknown as ChannelAssetResolver;

    const sut = new FfmpegStreamFactory(
      makeMockFfmpegInfo(),
      makeMockSettingsDB(makeFfmpegSettings()),
      factory,
      makeMockFeatureFlagService(),
      makeMockStreamSelector(),
      channelAssetResolver,
      makeTranscodeConfig(),
      makeChannel(),
    );

    await sut.createStreamSession({
      stream: {
        source: new HttpStreamSource('http://example.com/video.ts'),
        details: makeStreamDetails(),
      },
      options: {
        startTime: dayjs.duration(0),
        duration: dayjs.duration({ seconds: 30 }),
        outputFormat: MpegTsOutputFormat,
        ptsOffset: 0,
        realtime: true,
        streamMode: 'hls',
        watermark: {
          enabled: true,
          url: 'file:///etc/passwd',
          position: 'bottom-right',
          width: 10,
          verticalMargin: 5,
          horizontalMargin: 5,
          duration: 0,
          opacity: 100,
        },
      },
      lineupItem: makeLineupItem(),
    });

    expect(channelAssetResolver.resolveImageAsset).toHaveBeenCalledWith(
      'file:///etc/passwd',
    );
    expect(capturedWatermark).not.toBeNull();
    expect((capturedWatermark as unknown as { path: string }).path).toContain(
      '/images/tunarr.png',
    );
  });

  test('offline session resolves offline.picture and offline.soundtrack via ChannelAssetResolver and falls back when rejected', async () => {
    const probeFile = vi.fn();
    const { factory, getCapturedVideoInput } =
      createCapturingPipelineBuilderFactory();

    const channelAssetResolver = {
      resolveImageAsset: vi.fn().mockResolvedValue(undefined),
      resolveSoundtrackAsset: vi.fn().mockResolvedValue(undefined),
    } as unknown as ChannelAssetResolver;

    const sut = new FfmpegStreamFactory(
      makeMockFfmpegInfo(probeFile),
      makeMockSettingsDB(makeFfmpegSettings()),
      factory,
      makeMockFeatureFlagService(),
      makeMockStreamSelector(),
      channelAssetResolver,
      makeTranscodeConfig(),
      makeChannel({
        offline: {
          mode: 'pic',
          picture: 'file:///etc/passwd',
          soundtrack: 'file:///etc/shadow',
        },
      }),
    );

    await sut.createPlaceholderSession({
      type: 'offline',
      duration: dayjs.duration({ seconds: 30 }),
      outputFormat: MpegTsOutputFormat,
      ptsOffset: 0,
      realtime: true,
    });

    expect(channelAssetResolver.resolveImageAsset).toHaveBeenCalledWith(
      'file:///etc/passwd',
    );
    expect(channelAssetResolver.resolveSoundtrackAsset).toHaveBeenCalledWith(
      'file:///etc/shadow',
    );
    expect(probeFile).not.toHaveBeenCalled();
    expect(getCapturedVideoInput()?.path).toContain(
      '/images/generic-offline-screen.png',
    );
  });
});
