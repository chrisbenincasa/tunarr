import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import { t } from '@lingui/core/macro';
import type { XmlTvSettings } from '@tunarr/types';
import { defaultXmlTvSettings } from '@tunarr/types';
import { isEmpty } from 'lodash-es';

export type XmlTvSettingsFormValues = {
  programmingHours: number;
  refreshHours: number;
  useShowPoster: boolean;
};

export type XmlTvSettingsSectionId = 'xmltv';

export const xmlTvSettingsSections: readonly FormSectionDef<XmlTvSettingsSectionId>[] =
  [
    {
      id: 'xmltv',
      fields: ['programmingHours', 'refreshHours', 'useShowPoster'],
    },
  ];

export function toXmlTvFormValues(
  settings: XmlTvSettings,
): XmlTvSettingsFormValues {
  return {
    programmingHours: settings.programmingHours,
    refreshHours: settings.refreshHours,
    useShowPoster: settings.useShowPoster,
  };
}

export function toXmlTvSettings(
  values: XmlTvSettingsFormValues,
  settings: XmlTvSettings,
): XmlTvSettings {
  return {
    ...settings,
    programmingHours: values.programmingHours,
    refreshHours: values.refreshHours,
    useShowPoster: values.useShowPoster,
  };
}

export const defaultXmlTvFormValues: XmlTvSettingsFormValues = {
  programmingHours: defaultXmlTvSettings.programmingHours,
  refreshHours: defaultXmlTvSettings.refreshHours,
  useShowPoster: defaultXmlTvSettings.useShowPoster,
};

export function differsFromXmlTvDefaults(
  values: XmlTvSettingsFormValues,
): boolean {
  return (
    values.programmingHours !== defaultXmlTvFormValues.programmingHours ||
    values.refreshHours !== defaultXmlTvFormValues.refreshHours ||
    values.useShowPoster !== defaultXmlTvFormValues.useShowPoster
  );
}

const isWholeAtLeast = (n: number, min: number) =>
  Number.isInteger(n) && n >= min;

type FieldErrors = Partial<Record<keyof XmlTvSettingsFormValues, string>>;

export function validateXmlTvSettings(
  values: XmlTvSettingsFormValues,
): FieldErrors {
  const errors: FieldErrors = {};
  if (!isWholeAtLeast(values.programmingHours, 1)) {
    errors.programmingHours = t`Enter at least 1 hour.`;
  }
  if (!isWholeAtLeast(values.refreshHours, 1)) {
    errors.refreshHours = t`Enter at least 1 hour.`;
  }
  return errors;
}

export const useXmlTvSettingsForm = (
  defaultValues: XmlTvSettingsFormValues,
  onSubmit: (values: XmlTvSettingsFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateXmlTvSettings(value);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type XmlTvSettingsFormApi = ReturnType<typeof useXmlTvSettingsForm>;
