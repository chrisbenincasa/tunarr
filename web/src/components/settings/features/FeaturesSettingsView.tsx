import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  FieldRow,
  FieldTag,
  FormSection,
  SaveBar,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans } from '@lingui/react/macro';
import { Box, Stack, Switch, useMediaQuery } from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { useMemo } from 'react';
import {
  type FeatureFlagKey,
  type FeatureFlagMetadata,
  type FeatureFlagsFormValues,
  type FeaturesSettingsFormApi,
  featuresSettingsSections,
} from './featuresSettingsForm.ts';

export type FeaturesSettingsViewProps = {
  form: FeaturesSettingsFormApi;
  defaultValues: FeatureFlagsFormValues;
  metadata: readonly FeatureFlagMetadata[];

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const FeaturesSettingsView = ({
  form,
  defaultValues,
  metadata,
  layout,
}: FeaturesSettingsViewProps) => {
  const { theme, dense } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const sections = useMemo(
    () => featuresSettingsSections(metadata),
    [metadata],
  );
  const status = useFormStatus(form, defaultValues, sections);
  const saving = useStore(form.store, (s) => s.isSubmitting);

  const experimental = metadata.filter((m) => m.category === 'experimental');
  const escapeHatches = metadata.filter((m) => m.category === 'escape-hatch');

  const renderRows = (flags: readonly FeatureFlagMetadata[]) =>
    flags.map((meta) => {
      const key = meta.key as FeatureFlagKey;
      return (
        <form.Field key={meta.key} name={key}>
          {(field) => (
            <FieldRow
              label={meta.displayName}
              tags={
                meta.envOverride ? (
                  <FieldTag tone="neutral">
                    <Trans>Set by environment variable</Trans>
                  </FieldTag>
                ) : undefined
              }
              help={
                meta.envOverride ? (
                  <Trans>
                    {meta.description} An environment variable sets this, so it
                    can't change here.
                  </Trans>
                ) : (
                  meta.description
                )
              }
              changed={!meta.envOverride && status.isChanged(meta.key)}
              width="inline"
            >
              {(ids) => (
                <Switch
                  id={ids.controlId}
                  checked={Boolean(field.state.value)}
                  disabled={meta.envOverride}
                  onChange={(_, checked) => field.handleChange(checked)}
                  slotProps={{ input: { 'aria-describedby': ids.helpId } }}
                />
              )}
            </FieldRow>
          )}
        </form.Field>
      );
    });

  return (
    <Box
      component="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      {!phone && <PageHeader title={<Trans>Features</Trans>} />}

      <Stack spacing={dense ? 1.5 : 2.5}>
        {experimental.length > 0 && (
          <FormSection
            title={<Trans>Experimental</Trans>}
            description={
              <Trans>
                Early features. They may change or go away in a later release.
              </Trans>
            }
          >
            {renderRows(experimental)}
          </FormSection>
        )}

        {escapeHatches.length > 0 && (
          <FormSection
            title={<Trans>Escape hatches</Trans>}
            description={
              <Trans>
                Each one turns off a part of Tunarr that misbehaves on some
                systems. Leave them off unless a fix or the docs say otherwise.
              </Trans>
            }
          >
            {renderRows(escapeHatches)}
          </FormSection>
        )}
      </Stack>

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
