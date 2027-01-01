import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  CreateBar,
  FieldRow,
  FormSection,
  SaveBar,
  SectionPanel,
  SectionTabs,
  firstError,
  sectionTabStatus,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Delete, Tv, Undo } from '@mui/icons-material';
import {
  Box,
  Button,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { type ReactNode, useId, useState } from 'react';
import {
  type FillerListFormApi,
  type FillerListFormTab,
  type FillerListFormValues,
  fillerListFormSections,
} from './fillerListForm.ts';

export type FillerListFormViewProps = {
  form: FillerListFormApi;
  defaultValues: FillerListFormValues;
  isNew: boolean;
  title: ReactNode;
  programCount: number;
  programsDirty: boolean;
  programsList: ReactNode;
  renderStreamSelectionProfile: (args: {
    value: string | null;
    onChange: (id: string | null) => void;
    labelId: string;
  }) => ReactNode;
  onAddMedia: () => void;
  onClearAllPrograms: () => void;
  onResetPrograms: () => void;
  onCancel?: () => void;
  initialTab?: FillerListFormTab;
  layout?: 'desktop' | 'phone';
};

export const FillerListFormView = ({
  form,
  defaultValues,
  isNew,
  title,
  programCount,
  programsDirty,
  programsList,
  renderStreamSelectionProfile,
  onAddMedia,
  onClearAllPrograms,
  onResetPrograms,
  onCancel,
  initialTab = 'programs',
  layout,
}: FillerListFormViewProps) => {
  const { t } = useLingui();
  const { theme } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const idPrefix = useId();
  const [tab, setTab] = useState<FillerListFormTab>(initialTab);
  const status = useFormStatus(form, defaultValues, fillerListFormSections);
  const saving = useStore(form.store, (s) => s.isSubmitting);

  const totalChanges = status.changes + (programsDirty ? 1 : 0);
  const changedSections = status.changedSections + (programsDirty ? 1 : 0);
  const missingPrograms = programCount === 0;
  const effectiveErrors = status.errors + (missingPrograms ? 1 : 0);

  const tabStatus = (id: FillerListFormTab) => {
    const section = status.sections[id];
    const hasProgramsError = id === 'programs' && missingPrograms;
    const hasProgramsChange = id === 'programs' && programsDirty;
    if (isNew) {
      return section.errors > 0 || hasProgramsError ? 'error' : undefined;
    }
    if (hasProgramsError) {
      return 'error';
    }
    if (hasProgramsChange) {
      return 'changed';
    }
    return sectionTabStatus(section);
  };

  return (
    <Box
      component="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (effectiveErrors === 0) {
          void form.handleSubmit();
        }
      }}
    >
      {!phone && <PageHeader title={title} />}

      <SectionTabs<FillerListFormTab>
        aria-label={t`Filler list sections`}
        idPrefix={idPrefix}
        value={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'programs',
            label: <Trans>Programs</Trans>,
            status: tabStatus('programs'),
          },
          {
            id: 'general',
            label: <Trans>General</Trans>,
            status: tabStatus('general'),
          },
        ]}
      />

      <SectionPanel id="programs" value={tab} idPrefix={idPrefix}>
        <FormSection
          title={<Trans>Programming</Trans>}
          action={
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button
                variant="outlined"
                size="small"
                startIcon={<Delete />}
                onClick={onClearAllPrograms}
                disabled={programCount === 0}
              >
                <Trans>Clear All</Trans>
              </Button>
              {programsDirty && (
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<Undo />}
                  onClick={onResetPrograms}
                >
                  <Trans>Reset</Trans>
                </Button>
              )}
              <Button
                variant="contained"
                size="small"
                startIcon={<Tv />}
                onClick={onAddMedia}
              >
                <Trans>Add Media</Trans>
              </Button>
            </Stack>
          }
        >
          {missingPrograms && (
            <Box sx={{ px: 2, pt: 1.5 }}>
              <Typography color="error" sx={{ fontSize: 13 }}>
                <Trans>Add at least one program to this filler list.</Trans>
              </Typography>
            </Box>
          )}
          {programsList}
        </FormSection>
      </SectionPanel>

      <SectionPanel id="general" value={tab} idPrefix={idPrefix}>
        <FormSection title={<Trans>General</Trans>}>
          <form.Field name="name">
            {(field) => {
              const error = firstError(field.state.meta.errors);
              return (
                <FieldRow
                  label={<Trans>Name</Trans>}
                  changed={!isNew && status.isChanged('name')}
                  error={error}
                >
                  {(ids) => (
                    <TextField
                      id={ids.controlId}
                      fullWidth
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      error={!!error}
                      slotProps={{
                        htmlInput: {
                          'aria-describedby': error ? ids.errorId : undefined,
                          'aria-invalid': !!error,
                        },
                      }}
                    />
                  )}
                </FieldRow>
              );
            }}
          </form.Field>

          <form.Field name="streamSelectionProfileId">
            {(field) => (
              <FieldRow
                label={<Trans>Stream Selection Profile</Trans>}
                help={
                  <Trans>
                    Chooses audio and subtitle streams when programs from this
                    list play as filler.
                  </Trans>
                }
                changed={!isNew && status.isChanged('streamSelectionProfileId')}
                labelFor={false}
              >
                {(ids) =>
                  renderStreamSelectionProfile({
                    value: field.state.value,
                    onChange: (id) => field.handleChange(id),
                    labelId: ids.labelId,
                  })
                }
              </FieldRow>
            )}
          </form.Field>
        </FormSection>
      </SectionPanel>

      {isNew ? (
        <CreateBar
          layout={phone ? 'phone' : 'desktop'}
          title={<Trans>New filler list</Trans>}
          errors={effectiveErrors}
          creating={saving}
          onCreate={() => void form.handleSubmit()}
          onCancel={() => onCancel?.()}
        />
      ) : (
        <SaveBar
          layout={phone ? 'phone' : 'desktop'}
          changes={totalChanges}
          changedSections={changedSections}
          errors={effectiveErrors}
          saving={saving}
          onSave={() => void form.handleSubmit()}
          onReset={() => {
            form.reset();
            onResetPrograms();
          }}
        />
      )}
    </Box>
  );
};
