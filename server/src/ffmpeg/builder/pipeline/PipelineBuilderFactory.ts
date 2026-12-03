import type {
  ISettingsDB,
  ReadableFfmpegSettings,
} from '@/db/interfaces/ISettingsDB.js';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import { HardwareAccelerationMode } from '@/db/schema/TranscodeConfig.js';
import { HardwareCapabilitiesFactory } from '@/ffmpeg/builder/capabilities/HardwareCapabilitiesFactory.js';
import type { AudioInputSource } from '@/ffmpeg/builder/input/AudioInputSource.js';
import type { ConcatInputSource } from '@/ffmpeg/builder/input/ConcatInputSource.js';
import type { VideoInputSource } from '@/ffmpeg/builder/input/VideoInputSource.js';
import type { WatermarkInputSource } from '@/ffmpeg/builder/input/WatermarkInputSource.js';
import { FfmpegInfo } from '@/ffmpeg/ffmpegInfo.js';
import type { Nullable } from '@/types/util.js';
import { ContainerModule } from 'inversify';
import { isUndefined } from 'lodash-es';
import { FeatureFlagService } from '../../../services/FeatureFlagService.ts';
import { KEYS } from '../../../types/inject.ts';
import { bindFactoryFunc } from '../../../util/inject.ts';
import { LoggerFactory } from '../../../util/logging/LoggerFactory.ts';
import type { SubtitlesInputSource } from '../input/SubtitlesInputSource.ts';
import type { PipelineBuilder } from './PipelineBuilder.js';
import { QsvPipelineBuilder } from './hardware/QsvPipelineBuilder.ts';
import { VaapiPipelineBuilder } from './hardware/VaapiPipelineBuilder.ts';
import { VideoToolboxPipelineBuilder } from './hardware/VideoToolboxPipelineBuilder.ts';
import { NvidiaPipelineBuilder } from './nvidia/NvidiaPipelineBuilder.ts';
import { SoftwarePipelineBuilder } from './software/SoftwarePipelineBuilder.ts';

export type PipelineBuilderFactory = (
  transcodeConfig: TranscodeConfigOrm,
) => PipelineBuilderFactory$Builder;

export const FfmpegPipelineBuilderModule = new ContainerModule(({ bind }) => {
  bindFactoryFunc<PipelineBuilderFactory$Builder, [TranscodeConfigOrm]>(
    bind,
    KEYS.PipelineBuilderFactory,
    (ctx) => {
      const settingsDB = ctx.get<ISettingsDB>(KEYS.SettingsDB);
      const ffmpegInfo = ctx.get(FfmpegInfo);
      const featureFlagService = ctx.get(FeatureFlagService);
      return (config) =>
        new PipelineBuilderFactory$Builder(
          settingsDB.ffmpegSettings(),
          ffmpegInfo,
          config,
          featureFlagService,
        );
    },
  );
});

export class PipelineBuilderFactory$Builder {
  private logger = LoggerFactory.child({
    className: PipelineBuilderFactory$Builder.name,
  });
  private videoInputSource: Nullable<VideoInputSource> = null;
  private audioInputSource: Nullable<AudioInputSource> = null;
  private concatInputSource: Nullable<ConcatInputSource> = null;
  private watermarkInputSource: Nullable<WatermarkInputSource> = null;
  private subtiitleInputSource: Nullable<SubtitlesInputSource> = null;
  private hardwareAccelerationMode: HardwareAccelerationMode =
    HardwareAccelerationMode.None;

  constructor(
    private ffmpegSettings: ReadableFfmpegSettings,
    private ffmpegInfo: FfmpegInfo,
    private transcodeConfig: TranscodeConfigOrm,
    private featureFlagService: FeatureFlagService,
  ) {}

  setVideoInputSource(
    videoInputSource: Nullable<VideoInputSource>,
  ): PipelineBuilderFactory$Builder {
    this.videoInputSource = videoInputSource;
    return this;
  }

  setAudioInputSource(
    audioInputSource: Nullable<AudioInputSource>,
  ): PipelineBuilderFactory$Builder {
    this.audioInputSource = audioInputSource;
    return this;
  }

  setConcatInputSource(concatInputSource: ConcatInputSource): this {
    this.concatInputSource = concatInputSource;
    return this;
  }

  setWatermarkInputSource(
    watermarkInputSource: Nullable<WatermarkInputSource>,
  ): PipelineBuilderFactory$Builder {
    this.watermarkInputSource = watermarkInputSource;
    return this;
  }

  setSubtitleInputSource(
    subtitleInputSource: Nullable<SubtitlesInputSource>,
  ): PipelineBuilderFactory$Builder {
    this.subtiitleInputSource = subtitleInputSource;
    return this;
  }

  setHardwareAccelerationMode(
    hardwareAccelerationMode: HardwareAccelerationMode,
  ): PipelineBuilderFactory$Builder {
    this.hardwareAccelerationMode = hardwareAccelerationMode;
    return this;
  }

  async build(): Promise<PipelineBuilder> {
    if (isUndefined(this.videoInputSource)) {
      throw new Error();
    }

    const [hardwareCapabilities, binaryCapabilities] = await Promise.all([
      new HardwareCapabilitiesFactory(
        this.ffmpegSettings,
        this.transcodeConfig,
      ).getCapabilities(),
      this.ffmpegInfo.getCapabilities(),
    ]);

    switch (this.hardwareAccelerationMode) {
      case HardwareAccelerationMode.Cuda:
        return new NvidiaPipelineBuilder(
          hardwareCapabilities,
          binaryCapabilities,
          this.videoInputSource,
          this.audioInputSource,
          this.concatInputSource,
          this.watermarkInputSource,
          this.subtiitleInputSource,
        ).setFeatureFlagService(this.featureFlagService);
      case HardwareAccelerationMode.Qsv:
        return new QsvPipelineBuilder(
          hardwareCapabilities,
          binaryCapabilities,
          this.videoInputSource,
          this.audioInputSource,
          this.concatInputSource,
          this.watermarkInputSource,
          this.subtiitleInputSource,
        ).setFeatureFlagService(this.featureFlagService);
      case HardwareAccelerationMode.Vaapi:
        return new VaapiPipelineBuilder(
          hardwareCapabilities,
          binaryCapabilities,
          this.videoInputSource,
          this.audioInputSource,
          this.watermarkInputSource,
          this.subtiitleInputSource,
          this.concatInputSource,
        ).setFeatureFlagService(this.featureFlagService);
      case HardwareAccelerationMode.Videotoolbox:
        return new VideoToolboxPipelineBuilder(
          hardwareCapabilities,
          binaryCapabilities,
          this.videoInputSource,
          this.audioInputSource,
          this.concatInputSource,
          this.watermarkInputSource,
          this.subtiitleInputSource,
        ).setFeatureFlagService(this.featureFlagService);
      case HardwareAccelerationMode.Amf:
      case HardwareAccelerationMode.Rkmpp:
      case HardwareAccelerationMode.Vulkan:
        this.logger.warn(
          'Hardware acceleration mode "%s" is only supported by the ErsatzTV next backend; falling back to software transcoding.',
          this.hardwareAccelerationMode,
        );
        return new SoftwarePipelineBuilder(
          this.videoInputSource,
          this.audioInputSource,
          this.watermarkInputSource,
          this.subtiitleInputSource,
          this.concatInputSource,
          binaryCapabilities,
        ).setFeatureFlagService(this.featureFlagService);
      case HardwareAccelerationMode.None:
        return new SoftwarePipelineBuilder(
          this.videoInputSource,
          this.audioInputSource,
          this.watermarkInputSource,
          this.subtiitleInputSource,
          this.concatInputSource,
          binaryCapabilities,
        ).setFeatureFlagService(this.featureFlagService);
    }
  }
}
