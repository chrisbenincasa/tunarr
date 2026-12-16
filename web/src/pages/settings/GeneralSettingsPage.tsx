import {
  type GeneralSettingsFormValues,
  generalSettingsSections,
  toFormValues,
  toUpdateRequest,
  useGeneralSettingsForm,
} from '@/components/settings/general/generalSettingsForm.ts';
import { GeneralSettingsView } from '@/components/settings/general/GeneralSettingsView.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import {
  useSystemSettings,
  useSystemState,
  useUpdateSystemSettings,
} from '@/hooks/useSystemSettings.ts';
import { useVersion } from '@/hooks/useVersion.tsx';
import useStore from '@/store/index.ts';
import {
  setBackendUri,
  setTimeFormat,
  setUiLocale,
} from '@/store/settings/actions.ts';
import { setDensity } from '@/store/themeEditor/actions.ts';
import { useLingui } from '@lingui/react/macro';
import type { SystemSettings } from '@tunarr/types';
import { trim, trimEnd } from 'lodash-es';
import { useSnackbar } from 'notistack';
import { useState } from 'react';
import { flushSync } from 'react-dom';

export default function GeneralSettingsPage() {
  const systemSettings = useSystemSettings();

  return systemSettings.data ? (
    <GeneralSettings systemSettings={systemSettings.data} />
  ) : null;
}

const GeneralSettings = ({
  systemSettings,
}: {
  systemSettings: SystemSettings;
}) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const backendUri = useStore((s) => s.settings.backendUri);
  const locale = useStore((s) => s.settings.ui.i18n.locale);
  const timeFormat = useStore((s) => s.settings.ui.i18n.timeFormat);
  const density = useStore((s) => s.theme.density ?? 'comfortable');
  const versionInfo = useVersion({ retry: 0 });
  const systemState = useSystemState();
  const updateSystemSettings = useUpdateSystemSettings();

  // useForm re-applies defaultValues on every render, so they must already
  // hold the saved values when the form resets after a save.
  const [defaultValues, setDefaultValues] = useState(() =>
    toFormValues(systemSettings, backendUri),
  );

  const save = async (values: GeneralSettingsFormValues) => {
    const newBackendUri = trimEnd(trim(values.server.backendUri), '/');
    setBackendUri(newBackendUri);
    try {
      const saved = await updateSystemSettings.mutateAsync({
        body: toUpdateRequest(values, systemSettings),
      });
      const next = toFormValues(saved, newBackendUri);
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      snackbar.enqueueSnackbar(t`Settings Saved!`, { variant: 'success' });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error while saving settings. Please check console for details.`,
        { variant: 'error' },
      );
    }
  };

  const form = useGeneralSettingsForm(defaultValues, save);
  const status = useFormStatus(form, defaultValues, generalSettingsSections);

  return (
    <>
      <GeneralSettingsView
        form={form}
        defaultValues={defaultValues}
        isInContainer={systemState.data.isInContainer}
        backendStatus={
          versionInfo.isLoading
            ? 'checking'
            : versionInfo.isError
              ? 'unreachable'
              : 'connected'
        }
        browser={{
          locale,
          timeFormat,
          density,
          onLocaleChange: (value) => void setUiLocale(value),
          onTimeFormatChange: (value) => void setTimeFormat(value),
          onDensityChange: setDensity,
          showPseudoLocale: import.meta.env.DEV,
        }}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0} />
    </>
  );
};
