import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { isNonEmptyString } from '@/helpers/util.ts';
import { useAppForm } from '@/hooks/form.ts';
import { t } from '@lingui/core/macro';
import type { FillerList } from '@tunarr/types';
import { isEmpty } from 'lodash-es';

export type FillerListFormTab = 'programs' | 'general';

export const fillerListFormSections: readonly FormSectionDef<FillerListFormTab>[] =
  [
    { id: 'programs', fields: [] },
    { id: 'general', fields: ['name', 'streamSelectionProfileId'] },
  ];

export type FillerListFormValues = {
  name: string;
  streamSelectionProfileId: string | null;
};

export function toFillerListFormValues(
  fillerList: FillerList,
): FillerListFormValues {
  return {
    name: fillerList.name ?? '',
    streamSelectionProfileId: fillerList.streamSelectionProfileId ?? null,
  };
}

export type FillerListFieldErrors = Partial<Record<string, string>>;

export function validateFillerListForm(
  values: FillerListFormValues,
): FillerListFieldErrors {
  const errors: FillerListFieldErrors = {};
  if (!isNonEmptyString(values.name.trim())) {
    errors['name'] = t`Filler list name is required.`;
  }
  return errors;
}

export const useFillerListForm = (
  defaultValues: FillerListFormValues,
  onSubmit: (values: FillerListFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateFillerListForm(value);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type FillerListFormApi = ReturnType<typeof useFillerListForm>;
