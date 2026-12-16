import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { isValidUrl } from '@/helpers/util.ts';
import { useAppForm } from '@/hooks/form.ts';
import { t } from '@lingui/core/macro';
import type { LogLevel, SystemSettings } from '@tunarr/types';
import { defaultLogRollConfig } from '@tunarr/types';
import type { UpdateSystemSettingsRequest } from '@tunarr/types/api';
import type {
  BackupConfiguration,
  EverySchedule,
  FileBackupOutput,
  Schedule,
} from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import { isEmpty, isEqual } from 'lodash-es';

export type ScheduleUnit = 'hour' | 'day';
export type ArchiveFormat = 'zip' | 'tar' | 'targz';
export type CategoryLogLevel = LogLevel | 'inherit';

// One key per tab, so each tab's changes and errors are the paths under it.
// Number fields hold NaN while empty, and validation reports it.
export type GeneralSettingsFormValues = {
  server: {
    backendUri: string;
    port: number;
  };
  logging: {
    level: LogLevel | 'env';
    categories: {
      streaming: CategoryLogLevel;
      scheduling: CategoryLogLevel;
    };
    roll: {
      enabled: boolean;
      onSchedule: boolean;
      increment: number;
      unit: ScheduleUnit;
      offsetMs: number;
      onSize: boolean;
      maxFileSizeBytes: number;
    };
  };
  backups: {
    enabled: boolean;
    outputPath: string;
    maxBackups: number;
    archiveFormat: ArchiveFormat;
    increment: number;
    unit: ScheduleUnit;
    offsetMs: number;
  };
};

export type GeneralSettingsSectionId = 'server' | 'logging' | 'backups';

export const generalSettingsSections: readonly FormSectionDef<GeneralSettingsSectionId>[] =
  [
    { id: 'server', fields: ['server'] },
    { id: 'logging', fields: ['logging'] },
    { id: 'backups', fields: ['backups'] },
  ];

type FieldErrors = Partial<Record<string, string>>;

const DefaultBackupOffsetMs = dayjs.duration({ hours: 3 }).asMilliseconds();

const everySchedule = (schedule: Schedule | undefined) =>
  schedule?.type === 'every' ? schedule : undefined;

const unitOf = (schedule: EverySchedule | undefined): ScheduleUnit =>
  schedule?.unit === 'hour' ? 'hour' : 'day';

export function toFormValues(
  settings: SystemSettings,
  backendUri: string,
): GeneralSettingsFormValues {
  const roll = settings.logging.logRollConfig;
  const rollSchedule = everySchedule(roll.schedule);
  const rollIncrement = rollSchedule?.increment ?? 0;

  const backup = settings.backup.configurations.at(0);
  const output = backup?.outputs.at(0);
  const backupSchedule = everySchedule(backup?.schedule);

  return {
    server: {
      backendUri,
      port: settings.server.port,
    },
    logging: {
      level: settings.logging.useEnvVarLevel
        ? 'env'
        : settings.logging.logLevel,
      categories: {
        streaming: settings.logging.categoryLogLevel?.streaming ?? 'inherit',
        scheduling: settings.logging.categoryLogLevel?.scheduling ?? 'inherit',
      },
      roll: {
        enabled: roll.enabled,
        onSchedule: rollIncrement > 0,
        increment: rollIncrement > 0 ? rollIncrement : 1,
        unit: unitOf(rollSchedule),
        offsetMs: rollSchedule?.offsetMs ?? 0,
        onSize: (roll.maxFileSizeBytes ?? 0) > 0,
        maxFileSizeBytes:
          roll.maxFileSizeBytes ?? defaultLogRollConfig().maxFileSizeBytes ?? 0,
      },
    },
    backups: {
      enabled: settings.backup.configurations.length > 0,
      outputPath: output?.outputPath ?? '',
      maxBackups: output?.maxBackups ?? 3,
      archiveFormat: !output
        ? 'tar'
        : output.archiveFormat === 'tar' && output.gzip
          ? 'targz'
          : output.archiveFormat,
      increment: backupSchedule?.increment ?? 1,
      unit: unitOf(backupSchedule),
      offsetMs: backupSchedule?.offsetMs ?? DefaultBackupOffsetMs,
    },
  };
}

function toBackupConfigurations(
  values: GeneralSettingsFormValues['backups'],
  settings: SystemSettings,
): BackupConfiguration[] {
  if (!values.enabled) {
    return [];
  }

  // The page edits only the first output of the first configuration. Anything
  // it doesn't show, such as a cron schedule, goes back unchanged.
  const saved = toFormValues(settings, '').backups;
  if (isEqual(values, saved)) {
    return settings.backup.configurations;
  }

  const [first, ...rest] = settings.backup.configurations;
  const firstOutput = first?.outputs.at(0);
  const output: FileBackupOutput = {
    ...firstOutput,
    type: 'file',
    outputPath: values.outputPath,
    maxBackups: values.maxBackups,
    archiveFormat: values.archiveFormat === 'zip' ? 'zip' : 'tar',
    gzip: values.archiveFormat === 'targz',
  };

  const scheduleUnchanged =
    first &&
    values.increment === saved.increment &&
    values.unit === saved.unit &&
    values.offsetMs === saved.offsetMs;
  const schedule: Schedule = scheduleUnchanged
    ? first.schedule
    : {
        type: 'every',
        increment: values.increment,
        unit: values.unit,
        offsetMs: values.offsetMs,
      };

  return [
    {
      enabled: first?.enabled ?? true,
      schedule,
      outputs: [output, ...(first?.outputs.slice(1) ?? [])],
    },
    ...rest,
  ];
}

export function toUpdateRequest(
  values: GeneralSettingsFormValues,
  settings: SystemSettings,
): UpdateSystemSettingsRequest {
  const { level, categories, roll } = values.logging;
  const category = (value: CategoryLogLevel) =>
    value === 'inherit' ? null : value;

  return {
    logging: {
      logLevel: level === 'env' ? undefined : level,
      useEnvVarLevel: level === 'env',
      logRollConfig: {
        ...settings.logging.logRollConfig,
        enabled: roll.enabled,

        // The API requires a positive size and increment, so a switched-off
        // option is left out instead of sent as 0.
        maxFileSizeBytes:
          roll.onSize && roll.maxFileSizeBytes > 0
            ? roll.maxFileSizeBytes
            : undefined,
        schedule: roll.onSchedule
          ? {
              type: 'every',
              increment: roll.increment,
              unit: roll.unit,
              offsetMs: roll.offsetMs,
            }
          : undefined,
      },
      categoryLogLevel: {
        scheduling: category(categories.scheduling),
        streaming: category(categories.streaming),
      },
    },
    backup: {
      configurations: toBackupConfigurations(values.backups, settings),
    },
    server: {
      ...settings.server,
      port: values.server.port,
    },
  };
}

// Form-level validation stores each field's error as a string.
export const firstError = (errors: readonly unknown[]) => {
  const [error] = errors;
  return typeof error === 'string' ? error : undefined;
};

const isWholeNumber = (n: number, min: number, max = Infinity) =>
  Number.isInteger(n) && n >= min && n <= max;

export function validateGeneralSettings(
  values: GeneralSettingsFormValues,
): FieldErrors {
  const errors: FieldErrors = {};
  const { server, backups } = values;
  const { roll } = values.logging;

  if (!isValidUrl(server.backendUri, true)) {
    errors['server.backendUri'] =
      t`Enter a full URL, such as http://192.168.1.10:8000, or leave it empty.`;
  }
  if (!isWholeNumber(server.port, 1, 65535)) {
    errors['server.port'] = t`Enter a port from 1 to 65535.`;
  }
  if (roll.enabled && roll.onSchedule && !isWholeNumber(roll.increment, 1)) {
    errors['logging.roll.increment'] = t`Enter a whole number of at least 1.`;
  }
  if (roll.enabled && roll.onSize && !isWholeNumber(roll.maxFileSizeBytes, 1)) {
    errors['logging.roll.maxFileSizeBytes'] =
      t`Enter a size of at least 1 byte.`;
  }
  if (backups.enabled && !isWholeNumber(backups.maxBackups, 0)) {
    errors['backups.maxBackups'] = t`Enter 0 or a whole number above it.`;
  }
  if (backups.enabled && !isWholeNumber(backups.increment, 1)) {
    errors['backups.increment'] = t`Enter a whole number of at least 1.`;
  }

  return errors;
}

export const useGeneralSettingsForm = (
  defaultValues: GeneralSettingsFormValues,
  onSubmit: (values: GeneralSettingsFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateGeneralSettings(value);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type GeneralSettingsFormApi = ReturnType<typeof useGeneralSettingsForm>;
