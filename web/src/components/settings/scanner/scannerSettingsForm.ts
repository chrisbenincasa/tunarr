import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import {
  type ScanScheduleFormValues,
  formValuesToScanSchedule,
  isLibraryScanIntervalHour,
  scanScheduleToFormValues,
} from '@/pages/settings/scanScheduleForm.ts';
import { t } from '@lingui/core/macro';
import type dayjs from 'dayjs';
import { isEmpty } from 'lodash-es';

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
    const parts = trimmed ? trimmed.split(/\s+/) : [];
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

export function previewNextScanTime(
  values: ScanScheduleFormValues,
  now: dayjs.Dayjs,
): dayjs.Dayjs | null {
  if (values.type === 'off' || values.type === 'cron') {
    return null;
  }

  const nowMin = now.hour() * 60 + now.minute();
  const baseDay = now.startOf('day');

  for (let d = 0; d < 8; d++) {
    const day = baseDay.add(d, 'day');
    let candidates: Array<[number, number]> = [];

    if (values.type === 'interval') {
      candidates = intervalSlotHours(
        values.intervalStartHour,
        values.intervalHours,
      ).map((h) => [h, values.intervalMinute]);
    } else if (
      values.type === 'days' &&
      values.daysOfWeek.includes(day.day())
    ) {
      candidates = [[values.hour, values.minute]];
    }

    for (const [h, m] of candidates) {
      if (d > 0 || h * 60 + m > nowMin) {
        return day.hour(h).minute(m).second(0).millisecond(0);
      }
    }
  }

  return null;
}
