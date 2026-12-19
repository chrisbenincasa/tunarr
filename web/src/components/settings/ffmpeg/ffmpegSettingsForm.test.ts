import type { FfmpegSettings } from '@tunarr/types';
import { defaultFfmpegSettings } from '@tunarr/types';
import { describe, expect, test } from 'vitest';
import {
  type FfmpegSettingsFormValues,
  defaultFfmpegFormValues,
  differsFromFfmpegDefaults,
  toFfmpegFormValues,
  toFfmpegSettings,
  validateFfmpegSettings,
} from './ffmpegSettingsForm.ts';

const customized: FfmpegSettings = {
  ...defaultFfmpegSettings,
  configVersion: 1,
  ffmpegExecutablePath: '/opt/ffmpeg',
  scalingAlgorithm: 'lanczos',
  deinterlaceFilter: 'yadif=1',
  languagePreferences: {
    preferences: [{ iso6391: 'fr', iso6392: 'fre', displayName: 'French' }],
  },
};

const withValues = (
  patch: (values: FfmpegSettingsFormValues) => void,
): FfmpegSettingsFormValues => {
  const values = structuredClone(defaultFfmpegFormValues);
  patch(values);
  return values;
};

describe('toFfmpegFormValues', () => {
  test.each([
    [{ enableLogging: false, enableFileLogging: false }, 'disable'],
    [{ enableLogging: true, enableFileLogging: false }, 'console'],
    [{ enableLogging: false, enableFileLogging: true }, 'file'],
    [{ enableLogging: true, enableFileLogging: true }, 'file'],
  ] as const)('maps %j to log method %s', (flags, logMethod) => {
    expect(
      toFfmpegFormValues({ ...defaultFfmpegSettings, ...flags }).logging
        .logMethod,
    ).toBe(logMethod);
  });

  test('fills an unset transcode directory with an empty string', () => {
    const { transcodeDirectory: _, ...rest } = defaultFfmpegSettings;
    expect(toFfmpegFormValues(rest).general.transcodeDirectory).toBe('');
  });
});

describe('toFfmpegSettings', () => {
  test('keeps settings the form does not edit', () => {
    const saved = toFfmpegSettings(toFfmpegFormValues(customized), customized);

    expect(saved.scalingAlgorithm).toBe('lanczos');
    expect(saved.deinterlaceFilter).toBe('yadif=1');
    expect(saved.languagePreferences).toEqual(customized.languagePreferences);
  });

  test('round-trips the form fields and bumps the config version', () => {
    const values = withValues((v) => {
      v.general.transcodeDirectory = '/tmp/tunarr';
      v.general.hlsDirectOutputFormat = 'mkv';
      v.logging.logMethod = 'console';
      v.logging.logLevel = 'debug';
      v.logging.fileLogRetentionCount = 7;
      v.subtitles.enableSubtitleExtraction = true;
    });

    const saved = toFfmpegSettings(values, customized);

    expect(saved).toMatchObject({
      configVersion: defaultFfmpegSettings.configVersion,
      transcodeDirectory: '/tmp/tunarr',
      hlsDirectOutputFormat: 'mkv',
      enableLogging: true,
      enableFileLogging: false,
      logLevel: 'debug',
      fileLogRetentionCount: 7,
      enableSubtitleExtraction: true,
    });
    expect(toFfmpegFormValues(saved)).toEqual(values);
  });
});

describe('differsFromFfmpegDefaults', () => {
  test('is false for the defaults', () => {
    expect(differsFromFfmpegDefaults(defaultFfmpegFormValues, false)).toBe(
      false,
    );
  });

  test('counts executable paths outside a container', () => {
    const values = withValues((v) => {
      v.general.ffprobeExecutablePath = '/opt/ffprobe';
    });
    expect(differsFromFfmpegDefaults(values, false)).toBe(true);
  });

  test('ignores executable paths in a container', () => {
    const values = withValues((v) => {
      v.general.ffmpegExecutablePath = '/opt/ffmpeg';
    });
    expect(differsFromFfmpegDefaults(values, true)).toBe(false);
  });

  test.each<[string, (v: FfmpegSettingsFormValues) => void]>([
    ['transcode folder', (v) => (v.general.transcodeDirectory = '/tmp')],
    ['HLS format', (v) => (v.general.hlsDirectOutputFormat = 'mp4')],
    ['log method', (v) => (v.logging.logMethod = 'file')],
    ['log level', (v) => (v.logging.logLevel = 'trace')],
    ['retention', (v) => (v.logging.fileLogRetentionCount = 3)],
    ['subtitles', (v) => (v.subtitles.enableSubtitleExtraction = true)],
  ])('counts a changed %s', (_, patch) => {
    expect(differsFromFfmpegDefaults(withValues(patch), true)).toBe(true);
  });
});

describe('validateFfmpegSettings', () => {
  test.each([0, -1, 2.5, Number.NaN])(
    'rejects a retention count of %d',
    (count) => {
      const values = withValues((v) => {
        v.logging.fileLogRetentionCount = count;
      });
      expect(validateFfmpegSettings(values)).toEqual({
        'logging.fileLogRetentionCount': 'Enter a whole number of at least 1.',
      });
    },
  );

  test('accepts a retention count of 1', () => {
    const values = withValues((v) => {
      v.logging.fileLogRetentionCount = 1;
    });
    expect(validateFfmpegSettings(values)).toEqual({});
  });
});
