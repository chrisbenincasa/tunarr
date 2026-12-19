import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import { t } from '@lingui/core/macro';
import type { FfmpegSettings } from '@tunarr/types';
import { defaultFfmpegSettings } from '@tunarr/types';
import { isEmpty } from 'lodash-es';

export type FfmpegLogMethod = 'disable' | 'console' | 'file';

export type FfmpegSettingsFormValues = {
  general: {
    ffmpegExecutablePath: string;
    ffprobeExecutablePath: string;
    transcodeDirectory: string;
    hlsDirectOutputFormat: FfmpegSettings['hlsDirectOutputFormat'];
  };
  logging: {
    logMethod: FfmpegLogMethod;
    logLevel: FfmpegSettings['logLevel'];
    fileLogRetentionCount: number;
  };
  subtitles: {
    enableSubtitleExtraction: boolean;
  };
};

export type FfmpegSettingsSectionId = 'general' | 'logging' | 'subtitles';

export const ffmpegSettingsSections: readonly FormSectionDef<FfmpegSettingsSectionId>[] =
  [
    { id: 'general', fields: ['general'] },
    { id: 'logging', fields: ['logging'] },
    { id: 'subtitles', fields: ['subtitles'] },
  ];

const logMethodOf = (settings: FfmpegSettings): FfmpegLogMethod => {
  if (settings.enableFileLogging) {
    return 'file';
  }
  if (settings.enableLogging) {
    return 'console';
  }
  return 'disable';
};

export function toFfmpegFormValues(
  settings: FfmpegSettings,
): FfmpegSettingsFormValues {
  return {
    general: {
      ffmpegExecutablePath: settings.ffmpegExecutablePath,
      ffprobeExecutablePath: settings.ffprobeExecutablePath,
      transcodeDirectory: settings.transcodeDirectory ?? '',
      hlsDirectOutputFormat: settings.hlsDirectOutputFormat,
    },
    logging: {
      logMethod: logMethodOf(settings),
      logLevel: settings.logLevel,
      fileLogRetentionCount:
        settings.fileLogRetentionCount ??
        defaultFfmpegSettings.fileLogRetentionCount ??
        50,
    },
    subtitles: {
      enableSubtitleExtraction: settings.enableSubtitleExtraction,
    },
  };
}

export function toFfmpegSettings(
  values: FfmpegSettingsFormValues,
  settings: FfmpegSettings,
): FfmpegSettings {
  return {
    ...defaultFfmpegSettings,
    ...settings,
    configVersion: defaultFfmpegSettings.configVersion,
    ffmpegExecutablePath: values.general.ffmpegExecutablePath,
    ffprobeExecutablePath: values.general.ffprobeExecutablePath,
    transcodeDirectory: values.general.transcodeDirectory,
    hlsDirectOutputFormat: values.general.hlsDirectOutputFormat,
    enableLogging: values.logging.logMethod === 'console',
    enableFileLogging: values.logging.logMethod === 'file',
    logLevel: values.logging.logLevel,
    fileLogRetentionCount: values.logging.fileLogRetentionCount,
    enableSubtitleExtraction: values.subtitles.enableSubtitleExtraction,
  };
}

export const defaultFfmpegFormValues: FfmpegSettingsFormValues =
  toFfmpegFormValues(defaultFfmpegSettings);

export function differsFromFfmpegDefaults(
  values: FfmpegSettingsFormValues,
  isInContainer: boolean,
): boolean {
  const pathDiffers =
    !isInContainer &&
    (values.general.ffmpegExecutablePath !==
      defaultFfmpegFormValues.general.ffmpegExecutablePath ||
      values.general.ffprobeExecutablePath !==
        defaultFfmpegFormValues.general.ffprobeExecutablePath);

  return (
    pathDiffers ||
    values.general.transcodeDirectory !==
      defaultFfmpegFormValues.general.transcodeDirectory ||
    values.general.hlsDirectOutputFormat !==
      defaultFfmpegFormValues.general.hlsDirectOutputFormat ||
    values.logging.logMethod !== defaultFfmpegFormValues.logging.logMethod ||
    values.logging.logLevel !== defaultFfmpegFormValues.logging.logLevel ||
    values.logging.fileLogRetentionCount !==
      defaultFfmpegFormValues.logging.fileLogRetentionCount ||
    values.subtitles.enableSubtitleExtraction !==
      defaultFfmpegFormValues.subtitles.enableSubtitleExtraction
  );
}

export const firstFormError = (errors: readonly unknown[]) => {
  const [error] = errors;
  return typeof error === 'string' ? error : undefined;
};

type FieldErrors = Partial<Record<string, string>>;

export function validateFfmpegSettings(
  values: FfmpegSettingsFormValues,
): FieldErrors {
  const errors: FieldErrors = {};
  if (
    !Number.isInteger(values.logging.fileLogRetentionCount) ||
    values.logging.fileLogRetentionCount < 1
  ) {
    errors['logging.fileLogRetentionCount'] =
      t`Enter a whole number of at least 1.`;
  }
  return errors;
}

export const useFfmpegSettingsForm = (
  defaultValues: FfmpegSettingsFormValues,
  onSubmit: (values: FfmpegSettingsFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateFfmpegSettings(value);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type FfmpegSettingsFormApi = ReturnType<typeof useFfmpegSettingsForm>;
