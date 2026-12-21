import type { ChannelStreamMode, FfmpegSettings } from '@tunarr/types';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import type {
  AudioFormat,
  ChannelConfig,
  HardwareAccel,
  SubtitleMode,
  VaapiDriver,
  VideoFilterOptionsConfig,
  VideoFormat,
} from './generated/channelConfig.ts';
import {
  AudioFormatSchema,
  ChannelConfigSchema,
  HardwareAccelSchema,
  VaapiDriverSchema,
  VideoFormatSchema,
} from './generated/channelConfig.ts';
import { isNonEmptyString } from '../../util/index.ts';
import { DynamicRetryBudgetMs } from './EtvNextDynamicPlayout.ts';

/**
 * The ffmpeg settings this mapper reads, as a readonly view.
 *
 * Narrowed rather than taking the whole settings object so the dependency is
 * visible, and readonly because `settingsDB.ffmpegSettings()` hands back a
 * frozen view.
 */
export type MappedFfmpegSettings = Readonly<
  Pick<
    FfmpegSettings,
    | 'ffmpegExecutablePath'
    | 'ffprobeExecutablePath'
    | 'scalingAlgorithm'
    | 'deinterlaceFilter'
    | 'enableFileLogging'
    | 'transcodeDirectory'
  >
>;

/**
 * A transcode config setting that `etv_next` cannot express. Channels are
 * refused at assign time rather than silently substituted, so the message names
 * the field the user has to change.
 */
export type UnsupportedSetting = {
  field: string;
  value: string;
  reason: string;
};

/** A setting that maps to nothing upstream and is dropped rather than refused. */
export type IgnoredSetting = {
  field: string;
  reason: string;
};

export type ChannelConfigMapping = {
  config: ChannelConfig;
  ignored: IgnoredSetting[];
};

export class UnsupportedTranscodeConfigError extends Error {
  constructor(readonly settings: UnsupportedSetting[]) {
    super(
      `This transcode config cannot be used with the ErsatzTV next backend: ${settings
        .map((s) => `${s.field} (${s.value}) ${s.reason}`)
        .join('; ')}`,
    );
    this.name = 'UnsupportedTranscodeConfigError';
  }
}

// Derived from the generated schema rather than written out, so regenerating
// after upstream adds a format widens the validation automatically.
const supportedVideoFormats = new Set<string>(VideoFormatSchema.options);
const supportedAudioFormats = new Set<string>(AudioFormatSchema.options);
const supportedAccelModes = new Set<string>(HardwareAccelSchema.options);
const supportedVaapiDrivers = new Set<string>(VaapiDriverSchema.options);

const isSupportedVideoFormat = (value: string): value is VideoFormat =>
  supportedVideoFormats.has(value);

const isSupportedAudioFormat = (value: string): value is AudioFormat =>
  supportedAudioFormats.has(value);

const isSupportedAccel = (value: string): value is HardwareAccel =>
  supportedAccelModes.has(value);

const isSupportedVaapiDriver = (value: string): value is VaapiDriver =>
  supportedVaapiDrivers.has(value);

/**
 * Tunarr's deinterlace filter is one string naming both the filter and its
 * mode; `next` splits it into a per-filter options object. `none` falls back to
 * `yadif=1`, as it does in Tunarr's own pipeline.
 */
const deinterlaceFilters: Record<
  FfmpegSettings['deinterlaceFilter'],
  VideoFilterOptionsConfig
> = {
  none: { yadif: { mode: '1' } },
  'bwdif=0': { bwdif: { mode: '0' } },
  'bwdif=1': { bwdif: { mode: '1' } },
  w3fdif: { w3fdif: {} },
  'yadif=0': { yadif: { mode: '0' } },
  'yadif=1': { yadif: { mode: '1' } },
};

/** The codec choices, once checked, in the types the generated schema wants. */
type SupportedCodecs = {
  videoFormat: VideoFormat;
  audioFormat: AudioFormat;
  accel: HardwareAccel | undefined;
};

type SupportCheck =
  | { supported: true; codecs: SupportedCodecs }
  | { supported: false; unsupported: UnsupportedSetting[] };

/** Validates and narrows in one pass, so the mapper never has to assert a cast. */
function checkSupport(transcodeConfig: TranscodeConfigOrm): SupportCheck {
  const unsupported: UnsupportedSetting[] = [];
  const { videoFormat, audioFormat, hardwareAccelerationMode } =
    transcodeConfig;

  if (!isSupportedVideoFormat(videoFormat)) {
    unsupported.push({
      field: 'videoFormat',
      value: videoFormat,
      reason: `is not an output format the backend can encode (it supports ${VideoFormatSchema.options.join(', ')})`,
    });
  }

  if (!isSupportedAudioFormat(audioFormat)) {
    unsupported.push({
      field: 'audioFormat',
      value: audioFormat,
      reason: `is not an output format the backend can encode (it supports ${AudioFormatSchema.options.join(', ')})`,
    });
  }

  // `none` is expressed by omitting `accel`, not by a value.
  const usesAccel = hardwareAccelerationMode !== 'none';
  if (usesAccel && !supportedAccelModes.has(hardwareAccelerationMode)) {
    unsupported.push({
      field: 'hardwareAccelerationMode',
      value: hardwareAccelerationMode,
      reason: `has no counterpart in the backend (it supports ${HardwareAccelSchema.options.join(', ')})`,
    });
  }

  if (
    unsupported.length > 0 ||
    !isSupportedVideoFormat(videoFormat) ||
    !isSupportedAudioFormat(audioFormat)
  ) {
    return { supported: false, unsupported };
  }

  return {
    supported: true,
    codecs: {
      videoFormat,
      audioFormat,
      accel:
        usesAccel && isSupportedAccel(hardwareAccelerationMode)
          ? hardwareAccelerationMode
          : undefined,
    },
  };
}

/**
 * The VAAPI device and driver a config selects. Unset, the backend uses
 * /dev/dri/renderD128 and lets libva pick the driver, which is what Tunarr's
 * null device and `system` driver mean.
 */
function vaapiSelection(
  accel: HardwareAccel | undefined,
  transcodeConfig: TranscodeConfigOrm,
): { device?: string; driver?: VaapiDriver } {
  if (accel !== 'vaapi') {
    return {};
  }

  return {
    device: isNonEmptyString(transcodeConfig.vaapiDevice)
      ? transcodeConfig.vaapiDevice
      : undefined,
    driver: isSupportedVaapiDriver(transcodeConfig.vaapiDriver)
      ? transcodeConfig.vaapiDriver
      : undefined,
  };
}

function amfDeviceSelection(
  accel: HardwareAccel | undefined,
  transcodeConfig: TranscodeConfigOrm,
): number | undefined {
  if (
    accel !== 'amf' ||
    transcodeConfig.amfDevice === null ||
    transcodeConfig.amfDevice === undefined
  ) {
    return;
  }
  return transcodeConfig.amfDevice;
}

/** The hardware a config asks the backend to encode with. */
export type HardwareSelection = {
  accel: HardwareAccel;
  videoFormat: VideoFormat;
  bitDepth: number;
  bitrateKbps: number;
  bufferKbps: number;
  vaapiDevice?: string;
  vaapiDriver?: VaapiDriver;
  amfDevice?: number;
};

/**
 * The accel, device and driver a config selects, in the backend's terms.
 * Undefined when the config encodes in software or cannot run on the backend.
 */
export function findHardwareSelection(
  transcodeConfig: TranscodeConfigOrm,
): HardwareSelection | undefined {
  const check = checkSupport(transcodeConfig);
  if (!check.supported || !check.codecs.accel) {
    return;
  }

  const { accel, videoFormat } = check.codecs;
  const vaapi = vaapiSelection(accel, transcodeConfig);
  const amfDevice = amfDeviceSelection(accel, transcodeConfig);
  return {
    accel,
    videoFormat,

    // The backend always encodes mpeg2video at 8 bits, whatever the config asks.
    bitDepth:
      videoFormat === 'mpeg2video' ? 8 : (transcodeConfig.videoBitDepth ?? 8),

    bitrateKbps: transcodeConfig.videoBitRate,
    bufferKbps: transcodeConfig.videoBufferSize,
    vaapiDevice: vaapi.device,
    vaapiDriver: vaapi.driver,
    ...(amfDevice !== undefined ? { amfDevice } : {}),
  };
}

/** Reports why a transcode config cannot back an `etv_next` channel. Empty means it can. */
export function findUnsupportedSettings(
  transcodeConfig: TranscodeConfigOrm,
): UnsupportedSetting[] {
  const check = checkSupport(transcodeConfig);
  return check.supported ? [] : check.unsupported;
}

/**
 * Reports the settings a config carries that the backend has nowhere to put.
 *
 * These do not refuse the config. The channel still streams; it streams
 * without them, so a user who tuned a preset or a volume trim is told rather
 * than left to wonder why it stopped mattering.
 */
export function findIgnoredSettings(
  transcodeConfig: TranscodeConfigOrm,
  streamMode?: ChannelStreamMode,
): IgnoredSetting[] {
  const ignored: IgnoredSetting[] = [];
  const note = (field: string, reason: string) =>
    ignored.push({ field, reason });

  if (streamMode === 'hls_direct_v2' && transcodeConfig.audioLoudnormConfig) {
    note(
      'audioLoudnormConfig',
      'the backend does not normalize loudness when copying audio streams',
    );
  }

  if (transcodeConfig.threadCount !== 0) {
    note('threadCount', 'the backend does not expose a thread count');
  }
  if (isNonEmptyString(transcodeConfig.videoPreset)) {
    note('videoPreset', 'the backend has no encoder preset surface yet');
  }
  if (isNonEmptyString(transcodeConfig.videoProfile)) {
    note('videoProfile', 'the backend has no encoder profile surface yet');
  }
  if (transcodeConfig.audioVolumePercent !== 100) {
    note('audioVolumePercent', 'the backend has no volume filter');
  }
  if (transcodeConfig.fillerAudioVolumePercent !== null) {
    note('fillerAudioVolumePercent', 'the backend has no per-item volume');
  }
  if (transcodeConfig.fillerAudioLoudnormConfig) {
    note(
      'fillerAudioLoudnormConfig',
      'the backend normalizes loudness per channel, not per item',
    );
  }
  if (transcodeConfig.normalizeFrameRate === true) {
    note('normalizeFrameRate', 'the backend does not normalize frame rate');
  }

  // Only meaningful under an accel mode the backend understands; a driver
  // named beside software encoding was never going to be read.
  const usesAccel =
    transcodeConfig.hardwareAccelerationMode !== 'none' &&
    isSupportedAccel(transcodeConfig.hardwareAccelerationMode);

  if (usesAccel) {
    const stages = [
      ['disableHardwareDecoder', 'decoding'],
      ['disableHardwareEncoding', 'encoding'],
      ['disableHardwareFilters', 'filters'],
    ] as const;
    for (const [field, stage] of stages) {
      if (transcodeConfig[field]) {
        note(field, `the backend has no switch for hardware ${stage} alone`);
      }
    }
  }

  if (
    usesAccel &&
    !isSupportedVaapiDriver(transcodeConfig.vaapiDriver) &&
    transcodeConfig.vaapiDriver !== 'system'
  ) {
    note(
      'vaapiDriver',
      `${transcodeConfig.vaapiDriver} has no counterpart in the backend`,
    );
  }

  return ignored;
}

/**
 * The channel config version the vendored schemas describe. The worker rejects
 * a config without it.
 */
export const ChannelConfigVersion =
  'https://ersatztv.org/channel/version/0.1.8';

/** How long the worker's fallback item plays after a failed callback. */
export const FallbackDurationSeconds =
  Math.ceil(DynamicRetryBudgetMs / 1000) + 5;

/**
 * Builds the `channel.json` a worker is spawned with.
 *
 * Tunarr has no per-channel config deltas — `channel.transcodeConfigId` points
 * at a shared named row — so one document is composed per spawn from that row
 * plus the global ffmpeg settings. There are no overlay files.
 *
 * Deinterlacing reads from both: whether to do it is per-config
 * (`deinterlaceVideo`), which filter to use is global (`deinterlaceFilter`).
 *
 * @throws UnsupportedTranscodeConfigError when the config names a codec the
 * backend cannot produce. Callers validate at assign time so this never fires
 * mid-stream.
 */
export function toChannelConfig({
  transcodeConfig,
  ffmpegSettings,
  playoutFolder,
  reportsFolder,
  subtitleMode,
  streamMode,
}: {
  transcodeConfig: TranscodeConfigOrm;
  ffmpegSettings: MappedFfmpegSettings;
  playoutFolder: string;

  /**
   * `convert` turns text subtitles into the WebVTT rendition, `burn` draws
   * them into the frame. Image subtitles burn either way.
   */
  subtitleMode: SubtitleMode;

  /**
   * Channel stream mode. `hls_direct_v2` requests stream copy with the
   * transcode profile retained as fallback for uncopyable items.
   */
  streamMode?: ChannelStreamMode;

  /**
   * Where the worker writes its diagnostic dossiers. Unset only when the
   * folder could not be prepared, which costs the dossiers rather than the
   * stream.
   */
  reportsFolder?: string;
}): ChannelConfigMapping {
  const check = checkSupport(transcodeConfig);
  if (!check.supported) {
    throw new UnsupportedTranscodeConfigError(check.unsupported);
  }
  const { videoFormat, audioFormat, accel } = check.codecs;

  const copyMode = streamMode === 'hls_direct_v2';
  const ignored = findIgnoredSettings(transcodeConfig, streamMode);
  const usesAccel = !!accel;

  const vaapi = vaapiSelection(accel, transcodeConfig);
  const amfDevice = amfDeviceSelection(accel, transcodeConfig);

  const deinterlace = transcodeConfig.deinterlaceVideo === true;

  // Always sent, because the backend's own default (bicubic) is not Tunarr's.
  const filters = {
    ...(deinterlace
      ? deinterlaceFilters[ffmpegSettings.deinterlaceFilter]
      : {}),
    scale: { flags: ffmpegSettings.scalingAlgorithm },
  };

  const config: ChannelConfig = {
    version: ChannelConfigVersion,
    ffmpeg: {
      ffmpeg_path: ffmpegSettings.ffmpegExecutablePath,
      ffprobe_path: ffmpegSettings.ffprobeExecutablePath,
    },
    normalization: {
      video: {
        ...(copyMode ? { mode: 'copy' } : {}),
        format: videoFormat,
        width: transcodeConfig.resolution.widthPx,
        height: transcodeConfig.resolution.heightPx,
        bitrate_kbps: transcodeConfig.videoBitRate,
        buffer_kbps: transcodeConfig.videoBufferSize,
        deinterlace,

        // The schema rejects a null bit depth. Tunarr allows one, so fall back
        // to the backend's own default of 8.
        bit_depth: transcodeConfig.videoBitDepth ?? 8,

        ...(usesAccel ? { accel } : {}),
        ...(usesAccel && isNonEmptyString(vaapi.device)
          ? { vaapi_device: vaapi.device }
          : {}),
        ...(usesAccel && isNonEmptyString(vaapi.driver)
          ? { vaapi_driver: vaapi.driver }
          : {}),
        ...(usesAccel && amfDevice !== undefined
          ? { amf_device: amfDevice }
          : {}),
        filters,
      },
      audio: {
        ...(copyMode ? { mode: 'copy' } : {}),
        format: audioFormat,
        bitrate_kbps: transcodeConfig.audioBitRate,
        buffer_kbps: transcodeConfig.audioBufferSize,
        channels: transcodeConfig.audioChannels,

        // Tunarr stores kilohertz and emits `-ar 48k`; the backend passes this
        // field to ffmpeg as a raw hertz value.
        sample_rate_hz: transcodeConfig.audioSampleRate * 1000,
        // Upstream forbids `normalize_loudness: true` when `audio.mode === 'copy'`.
        ...(transcodeConfig.audioLoudnormConfig && !copyMode
          ? {
              normalize_loudness: true,
              loudness: {
                integrated_target: transcodeConfig.audioLoudnormConfig.i,
                range_target: transcodeConfig.audioLoudnormConfig.lra,
                true_peak: transcodeConfig.audioLoudnormConfig.tp,
              },
            }
          : {}),
      },
      subtitle: {
        mode: subtitleMode,
      },
    },
    playout: {
      folder: playoutFolder,
    },
    fallback: {
      // Tunarr emits its own error and offline items through the resolver, so
      // the backend's card is a last-resort net. Burning the reason into frame
      // is what makes an otherwise silent fallback diagnosable.
      show_error: transcodeConfig.errorScreen !== 'blank',

      // Must be at least the callback retry budget. A shorter fallback burns
      // more buffer per failed cycle than it adds back, and the player freezes.
      duration_seconds: FallbackDurationSeconds,
    },
  };

  // Always on, capped by retention. Left off, the first line of every bug
  // report is "turn this on and reproduce."
  if (isNonEmptyString(reportsFolder)) {
    config.ffmpeg.reports_folder = reportsFolder;
  }

  return { config: ChannelConfigSchema.parse(config), ignored };
}
