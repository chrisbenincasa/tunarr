import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import {
  type ScanScheduleFormValues,
  formValuesToScanSchedule,
  isLibraryScanIntervalHour,
  scanScheduleToFormValues,
} from '@/pages/settings/scanScheduleForm.ts';
import { t } from '@lingui/core/macro';
import { isNonEmptyString } from '@tunarr/shared/util';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { isEmpty } from 'lodash-es';

dayjs.extend(utc);
dayjs.extend(timezone);

export {
  formValuesToScanSchedule,
  isLibraryScanIntervalHour,
  scanScheduleToFormValues,
  type ScanScheduleFormValues,
};

export type ScannerSettingsSectionId = 'scanner';

export const scannerSettingsSections: readonly FormSectionDef<ScannerSettingsSectionId>[] =
  [
    {
      id: 'scanner',
      fields: [
        'type',
        'intervalHours',
        'intervalStartHour',
        'intervalMinute',
        'daysOfWeek',
        'hour',
        'minute',
        'cron',
      ],
    },
  ];

export const firstFormError = (errors: readonly unknown[]) => {
  const [error] = errors;
  return typeof error === 'string' ? error : undefined;
};

type FieldErrors = Partial<Record<keyof ScanScheduleFormValues, string>>;

export function validateScannerSettings(
  values: ScanScheduleFormValues,
): FieldErrors {
  const errors: FieldErrors = {};

  if (values.type === 'days' && values.daysOfWeek.length === 0) {
    errors.daysOfWeek = t`Pick at least one day.`;
  }

  if (values.type === 'cron') {
    const trimmed = values.cron.trim();
    const parts = isNonEmptyString(trimmed) ? trimmed.split(/\s+/) : [];
    if (parts.length === 0) {
      errors.cron = t`Enter a cron expression.`;
    } else if (parts.length !== 5 && parts.length !== 6) {
      const count = parts.length;
      errors.cron = t`Use five fields, or six with seconds first. This one has ${count}.`;
    }
  }

  return errors;
}

export const useScannerSettingsForm = (
  defaultValues: ScanScheduleFormValues,
  onSubmit: (values: ScanScheduleFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateScannerSettings(value);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type ScannerSettingsFormApi = ReturnType<typeof useScannerSettingsForm>;

export function intervalSlotHours(
  startHour: number,
  stepHours: number,
): number[] {
  const out: number[] = [];
  for (let k = 0; k < 24 / stepHours; k++) {
    out.push((startHour + k * stepHours) % 24);
  }
  return out.sort((a, b) => a - b);
}

/**
 * Returns the epoch millis of the next run of an interval or days schedule.
 * The server runs these schedules in its own zone, so each slot is a wall
 * time in `serverTimeZone`, not in the browser's zone.
 */
export function previewNextScanTime(
  values: ScanScheduleFormValues,
  nowMs: number,
  serverTimeZone: string,
): number | null {
  if (values.type === 'off' || values.type === 'cron') {
    return null;
  }

  const slots: Array<[number, number]> =
    values.type === 'interval'
      ? intervalSlotHours(values.intervalStartHour, values.intervalHours).map(
          (h) => [h, values.intervalMinute],
        )
      : [[values.hour, values.minute]];

  // Step through calendar dates in UTC so the arithmetic ignores DST, then
  // resolve each wall time in the server's zone.
  const serverToday = dayjs.utc(
    dayjs(nowMs).tz(serverTimeZone).format('YYYY-MM-DD'),
  );

  for (let d = 0; d < 8; d++) {
    const date = serverToday.add(d, 'day');
    if (values.type === 'days' && !values.daysOfWeek.includes(date.day())) {
      continue;
    }

    for (const [h, m] of slots) {
      const wall = `${date.format('YYYY-MM-DD')} ${pad2(h)}:${pad2(m)}`;
      const at = dayjs.tz(wall, serverTimeZone).valueOf();
      if (at > nowMs) {
        return at;
      }
    }
  }

  return null;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
