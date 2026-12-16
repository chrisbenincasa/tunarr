import type { ReadableFfmpegSettings } from '@/db/interfaces/ISettingsDB.js';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import { HardwareAccelerationMode } from '@/db/schema/TranscodeConfig.js';
import { FfmpegCapabilities } from '@/ffmpeg/builder/capabilities/FfmpegCapabilities.js';
import type { FfmpegInfo } from '@/ffmpeg/ffmpegInfo.js';
import type { FeatureFlagService } from '@/services/FeatureFlagService.js';
import { FfmpegSettingsSchema } from '@tunarr/types/schemas';
import { describe, expect, test, vi } from 'vitest';
import { PipelineBuilderFactory$Builder } from './PipelineBuilderFactory.ts';
import { SoftwarePipelineBuilder } from './software/SoftwarePipelineBuilder.ts';

const baseConfig = (
  overrides: Partial<TranscodeConfigOrm> = {},
): TranscodeConfigOrm => ({
  uuid: 'tc-1',
  name: 'Default',
  threadCount: 0,
  hardwareAccelerationMode: 'none',
  vaapiDriver: 'system',
  vaapiDevice: null,
  amfDevice: null,
  resolution: { widthPx: 1920, heightPx: 1080 },
  videoFormat: 'h264',
  videoProfile: null,
  videoPreset: null,
  videoBitDepth: 8,
  videoBitRate: 10000,
  videoBufferSize: 20000,
  audioChannels: 2,
  audioFormat: 'aac',
  audioBitRate: 192,
  audioBufferSize: 384,
  audioSampleRate: 48,
  audioVolumePercent: 100,
  audioLoudnormConfig: null,
  normalizeFrameRate: false,
  deinterlaceVideo: true,
  disableChannelOverlay: false,
  errorScreen: 'pic',
  errorScreenAudio: 'silent',
  isDefault: false,
  disableHardwareDecoder: false,
  disableHardwareEncoding: false,
  disableHardwareFilters: false,
  fillerAudioVolumePercent: null,
  fillerAudioLoudnormConfig: null,
  ...overrides,
});

describe('PipelineBuilderFactory$Builder', () => {
  test.each([
    HardwareAccelerationMode.Amf,
    HardwareAccelerationMode.Rkmpp,
    HardwareAccelerationMode.Vulkan,
  ])(
    'falls back to SoftwarePipelineBuilder for ErsatzTV next-only accel %s',
    async (mode) => {
      const ffmpegSettings = FfmpegSettingsSchema.parse(
        {},
      ) as ReadableFfmpegSettings;
      const ffmpegInfo = {
        getCapabilities: vi
          .fn()
          .mockResolvedValue(
            new FfmpegCapabilities(new Set(), new Map(), new Set()),
          ),
      } as unknown as FfmpegInfo;
      const featureFlagService = {
        getFlag: vi.fn().mockReturnValue(false),
      } as unknown as FeatureFlagService;

      const builder = await new PipelineBuilderFactory$Builder(
        ffmpegSettings,
        ffmpegInfo,
        baseConfig({ hardwareAccelerationMode: mode }),
        featureFlagService,
      )
        .setHardwareAccelerationMode(mode)
        .build();

      expect(builder).toBeInstanceOf(SoftwarePipelineBuilder);
    },
  );
});
