import {
  type ScanScheduleFormValues,
  formValuesToScanSchedule,
  scanScheduleToFormValues,
  scannerSettingsSections,
  useScannerSettingsForm,
} from '@/components/settings/scanner/scannerSettingsForm.ts';
import { ScannerSettingsView } from '@/components/settings/scanner/ScannerSettingsView.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import {
  getApiSettingsMediaSourceOptions,
  getApiSettingsMediaSourceQueryKey,
  getApiTasksOptions,
  getApiTasksQueryKey,
  getApiVersionOptions,
  putApiSettingsMediaSourceMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { getApiErrorMessage } from '@/helpers/apiError.ts';
import { useLingui } from '@lingui/react/macro';
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query';
import type { LibraryScanSchedule } from '@tunarr/types/schemas';
import { isNumber, minBy } from 'lodash-es';
import { useSnackbar } from 'notistack';
import { useState } from 'react';
import { flushSync } from 'react-dom';

const ScanLibrariesTaskId = 'ScanLibrariesTask';

export const ScannerSettingsPage = () => {
  const { data: mediaSourceSettings } = useSuspenseQuery(
    getApiSettingsMediaSourceOptions(),
  );
  const { data: tasks } = useQuery(getApiTasksOptions());
  const { data: version } = useQuery(getApiVersionOptions());

  const nextScanEpoch = minBy(
    tasks
      ?.find((task) => task.id === ScanLibrariesTaskId)
      ?.scheduledTasks.map((scheduled) => scheduled.nextExecutionEpoch)
      .filter(isNumber),
  );

  return (
    <ScannerSettingsContent
      scanSchedule={mediaSourceSettings.scanSchedule}
      nextScanEpoch={nextScanEpoch}
      serverTimeZone={version?.timeZone}
    />
  );
};

const ScannerSettingsContent = ({
  scanSchedule,
  nextScanEpoch,
  serverTimeZone,
}: {
  scanSchedule: LibraryScanSchedule;
  nextScanEpoch?: number;
  serverTimeZone?: string;
}) => {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();

  const [defaultValues, setDefaultValues] = useState<ScanScheduleFormValues>(
    () => scanScheduleToFormValues(scanSchedule),
  );

  const updateMediaSourceSettingsMut = useMutation({
    ...putApiSettingsMediaSourceMutation(),
  });

  const save = async (values: ScanScheduleFormValues) => {
    try {
      const returned = await updateMediaSourceSettingsMut.mutateAsync({
        body: { scanSchedule: formValuesToScanSchedule(values) },
      });
      const next = scanScheduleToFormValues(returned.scanSchedule);
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      queryClient.setQueryData(getApiSettingsMediaSourceQueryKey(), returned);
      snackbar.enqueueSnackbar({
        variant: 'success',
        message: t`Successfully updated scanner settings.`,
      });
      await queryClient.invalidateQueries({
        queryKey: getApiTasksQueryKey(),
      });
    } catch (err) {
      console.error(err);
      const message =
        getApiErrorMessage(err) ??
        t`Please check server and browser logs for details.`;
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Failed to update scanner settings. ${message}`,
      });
    }
  };

  const form = useScannerSettingsForm(defaultValues, save);
  const status = useFormStatus(form, defaultValues, scannerSettingsSections);

  return (
    <>
      <ScannerSettingsView
        form={form}
        defaultValues={defaultValues}
        nextScanEpoch={nextScanEpoch}
        serverTimeZone={serverTimeZone}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0} />
    </>
  );
};
