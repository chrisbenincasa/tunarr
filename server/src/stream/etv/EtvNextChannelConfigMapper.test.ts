import type { ChannelStreamMode, FfmpegSettings } from '@tunarr/types';
import { FfmpegSettingsSchema } from '@tunarr/types/schemas';
import { describe, expect, test } from 'vitest';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import {
  ChannelConfigVersion,
  FallbackDurationSeconds,
  UnsupportedTranscodeConfigError,
  findHardwareSelection,
  findUnsupportedSettings,
  toChannelConfig,
} from './EtvNextChannelConfigMapper.ts';
import { DynamicRetryBudgetMs } from './EtvNextDynamicPlayout.ts';
import { ChannelConfigSchema } from './generated/channelConfig.ts';

const transcodeConfig = (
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
  fillerAudioVolumePercent: null,
  fillerAudioLoudnormConfig: null,
  normalizeFrameRate: false,
  deinterlaceVideo: true,
  disableChannelOverlay: false,
  errorScreen: 'pic',
  errorScreenAudio: 'silent',
  isDefault: false,
  disableHardwareDecoder: false,
  disableHardwareEncoding: false,
  disableHardwareFilters: false,
  ...overrides,
});

const ffmpegSettings = (
  overrides: Partial<FfmpegSettings> = {},
): FfmpegSettings =>
  FfmpegSettingsSchema.parse({
    ffmpegExecutablePath: '/usr/bin/ffmpeg',
    ffprobeExecutablePath: '/usr/bin/ffprobe',
    deinterlaceFilter: 'yadif=1',
    scalingAlgorithm: 'fast_bilinear',
    transcodeDirectory: '/var/lib/tunarr/transcode',
    ...overrides,
  });

const map = (
  tc: Partial<TranscodeConfigOrm> = {},
  fs: Partial<FfmpegSettings> = {},
  reportsFolder?: string,
  streamMode?: ChannelStreamMode,
) =>
  toChannelConfig({
    transcodeConfig: transcodeConfig(tc),
    ffmpegSettings: ffmpegSettings(fs),
    playoutFolder: '/var/lib/tunarr/transcode/etv_abc/playout',
    subtitleMode: 'burn',
    reportsFolder,
    streamMode,
  });

describe('toChannelConfig', () => {
  test('produces a document the generated schema accepts', () => {
    const { config } = map();

    expect(ChannelConfigSchema.safeParse(config).error?.issues).toBeUndefined();
    expect(config.normalization.video).toMatchObject({
      format: 'h264',
      width: 1920,
      height: 1080,
      bitrate_kbps: 10000,
      buffer_kbps: 20000,
      bit_depth: 8,
      deinterlace: true,
    });
    expect(config.normalization.audio).toMatchObject({
      format: 'aac',
      bitrate_kbps: 192,
      buffer_kbps: 384,
      channels: 2,
      sample_rate_hz: 48000,
    });
    expect(config.playout.folder).toBe(
      '/var/lib/tunarr/transcode/etv_abc/playout',
    );
  });

  test('stamps the channel config version the worker requires', () => {
    expect(map().config.version).toBe(ChannelConfigVersion);
  });

  test('omits accel entirely when hardware acceleration is off', () => {
    const { config } = map({ hardwareAccelerationMode: 'none' });

    expect(config.normalization.video.accel).toBeUndefined();
    expect('accel' in config.normalization.video).toBe(false);
  });

  test('carries vaapi device and driver only when accelerating', () => {
    const { config } = map({
      hardwareAccelerationMode: 'vaapi',
      vaapiDriver: 'ihd',
      vaapiDevice: '/dev/dri/renderD128',
    });

    expect(config.normalization.video).toMatchObject({
      accel: 'vaapi',
      vaapi_driver: 'ihd',
      vaapi_device: '/dev/dri/renderD128',
    });
  });

  // Unset, the backend uses /dev/dri/renderD128 and lets libva pick the driver.
  test('leaves the device and a `system` driver for the backend to default', () => {
    const { config, ignored } = map({
      hardwareAccelerationMode: 'vaapi',
      vaapiDriver: 'system',
      vaapiDevice: null,
    });

    expect(config.normalization.video.accel).toBe('vaapi');
    expect(config.normalization.video.vaapi_device).toBeUndefined();
    expect(config.normalization.video.vaapi_driver).toBeUndefined();
    expect(ignored).toEqual([]);
  });

  test('reports nouveau as dropped rather than substituting a different driver', () => {
    const { config, ignored } = map({
      hardwareAccelerationMode: 'vaapi',
      vaapiDriver: 'nouveau',
    });

    expect(config.normalization.video.vaapi_driver).toBeUndefined();
    expect(ignored).toContainEqual({
      field: 'vaapiDriver',
      reason: 'nouveau has no counterpart in the backend',
    });
  });

  test.each([
    ['yadif=0', { yadif: { mode: '0' } }],
    ['yadif=1', { yadif: { mode: '1' } }],
    ['bwdif=0', { bwdif: { mode: '0' } }],
    ['bwdif=1', { bwdif: { mode: '1' } }],
    ['w3fdif', { w3fdif: {} }],
    ['none', { yadif: { mode: '1' } }],
  ])(
    'splits the global deinterlace filter %s into per-filter options',
    (filter, expected) => {
      const { config } = map(
        { deinterlaceVideo: true },
        {
          deinterlaceFilter: filter as FfmpegSettings['deinterlaceFilter'],
        },
      );

      expect(config.normalization.video.filters).toEqual({
        ...expected,
        scale: { flags: 'fast_bilinear' },
      });
    },
  );

  test('emits only the scale flags when deinterlacing is off', () => {
    const { config } = map(
      { deinterlaceVideo: false },
      { deinterlaceFilter: 'yadif=1' },
    );

    expect(config.normalization.video.deinterlace).toBe(false);
    expect(config.normalization.video.filters).toEqual({
      scale: { flags: 'fast_bilinear' },
    });
  });

  // The backend defaults to bicubic, so the flags go out even for Tunarr's
  // own default.
  test.each(['bicubic', 'fast_bilinear', 'lanczos', 'spline'] as const)(
    'passes the %s scaling algorithm to the backend',
    (scalingAlgorithm) => {
      const { config, ignored } = map({}, { scalingAlgorithm });

      expect(config.normalization.video.filters?.scale?.flags).toBe(
        scalingAlgorithm,
      );
      expect(ignored).toEqual([]);
      expect(ChannelConfigSchema.safeParse(config).success).toBe(true);
    },
  );

  test('maps the loudnorm triple onto the loudness block', () => {
    const { config } = map({
      audioLoudnormConfig: { i: -16, lra: 11, tp: -1.5 },
    });

    expect(config.normalization.audio).toMatchObject({
      normalize_loudness: true,
      loudness: { integrated_target: -16, range_target: 11, true_peak: -1.5 },
    });
  });

  test('leaves loudness out when the channel does not normalize', () => {
    const { config } = map({ audioLoudnormConfig: null });

    expect(config.normalization.audio.normalize_loudness).toBeUndefined();
    expect(config.normalization.audio.loudness).toBeUndefined();
  });

  // Dossiers are on by default, so this follows the folder the caller
  // prepared rather than the file-logging setting.
  test('writes dossiers wherever the caller asked, whatever file logging says', () => {
    expect(
      map({}, { enableFileLogging: true }).config.ffmpeg.reports_folder,
    ).toBeUndefined();
    expect(
      map({}, { enableFileLogging: false }, '/var/lib/tunarr/etv-diag').config
        .ffmpeg.reports_folder,
    ).toBe('/var/lib/tunarr/etv-diag');
  });

  test('carries the subtitle mode the caller chose', () => {
    expect(map().config.normalization.subtitle?.mode).toBe('burn');

    const { config } = toChannelConfig({
      transcodeConfig: transcodeConfig({}),
      ffmpegSettings: ffmpegSettings({}),
      playoutFolder: '/var/lib/tunarr/transcode/etv_abc/playout',
      subtitleMode: 'convert',
    });
    expect(config.normalization.subtitle?.mode).toBe('convert');
  });

  test('asks the backend to burn the failure reason into frame unless the screen is blank', () => {
    expect(map({ errorScreen: 'pic' }).config.fallback?.show_error).toBe(true);
    expect(map({ errorScreen: 'blank' }).config.fallback?.show_error).toBe(
      false,
    );
  });

  // A fallback shorter than the retry budget burns more buffer per failed
  // cycle than it adds back.
  test('plays the fallback for at least the callback retry budget', () => {
    const duration = map({}).config.fallback?.duration_seconds;

    expect(duration).toBe(FallbackDurationSeconds);
    expect((duration ?? 0) * 1000).toBeGreaterThanOrEqual(DynamicRetryBudgetMs);
  });

  test('names every setting that does not survive the crossing', () => {
    const { ignored } = map({
      threadCount: 4,
      videoPreset: 'veryfast',
      videoProfile: 'high',
      audioVolumePercent: 80,
      normalizeFrameRate: true,
    });

    expect(ignored.map((i) => i.field).sort()).toEqual([
      'audioVolumePercent',
      'normalizeFrameRate',
      'threadCount',
      'videoPreset',
      'videoProfile',
    ]);
  });

  test('names the filler audio levels it cannot apply per item', () => {
    const { ignored } = map({
      fillerAudioVolumePercent: 50,
      fillerAudioLoudnormConfig: { i: -30, lra: 7, tp: -2 },
    });

    expect(ignored.map((i) => i.field).sort()).toEqual([
      'fillerAudioLoudnormConfig',
      'fillerAudioVolumePercent',
    ]);
  });

  test('names the per-stage hardware switches it cannot honour', () => {
    const { ignored } = map({
      hardwareAccelerationMode: 'vaapi',
      disableHardwareDecoder: true,
      disableHardwareEncoding: true,
      disableHardwareFilters: true,
    });

    expect(ignored.map((i) => i.field)).toEqual(
      expect.arrayContaining([
        'disableHardwareDecoder',
        'disableHardwareEncoding',
        'disableHardwareFilters',
      ]),
    );
  });

  test('says nothing of the hardware switches under software encoding', () => {
    expect(
      map({ disableHardwareDecoder: true, disableHardwareEncoding: true })
        .ignored,
    ).toEqual([]);
  });

  test('reports nothing ignored for a config that maps cleanly', () => {
    expect(map().ignored).toEqual([]);
  });

  // The backend rejects a spawn on a missing bit_depth even though its schema
  // marks the field optional, so the mapper must always emit one.
  // Tunarr stores kHz and the backend wants Hz. Getting this wrong produces a
  // config that parses cleanly and then kills ffmpeg's aac encoder at runtime.
  test('converts the sample rate from kilohertz to hertz', () => {
    expect(
      map({ audioSampleRate: 48 }).config.normalization.audio.sample_rate_hz,
    ).toBe(48000);
    expect(
      map({ audioSampleRate: 44 }).config.normalization.audio.sample_rate_hz,
    ).toBe(44000);
  });

  test('always emits a bit depth, defaulting to 8 when Tunarr has none', () => {
    expect(
      map({ videoBitDepth: null }).config.normalization.video.bit_depth,
    ).toBe(8);
    expect(
      map({ videoBitDepth: 10 }).config.normalization.video.bit_depth,
    ).toBe(10);
  });

  test('sets video and audio mode to copy for hls_direct_v2 while retaining fallback transcode settings', () => {
    const { config, ignored } = map(
      {
        videoFormat: 'hevc',
        videoBitDepth: 10,
        resolution: { widthPx: 1280, heightPx: 720 },
        audioFormat: 'ac3',
        audioBitRate: 384,
      },
      {},
      undefined,
      'hls_direct_v2',
    );

    expect(ChannelConfigSchema.safeParse(config).error?.issues).toBeUndefined();
    expect(config.normalization.video).toMatchObject({
      mode: 'copy',
      format: 'hevc',
      width: 1280,
      height: 720,
      bit_depth: 10,
      bitrate_kbps: 10000,
      buffer_kbps: 20000,
    });
    expect(config.normalization.audio).toMatchObject({
      mode: 'copy',
      format: 'ac3',
      bitrate_kbps: 384,
      channels: 2,
      sample_rate_hz: 48000,
    });
    expect(config.normalization.video.copy_formats).toBeUndefined();
    expect(config.normalization.audio.copy_formats).toBeUndefined();
    expect(ignored).toEqual([]);
  });

  test('omits loudness normalization and reports audioLoudnormConfig as ignored for hls_direct_v2', () => {
    const { config, ignored } = map(
      { audioLoudnormConfig: { i: -16, lra: 11, tp: -1.5 } },
      {},
      undefined,
      'hls_direct_v2',
    );

    expect(ChannelConfigSchema.safeParse(config).error?.issues).toBeUndefined();
    expect(config.normalization.audio.mode).toBe('copy');
    expect(config.normalization.audio.normalize_loudness).toBeUndefined();
    expect(config.normalization.audio.loudness).toBeUndefined();
    expect(ignored).toContainEqual({
      field: 'audioLoudnormConfig',
      reason:
        'the backend does not normalize loudness when copying audio streams',
    });
  });

  test.each(['hls', 'mpegts', undefined] as const)(
    'preserves transcode defaults and loudnorm when streamMode is %s',
    (streamMode) => {
      const { config, ignored } = map(
        { audioLoudnormConfig: { i: -16, lra: 11, tp: -1.5 } },
        {},
        undefined,
        streamMode,
      );

      expect(config.normalization.video.mode).toBeUndefined();
      expect(config.normalization.audio.mode).toBeUndefined();
      expect(config.normalization.audio.normalize_loudness).toBe(true);
      expect(config.normalization.audio.loudness).toEqual({
        integrated_target: -16,
        range_target: 11,
        true_peak: -1.5,
      });
      expect(ignored).toEqual([]);
    },
  );
});

describe('unsupported transcode configs', () => {
  test.each(['h264', 'hevc', 'mpeg2video'] as const)(
    'accepts video format %s',
    (videoFormat) => {
      expect(findUnsupportedSettings(transcodeConfig({ videoFormat }))).toEqual(
        [],
      );
    },
  );

  // The backend encodes aac and ac3 only. The integration plan listed copy and
  // mp3; libopus and eac3 are equally unsupported and are caught here because
  // the rule is derived from the generated enum rather than written out.
  test.each(['copy', 'mp3', 'libopus', 'eac3'] as const)(
    'refuses audio format %s by name',
    (audioFormat) => {
      const settings = findUnsupportedSettings(
        transcodeConfig({ audioFormat }),
      );

      expect(settings).toHaveLength(1);
      expect(settings[0]?.field).toBe('audioFormat');
      expect(settings[0]?.reason).toContain('aac, ac3');
    },
  );

  test.each(['aac', 'ac3'] as const)(
    'accepts audio format %s',
    (audioFormat) => {
      expect(findUnsupportedSettings(transcodeConfig({ audioFormat }))).toEqual(
        [],
      );
    },
  );

  test.each([
    'amf',
    'cuda',
    'vaapi',
    'qsv',
    'rkmpp',
    'videotoolbox',
    'vulkan',
  ] as const)(
    'accepts hardware acceleration mode %s',
    (hardwareAccelerationMode) => {
      expect(
        findUnsupportedSettings(transcodeConfig({ hardwareAccelerationMode })),
      ).toEqual([]);
      expect(
        map({ hardwareAccelerationMode }).config.normalization.video.accel,
      ).toBe(hardwareAccelerationMode);
    },
  );

  test('passes amf_device when accel is amf and amfDevice is set (including 0)', () => {
    expect(
      map({ hardwareAccelerationMode: 'amf', amfDevice: 0 }).config
        .normalization.video.amf_device,
    ).toBe(0);
    expect(
      map({ hardwareAccelerationMode: 'amf', amfDevice: 1 }).config
        .normalization.video.amf_device,
    ).toBe(1);
    expect(
      map({ hardwareAccelerationMode: 'amf', amfDevice: null }).config
        .normalization.video.amf_device,
    ).toBeUndefined();
    expect(
      map({ hardwareAccelerationMode: 'cuda', amfDevice: 1 }).config
        .normalization.video.amf_device,
    ).toBeUndefined();
  });

  test('the error message names the field to change', () => {
    expect(() => map({ audioFormat: 'mp3' })).toThrow(
      UnsupportedTranscodeConfigError,
    );
    expect(() => map({ audioFormat: 'mp3' })).toThrow(/audioFormat \(mp3\)/);
  });
});

describe('findHardwareSelection', () => {
  test('is undefined for a config that encodes in software', () => {
    expect(findHardwareSelection(transcodeConfig())).toBeUndefined();
  });

  test('is undefined for a config the backend cannot run', () => {
    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'cuda',
          audioFormat: 'mp3',
        }),
      ),
    ).toBeUndefined();
  });

  test('carries the VAAPI device and driver the channel config would use', () => {
    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'vaapi',
          videoFormat: 'hevc',
          videoBitDepth: 10,
          vaapiDevice: '/dev/dri/renderD129',
          vaapiDriver: 'ihd',
        }),
      ),
    ).toEqual({
      accel: 'vaapi',
      videoFormat: 'hevc',
      bitDepth: 10,
      bitrateKbps: 10000,
      bufferKbps: 20000,
      vaapiDevice: '/dev/dri/renderD129',
      vaapiDriver: 'ihd',
    });
  });

  test('leaves the driver to libva for the system driver', () => {
    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'vaapi',
          vaapiDriver: 'system',
        }),
      ),
    ).toMatchObject({ vaapiDevice: undefined, vaapiDriver: undefined });
  });

  test('drops VAAPI settings under another accel and defaults the bit depth to 8', () => {
    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'cuda',
          vaapiDevice: '/dev/dri/renderD129',
          vaapiDriver: 'ihd',
          videoBitDepth: null,
        }),
      ),
    ).toEqual({
      accel: 'cuda',
      videoFormat: 'h264',
      bitDepth: 8,
      bitrateKbps: 10000,
      bufferKbps: 20000,
      vaapiDevice: undefined,
      vaapiDriver: undefined,
    });
  });

  // The backend refuses an mpeg2video config without a bitrate.
  test('carries the rate control the channel config would use', () => {
    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'vaapi',
          videoFormat: 'mpeg2video',
          videoBitRate: 6000,
          videoBufferSize: 12000,
        }),
      ),
    ).toMatchObject({ bitrateKbps: 6000, bufferKbps: 12000 });
  });

  test('uses 8 bits for mpeg2video, as the backend does', () => {
    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'vaapi',
          videoFormat: 'mpeg2video',
          videoBitDepth: 10,
        }),
      ),
    ).toMatchObject({ videoFormat: 'mpeg2video', bitDepth: 8 });
  });

  test('carries amfDevice only for amf accel', () => {
    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'amf',
          amfDevice: 0,
        }),
      ),
    ).toMatchObject({ accel: 'amf', amfDevice: 0 });

    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'amf',
          amfDevice: null,
        }),
      )?.amfDevice,
    ).toBeUndefined();

    expect(
      findHardwareSelection(
        transcodeConfig({
          hardwareAccelerationMode: 'vulkan',
          amfDevice: 1,
        }),
      )?.amfDevice,
    ).toBeUndefined();
  });
});
