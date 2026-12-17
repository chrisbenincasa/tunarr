import {
  type FeatureFlagsFormValues,
  featuresSettingsSections,
  useFeaturesSettingsForm,
} from '@/components/settings/features/featuresSettingsForm.ts';
import { FeaturesSettingsView } from '@/components/settings/features/FeaturesSettingsView.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import {
  getApiSystemFeatureFlagsOptions,
  getApiSystemFeatureFlagsQueryKey,
  putApiSystemFeatureFlagsMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import type { GetApiSystemFeatureFlagsResponse } from '@/generated/types.gen.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'notistack';
import { useMemo, useState } from 'react';
import { flushSync } from 'react-dom';

export default function FeaturesSettingsPage() {
  const { data, isPending, error } = useQuery(
    getApiSystemFeatureFlagsOptions(),
  );

  if (isPending) {
    return null;
  }

  if (error || !data) {
    return (
      <Typography color="error">
        <Trans>Failed to load feature flags.</Trans>
      </Typography>
    );
  }

  return <FeaturesSettingsContent data={data} />;
}

const FeaturesSettingsContent = ({
  data,
}: {
  data: GetApiSystemFeatureFlagsResponse;
}) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const [defaultValues, setDefaultValues] = useState<FeatureFlagsFormValues>(
    () => ({ ...data.flags }),
  );

  const updateMutation = useMutation({
    ...putApiSystemFeatureFlagsMutation(),
  });

  const save = async (values: FeatureFlagsFormValues) => {
    try {
      const result = await updateMutation.mutateAsync({ body: values });
      const next = { ...result.flags };
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      snackbar.enqueueSnackbar(t`Feature flags saved!`, { variant: 'success' });
      await queryClient.invalidateQueries({
        queryKey: getApiSystemFeatureFlagsQueryKey(),
      });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(t`Failed to save feature flags.`, {
        variant: 'error',
      });
    }
  };

  const form = useFeaturesSettingsForm(defaultValues, save);
  const sections = useMemo(
    () => featuresSettingsSections(data.metadata),
    [data.metadata],
  );
  const status = useFormStatus(form, defaultValues, sections);

  return (
    <>
      <FeaturesSettingsView
        form={form}
        defaultValues={defaultValues}
        metadata={data.metadata}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0} />
    </>
  );
};
