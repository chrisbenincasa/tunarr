import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  FieldRow,
  FieldTag,
  firstError,
  FormSection,
  NumberField,
  SaveBar,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { Trans } from '@lingui/react/macro';
import {
  Box,
  Button,
  Stack,
  Switch,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import {
  defaultHdhrFormValues,
  differsFromHdhrDefaults,
  type HdhrSettingsFormApi,
  type HdhrSettingsFormValues,
  hdhrSettingsSections,
} from './hdhrSettingsForm.ts';

export type HdhrSettingsViewProps = {
  form: HdhrSettingsFormApi;
  defaultValues: HdhrSettingsFormValues;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const HdhrSettingsView = ({
  form,
  defaultValues,
  layout,
}: HdhrSettingsViewProps) => {
  const theme = useTheme();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const status = useFormStatus(form, defaultValues, hdhrSettingsSections);
  const { saving, values } = useStore(form.store, (s) => ({
    saving: s.isSubmitting,
    values: s.values,
  }));

  const showRestoreDefaults = differsFromHdhrDefaults(values);

  const handleRestoreDefaults = () => {
    form.setFieldValue(
      'autoDiscoveryEnabled',
      defaultHdhrFormValues.autoDiscoveryEnabled,
    );
    form.setFieldValue('tunerCount', defaultHdhrFormValues.tunerCount);
  };

  const restoreButton = showRestoreDefaults ? (
    <Button variant="outlined" onClick={handleRestoreDefaults}>
      <Trans>Restore defaults</Trans>
    </Button>
  ) : undefined;

  return (
    <Box
      component="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      {!phone ? (
        <PageHeader title={<Trans>HDHR</Trans>} actions={restoreButton} />
      ) : (
        restoreButton && (
          <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}>
            {restoreButton}
          </Stack>
        )
      )}

      <FormSection
        title={<Trans>HDHomeRun tuner</Trans>}
        description={
          <Trans>
            Plex, Jellyfin and Emby can add Tunarr as a network TV tuner.
          </Trans>
        }
      >
        <form.Field name="autoDiscoveryEnabled">
          {(field) => (
            <FieldRow
              label={<Trans>Network Discovery (SSDP)</Trans>}
              tags={
                <FieldTag tone="warning">
                  <Trans>Restart required</Trans>
                </FieldTag>
              }
              help={
                <Trans>
                  Lets apps on your network find Tunarr on their own. Turn it
                  off if you add Tunarr by its address.
                </Trans>
              }
              changed={status.isChanged('autoDiscoveryEnabled')}
              width="inline"
            >
              {(ids) => (
                <Switch
                  id={ids.controlId}
                  checked={field.state.value}
                  onChange={(_, checked) => field.handleChange(checked)}
                  slotProps={{ input: { 'aria-describedby': ids.helpId } }}
                />
              )}
            </FieldRow>
          )}
        </form.Field>

        <form.Field name="tunerCount">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Tuner Count</Trans>}
                help={
                  <Trans>
                    How many channels apps can watch at once through the tuner.
                  </Trans>
                }
                changed={status.isChanged('tunerCount')}
                error={error}
              >
                {(ids) => (
                  <NumberField
                    id={ids.controlId}
                    width={120}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    invalid={!!error}
                    describedBy={error ? ids.errorId : ids.helpId}
                  />
                )}
              </FieldRow>
            );
          }}
        </form.Field>
      </FormSection>

      <SaveBar
        layout={phone ? 'phone' : 'desktop'}
        changes={status.changes}
        errors={status.errors}
        saving={saving}
        notes={
          status.isChanged('autoDiscoveryEnabled') ? (
            <Trans>Restart Tunarr to apply the discovery change.</Trans>
          ) : undefined
        }
        onSave={() => void form.handleSubmit()}
        onReset={() => form.reset()}
      />
    </Box>
  );
};
