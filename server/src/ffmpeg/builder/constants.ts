import type { DeepRequired } from 'ts-essentials';
import type { Nullable } from '../../types/util.ts';

export type HlsOptions = {
  hlsTime: number; // Duration of each clip in seconds,
  hlsListSize: number; // Number of clips to have in the list
  hlsDeleteThreshold: number;
  segmentBaseDirectory: string;
  streamBasePath: string;
  streamBaseUrl: string;
  segmentNameFormat: string;
  streamNameFormat: string;
  subtitleStreamNameFormat: string;
  deleteThreshold: Nullable<number>;
  appendSegments: boolean;
};

export const defaultHlsOptions: DeepRequired<HlsOptions> = {
  hlsTime: 2,
  hlsListSize: 3,
  hlsDeleteThreshold: 3,
  segmentBaseDirectory: 'streams', // Relative to cwd
  streamBasePath: 'stream_%v',
  segmentNameFormat: 'data%06d.ts',
  streamNameFormat: 'stream.m3u8',
  subtitleStreamNameFormat: 'subs.m3u8',
  streamBaseUrl: 'hls/',
  deleteThreshold: 3,
  appendSegments: false,
};

export type MpegDashOptions = {
  windowSize: number; // number of segments kept in the manifest
  segmentDuration: number; // segment duration in secodns
  segmentType: 'auto' | 'mp4' | 'webm';
  fragType: 'auto' | 'every_frame' | 'duration' | 'pframes';
};

export const VideoFormats = {
  Hevc: 'hevc',
  H264: 'h264',
  Dvhe: 'dvhe',
  Dvh1: 'dvh1',
  Mpeg1Video: 'mpeg1video',
  Mpeg2Video: 'mpeg2video',
  MsMpeg4V2: 'msmpeg4v2',
  MsMpeg4V3: 'msmpeg4v3',
  Vc1: 'vc1',
  Mpeg4: 'mpeg4',
  Vp9: 'vp9',
  Av1: 'av1',
  MpegTs: 'mpegts',
  Copy: 'copy',
  Raw: 'raw',
  Undetermined: '',
} as const;

export type VideoFormat = (typeof VideoFormats)[keyof typeof VideoFormats];

export const VideoPresets = {
  VeryFast: 'veryfast',
};

export type VideoPreset = (typeof VideoPresets)[keyof typeof VideoPresets];

export const AudioFormats = {
  Aac: 'aac',
  Ac3: 'ac3',
  Copy: 'copy',
  PCMS16LE: 'pcm_s16le',
  Flac: 'flac',
  Dca: 'dca',
  TrueHd: 'truehd',
  Opus: 'libopus',
  Eac3: 'eac3',
} as const;

export type StdoutOutputLocation = {
  type: 'stdout';
};

export const StdoutOutputLocation: StdoutOutputLocation = Object.freeze({
  type: 'stdout',
});

export type FileOutputLocation = {
  type: 'file';
  path: string;
  overwrite: boolean;
};

export function FileOutputLocation(
  path: string,
  overwrite: boolean = false,
): FileOutputLocation {
  return {
    type: 'file',
    path,
    overwrite,
  };
}

export const OutputLocations = {
  Stdout: 'stdout',
  File: 'file',
} satisfies Record<Capitalize<OutputLocation['type']>, OutputLocation['type']>;

export type OutputLocation = FileOutputLocation | StdoutOutputLocation;

export const OutputFormatTypes = {
  None: 'none',
  Mkv: 'mkv',
  MpegTs: 'mpegts',
  Mp4: 'mp4',
  Hls: 'hls',
  HlsDirect: 'hls_direct',
  HlsDirectV2: 'hls_direct_v2',
  Nut: 'nut',
  Dash: 'dash',
} as const;

export const ColorRanges = {
  Tv: 'tv',
};

// https://trac.ffmpeg.org/wiki/colorspace#color_primaries
export const ColorSpaces = {
  Rgb: 'rgb',
  Bt709: 'bt709',
  Bt709bg: 'bt709bg',
  Smpte170m: 'smpte170m',
  Smpte240m: 'smpte240m',
  Bt2020nc: 'bt2020nc',
  Bt2020c: 'bt2020c',
  Smpte2085: 'smpte2085',
};

export const ColorPrimaries = {
  Bt709: 'bt709',
  Bt709m: 'bt709m',
  Bt709bg: 'bt709bg',
  Smpte170m: 'smpte170m',
  Smpte240m: 'smpte240m',
  Bt2020: 'bt2020',
};

export const ColorTransferFormats = {
  Bt709: 'bt709',
  Unknown: 'unknown',
  Gamma22: 'gamma22',
  Gamma28: 'gamma28',
  Smpte170m: 'smpte170m',
  Smpte240m: 'smpte240m',
  Smpte2084: 'smpte2084',
  AribStdB67: 'arib-std-b67',
} as const;

export type ColorTransferFormat =
  (typeof ColorTransferFormats)[keyof typeof ColorTransferFormats];

export type HlsOutputFormat = {
  type: typeof OutputFormatTypes.Hls;
  hlsOptions: HlsOptions;
};

export type HlsDirectOutputFormat = {
  type: typeof OutputFormatTypes.HlsDirectV2;
  hlsOptions: HlsOptions;
};

export type MpegDashOutputFormat = {
  type: 'dash';
  options?: Partial<MpegDashOptions>;
};

export type MpegTsOutputFormat = {
  type: typeof OutputFormatTypes.MpegTs;
};

export const MpegTsOutputFormat = Object.freeze({
  type: OutputFormatTypes.MpegTs,
} as const satisfies MpegTsOutputFormat);

export type MkvOutputFormat = {
  type: typeof OutputFormatTypes.Mkv;
};

export const MkvOutputFormat = Object.freeze({
  type: OutputFormatTypes.Mkv,
} as const satisfies MkvOutputFormat);

export type Mp4OutputFormat = {
  type: typeof OutputFormatTypes.Mp4;
};

export const Mp4OutputFormat = Object.freeze({
  type: OutputFormatTypes.Mp4,
} satisfies Mp4OutputFormat);

export type NutOutputFormat = {
  type: typeof OutputFormatTypes.Nut;
};

export const NutOutputFormat = Object.freeze({
  type: OutputFormatTypes.Nut,
} as const satisfies NutOutputFormat);

export function HlsOutputFormat(opts: HlsOptions): HlsOutputFormat {
  return {
    type: OutputFormatTypes.Hls,
    hlsOptions: opts,
  };
}

export function HlsDirectOutputFormat(opts: HlsOptions): HlsDirectOutputFormat {
  return {
    type: OutputFormatTypes.HlsDirectV2,
    hlsOptions: opts,
  };
}

export function MpegDashOutputFormat(
  opts?: Partial<MpegDashOptions>,
): MpegDashOutputFormat {
  return {
    type: 'dash',
    options: opts,
  };
}

export type OutputFormat =
  | HlsOutputFormat
  | HlsDirectOutputFormat
  | NutOutputFormat
  | MkvOutputFormat
  | MpegDashOutputFormat
  | Mp4OutputFormat
  | MpegTsOutputFormat;

export const OneWeekMillis = 7 * 24 * 60 * 60 * 1000;

/**
 * `-dts_delta_threshold` (seconds) for the HLS wrapper remux. ffmpeg's default
 * for HLS/MPEG-TS input is 10: a larger forward timestamp jump is treated as
 * broken and closed up. Tunarr's HLS timeline is continuous, so a jump there is
 * a real gap in one stream and must be kept; see BasePipelineBuilder#hlsWrap.
 */
export const HlsWrapperDtsDeltaThresholdSeconds = 1000;
