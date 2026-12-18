import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  FieldRow,
  firstError,
  FormSection,
  NumberField,
  SaveBar,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  Button,
  Stack,
  Switch,
  TextField,
  useMediaQuery,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import {
  defaultXmlTvFormValues,
  differsFromXmlTvDefaults,
  type XmlTvSettingsFormApi,
  type XmlTvSettingsFormValues,
  xmlTvSettingsSections,
} from './xmlTvSettingsForm.ts';

export type XmlTvSettingsViewProps = {
  form: XmlTvSettingsFormApi;
  defaultValues: XmlTvSettingsFormValues;
  guideUrl: string;
  outputPath: string;
  onCopyGuideUrl: () => void;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const XmlTvSettingsView = ({
  form,
  defaultValues,
  guideUrl,
  outputPath,
  onCopyGuideUrl,
  layout,
}: XmlTvSettingsViewProps) => {
  const { t } = useLingui();
  const { theme, tokens } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const status = useFormStatus(form, defaultValues, xmlTvSettingsSections);
  const { saving, values } = useStore(form.store, (s) => ({
    saving: s.isSubmitting,
    values: s.values,
  }));

  const showRestoreDefaults = differsFromXmlTvDefaults(values);

  const handleRestoreDefaults = () => {
    form.setFieldValue(
      'programmingHours',
      defaultXmlTvFormValues.programmingHours,
    );
    form.setFieldValue('refreshHours', defaultXmlTvFormValues.refreshHours);
    form.setFieldValue('useShowPoster', defaultXmlTvFormValues.useShowPoster);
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
        <PageHeader title={<Trans>XMLTV</Trans>} actions={restoreButton} />
      ) : (
        restoreButton && (
          <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}>
            {restoreButton}
          </Stack>
        )
      )}

      <FormSection aria-label={t`XMLTV`}>
        <FieldRow
          label={<Trans>Guide URL</Trans>}
          help={
            <Trans>
              Give this address to Plex, Jellyfin or Emby. Don't point them at
              the file on disk.
            </Trans>
          }
        >
          <Stack
            direction="row"
            alignItems="center"
            gap={1}
            sx={{ minWidth: 0 }}
          >
            <Box
              component="code"
              sx={{
                flex: 1,
                minWidth: 0,
                overflowWrap: 'anywhere',
                fontFamily: theme.typography.mono.fontFamily,
                fontSize: 13,
                px: 1.5,
                py: 1,
                border: `1px dashed ${tokens.borderStrong}`,
                borderRadius: `${theme.sizes.radiusControl}px`,
                backgroundColor: tokens.surfaceRaised,
              }}
            >
              {guideUrl}
            </Box>
            <Button
              variant="outlined"
              onClick={onCopyGuideUrl}
              sx={{ flex: 'none' }}
            >
              <Trans>Copy</Trans>
            </Button>
          </Stack>
        </FieldRow>

        <FieldRow
          label={<Trans>Guide File</Trans>}
          help={
            <Trans>
              Change this in settings.json, in the Tunarr data folder.
            </Trans>
          }
        >
          {(ids) => (
            <TextField
              id={ids.controlId}
              fullWidth
              value={outputPath}
              sx={{
                '& .MuiOutlinedInput-root': {
                  backgroundColor: tokens.surfaceRaised,
                },
                '& input': {
                  fontFamily: theme.typography.mono.fontFamily,
                  color: tokens.textMuted,
                },
              }}
              slotProps={{
                input: { readOnly: true },
                htmlInput: { 'aria-describedby': ids.helpId },
              }}
            />
          )}
        </FieldRow>

        <form.Field name="programmingHours">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Guide Length (hours)</Trans>}
                help={<Trans>How far ahead the guide lists programs.</Trans>}
                changed={status.isChanged('programmingHours')}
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

        <form.Field name="refreshHours">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Rebuild Every (hours)</Trans>}
                help={
                  <Trans>How often Tunarr writes a fresh guide file.</Trans>
                }
                changed={status.isChanged('refreshHours')}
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

        <form.Field name="useShowPoster">
          {(field) => (
            <FieldRow
              label={<Trans>Use Show Posters</Trans>}
              help={
                <Trans>
                  Episodes show their show's poster instead of their own image.
                </Trans>
              }
              changed={status.isChanged('useShowPoster')}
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
      </FormSection>

      <SaveBar
        layout={phone ? 'phone' : 'desktop'}
        changes={status.changes}
        errors={status.errors}
        saving={saving}
        onSave={() => void form.handleSubmit()}
        onReset={() => form.reset()}
      />
    </Box>
  );
};
