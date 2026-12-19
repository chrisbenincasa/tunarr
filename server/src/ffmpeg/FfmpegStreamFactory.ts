import type {
  ISettingsDB,
  ReadableFfmpegSettings,
} from '@/db/interfaces/ISettingsDB.js';
import type { ChannelOrm } from '@/db/schema/Channel.js';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import {
  HardwareAccelerationMode,
  libvaDriverName,
} from '@/db/schema/TranscodeConfig.js';
import { InfiniteLoopInputOption } from '@/ffmpeg/builder/options/input/InfiniteLoopInputOption.js';
import type {
  AudioRenditionInfo,
  StreamDetails,
  StreamRenditions,
  SubtitleRenditionInfo,
} from '@/stream/types.js';
import { FileStreamSource, HttpStreamSource } from '@/stream/types.js';
import type { Maybe, Nullable } from '@/types/util.js';
import {
  isDefined,
  isHttpUrl,
  isLinux,
  isNonEmptyString,
  loopableInputLocation,
} from '@/util/index.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { makeLocalUrl } from '@/util/serverUtil.js';
import type { ChannelStreamMode, Watermark } from '@tunarr/types';
import { ChannelStreamModes } from '@tunarr/types';
import dayjs from 'dayjs';
import type { Duration } from 'dayjs/plugin/duration.js';
import { injectable } from 'inversify';
import { find, isUndefined } from 'lodash-es';
import type { DeepReadonly } from 'ts-essentials';
import { match, P } from 'ts-pattern';
import type { ContentBackedStreamLineupItem } from '../db/derived_types/StreamLineup.ts';
import { ChannelAssetResolver } from '../services/ChannelAssetResolver.ts';
import { FeatureFlagService } from '../services/FeatureFlagService.ts';
import { isImageBasedSubtitle } from '../stream/util.ts';
import { KEYS } from '../types/inject.ts';
import type { FfprobeAudioStream } from '../types/ffmpeg.ts';
import { Result } from '../types/result.ts';
import { assisted, injected } from '../util/assistedInject.ts';
import { InjectLogger } from '../util/inject.ts';
import { loggingDef } from '../util/logging/loggingDef.ts';
import type { AudioLevels } from './AudioLevels.ts';
import { resolveAudioLevels } from './AudioLevels.ts';
import type { FfmpegPlaybackParams } from './FfmpegPlaybackParamsCalculator.ts';
import { FfmpegPlaybackParamsCalculator } from './FfmpegPlaybackParamsCalculator.ts';
import { FfmpegProcess } from './FfmpegProcess.ts';
import { FfmpegTranscodeSession } from './FfmpegTrancodeSession.ts';
import { getCachedPgsSubtitle } from './PgsSubtitleCache.ts';
import { StreamSelector } from './StreamSelector.ts';
import {
  AudioStream,
  EmbeddedSubtitleStream,
  ExternalSubtitleStream,
  StillImageStream,
  SubtitleMethods,
  VideoStream,
} from './builder/MediaStream.ts';
import type { OutputFormat } from './builder/constants.ts';
import {
  AudioFormats,
  MpegTsOutputFormat,
  OutputFormatTypes,
  VideoFormats,
} from './builder/constants.ts';
import { ColorFormat } from './builder/format/ColorFormat.ts';
import type { PixelFormat } from './builder/format/PixelFormat.ts';
import {
  KnownPixelFormats,
  PixelFormatUnknown,
  PixelFormatYuv420P,
  PixelFormatYuv420P10Le,
} from './builder/format/PixelFormat.ts';
import {
  AudioInputFilterSource,
  AudioInputSource,
  NullAudioInputSource,
} from './builder/input/AudioInputSource.ts';
import { ConcatInputSource } from './builder/input/ConcatInputSource.ts';
import { LavfiVideoInputSource } from './builder/input/LavfiVideoInputSource.ts';
import { SubtitlesInputSource } from './builder/input/SubtitlesInputSource.ts';
import type { StreamSource as PipelineStreamSource } from './builder/input/InputSource.ts';
import { VideoInputSource } from './builder/input/VideoInputSource.ts';
import { WatermarkInputSource } from './builder/input/WatermarkInputSource.ts';
import type { Pipeline } from './builder/pipeline/Pipeline.ts';
import type { PipelineBuilderFactory } from './builder/pipeline/PipelineBuilderFactory.ts';
import { AudioState } from './builder/state/AudioState.ts';
import type {
  AudioCodecOverride,
  PipelineOptions,
} from './builder/state/FfmpegState.ts';
import {
  DefaultPipelineOptions,
  FfmpegState,
} from './builder/state/FfmpegState.ts';
import { FrameState } from './builder/state/FrameState.ts';
import { FrameSize } from './builder/types.ts';
import type {
  ConcatOptions,
  PlaceholderSessionOpts,
  StreamSessionCreateArgs,
  TranscodeSessionResult,
} from './types.ts';
import { ConcatStreamModeRemuxes } from './types.ts';
import { FfmpegInfo } from './ffmpegInfo.ts';

const SoundtrackProbeTimeoutMs = 10_000;

@injectable()
@loggingDef({ category: 'streaming' })
export class FfmpegStreamFactory {
  @InjectLogger() declare private readonly logger: Logger;

  private readonly ffmpegSettings: ReadableFfmpegSettings;

  constructor(
    @injected(FfmpegInfo) private ffmpegInfo: FfmpegInfo,
    @injected(KEYS.SettingsDB) private settingsDB: ISettingsDB,
    @injected(KEYS.PipelineBuilderFactory)
    private pipelineBuilderFactory: PipelineBuilderFactory,
    @injected(FeatureFlagService)
    private featureFlagService: FeatureFlagService,
    @injected(StreamSelector) private streamSelector: StreamSelector,
    @injected(ChannelAssetResolver)
    private channelAssetResolver: ChannelAssetResolver,
    @assisted private transcodeConfig: TranscodeConfigOrm,
    @assisted private channel: ChannelOrm,
  ) {
    this.ffmpegSettings = this.settingsDB.ffmpegSettings();
  }

  async createConcatSession(
    streamUrl: string,
    opts: DeepReadonly<ConcatOptions>,
  ): Promise<FfmpegTranscodeSession> {
    if (ConcatStreamModeRemuxes[opts.mode]) {
      return this.createHlsWrapperSession(streamUrl, opts);
    }

    const concatInput = new ConcatInputSource(
      new HttpStreamSource(streamUrl),
      FrameSize.create({
        height: this.transcodeConfig.resolution.heightPx,
        width: this.transcodeConfig.resolution.widthPx,
      }),
    );

    if (opts.mode === 'hls_slower_concat') {
      return this.createHlsSlowerConcatSession(concatInput, {
        outputFormat: opts.outputFormat,
        mode: 'hls_slower_concat',
      });
    }

    const pipelineBuilder = await this.pipelineBuilderFactory(
      this.transcodeConfig,
    )
      .setConcatInputSource(concatInput)
      .build();

    const pipeline = pipelineBuilder.concat(
      concatInput,
      FfmpegState.forConcat(
        await this.ffmpegInfo.getVersion(),
        this.channel.name,
      ),
    );

    return this.wrapInSession(
      pipeline,
      `channel-${this.channel.number}-concat`,
      dayjs.duration(-1),
    );
  }

  private async createHlsWrapperSession(
    streamUrl: string,
    opts: DeepReadonly<ConcatOptions>,
  ): Promise<FfmpegTranscodeSession> {
    const concatInput = new ConcatInputSource(
      new HttpStreamSource(streamUrl),
      FrameSize.create({
        height: this.transcodeConfig.resolution.heightPx,
        width: this.transcodeConfig.resolution.widthPx,
      }),
    );

    const pipelineBuilder = await this.pipelineBuilderFactory(
      this.transcodeConfig,
    )
      .setConcatInputSource(concatInput)
      .build();

    const pipeline = pipelineBuilder.hlsWrap(
      concatInput,
      FfmpegState.forConcat(
        await this.ffmpegInfo.getVersion(),
        this.channel.name,
        opts.outputFormat,
      ),
    );

    return this.wrapInSession(
      pipeline,
      `channel-${this.channel.number}-concat`,
      dayjs.duration(-1),
    );
  }

  private async createHlsSlowerConcatSession(
    concatInput: ConcatInputSource,
    opts: DeepReadonly<ConcatOptions>,
  ): Promise<FfmpegTranscodeSession> {
    const calculator = new FfmpegPlaybackParamsCalculator(
      this.transcodeConfig,
      this.channel.streamMode,
    );
    const playbackParams = calculator.calculateForHlsConcat();

    const videoStream = VideoStream.create({
      index: 0,
      codec: VideoFormats.Raw,
      pixelFormat: new PixelFormatYuv420P(), // Hard-coded right now
      frameSize: FrameSize.fromResolution(this.transcodeConfig.resolution),
      providedSampleAspectRatio: '1:1',
      displayAspectRatio: '1:1',
      inputKind: 'video',
      colorFormat: ColorFormat.bt709,
    });

    const videoInputSource = VideoInputSource.withStream(
      concatInput.source,
      videoStream,
    );

    const audioStream = AudioStream.create({
      index: 1,
      codec: '', // Unknown
      channels: this.transcodeConfig.audioChannels,
    });

    const audioInputSource = new AudioInputSource(
      concatInput.source,
      [audioStream],
      this.createAudioState(playbackParams, null),
    );

    const pipelineBuilder = await this.pipelineBuilderFactory(
      this.transcodeConfig,
    )
      .setHardwareAccelerationMode(
        this.transcodeConfig.hardwareAccelerationMode,
      )
      .setVideoInputSource(videoInputSource)
      .setAudioInputSource(audioInputSource)
      .setConcatInputSource(concatInput)
      .build();

    const pipeline = pipelineBuilder.build(
      FfmpegState.create({
        version: await this.ffmpegInfo.getVersion(),
        outputFormat: opts.outputFormat ?? MpegTsOutputFormat,
        metadataServiceProvider: 'Tunarr',
        metadataServiceName: this.channel.name,
        ptsOffset: 0,
        vaapiDevice: this.getVaapiDevice(),
        vaapiDriver: this.getVaapiDriver(),
        threadCount: this.transcodeConfig.threadCount,
      }),
      new FrameState({
        realtime: playbackParams.realtime,
        scaledSize: FrameSize.fromResolution(this.transcodeConfig.resolution),
        paddedSize: FrameSize.fromResolution(this.transcodeConfig.resolution),
        isAnamorphic: false,
        deinterlace: false,
        pixelFormat: new PixelFormatYuv420P(),
        frameRate: playbackParams.frameRate,
        videoBitrate: playbackParams.videoBitrate,
        videoBufferSize: playbackParams.videoBufferSize,
        videoTrackTimescale: playbackParams.videoTrackTimeScale,
        videoFormat: playbackParams.videoFormat,
        videoPreset: playbackParams.videoPreset ?? null,
      }),
      DefaultPipelineOptions,
    );

    pipeline.inputs.concatInput?.addOptions(
      ...(pipeline.inputs.videoInput?.inputOptions ?? []),
    );

    pipeline.setInputs({
      ...pipeline.inputs,
      videoInput: null,
      audioInput: null,
    });

    return this.wrapInSession(
      pipeline,
      'Concat Wrapper v2 FFmpeg',
      dayjs.duration(-1),
    );
  }

  async createStreamSession({
    // TODO Fix these dumb params
    stream: { source: streamSource, details: streamDetails },
    options: {
      ptsOffset,
      startTime,
      outputFormat,
      duration,
      realtime,
      watermark,
      streamMode,
      encoding,
      isFirstTranscode,
      emitEndList,
      subtitleSegmentStartNumber,
    },
    lineupItem,
  }: StreamSessionCreateArgs): Promise<Maybe<TranscodeSessionResult>> {
    if (streamSource.type !== 'http' && streamSource.type !== 'file') {
      throw new Error('Unsupported stream source format: ' + streamSource.type);
    }

    const isRemux = encoding?.mode === 'remux';
    // Passthrough mode: copy all video/audio streams from the source without
    // re-encoding. Incompatible audio codecs get per-stream overrides.
    // Subtitles are still processed as WebVTT sidecar when available.
    const isPassthrough =
      isRemux || outputFormat.type === OutputFormatTypes.HlsDirectV2;
    const playbackParams = isPassthrough
      ? null
      : new FfmpegPlaybackParamsCalculator(
          this.transcodeConfig,
          streamMode ?? this.channel.streamMode,
        ).calculateForStream(streamDetails);

    const { videoStream, videoInputSource } = this.buildVideoInput(
      streamSource,
      streamDetails,
    );

    // In copy-all mode, audio is handled by `-map 0:a` with per-stream codec
    // overrides — no AudioInputSource needed. Watermark is also skipped since
    // we're not re-encoding video.
    let audioInput: Nullable<AudioInputSource> = null;
    let watermarkSource: Nullable<WatermarkInputSource> = null;
    let subtitleSource: Nullable<SubtitlesInputSource> = null;
    let subtitleRendition: SubtitleRenditionInfo | undefined;

    if (!isPassthrough) {
      const pgsTuneIn =
        outputFormat.type === OutputFormatTypes.Hls && +startTime > 0;
      ({ audioInput, subtitleSource, subtitleRendition, watermarkSource } =
        await this.buildTranscodeInputs(
          streamSource,
          streamDetails,
          lineupItem,
          playbackParams!,
          { duration, streamMode, watermark, pgsTuneIn },
        ));
    } else {
      ({ subtitleSource, subtitleRendition } =
        await this.buildPassthroughSubtitles(
          streamSource,
          streamDetails,
          lineupItem,
        ));
    }

    // For copy-all, use the source video's actual dimensions so no scaling or
    // padding filters are injected. For normal transcode, use the transcode
    // config's target resolution.
    const sourceFrameSize =
      isPassthrough && streamDetails.videoDetails
        ? FrameSize.create({
            height: streamDetails.videoDetails[0].height,
            width: streamDetails.videoDetails[0].width,
          })
        : null;

    const scaledSize =
      sourceFrameSize ??
      videoStream.squarePixelFrameSize(
        FrameSize.fromResolution(this.transcodeConfig.resolution),
      );

    const paddedSize =
      sourceFrameSize ??
      FrameSize.fromResolution(this.transcodeConfig.resolution);

    // Build per-stream audio codec overrides for copy-all mode.
    const audioCodecOverrides = isPassthrough
      ? this.buildAudioCodecOverrides(streamDetails)
      : [];

    const effectiveHwAccel = isPassthrough
      ? HardwareAccelerationMode.None
      : (playbackParams?.hwAccel ?? 'none');

    const builder = await this.pipelineBuilderFactory(this.transcodeConfig)
      .setHardwareAccelerationMode(effectiveHwAccel)
      .setVideoInputSource(videoInputSource)
      .setAudioInputSource(audioInput)
      .setWatermarkInputSource(watermarkSource)
      .setSubtitleInputSource(subtitleSource)
      .build();

    const pipelineOptions: PipelineOptions = isPassthrough
      ? DefaultPipelineOptions
      : {
          ...DefaultPipelineOptions,
          decoderThreadCount: this.transcodeConfig.threadCount,
          encoderThreadCount: this.transcodeConfig.threadCount,
          vaapiDevice: this.getVaapiDevice(),
          vaapiDriver: this.getVaapiDriver(),
          disableHardwareDecoding:
            this.transcodeConfig.disableHardwareDecoder ?? false,
          disableHardwareEncoding:
            this.transcodeConfig.disableHardwareEncoding ?? false,
          disableHardwareFilters:
            this.transcodeConfig.disableHardwareFilters ?? false,
        };

    const pipeline = builder.build(
      FfmpegState.create({
        version: await this.ffmpegInfo.getVersion(),
        start: startTime,
        duration,
        ptsOffset,
        isFirstTranscode,
        subtitleSegmentStartNumber,
        emitEndList: emitEndList ?? false,
        threadCount: isPassthrough ? 0 : this.transcodeConfig.threadCount,
        copyAllStreams: isPassthrough,
        audioCodecOverrides,
        outputFormat,
        softwareDeinterlaceFilter: isPassthrough
          ? undefined
          : this.ffmpegSettings.deinterlaceFilter,
        softwareScalingAlgorithm: isPassthrough
          ? undefined
          : this.ffmpegSettings.scalingAlgorithm,
        vaapiDevice: isPassthrough ? null : this.getVaapiDevice(),
        vaapiDriver: isPassthrough ? null : this.getVaapiDriver(),
        logLevel: this.ffmpegSettings.logLevel,
      }),
      new FrameState({
        isAnamorphic: false,
        scaledSize,
        paddedSize,
        videoBitrate: isPassthrough ? undefined : playbackParams!.videoBitrate,
        videoBufferSize: isPassthrough
          ? undefined
          : playbackParams!.videoBufferSize,
        pixelFormat: isPassthrough
          ? new PixelFormatYuv420P()
          : (playbackParams!.pixelFormat ?? new PixelFormatYuv420P()),
        bitDepth: 8,
        frameRate: isPassthrough ? undefined : playbackParams!.frameRate,
        videoTrackTimescale: isPassthrough
          ? 90000
          : playbackParams!.videoTrackTimeScale,
        realtime,
        videoFormat: isPassthrough
          ? VideoFormats.Copy
          : playbackParams!.videoFormat,
        videoPreset: isPassthrough ? undefined : playbackParams!.videoPreset,
        videoProfile: null,
        deinterlace: isPassthrough ? false : playbackParams!.deinterlace,
        infiniteLoop: lineupItem.infiniteLoop,
      }),
      pipelineOptions,
    );

    const transcodeSession = this.wrapInSession(
      pipeline,
      `channel-${this.channel.number}-transcode`,
      duration,
    );

    return {
      session: transcodeSession,
      renditions: this.buildRenditions(
        streamDetails,
        subtitleRendition,
        isPassthrough,
      ),
    };
  }

  /**
   * Builds audio, subtitle, and watermark inputs for transcode mode.
   * In this mode, audio is selected via stream profiles and subtitles are
   * burned in.
   */
  private async buildTranscodeInputs(
    streamSource: HttpStreamSource | FileStreamSource,
    streamDetails: StreamDetails,
    lineupItem: ContentBackedStreamLineupItem,
    playbackParams: FfmpegPlaybackParams,
    options: {
      duration: Duration;
      streamMode: ChannelStreamMode;
      watermark?: Watermark;
      pgsTuneIn: boolean;
    },
  ): Promise<{
    audioInput: Nullable<AudioInputSource>;
    subtitleSource: Nullable<SubtitlesInputSource>;
    subtitleRendition: SubtitleRenditionInfo | undefined;
    watermarkSource: Nullable<WatermarkInputSource>;
  }> {
    const { duration, streamMode, watermark } = options;

    const audioState = this.createAudioState(
      playbackParams,
      streamMode === ChannelStreamModes.HlsDirect
        ? null
        : duration.asMilliseconds(),
      resolveAudioLevels(this.transcodeConfig, lineupItem.type),
    );

    let audioInput: Nullable<AudioInputSource> = null;
    let subtitleSource: Nullable<SubtitlesInputSource> = null;
    let subtitleRendition: SubtitleRenditionInfo | undefined;

    // Stream selection via profiles (handles both audio and subtitles)
    if (isDefined(streamDetails.audioDetails)) {
      const { audioStream, subtitleStream } =
        await this.streamSelector.selectAudioAndSubtitleStreams({
          channel: this.channel,
          lineupItem,
          audioStreams: streamDetails.audioDetails,
          subtitleStreams: streamDetails.subtitleDetails ?? [],
        });

      audioInput = new AudioInputSource(
        streamSource,
        [
          AudioStream.create({
            index: audioStream.index,
            codec: audioStream.codec ?? 'unknown',
            channels: audioStream.channels ?? -2,
          }),
        ],
        audioState,
      );

      if (subtitleStream) {
        this.logger.trace('Using subtitle stream: %O', subtitleStream);

        const sidecarEnabled = this.featureFlagService.get(
          'webvttSidecarEnabled',
        );
        const canUseSidecar = !isImageBasedSubtitle(subtitleStream.codec);
        const useSidecar = sidecarEnabled && canUseSidecar;
        const method = useSidecar
          ? SubtitleMethods.Convert
          : SubtitleMethods.Burn;

        // External subtitles are always resolved to a local file before they
        // get here -- downloaded during scanning, or read from storage shared
        // with the media source.
        const cachedPgs =
          options.pgsTuneIn &&
          streamSource.type === 'file' &&
          subtitleStream.type === 'embedded' &&
          subtitleStream.codec === 'hdmv_pgs_subtitle' &&
          subtitleStream.index !== undefined &&
          this.ffmpegSettings.enableSubtitleExtraction
            ? await getCachedPgsSubtitle(
                streamSource.path,
                subtitleStream.index,
                this.ffmpegSettings.ffmpegExecutablePath,
              )
            : undefined;
        const source = match(cachedPgs ?? subtitleStream.path)
          .with(P.string, (path) => new FileStreamSource(path))
          .otherwise(() => streamSource);

        // If the subtitle source differs from the video source, the
        // subtitle lives in a separate file (e.g. an extracted .srt) and
        // must be treated as external regardless of the declared type.
        const isExternal =
          subtitleStream.type === 'external' || source !== streamSource;

        const stream = isExternal
          ? new ExternalSubtitleStream(subtitleStream.codec, method)
          : new EmbeddedSubtitleStream(
              subtitleStream.codec,
              subtitleStream.index ?? 0,
              method,
            );

        if (stream) {
          subtitleSource = new SubtitlesInputSource(
            source,
            [stream],
            method,
            cachedPgs !== undefined,
          );

          if (useSidecar) {
            subtitleRendition = {
              language: subtitleStream.languageCodeISO6392 ?? 'und',
              languageName: subtitleStream.language,
              default: subtitleStream.default,
              forced: subtitleStream.forced,
              title: subtitleStream.title,
            };
          }
        }
      }
    } else {
      audioInput = new NullAudioInputSource({
        ...audioState,
        audioDuration: duration.asMilliseconds(),
      });
    }

    let watermarkSource: Nullable<WatermarkInputSource> = null;
    if (watermark?.enabled) {
      // Defense-in-depth: resolve watermark URLs here as well so callers that
      // bypass WatermarkResolver (such as TroubleshootService) cannot hand raw
      // schemes, metadata URLs, or untrusted local paths to FFmpeg.
      const resolvedWatermarkUrl =
        (await this.channelAssetResolver.resolveImageAsset(watermark.url)) ??
        makeLocalUrl('/images/tunarr.png');
      watermarkSource = new WatermarkInputSource(
        isHttpUrl(resolvedWatermarkUrl)
          ? new HttpStreamSource(resolvedWatermarkUrl)
          : new FileStreamSource(resolvedWatermarkUrl),
        StillImageStream.create({
          frameSize: FrameSize.fromResolution({
            widthPx: watermark.width,
            heightPx: -1,
          }),
          index: 0,
        }),
        { ...watermark, url: resolvedWatermarkUrl },
      );
    }

    return { audioInput, subtitleSource, subtitleRendition, watermarkSource };
  }

  /**
   * Builds subtitle inputs for passthrough (copy-all) mode.
   * In this mode, only sidecar (Convert) subtitles are available since we're
   * not re-encoding video for burn-in.
   */
  private async buildPassthroughSubtitles(
    streamSource: HttpStreamSource | FileStreamSource,
    streamDetails: StreamDetails,
    lineupItem: ContentBackedStreamLineupItem,
  ): Promise<{
    subtitleSource: Nullable<SubtitlesInputSource>;
    subtitleRendition: SubtitleRenditionInfo | undefined;
  }> {
    let subtitleSource: Nullable<SubtitlesInputSource> = null;
    let subtitleRendition: SubtitleRenditionInfo | undefined;

    // In passthrough mode, only sidecar (Convert) is available since we're
    // not re-encoding video for burn-in.
    if (isDefined(streamDetails.subtitleDetails)) {
      const pickedSubtitleStream =
        await this.streamSelector.selectSubtitleStream({
          channel: this.channel,
          lineupItem,
          audioStreams: streamDetails.audioDetails,
          subtitleStreams: streamDetails.subtitleDetails,
          hints: { preferTextBased: true },
        });

      if (pickedSubtitleStream) {
        this.logger.trace('Using subtitle stream: %O', pickedSubtitleStream);

        // Skip image-based subtitles since they can't be converted to
        // WebVTT and burn-in is not possible without re-encoding.
        if (!isImageBasedSubtitle(pickedSubtitleStream.codec)) {
          const source = match(pickedSubtitleStream.path)
            .with(P.string, (path) => new FileStreamSource(path))
            .otherwise(() => streamSource);

          let stream: EmbeddedSubtitleStream | ExternalSubtitleStream;
          switch (pickedSubtitleStream.type) {
            case 'embedded':
              stream = new EmbeddedSubtitleStream(
                pickedSubtitleStream.codec,
                pickedSubtitleStream.index ?? 0,
                SubtitleMethods.Convert,
              );
              break;
            case 'external':
              stream = new ExternalSubtitleStream(
                pickedSubtitleStream.codec,
                SubtitleMethods.Convert,
              );
              break;
          }

          if (stream) {
            subtitleSource = new SubtitlesInputSource(
              source,
              [stream],
              SubtitleMethods.Convert,
            );

            subtitleRendition = {
              language: pickedSubtitleStream.languageCodeISO6392 ?? 'und',
              languageName: pickedSubtitleStream.language,
              default: pickedSubtitleStream.default,
              forced: pickedSubtitleStream.forced,
              title: pickedSubtitleStream.title,
            };
          }
        }
      }
    }

    return { subtitleSource, subtitleRendition };
  }

  /**
   * Builds per-stream audio codec overrides for passthrough (copy-all) mode.
   * DTS and TrueHD cannot be muxed into MPEG-TS and are unsupported by
   * AVPlayer on Apple devices — transcode those to AC-3.
   */
  private buildAudioCodecOverrides(
    streamDetails: StreamDetails,
  ): AudioCodecOverride[] {
    const overrides: AudioCodecOverride[] = [];
    if (streamDetails.audioDetails) {
      for (let i = 0; i < streamDetails.audioDetails.length; i++) {
        const codec = streamDetails.audioDetails[i]!.codec;
        if (codec === AudioFormats.Dca || codec === AudioFormats.TrueHd) {
          overrides.push({ outputIndex: i, codec: AudioFormats.Ac3 });
        }
      }
    }
    return overrides;
  }

  /**
   * Builds audio and subtitle rendition metadata from source stream details.
   */
  private buildRenditions(
    streamDetails: StreamDetails,
    subtitleRendition: SubtitleRenditionInfo | undefined,
    isPassthrough: boolean,
  ): StreamRenditions {
    // Transcode mode muxes only the selected audio track into the variant,
    // so there are no alternate audio renditions to advertise.
    const audioRenditions: AudioRenditionInfo[] = [];
    if (isPassthrough && streamDetails.audioDetails) {
      const audioDetails = streamDetails.audioDetails;

      // RFC 8216 allows at most one DEFAULT=YES per group. Prefer the first
      // track the source flags as default, else the first track.
      const flaggedDefault = audioDetails.findIndex((audio) => audio.default);
      const defaultIndex = flaggedDefault === -1 ? 0 : flaggedDefault;

      audioDetails.forEach((audio, i) => {
        audioRenditions.push({
          language: audio.languageCodeISO6392 ?? audio.language ?? 'und',
          languageName: audio.language,
          title: audio.title,
          channels: audio.channels,
          default: i === defaultIndex,
        });
      });
    }

    return { audio: audioRenditions, subtitle: subtitleRendition };
  }

  async createPlaceholderSession(
    opts: PlaceholderSessionOpts,
  ): Promise<Maybe<TranscodeSessionResult>> {
    const realtime = opts.realtime ?? true;
    const ptsOffset = opts.ptsOffset ?? 0;

    let session: Maybe<FfmpegTranscodeSession>;
    if (opts.kind === 'error') {
      session = await this.createErrorSession(
        opts.title,
        opts.subtitle,
        opts.duration,
        opts.outputFormat,
        realtime,
        ptsOffset,
      );
    } else {
      session = await this.createOfflineSession(
        opts.duration,
        opts.outputFormat,
        ptsOffset,
        realtime,
      );
    }

    if (!session) return undefined;

    return { session, renditions: { audio: [] } };
  }

  private async createErrorSession(
    title: string,
    subtitle: Maybe<string>,
    duration: Duration,
    outputFormat: OutputFormat,
    realtime: boolean,
    ptsOffset?: number,
  ): Promise<Maybe<FfmpegTranscodeSession>> {
    const calculator = new FfmpegPlaybackParamsCalculator(
      this.transcodeConfig,
      this.channel.streamMode,
    );
    const playbackParams = calculator.calculateForErrorStream(
      outputFormat,
      realtime,
    );

    const frameSize = FrameSize.fromResolution(this.transcodeConfig.resolution);

    let scaledSize: Maybe<FrameSize>;
    let errorInput: VideoInputSource;
    switch (this.transcodeConfig.errorScreen) {
      case 'pic': {
        const stream = StillImageStream.create({
          index: 0,
          frameSize: FrameSize.create({ width: 1920, height: 1080 }),
        });
        scaledSize = stream.squarePixelFrameSize(
          FrameSize.fromResolution(this.transcodeConfig.resolution),
        );
        errorInput = VideoInputSource.withStream(
          new HttpStreamSource(
            makeLocalUrl('/images/generic-error-screen.png'),
          ),
          stream,
        );
        break;
      }
      case 'blank':
        throw new Error('');
      case 'testsrc':
        errorInput = LavfiVideoInputSource.testSource(frameSize);
        break;
      case 'static':
        errorInput = LavfiVideoInputSource.createStatic();
        break;
      case 'text':
        errorInput = LavfiVideoInputSource.errorText(
          frameSize,
          title,
          subtitle,
        );
        break;
      case 'kill':
        process.kill(process.pid, 'SIGTERM');
        return;
    }

    const audioState = this.createAudioState(
      playbackParams,
      duration.asMilliseconds(),
    );

    const audioInput = this.createPlaceholderAudioInput(audioState);

    const builder = await this.pipelineBuilderFactory(this.transcodeConfig)
      .setHardwareAccelerationMode(
        this.transcodeConfig.hardwareAccelerationMode,
      )
      .setVideoInputSource(errorInput)
      .setAudioInputSource(audioInput)
      .build();

    const pipeline = builder.build(
      FfmpegState.create({
        version: await this.ffmpegInfo.getVersion(),
        duration,
        ptsOffset,
        threadCount: this.transcodeConfig.threadCount,
        outputFormat,
        softwareDeinterlaceFilter: this.ffmpegSettings.deinterlaceFilter,
        softwareScalingAlgorithm: this.ffmpegSettings.scalingAlgorithm,
        vaapiDevice: this.getVaapiDevice(),
        vaapiDriver: this.getVaapiDriver(),
        logLevel: this.ffmpegSettings.logLevel,
      }),
      new FrameState({
        isAnamorphic: false,
        scaledSize:
          scaledSize ??
          FrameSize.fromResolution(this.transcodeConfig.resolution),
        paddedSize: FrameSize.fromResolution(this.transcodeConfig.resolution),
        videoBitrate: playbackParams.videoBitrate,
        videoBufferSize: playbackParams.videoBufferSize,
        pixelFormat: new PixelFormatYuv420P(),
        frameRate: playbackParams.frameRate,
        videoTrackTimescale: playbackParams.videoTrackTimeScale,
        realtime,
        videoFormat: playbackParams.videoFormat,
        videoPreset: playbackParams.videoPreset ?? null,
        videoProfile: null, // TODO:
        deinterlace: false,
      }),
      DefaultPipelineOptions,
    );

    return this.wrapInSession(
      pipeline,
      `channel-${this.channel.number}-error`,
      duration,
    );
  }

  private async createOfflineSession(
    duration: Duration,
    outputFormat: OutputFormat,
    ptsOffset: number = 0,
    realtime: boolean = true,
  ): Promise<Maybe<FfmpegTranscodeSession>> {
    const resolvedPicture =
      (await this.channelAssetResolver.resolveImageAsset(
        this.channel.offline?.picture,
      )) ?? makeLocalUrl('/images/generic-offline-screen.png');

    const offlineInput = VideoInputSource.withStream(
      isHttpUrl(resolvedPicture)
        ? new HttpStreamSource(resolvedPicture)
        : new FileStreamSource(resolvedPicture),
      VideoStream.create({
        inputKind: 'stillimage',
        codec: 'unknown',
        frameSize: FrameSize.create({ width: 1920, height: 1080 }),
        index: 0,
        providedSampleAspectRatio: '1:1',
        displayAspectRatio: '1:1',
        pixelFormat: PixelFormatUnknown(),
        colorFormat: ColorFormat.unknown,
      }),
    );

    const calculator = new FfmpegPlaybackParamsCalculator(
      this.transcodeConfig,
      this.channel.streamMode,
    );
    const playbackParams = calculator.calculateForErrorStream(
      outputFormat,
      true,
    );

    const audioState = this.createAudioState(
      playbackParams,
      duration.asMilliseconds(),
    );

    const audioInput =
      (await this.createOfflineSoundtrackInput(audioState)) ??
      this.createPlaceholderAudioInput(audioState);

    const builder = await this.pipelineBuilderFactory(this.transcodeConfig)
      .setHardwareAccelerationMode(
        this.transcodeConfig.hardwareAccelerationMode,
      )
      .setVideoInputSource(offlineInput)
      .setAudioInputSource(audioInput)
      .build();

    const pipeline = builder.build(
      FfmpegState.create({
        version: await this.ffmpegInfo.getVersion(),
        duration,
        ptsOffset,
        threadCount: this.transcodeConfig.threadCount,
        outputFormat,
        softwareDeinterlaceFilter: this.ffmpegSettings.deinterlaceFilter,
        softwareScalingAlgorithm: this.ffmpegSettings.scalingAlgorithm,
        vaapiDevice: this.getVaapiDevice(),
        vaapiDriver: this.getVaapiDriver(),
        logLevel: this.ffmpegSettings.logLevel,
      }),
      new FrameState({
        isAnamorphic: false,
        scaledSize: FrameSize.fromResolution(this.transcodeConfig.resolution),
        paddedSize: FrameSize.fromResolution(this.transcodeConfig.resolution),
        videoBitrate: playbackParams.videoBitrate,
        videoBufferSize: playbackParams.videoBufferSize,
        pixelFormat: new PixelFormatYuv420P(),
        frameRate: playbackParams.frameRate,
        videoTrackTimescale: playbackParams.videoTrackTimeScale,
        realtime,
        videoFormat: playbackParams.videoFormat,
        videoPreset: playbackParams.videoPreset ?? null,
        videoProfile: null, // TODO:
        deinterlace: false,
        infiniteLoop: true,
      }),
      DefaultPipelineOptions,
    );

    return this.wrapInSession(
      pipeline,
      `channel-${this.channel.number}-transcode`,
      duration,
    );
  }

  private wrapInSession(
    pipeline: Pipeline,
    label: string,
    duration: Duration,
  ): FfmpegTranscodeSession {
    const endTime =
      duration.asMilliseconds() < 0 ? dayjs(-1) : dayjs().add(duration);
    return new FfmpegTranscodeSession(
      new FfmpegProcess(
        this.ffmpegSettings,
        label,
        pipeline.getCommandArgs(),
        this.settingsDB.systemSettings().logging.logsDirectory,
        pipeline.getCommandEnvironment(),
      ),
      duration,
      endTime,
    );
  }

  private createAudioState(
    playbackParams: FfmpegPlaybackParams,
    audioDuration: number | null,
    levels: AudioLevels = {
      volumePercent: this.transcodeConfig.audioVolumePercent,
      loudnormConfig: null,
    },
  ): AudioState {
    return AudioState.create({
      audioEncoder: playbackParams.audioFormat,
      audioChannels: playbackParams.audioChannels,
      audioBitrate: playbackParams.audioBitrate,
      audioBufferSize: playbackParams.audioBufferSize,
      audioSampleRate: playbackParams.audioSampleRate,
      audioVolume: levels.volumePercent,
      audioDuration,
      loudnormConfig: levels.loudnormConfig,
    });
  }

  /**
   * Loops the channel's fallback soundtrack under the offline picture.
   * Returns nothing when no soundtrack is set or no audio stream can be
   * probed from it, so the caller falls back to placeholder audio.
   */
  private async createOfflineSoundtrackInput(
    audioState: AudioState,
  ): Promise<Maybe<AudioInputSource>> {
    const soundtrack = await this.channelAssetResolver.resolveSoundtrackAsset(
      this.channel.offline?.soundtrack,
    );
    if (!isNonEmptyString(soundtrack)) {
      return;
    }

    const probeResult = await Result.attemptAsync(() =>
      this.ffmpegInfo.probeFile(soundtrack, SoundtrackProbeTimeoutMs),
    );
    if (probeResult.isFailure()) {
      this.logger.warn(
        probeResult.error,
        'Unable to probe fallback soundtrack %s for channel %s',
        soundtrack,
        this.channel.uuid,
      );
      return;
    }

    const audioStream = find(
      probeResult.get()?.streams,
      (stream): stream is FfprobeAudioStream => stream.codec_type === 'audio',
    );
    if (!audioStream) {
      this.logger.warn(
        'Fallback soundtrack %s for channel %s has no audio stream',
        soundtrack,
        this.channel.uuid,
      );
      return;
    }

    // The session's infinite loop flag makes the pipeline loop this input.
    const location = loopableInputLocation(soundtrack);
    const source = isHttpUrl(soundtrack)
      ? new HttpStreamSource(location)
      : new FileStreamSource(location);
    return AudioInputSource.withStream(
      source,
      AudioStream.create({
        index: audioStream.index,
        codec: audioStream.codec_name,
        channels: audioStream.channels ?? -1,
      }),
      audioState,
    );
  }

  private createPlaceholderAudioInput(
    audioState: AudioState,
  ): AudioInputSource {
    switch (this.transcodeConfig.errorScreenAudio) {
      case 'silent':
        return new NullAudioInputSource(audioState);
      case 'sine':
        return AudioInputFilterSource.sine(audioState);
      case 'whitenoise':
        return AudioInputFilterSource.noise(audioState);
    }
  }

  private buildVideoInput(
    streamSource: PipelineStreamSource,
    streamDetails: StreamDetails,
  ): { videoStream: VideoStream; videoInputSource: VideoInputSource } {
    if (streamDetails.videoDetails) {
      const [videoStreamDetails] = streamDetails.videoDetails;

      const streamIndex = isUndefined(videoStreamDetails.streamIndex)
        ? 0
        : videoStreamDetails.streamIndex;

      let pixelFormat: Maybe<PixelFormat>;
      if (videoStreamDetails.pixelFormat) {
        pixelFormat = KnownPixelFormats.forPixelFormat(
          videoStreamDetails.pixelFormat,
        );
      }

      if (isUndefined(pixelFormat)) {
        switch (videoStreamDetails.bitDepth) {
          case 8: {
            pixelFormat = new PixelFormatYuv420P();
            break;
          }
          case 10: {
            pixelFormat = new PixelFormatYuv420P10Le();
            break;
          }
          default:
            pixelFormat = PixelFormatUnknown(videoStreamDetails.bitDepth);
        }
      }

      const videoStream = VideoStream.create({
        codec: videoStreamDetails.codec ?? 'unknown',
        profile: videoStreamDetails.profile,
        index: isNaN(streamIndex) ? 0 : streamIndex,
        inputKind: 'video',
        providedSampleAspectRatio: videoStreamDetails.sampleAspectRatio ?? null,
        displayAspectRatio: videoStreamDetails.displayAspectRatio,
        pixelFormat,
        frameSize: FrameSize.create({
          height: videoStreamDetails.height,
          width: videoStreamDetails.width,
        }),
        frameRate: videoStreamDetails.framerate?.toString(),
        colorFormat: new ColorFormat({
          colorRange: videoStreamDetails.colorRange ?? null,
          colorSpace: videoStreamDetails.colorSpace ?? null,
          colorTransfer: videoStreamDetails.colorTransfer ?? null,
          colorPrimaries: videoStreamDetails.colorPrimaries ?? null,
        }),
      });

      const videoInputSource = new VideoInputSource(streamSource, [
        videoStream,
      ]);

      this.logger.debug('Video stream input: %O', videoStream);

      return { videoStream, videoInputSource };
    } else if (
      streamDetails.placeholderImage &&
      (streamDetails.placeholderImage.type === 'file' ||
        streamDetails.placeholderImage.type === 'http')
    ) {
      const videoStream = StillImageStream.create({
        frameSize: FrameSize.create({ height: 0, width: 0 }),
        index: 0,
      });
      const videoInputSource = new VideoInputSource(
        streamDetails.placeholderImage,
        [videoStream],
      );
      videoInputSource.addOption(new InfiniteLoopInputOption());
      return { videoStream, videoInputSource };
    } else {
      throw new Error('Streams with no video are not currently supported.');
    }
  }

  private getVaapiDevice() {
    return isNonEmptyString(this.transcodeConfig.vaapiDevice)
      ? this.transcodeConfig.vaapiDevice
      : isLinux()
        ? '/dev/dri/renderD128'
        : null;
  }

  private getVaapiDriver() {
    return libvaDriverName(this.transcodeConfig.vaapiDriver);
  }
}
