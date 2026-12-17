import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import { t } from '@lingui/core/macro';
import type { HdhrSettings } from '@tunarr/types';
import { defaultHdhrSettings } from '@tunarr/types';
import { isEmpty } from 'lodash-es';

export type HdhrSettingsFormValues = {
  autoDiscoveryEnabled: boolean;
  tunerCount: number;
};

export type HdhrSettingsSectionId = 'hdhr';

export const hdhrSettingsSections: readonly FormSectionDef<HdhrSettingsSectionId>[] =
  [
    {
      id: 'hdhr',
      fields: ['autoDiscoveryEnabled', 'tunerCount'],
    },
  ];

export function toHdhrFormValues(
  settings: HdhrSettings,
): HdhrSettingsFormValues {
  return {
    autoDiscoveryEnabled: settings.autoDiscoveryEnabled,
    tunerCount: settings.tunerCount,
  };
}

export const defaultHdhrFormValues: HdhrSettingsFormValues = {
  autoDiscoveryEnabled: defaultHdhrSettings.autoDiscoveryEnabled,
  tunerCount: defaultHdhrSettings.tunerCount,
};

export function differsFromHdhrDefaults(
  values: HdhrSettingsFormValues,
): boolean {
  return (
    values.autoDiscoveryEnabled !==
      defaultHdhrFormValues.autoDiscoveryEnabled ||
    values.tunerCount !== defaultHdhrFormValues.tunerCount
  );
}

type FieldErrors = Partial<Record<keyof HdhrSettingsFormValues, string>>;

export function validateHdhrSettings(
  values: HdhrSettingsFormValues,
): FieldErrors {
  const errors: FieldErrors = {};
  if (!Number.isInteger(values.tunerCount) || values.tunerCount < 1) {
    errors.tunerCount = t`Enter at least 1 tuner.`;
  }
  return errors;
}

export const useHdhrSettingsForm = (
  defaultValues: HdhrSettingsFormValues,
  onSubmit: (values: HdhrSettingsFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateHdhrSettings(value);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type HdhrSettingsFormApi = ReturnType<typeof useHdhrSettingsForm>;
