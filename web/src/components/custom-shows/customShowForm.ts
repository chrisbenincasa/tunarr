import type { FormSectionDef } from '@/components/ui/patterns/Form';
import { isNonEmptyString } from '@/helpers/util.ts';
import { useAppForm } from '@/hooks/form.ts';
import { t } from '@lingui/core/macro';
import type { CustomShow } from '@tunarr/types';
import { isEmpty } from 'lodash-es';

export type CustomShowFormTab = 'programs' | 'general' | 'sync';

export const customShowFormSections: readonly FormSectionDef<CustomShowFormTab>[] =
  [
    { id: 'programs', fields: [] },
    { id: 'general', fields: ['name', 'streamSelectionProfileId'] },
    {
      id: 'sync',
      fields: ['syncEnabled', 'syncMediaSourceId', 'syncExternalPlaylistId'],
    },
  ];

export type CustomShowFormValues = {
  name: string;
  streamSelectionProfileId: string | null;
  syncEnabled: boolean;
  syncMediaSourceId: string;
  syncExternalPlaylistId: string;
};

export function toCustomShowFormValues(
  customShow: CustomShow,
): CustomShowFormValues {
  return {
    name: customShow.name ?? '',
    streamSelectionProfileId: customShow.streamSelectionProfileId ?? null,
    syncEnabled: !!customShow.syncMediaSourceId,
    syncMediaSourceId: customShow.syncMediaSourceId ?? '',
    syncExternalPlaylistId: customShow.syncExternalPlaylistId ?? '',
  };
}

export type CustomShowFieldErrors = Partial<Record<string, string>>;

export function validateCustomShowForm(
  values: CustomShowFormValues,
): CustomShowFieldErrors {
  const errors: CustomShowFieldErrors = {};
  if (!isNonEmptyString(values.name.trim())) {
    errors['name'] = t`Playlist name is required.`;
  }
  if (values.syncEnabled) {
    if (!isNonEmptyString(values.syncMediaSourceId)) {
      errors['syncMediaSourceId'] = t`Select a media source.`;
    }
    if (!isNonEmptyString(values.syncExternalPlaylistId)) {
      errors['syncExternalPlaylistId'] = t`Select an external playlist.`;
    }
  }
  return errors;
}

export const useCustomShowForm = (
  defaultValues: CustomShowFormValues,
  onSubmit: (values: CustomShowFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateCustomShowForm(value);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type CustomShowFormApi = ReturnType<typeof useCustomShowForm>;
