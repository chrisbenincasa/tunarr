import {
  HardwareAccelerationMode,
  TranscodeAudioOutputFormat,
} from '@/db/schema/TranscodeConfig.js';
import {
  SubtitleMethods,
  type AudioStream,
  type SubtitleStream,
  type VideoStream,
} from '@/ffmpeg/builder/MediaStream.js';
import type { FfmpegCapabilities } from '@/ffmpeg/builder/capabilities/FfmpegCapabilities.js';
import { Av1Decoder } from '@/ffmpeg/builder/decoder/Av1Decoder.js';
import type { Decoder } from '@/ffmpeg/builder/decoder/Decoder.js';
import { H264Decoder } from '@/ffmpeg/builder/decoder/H264Decoder.js';
import { HevcDecoder } from '@/ffmpeg/builder/decoder/HevcDecoder.js';
import { ImplicitDecoder } from '@/ffmpeg/builder/decoder/ImplicitDecoder.js';
import { Mpeg2Decoder } from '@/ffmpeg/builder/decoder/Mpeg2Decoder.js';
import { Mpeg4Decoder } from '@/ffmpeg/builder/decoder/Mpeg4Decoder.js';
import { RawVideoDecoder } from '@/ffmpeg/builder/decoder/RawVideoDecoder.js';
import { Vc1Decoder } from '@/ffmpeg/builder/decoder/Vc1Decoder.js';
import type { VideoEncoder } from '@/ffmpeg/builder/encoder/BaseEncoder.js';
import { AudioEncoder } from '@/ffmpeg/builder/encoder/BaseEncoder.js';
import { Encoder } from '@/ffmpeg/builder/encoder/Encoder.js';
import { AudioPadFilter } from '@/ffmpeg/builder/filter/AudioPadFilter.js';
import { AudioResampleFilter } from '@/ffmpeg/builder/filter/AudioResampleFilter.js';
import { ComplexFilter } from '@/ffmpeg/builder/filter/ComplexFilter.js';
import { FilterChain } from '@/ffmpeg/builder/filter/FilterChain.js';
import { LoopFilter } from '@/ffmpeg/builder/filter/LoopFilter.js';
import { RealtimeFilter } from '@/ffmpeg/builder/filter/RealtimeFilter.js';
import type { AudioInputSource } from '@/ffmpeg/builder/input/AudioInputSource.js';
import type { ConcatInputSource } from '@/ffmpeg/builder/input/ConcatInputSource.js';
import type { VideoInputSource } from '@/ffmpeg/builder/input/VideoInputSource.js';
import type { WatermarkInputSource } from '@/ffmpeg/builder/input/WatermarkInputSource.js';
import { HlsConcatOutputFormat } from '@/ffmpeg/builder/options/HlsConcatOutputFormat.js';
import { HlsDirectOutputFormat } from '@/ffmpeg/builder/options/HlsDirectOutputFormat.js';
import { HlsOutputFormat } from '@/ffmpeg/builder/options/HlsOutputFormat.js';
import { HlsSubtitleOutputFormat } from '@/ffmpeg/builder/options/HlsSubtitleOutputFormat.js';
import { LogLevelOption } from '@/ffmpeg/builder/options/LogLevelOption.js';
import { NoStatsOption } from '@/ffmpeg/builder/options/NoStatsOption.js';
import { ConcatHttpReconnectOptions } from '@/ffmpeg/builder/options/input/ConcatHttpReconnectOptions.js';
import { ConcatInputFormatOption } from '@/ffmpeg/builder/options/input/ConcatInputFormatOption.js';
import { HttpReconnectOptions } from '@/ffmpeg/builder/options/input/HttpReconnectOptions.js';
import { InfiniteLoopInputOption } from '@/ffmpeg/builder/options/input/InfiniteLoopInputOption.js';
import { ReadrateInputOption } from '@/ffmpeg/builder/options/input/ReadrateInputOption.js';
import { SeekTimestampInputOption } from '@/ffmpeg/builder/options/input/SeekTimestampInputOption.js';
import { StreamSeekInputOption } from '@/ffmpeg/builder/options/input/StreamSeekInputOption.js';
import { UserAgentInputOption } from '@/ffmpeg/builder/options/input/UserAgentInputOption.js';
import type { AudioState } from '@/ffmpeg/builder/state/AudioState.js';
import type {
  FfmpegState,
  PipelineOptions,
} from '@/ffmpeg/builder/state/FfmpegState.js';
import type { FrameState } from '@/ffmpeg/builder/state/FrameState.js';
import { FrameDataLocation } from '@/ffmpeg/builder/types.js';
import type {
  IPipelineStep,
  PipelineStep,
} from '@/ffmpeg/builder/types/PipelineStep.js';
import type { DataProps, Nilable, Nullable } from '@/types/util.js';
import { ifDefined, isNonEmptyString } from '@/util/index.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { getTunarrVersion } from '@/util/version.js';
import { filter, first, isNil, isNull, isUndefined } from 'lodash-es';
import path from 'node:path';
import type { DeepReadonly, MarkRequired } from 'ts-essentials';
import { match, P } from 'ts-pattern';
import type { FeatureFlagService } from '../../../services/FeatureFlagService.ts';
import { resolveFeatureFlagFromEnv } from '../../../services/FeatureFlagService.ts';
import { assignDefined } from '../../../util/assignDefined.ts';
import {
  AudioFormats,
  OutputFormatTypes,
  OutputLocations,
  VideoFormats,
  HlsWrapperDtsDeltaThresholdSeconds,
} from '../constants.ts';
import {
  CopyAllEncoder,
  CopyAudioEncoder,
  CopyVideoEncoder,
} from '../encoder/CopyEncoders.ts';
import { ImplicitVideoEncoder } from '../encoder/ImplicitVideoEncoder.ts';
import { LibKvazaarEncoder } from '../encoder/LibKvazaarEncoder.ts';
import { LibOpenH264Encoder } from '../encoder/LibOpenH264Encoder.ts';
import { Libx264Encoder } from '../encoder/Libx264Encoder.ts';
import { Libx265Encoder } from '../encoder/Libx265Encoder.ts';
import { Mpeg2VideoEncoder } from '../encoder/Mpeg2VideoEncoder.ts';
import { RawVideoEncoder } from '../encoder/RawVideoEncoder.ts';
import { AudioVolumeFilter } from '../filter/AudioVolumeFilter.ts';
import type { FilterOption } from '../filter/FilterOption.ts';
import { LoudnormFilter } from '../filter/LoudnormFilter.ts';
import { StreamSeekFilter } from '../filter/StreamSeekFilter.ts';
import type { SubtitlesInputSource } from '../input/SubtitlesInputSource.ts';
import {
  AudioBitrateOutputOption,
  AudioBufferSizeOutputOption,
  AudioChannelsOutputOption,
  AudioSampleRateOutputOption,
} from '../options/AudioOutputOptions.ts';
import {
  CopyFormatFlags,
  DtsDeltaThresholdOption,
  HideBannerOption,
  makeConstantGlobalOption,
  NoStdInOption,
  StandardFormatFlags,
  ThreadCountOption,
} from '../options/GlobalOption.ts';
import {
  ClosedGopOutputOption,
  DoNotMapMetadataOutputOption,
  FastStartOutputOption,
  FillH264FieldPtsOutputOption,
  makeConstantOutputOption,
  MapAllNonSubtitleStreamsOutputOption,
  MapAllStreamsOutputOption,
  MatroskaOutputFormatOption,
  MetadataServiceNameOutputOption,
  MetadataServiceProviderOutputOption,
  Mp4OutputFormatOption,
  Mp4OutputOptions,
  MpegTsOutputFormatOption,
  NoAutoScaleOutputOption,
  NoDemuxDecodeDelayOutputOption,
  NoSceneDetectOutputOption,
  NutOutputFormatOption,
  OutputTsOffsetOption,
  PipeProtocolOutputOption,
  TimeLimitOutputOption,
  TransocdeUntilOutputOption,
  VideoBitrateOutputOption,
  VideoBufferSizeOutputOption,
  VideoTrackTimescaleOutputOption,
} from '../options/OutputOption.ts';
import { RealtimeBufferSizeInputOption } from '../options/input/RealtimeBufferSizeInputOption.ts';
import { FrameRateOutputOption } from '../options/output/FrameRateOutputOption.ts';
import { Pipeline } from './Pipeline.ts';
import type { PipelineBuilder } from './PipelineBuilder.ts';

// Args passed to each setter -- we use an object here so we
// 1. can deconstruct args in each implementor to use only what we need
// 2. easily add more (does not affect argument list)
export type PipelineVideoFunctionArgs = {
  videoStream: VideoStream;
  ffmpegState: FfmpegState;
  desiredState: FrameState;
  pipelineSteps: IPipelineStep[];
  filterChain: FilterChain;
  decoder: Nullable<Decoder>;
};

export type PipelineAudioFunctionArgs = {
  audioStream: AudioStream;
  ffmpegState: FfmpegState;
  desiredState: AudioState;
  pipelineSteps: IPipelineStep[];
};

type PipelineBuilderContextProps = DataProps<PipelineBuilderContext>;

export class PipelineBuilderContext {
  videoStream?: VideoStream;
  audioStream?: AudioStream;
  subtitleStream?: SubtitleStream;
  ffmpegState!: FfmpegState;
  desiredState!: FrameState;
  desiredAudioState?: AudioState;
  pipelineOptions!: DeepReadonly<PipelineOptions>;

  pipelineSteps!: PipelineStep[];
  filterChain!: FilterChain;
  hasWatermark!: boolean;
  shouldDeinterlace!: boolean;
  is10BitOutput!: boolean;
  isIntelVaapiOrQsv!: boolean;

  constructor(props: PipelineBuilderContextProps) {
    assignDefined<PipelineBuilderContext>(this, props);
  }

  hasSubtitleOverlay() {
    return (
      (this.subtitleStream?.isImageBased &&
        this.subtitleStream?.method === SubtitleMethods.Burn) ??
      false
    );
  }

  hasSubtitleTextContext() {
    return (
      (this.subtitleStream &&
        !this.subtitleStream.isImageBased &&
        this.subtitleStream.method === SubtitleMethods.Burn) ??
      false
    );
  }
}

export type PipelineBuilderContextWithVideo = MarkRequired<
  PipelineBuilderContext,
  'videoStream'
>;
export type PipelineBuilderContextWithAudio = MarkRequired<
  PipelineBuilderContext,
  'audioStream' | 'desiredAudioState'
>;

export function isVideoPipelineContext(
  context: PipelineBuilderContext,
): context is PipelineBuilderContextWithVideo {
  return !isUndefined(context.videoStream);
}

function isAudioPipelineContext(
  context: PipelineBuilderContext,
): context is PipelineBuilderContextWithAudio {
  return (
    !isUndefined(context.audioStream) && !isUndefined(context.desiredAudioState)
  );
}

export abstract class BasePipelineBuilder implements PipelineBuilder {
  protected logger: Logger = LoggerFactory.child({
    caller: import.meta,
    className: this.constructor.name,
  });
  protected decoder: Nullable<Decoder> = null;
  protected context!: PipelineBuilderContext;
  protected featureFlagService: Pick<FeatureFlagService, 'get'> = {
    get: resolveFeatureFlagFromEnv,
  };

  setFeatureFlagService(svc: FeatureFlagService): this {
    this.featureFlagService = svc;
    return this;
  }

  constructor(
    protected nullableVideoInputSource: Nullable<VideoInputSource>,
    private audioInputSource: Nullable<AudioInputSource>,
    protected watermarkInputSource: Nullable<WatermarkInputSource>,
    protected subtitleInputSource: Nullable<SubtitlesInputSource>,
    protected concatInputSource: Nullable<ConcatInputSource>,
    protected ffmpegCapabilities: FfmpegCapabilities,
  ) {}

  get videoInputSource(): VideoInputSource {
    // Only use this on video pipelines!!!
    return this.nullableVideoInputSource!;
  }

  validate(): Nullable<Error> {
    return null;
  }

  concat(input: ConcatInputSource, state: FfmpegState) {
    const pipelineSteps: PipelineStep[] = [
      new NoStdInOption(),
      new HideBannerOption(),
      new NoStatsOption(),
      new LogLevelOption(state.logLevel),
      // This path also stream-copies, but it keeps StandardFormatFlags
      // (igndts) on purpose for now: it reads through the concat demuxer, and
      // the DTS problem fixed in hlsWrap (see CopyFormatFlags) has only been
      // observed and tested on the HLS wrapper.
      new StandardFormatFlags(),
      NoDemuxDecodeDelayOutputOption(),
      FastStartOutputOption(),
      ClosedGopOutputOption(),
    ];

    input.addOptions(
      new ConcatInputFormatOption(),
      new ReadrateInputOption(this.ffmpegCapabilities, 0),
      new InfiniteLoopInputOption(),
      new UserAgentInputOption(`Ffmpeg Tunarr/${getTunarrVersion()}`),
    );

    if (input.protocol === 'http') {
      input.addOption(new ConcatHttpReconnectOptions());
    }

    if (state.threadCount) {
      pipelineSteps.unshift(new ThreadCountOption(state.threadCount));
    }

    pipelineSteps.push(NoSceneDetectOutputOption(0), new CopyAllEncoder());
    if (state.metadataServiceName) {
      pipelineSteps.push(
        MetadataServiceNameOutputOption(state.metadataServiceName),
      );
    }
    if (state.metadataServiceProvider) {
      pipelineSteps.push(
        MetadataServiceProviderOutputOption(state.metadataServiceProvider),
      );
    }
    pipelineSteps.push(MpegTsOutputFormatOption(), PipeProtocolOutputOption());

    return new Pipeline(pipelineSteps, {
      videoInput: null,
      audioInput: null,
      watermarkInput: null,
      subtitleInput: null,
      concatInput: input,
    });
  }

  hlsWrap(input: ConcatInputSource, state: FfmpegState) {
    const pipelineSteps: PipelineStep[] = [
      new NoStdInOption(),
      new HideBannerOption(),
      new ThreadCountOption(1),
      new LogLevelOption(state.logLevel),
      new NoStatsOption(),
      // Not StandardFormatFlags: this copies HLS whose DTS are correct and must
      // reach the output unchanged (see CopyFormatFlags).
      new CopyFormatFlags(),
      // Tunarr's HLS timeline is continuous across programmes, so a large jump
      // is a real gap in one stream (e.g. video ending before the padded
      // audio), not broken timestamps. Keep it instead of letting ffmpeg's
      // 10 second default shift that stream and desync audio and video.
      new DtsDeltaThresholdOption(HlsWrapperDtsDeltaThresholdSeconds),
      MapAllStreamsOutputOption(),
      new CopyAllEncoder(),
    ];

    if (input.protocol === 'http') {
      input.addOption(new ConcatHttpReconnectOptions());
    }

    input.addOption(new RealtimeBufferSizeInputOption('15M'));
    input.addOption(
      new ReadrateInputOption(this.ffmpegCapabilities, 0 /*, 1.5*/),
    );
    if (state.metadataServiceName) {
      pipelineSteps.push(
        MetadataServiceNameOutputOption(state.metadataServiceName),
      );
    }
    if (state.metadataServiceProvider) {
      pipelineSteps.push(
        MetadataServiceProviderOutputOption(state.metadataServiceProvider),
      );
    }
    pipelineSteps.push(
      MpegTsOutputFormatOption(false),
      PipeProtocolOutputOption(),
    );

    return new Pipeline(pipelineSteps, {
      videoInput: null,
      audioInput: null,
      watermarkInput: null,
      subtitleInput: null,
      concatInput: input,
    });
  }

  build(
    ffmpegState: FfmpegState,
    desiredState: FrameState,
    pipelineOptions: PipelineOptions,
  ): Pipeline {
    return this.fromContext(
      new PipelineBuilderContext({
        videoStream: first(this.nullableVideoInputSource?.streams),
        audioStream: first(this.audioInputSource?.streams),
        subtitleStream: first(this.subtitleInputSource?.streams),
        ffmpegState,
        desiredState,
        desiredAudioState: this.audioInputSource?.desiredState,
        pipelineSteps: [],
        filterChain: new FilterChain(),
        hasWatermark: !!this.watermarkInputSource,
        is10BitOutput: (desiredState.pixelFormat?.bitDepth ?? 8) === 10,
        shouldDeinterlace: desiredState.deinterlace,
        isIntelVaapiOrQsv: false,
        pipelineOptions,
      }),
    );
  }

  fromContext(builderContext: PipelineBuilderContext) {
    this.context = builderContext;

    this.logger.debug(
      'Creating ffmpeg transcode pipeline (%s) with context: %O',
      this.constructor.name,
      this.context,
    );

    const { videoStream, ffmpegState } = this.context;
    const copyInterlacedH264 =
      ffmpegState.copyAllStreams &&
      ffmpegState.outputFormat.type === OutputFormatTypes.HlsDirectV2 &&
      videoStream?.codec === VideoFormats.H264 &&
      videoStream.interlaced === true;
    this.context.pipelineSteps = [
      new NoStdInOption(),
      new HideBannerOption(),
      new NoStatsOption(),
      new LogLevelOption(this.context.ffmpegState.logLevel),
      copyInterlacedH264 ? new CopyFormatFlags() : new StandardFormatFlags(),
      NoDemuxDecodeDelayOutputOption(),
      ClosedGopOutputOption(),
    ];

    const movFlags =
      this.ffmpegState.outputFormat.type === OutputFormatTypes.Mp4 ||
      (this.ffmpegState.outputFormat.type === OutputFormatTypes.Hls &&
        this.ffmpegState.hlsSegmentTemplate?.includes('m4s'))
        ? Mp4OutputOptions()
        : FastStartOutputOption();
    this.pipelineSteps.push(movFlags);

    // TODO: BFrames
    if (isNull(this.nullableVideoInputSource)) {
      throw new Error('FFmpeg pipeline currently requires a video input');
    }

    if (this.concatInputSource) {
      this.concatInputSource.addOptions(
        new ConcatInputFormatOption(),
        new InfiniteLoopInputOption(),
      );
      this.pipelineSteps.push(NoAutoScaleOutputOption());
    }

    this.setStreamSeek();

    if (this.ffmpegState.duration && +this.ffmpegState.duration > 0) {
      if (this.ffmpegState.outputFormat.type !== 'hls_direct_v2') {
        this.pipelineSteps.push(
          TimeLimitOutputOption(this.ffmpegState.duration),
        );
      } else {
        const seek = this.ffmpegState.start?.asMilliseconds() ?? 0;
        this.pipelineSteps.push(
          TransocdeUntilOutputOption(
            seek + this.ffmpegState.duration.asMilliseconds(),
          ),
        );
      }
    }

    if (
      this.videoInputSource.protocol === 'http' &&
      this.videoInputSource.continuity === 'discrete'
    ) {
      this.videoInputSource.addOption(new HttpReconnectOptions());
    }

    if (this.ffmpegState.copyAllStreams) {
      return this.buildCopyAllPipeline(copyInterlacedH264);
    }

    if (
      this.audioInputSource?.path &&
      this.audioInputSource.protocol === 'http' &&
      this.audioInputSource.continuity === 'discrete' &&
      this.videoInputSource.path !== this.audioInputSource.path
    ) {
      this.audioInputSource.addOption(new HttpReconnectOptions());
    }

    if (
      this.desiredState.videoFormat !== 'copy' &&
      (this.ffmpegState.ptsOffset ?? 0) > 0 &&
      !isNull(this.desiredState.videoTrackTimescale)
    ) {
      this.pipelineSteps.push(
        OutputTsOffsetOption(
          this.ffmpegState.ptsOffset ?? 0,
          this.desiredState.videoTrackTimescale,
        ),
      );
    }

    if (isVideoPipelineContext(this.context)) {
      this.buildVideoPipeline();
    }

    this.context.pipelineSteps.unshift(
      ...this.getThreadCountOption(this.ffmpegState),
    );

    this.setSceneDetect();

    if (isNull(this.audioInputSource)) {
      this.context.pipelineSteps.push(new CopyAudioEncoder());
    } else if (this.audioInputSource.streams.length > 0) {
      this.buildAudioPipeline();
    }

    // metadata
    if (this.ffmpegState.stripMetadata) {
      this.pipelineSteps.push(DoNotMapMetadataOutputOption());
    }

    if (isNonEmptyString(this.ffmpegState.metadataServiceProvider)) {
      this.pipelineSteps.push(
        MetadataServiceProviderOutputOption(
          this.ffmpegState.metadataServiceProvider,
        ),
      );
    }

    if (isNonEmptyString(this.ffmpegState.metadataServiceName)) {
      this.pipelineSteps.push(
        MetadataServiceNameOutputOption(this.ffmpegState.metadataServiceName),
      );
    }

    if (
      !isNull(this.concatInputSource) &&
      isNonEmptyString(this.ffmpegState.hlsSegmentTemplate) &&
      isNonEmptyString(this.ffmpegState.hlsPlaylistPath) &&
      isNonEmptyString(this.ffmpegState.hlsBaseStreamUrl)
    ) {
      this.pipelineSteps.push(
        new HlsConcatOutputFormat(
          this.ffmpegState.hlsSegmentTemplate,
          this.ffmpegState.hlsPlaylistPath,
          this.ffmpegState.hlsBaseStreamUrl,
        ),
      );
    } else {
      this.setOutputFormat();
    }

    this.pipelineSteps.push(
      new ComplexFilter(
        this.videoInputSource,
        this.audioInputSource,
        this.subtitleInputSource,
        this.watermarkInputSource,
        this.context.filterChain,
      ),
    );

    return new Pipeline(this.pipelineSteps, {
      videoInput: this.videoInputSource,
      audioInput: this.audioInputSource,
      watermarkInput: this.watermarkInputSource,
      subtitleInput: this.subtitleInputSource,
      concatInput: this.concatInputSource,
    });
  }

  /**
   * Builds a pipeline that maps all input streams and copies them directly
   * to the output without re-encoding. Used for passthrough modes
   * (hls_direct_v2).
   */
  private buildCopyAllPipeline(copyInterlacedH264: boolean): Pipeline {
    this.pipelineSteps.push(
      MapAllNonSubtitleStreamsOutputOption(),
      new CopyVideoEncoder(),
      new CopyAudioEncoder(),
    );

    if (copyInterlacedH264) {
      this.pipelineSteps.push(FillH264FieldPtsOutputOption());
    }

    // Per-stream audio codec overrides for incompatible codecs
    // (e.g. DTS/TrueHD cannot be muxed into MPEG-TS).
    for (const override of this.ffmpegState.audioCodecOverrides) {
      this.pipelineSteps.push(
        makeConstantOutputOption([
          `-c:a:${override.outputIndex}`,
          override.codec,
        ]),
      );
    }

    this.setRealtime();

    if (isNonEmptyString(this.ffmpegState.metadataServiceProvider)) {
      this.pipelineSteps.push(
        MetadataServiceProviderOutputOption(
          this.ffmpegState.metadataServiceProvider,
        ),
      );
    }

    if (isNonEmptyString(this.ffmpegState.metadataServiceName)) {
      this.pipelineSteps.push(
        MetadataServiceNameOutputOption(this.ffmpegState.metadataServiceName),
      );
    }

    this.setOutputFormat();

    return new Pipeline(this.pipelineSteps, {
      videoInput: this.videoInputSource,
      audioInput: null,
      watermarkInput: null,
      subtitleInput: this.subtitleInputSource,
      concatInput: this.concatInputSource,
    });
  }

  protected get ffmpegState() {
    return this.context.ffmpegState;
  }

  protected get desiredState() {
    return this.context.desiredState;
  }

  protected get desiredAudioState() {
    return this.context.desiredAudioState;
  }

  protected get pipelineSteps() {
    return this.context.pipelineSteps;
  }

  protected get filterChain() {
    return this.context.filterChain;
  }

  protected get subtitleOverlayFilterChain() {
    return this.filterChain.subtitleOverlayFilterSteps;
  }

  protected buildVideoPipeline() {
    this.setHardwareAccelState();

    this.logger.debug(
      'PIPELINE: Input = %O, Output = %O. Using decode mode = %s and encode mode = %s',
      {
        codec: this.context.videoStream?.codec,
        bitDepth: this.context.videoStream?.bitDepth(),
      },
      {
        codec: this.desiredState.videoFormat,
        bitDepth: this.desiredState.bitDepth,
      },
      this.ffmpegState.decoderHwAccelMode,
      this.ffmpegState.encoderHwAccelMode,
    );

    if (
      isVideoPipelineContext(this.context) &&
      this.desiredState.videoFormat !== VideoFormats.Copy
    ) {
      this.decoder = this.setupDecoder();
      if (this.decoder) {
        this.logger.debug('Setup decoder: %O', this.decoder);
      }
    }

    this.setRealtime();

    if (this.desiredState.infiniteLoop) {
      this.videoInputSource?.addOption(new InfiniteLoopInputOption());
      this.audioInputSource?.addOption(new InfiniteLoopInputOption());
    }

    if (
      this.desiredState.videoFormat !== VideoFormats.Copy &&
      this.desiredState.frameRate
    ) {
      this.pipelineSteps.push(
        new FrameRateOutputOption(this.desiredState.frameRate),
      );
    }

    ifDefined(this.desiredState.videoTrackTimescale, (ts) =>
      this.pipelineSteps.push(VideoTrackTimescaleOutputOption(ts)),
    );

    if (this.ffmpegState.outputFormat.type !== OutputFormatTypes.Nut) {
      ifDefined(this.desiredState.videoBitrate, (br) =>
        this.pipelineSteps.push(VideoBitrateOutputOption(br)),
      );

      ifDefined(this.desiredState.videoBufferSize, (bs) =>
        this.pipelineSteps.push(VideoBufferSizeOutputOption(bs)),
      );
    }

    this.setupVideoFilters();
  }

  protected buildAudioPipeline() {
    if (!isAudioPipelineContext(this.context)) {
      return;
    }

    const encoder = new AudioEncoder(
      this.context.desiredAudioState.audioEncoder,
    );
    this.pipelineSteps.push(encoder);

    if (this.context.desiredAudioState.audioEncoder === AudioFormats.Copy) {
      return;
    }

    if (!isNull(this.context.desiredAudioState.audioChannels)) {
      this.pipelineSteps.push(
        AudioChannelsOutputOption(
          this.context.desiredAudioState.audioEncoder,
          this.context.audioStream.channels,
          this.context.desiredAudioState.audioChannels,
        ),
      );
    }

    if (this.ffmpegState.outputFormat.type !== OutputFormatTypes.Nut) {
      this.pushSettingIfDefined(
        this.context.desiredAudioState.audioBitrate,
        AudioBitrateOutputOption,
      );

      this.pushSettingIfDefined(
        this.context.desiredAudioState.audioBufferSize,
        AudioBufferSizeOutputOption,
      );

      this.pushSettingIfDefined(
        this.context.desiredAudioState.audioSampleRate,
        AudioSampleRateOutputOption,
      );
    }

    if (
      !isNull(this.desiredAudioState?.audioVolume) &&
      this.desiredAudioState.audioVolume !== 100 &&
      encoder.name != AudioFormats.Copy &&
      this.desiredAudioState.audioVolume > 0
    ) {
      this.audioInputSource?.filterSteps?.push(
        new AudioVolumeFilter(this.desiredAudioState.audioVolume),
      );
    }

    if (encoder.name !== AudioFormats.Copy) {
      // This seems to help with audio sync issues in QSV
      const asyncSamples =
        this.ffmpegState.decoderHwAccelMode === HardwareAccelerationMode.Qsv
          ? 1000
          : 1;
      this.audioInputSource?.filterSteps.push(
        new AudioResampleFilter(asyncSamples),
      );

      if (!isNull(this.context.desiredAudioState.audioDuration)) {
        this.audioInputSource?.filterSteps.push(new AudioPadFilter());
      }
    }

    if (
      !isNull(this.desiredAudioState.loudnormConfig) &&
      encoder.name !== TranscodeAudioOutputFormat.Copy
    ) {
      if (
        this.desiredAudioState.loudnormConfig.i < -70.0 ||
        this.desiredAudioState.loudnormConfig.i > -5.0 ||
        this.desiredAudioState.loudnormConfig.lra < 1.0 ||
        this.desiredAudioState.loudnormConfig.lra > 50.0 ||
        this.desiredAudioState.loudnormConfig.tp < -9.0 ||
        this.desiredAudioState.loudnormConfig.tp > 0
      ) {
        this.logger.warn(
          'Loudnorm config is not valid: %O',
          this.desiredAudioState.loudnormConfig,
        );
      } else {
        this.audioInputSource?.filterSteps.push(
          new LoudnormFilter(
            this.desiredAudioState.loudnormConfig,
            this.desiredAudioState.audioSampleRate ?? 48,
          ),
        );
      }
    }
  }

  protected abstract setupVideoFilters(): void;

  protected setupEncoder(currentState: FrameState): Nullable<VideoEncoder> {
    if (!isVideoPipelineContext(this.context)) {
      return null;
    }

    if (this.ffmpegState.outputFormat.type === OutputFormatTypes.Nut) {
      return new RawVideoEncoder();
    }

    return match(this.desiredState.videoFormat)
      .with(
        VideoFormats.Hevc,
        () => this.ffmpegCapabilities.hasVideoEncoder('libx265'),
        () =>
          new Libx265Encoder(
            currentState.updateFrameLocation(FrameDataLocation.Software),
            this.desiredState.videoPreset,
          ),
      )
      .with(
        VideoFormats.Hevc,
        () => this.ffmpegCapabilities.hasVideoEncoder('libkvazaar'),
        () =>
          new LibKvazaarEncoder(
            currentState.updateFrameLocation(FrameDataLocation.Software),
            this.desiredState.videoPreset,
          ),
      )
      .with(
        VideoFormats.H264,
        () => this.ffmpegCapabilities.hasVideoEncoder('libx264'),
        () =>
          new Libx264Encoder(
            this.desiredState.videoProfile,
            this.desiredState.videoPreset,
          ),
      )
      .with(
        VideoFormats.H264,
        () => this.ffmpegCapabilities.hasVideoEncoder('libopenh264'),
        () => new LibOpenH264Encoder(this.desiredState.videoProfile),
      )
      .with(VideoFormats.Mpeg2Video, () => new Mpeg2VideoEncoder())
      .with(VideoFormats.Copy, () => new CopyVideoEncoder())
      .with(P._, () => new ImplicitVideoEncoder())
      .exhaustive();
  }

  protected setupDecoder(): Nullable<Decoder> {
    let decoder: Nullable<Decoder> = null;
    if (isVideoPipelineContext(this.context)) {
      decoder = match(this.context.videoStream.codec)
        .with(VideoFormats.H264, () => new H264Decoder())
        .with(VideoFormats.Hevc, () => new HevcDecoder())
        .with(VideoFormats.Vc1, () => new Vc1Decoder())
        .with(VideoFormats.Mpeg2Video, () => new Mpeg2Decoder())
        .with(VideoFormats.Mpeg4, () => new Mpeg4Decoder())
        .with(VideoFormats.Raw, () => new RawVideoDecoder())
        .with(
          VideoFormats.Av1,
          () => this.ffmpegCapabilities.hasVideoDecoder('libdav1d'),
          () => new Av1Decoder('libdav1d'),
        )
        .with(
          VideoFormats.Av1,
          () => this.ffmpegCapabilities.hasVideoDecoder('libaom-av1'),
          () => new Av1Decoder('libaom-av1'),
        )
        .with(VideoFormats.Av1, () => new Av1Decoder('av1'))
        .otherwise(() => new ImplicitDecoder());
      this.videoInputSource.addOption(decoder);
    }
    this.decoder = decoder;
    return decoder;
  }

  protected setHardwareAccelState() {
    this.context.ffmpegState.decoderHwAccelMode = 'none';
    this.context.ffmpegState.encoderHwAccelMode = 'none';
  }

  protected setSceneDetect() {
    if (!isVideoPipelineContext(this.context)) {
      return;
    }

    // Explicitly set -sc_threshold to a crazy amount for mpeg2 or when decoding with videotoolbox (mpeg2 doesn't support)
    if (
      this.context.videoStream.codec === VideoFormats.Mpeg2Video ||
      this.desiredState.videoFormat === VideoFormats.Mpeg2Video ||
      this.ffmpegState.decoderHwAccelMode ===
        HardwareAccelerationMode.Videotoolbox ||
      this.ffmpegState.encoderHwAccelMode === HardwareAccelerationMode.None
    ) {
      this.pipelineSteps.push(NoSceneDetectOutputOption(1_000_000_000));
    }
  }

  protected setStreamSeek() {
    if (this.ffmpegState.start && +this.ffmpegState.start > 0) {
      const option = new StreamSeekInputOption(this.ffmpegState.start);
      this.audioInputSource?.addOption(option);
      this.videoInputSource.addOption(option);

      // hls_direct_v2 runs the whole process under -copyts, which keeps
      // the (un-seeked) subtitle output on the same absolute clock as the
      // seeked video -- they're already aligned there, so seeking the
      // subtitle input would only break that alignment.
      if (
        this.subtitleInputSource?.method === SubtitleMethods.Convert &&
        this.ffmpegState.outputFormat.type === OutputFormatTypes.Hls
      ) {
        this.subtitleInputSource.addOptions(
          new SeekTimestampInputOption(),
          option,
        );
      }

      if (this.context.hasSubtitleTextContext()) {
        this.pipelineSteps.push(new StreamSeekFilter(this.ffmpegState.start));
      }
    }
  }

  protected setRealtime() {
    const initialBurst = this.desiredState.realtime ? 0 : 60;
    const option = new ReadrateInputOption(
      this.ffmpegCapabilities,
      initialBurst,
    );
    this.audioInputSource?.addOption(option);
    this.videoInputSource.addOption(option);
  }

  protected setOutputFormat() {
    switch (this.ffmpegState.outputFormat.type) {
      case OutputFormatTypes.Mkv:
        this.pipelineSteps.push(MatroskaOutputFormatOption());
        break;
      case OutputFormatTypes.MpegTs:
        this.pipelineSteps.push(MpegTsOutputFormatOption());
        break;
      case OutputFormatTypes.Mp4:
        this.pipelineSteps.push(Mp4OutputFormatOption());
        break;
      case OutputFormatTypes.Nut: {
        if (this.desiredState.bitDepth > 8) {
          this.pipelineSteps.push(NutOutputFormatOption());
        } else {
          this.pipelineSteps.push(MatroskaOutputFormatOption());
        }
        break;
      }
      case OutputFormatTypes.Hls: {
        if (
          isNonEmptyString(this.ffmpegState.hlsPlaylistPath) &&
          isNonEmptyString(this.ffmpegState.hlsSegmentTemplate) &&
          isNonEmptyString(this.ffmpegState.hlsBaseStreamUrl)
        ) {
          const isFirst =
            this.ffmpegState.isFirstTranscode ??
            (isNil(this.ffmpegState.ptsOffset) ||
              this.ffmpegState.ptsOffset === 0);
          this.pipelineSteps.push(
            new HlsOutputFormat(
              this.desiredState,
              this.context.videoStream?.getNumericFrameRateOrDefault() ?? 24,
              this.ffmpegState.hlsPlaylistPath,
              this.ffmpegState.hlsSegmentTemplate,
              this.ffmpegState.hlsBaseStreamUrl,
              isFirst,
              this.ffmpegState.encoderHwAccelMode ===
                HardwareAccelerationMode.Qsv,
              this.ffmpegState.emitEndList,
            ),
          );
          if (this.subtitleInputSource?.method === SubtitleMethods.Convert) {
            this.pipelineSteps.push(
              new HlsSubtitleOutputFormat(
                path.join(
                  path.dirname(this.ffmpegState.hlsPlaylistPath),
                  'subs.m3u8',
                ),
                path.join(
                  path.dirname(this.ffmpegState.hlsSegmentTemplate),
                  'sub%06d.vtt',
                ),
                this.ffmpegState.hlsBaseStreamUrl,
                this.computeSubtitleMapRef(),
                this.computeSubtitlePtsOffsetSeconds(),
                this.ffmpegState.subtitleSegmentStartNumber ?? 0,
              ),
            );
          }
        }
        break;
      }
      case OutputFormatTypes.HlsDirectV2: {
        if (
          isNonEmptyString(this.ffmpegState.hlsPlaylistPath) &&
          isNonEmptyString(this.ffmpegState.hlsSegmentTemplate) &&
          isNonEmptyString(this.ffmpegState.hlsBaseStreamUrl)
        ) {
          const isFirst =
            this.ffmpegState.isFirstTranscode ??
            (isNil(this.ffmpegState.ptsOffset) ||
              this.ffmpegState.ptsOffset === 0);
          this.pipelineSteps.push(
            new HlsDirectOutputFormat(
              this.ffmpegState.hlsPlaylistPath,
              this.ffmpegState.hlsSegmentTemplate,
              this.ffmpegState.hlsBaseStreamUrl,
              isFirst,
              this.ffmpegState.emitEndList,
            ),
          );
          if (this.subtitleInputSource?.method === SubtitleMethods.Convert) {
            this.pipelineSteps.push(
              new HlsSubtitleOutputFormat(
                path.join(
                  path.dirname(this.ffmpegState.hlsPlaylistPath),
                  'subs.m3u8',
                ),
                path.join(
                  path.dirname(this.ffmpegState.hlsSegmentTemplate),
                  'sub%06d.vtt',
                ),
                this.ffmpegState.hlsBaseStreamUrl,
                this.computeSubtitleMapRef(),
                this.computeSubtitlePtsOffsetSeconds(),
                this.ffmpegState.subtitleSegmentStartNumber ?? 0,
              ),
            );
          }
        }
        break;
      }
      case OutputFormatTypes.Dash:
        throw new Error('MPEG-DASH streaming is not yet implemented');
    }

    if (
      this.ffmpegState.outputFormat.type !== OutputFormatTypes.Hls &&
      this.ffmpegState.outputFormat.type !== OutputFormatTypes.HlsDirectV2
    ) {
      switch (this.ffmpegState.outputLocation.type) {
        case OutputLocations.Stdout:
          this.pipelineSteps.push(PipeProtocolOutputOption());
          break;
        case OutputLocations.File: {
          this.pipelineSteps.push(
            makeConstantOutputOption([this.ffmpegState.outputLocation.path]),
          );
          if (this.ffmpegState.outputLocation.overwrite) {
            this.pipelineSteps.push(makeConstantGlobalOption('-y'));
          }
        }
      }
    }
  }

  protected getThreadCountOption(ffmpegState: FfmpegState) {
    let threadCount: Nullable<number> = null;
    if (ffmpegState.decoderHwAccelMode !== HardwareAccelerationMode.None) {
      this.logger.debug(
        `Forcing 1 ffmpeg decoding thread due to use of hardware accelerated decoding.`,
      );
      threadCount = 1;
    } else if (
      !isNull(ffmpegState.threadCount) &&
      ffmpegState.threadCount > 0
    ) {
      threadCount = ffmpegState.threadCount;
    }

    if (!isNull(threadCount)) {
      return [new ThreadCountOption(threadCount)];
    }

    return [];
  }

  protected setStillImageLoop() {
    if (!isVideoPipelineContext(this.context)) {
      return;
    }

    if (this.context.videoStream.inputKind === 'stillimage') {
      this.videoInputSource.filterSteps.push(new LoopFilter());
      if (this.desiredState.realtime) {
        this.videoInputSource.filterSteps.push(new RealtimeFilter());
      }
    }
  }

  protected pushSettingIfDefined<T>(
    setting: Nilable<T>,
    factory: (value: T) => PipelineStep,
  ) {
    ifDefined(setting, (v) => this.pipelineSteps.push(factory(v)));
  }

  protected getEncoderSteps() {
    return filter(
      this.pipelineSteps,
      (step): step is Encoder => step instanceof Encoder,
    );
  }

  protected getIsIntelQsvOrVaapi() {
    return false;
  }

  protected addFilterToVideoChain(
    currentState: FrameState,
    filter: FilterOption,
  ): FrameState {
    this.videoInputSource.filterSteps.push(filter);
    const nextState = filter.nextState(currentState);
    this.videoInputSource.frameDataLocation = nextState.frameDataLocation;
    return nextState;
  }

  // Returns the subtitle PTS offset in seconds matching the video -output_ts_offset,
  // so subtitle cue timestamps stay aligned with the video MPEG-TS PTS across
  // transcode boundaries (enabling a constant X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000).
  private computeSubtitlePtsOffsetSeconds(): number {
    const ptsOffset = this.ffmpegState.ptsOffset ?? 0;
    const timescale = this.desiredState.videoTrackTimescale;
    if (
      this.desiredState.videoFormat === 'copy' ||
      ptsOffset <= 0 ||
      timescale === null
    ) {
      return 0;
    }
    return ptsOffset / timescale;
  }

  private computeSubtitleMapRef(): string {
    const subtitleInput = this.subtitleInputSource!;
    const stream = first(subtitleInput.streams)!;

    const includedPaths: string[] = [this.videoInputSource.path];
    if (
      this.audioInputSource?.path &&
      !includedPaths.includes(this.audioInputSource.path)
    ) {
      includedPaths.push(this.audioInputSource.path);
    }
    if (
      this.watermarkInputSource?.path &&
      !includedPaths.includes(this.watermarkInputSource.path)
    ) {
      includedPaths.push(this.watermarkInputSource.path);
    }

    const subtitlePath = subtitleInput.path;
    const existingIndex = includedPaths.indexOf(subtitlePath);
    const inputIndex =
      existingIndex >= 0 ? existingIndex : includedPaths.length;

    return `${inputIndex}:${stream.index}`;
  }
}
