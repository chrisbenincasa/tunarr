import {
  type HdhrSettingsFormValues,
  hdhrSettingsSections,
  toHdhrFormValues,
  useHdhrSettingsForm,
} from '@/components/settings/hdhr/hdhrSettingsForm.ts';
import { HdhrSettingsView } from '@/components/settings/hdhr/HdhrSettingsView.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import {
  getApiHdhrSettingsQueryKey,
  putApiHdhrSettingsMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { useHdhrSettings } from '@/hooks/settingsHooks.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { HdhrSettings } from '@tunarr/types';
import { useSnackbar } from 'notistack';
import { useState } from 'react';
import { flushSync } from 'react-dom';

export default function HdhrSettingsPage() {
  const { data } = useHdhrSettings();
  return <HdhrSettingsContent settings={data} />;
}

const HdhrSettingsContent = ({ settings }: { settings: HdhrSettings }) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const [defaultValues, setDefaultValues] = useState(() =>
    toHdhrFormValues(settings),
  );

  const updateHdhrSettings = useMutation({
    ...putApiHdhrSettingsMutation(),
  });

  const save = async (values: HdhrSettingsFormValues) => {
    const discoveryChanged =
      values.autoDiscoveryEnabled !== defaultValues.autoDiscoveryEnabled;
    try {
      const saved = await updateHdhrSettings.mutateAsync({
        body: { ...values },
      });
      const next = toHdhrFormValues(saved);
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      snackbar.enqueueSnackbar(
        discoveryChanged
          ? t`Settings saved. Restart Tunarr to apply the discovery change.`
          : t`Settings Saved!`,
        { variant: 'success' },
      );
      await queryClient.invalidateQueries({
        queryKey: getApiHdhrSettingsQueryKey(),
      });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error while saving settings. Please check console for details.`,
        { variant: 'error' },
      );
    }
  };

  const form = useHdhrSettingsForm(defaultValues, save);
  const status = useFormStatus(form, defaultValues, hdhrSettingsSections);

  return (
    <>
      <HdhrSettingsView form={form} defaultValues={defaultValues} />
      <UnsavedNavigationAlert isDirty={status.changes > 0} />
    </>
  );
};
