import {
  type FfmpegSettingsFormValues,
  ffmpegSettingsSections,
  toFfmpegFormValues,
  toFfmpegSettings,
  useFfmpegSettingsForm,
} from '@/components/settings/ffmpeg/ffmpegSettingsForm.ts';
import { FfmpegSettingsView } from '@/components/settings/ffmpeg/FfmpegSettingsView.tsx';
import { RemoteStreamToolsStatus } from '@/components/settings/general/RemoteStreamToolsStatus.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import {
  getApiFfmpegInfoQueryKey,
  getApiFfmpegSettingsQueryKey,
  getApiVersionQueryKey,
  putApiFfmpegSettingsMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { useFfmpegSettings } from '@/hooks/settingsHooks.ts';
import { useSystemState } from '@/hooks/useSystemSettings.ts';
import { useVersion } from '@/hooks/useVersion.tsx';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FfmpegSettings } from '@tunarr/types';
import { isEqual, some } from 'lodash-es';
import { useSnackbar } from 'notistack';
import { useState } from 'react';
import { flushSync } from 'react-dom';

export default function FfmpegSettingsPage() {
  const { data: ffmpegSettings } = useFfmpegSettings();
  return <FfmpegSettingsContent settings={ffmpegSettings} />;
}

const FfmpegSettingsContent = ({ settings }: { settings: FfmpegSettings }) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const systemState = useSystemState();
  const versionInfo = useVersion({ retry: 0 });

  const [defaultValues, setDefaultValues] = useState(() =>
    toFfmpegFormValues(settings),
  );

  const updateFfmpegSettings = useMutation({
    ...putApiFfmpegSettingsMutation(),
  });

  const save = async (values: FfmpegSettingsFormValues) => {
    try {
      const saved = await updateFfmpegSettings.mutateAsync({
        body: toFfmpegSettings(values, settings),
      });
      const next = toFfmpegFormValues(saved);
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      snackbar.enqueueSnackbar(t`Settings Saved!`, { variant: 'success' });
      await queryClient.invalidateQueries({
        predicate(query) {
          return some(
            [
              getApiFfmpegSettingsQueryKey(),
              getApiFfmpegInfoQueryKey(),
              getApiVersionQueryKey(),
            ],
            (key) => isEqual(query.queryKey, key),
          );
        },
      });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error while saving settings. Please check console for details.`,
        { variant: 'error' },
      );
    }
  };

  const form = useFfmpegSettingsForm(defaultValues, save);
  const status = useFormStatus(form, defaultValues, ffmpegSettingsSections);

  return (
    <>
      <FfmpegSettingsView
        form={form}
        defaultValues={defaultValues}
        isInContainer={systemState.data.isInContainer}
        ffmpegVersion={versionInfo.data?.ffmpeg}
        ffmpegError={versionInfo.data?.ffmpegError}
        remoteToolsPanel={<RemoteStreamToolsStatus />}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0} />
    </>
  );
};
