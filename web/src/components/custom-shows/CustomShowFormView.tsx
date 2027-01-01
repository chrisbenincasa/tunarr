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
import { useDayjs } from '@/hooks/useDayjs.ts';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Refresh, Sync, Tv, Undo } from '@mui/icons-material';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Stack,
  Switch,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import type { MediaSourceSettings, Playlist } from '@tunarr/types';
import { type ReactNode, useId, useState } from 'react';
import {
  type CustomShowFormApi,
  type CustomShowFormTab,
  type CustomShowFormValues,
  customShowFormSections,
} from './customShowForm.ts';

export type CustomShowFormViewProps = {
  form: CustomShowFormApi;
  defaultValues: CustomShowFormValues;
  isNew: boolean;
  title: ReactNode;
  isSynced: boolean;
  isSyncing?: boolean;
  lastSyncedAt?: number | null;
  syncNowPending?: boolean;
  programCount: number;
  programsDirty: boolean;
  mediaSources: readonly MediaSourceSettings[];
  externalPlaylists: readonly Playlist[];
  externalPlaylistsLoading?: boolean;
  externalPlaylistsFailed?: boolean;
  programsList: ReactNode;
  sortMenu?: ReactNode;
  renderStreamSelectionProfile: (args: {
    value: string | null;
    onChange: (id: string | null) => void;
    labelId: string;
  }) => ReactNode;
  onAddMedia: () => void;
  onResetPrograms: () => void;
  onSyncNow?: () => void;
  onCancel?: () => void;
  initialTab?: CustomShowFormTab;
  layout?: 'desktop' | 'phone';
};

export const CustomShowFormView = ({
  form,
  defaultValues,
  isNew,
  title,
  isSynced,
  isSyncing = false,
  lastSyncedAt,
  syncNowPending = false,
  programCount,
  programsDirty,
  mediaSources,
  externalPlaylists,
  externalPlaylistsLoading = false,
  externalPlaylistsFailed = false,
  programsList,
  sortMenu,
  renderStreamSelectionProfile,
  onAddMedia,
  onResetPrograms,
  onSyncNow,
  onCancel,
  initialTab = 'programs',
  layout,
}: CustomShowFormViewProps) => {
  const { t } = useLingui();
  const dayjs = useDayjs();
  const { theme } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const idPrefix = useId();
  const [tab, setTab] = useState<CustomShowFormTab>(initialTab);
  const status = useFormStatus(form, defaultValues, customShowFormSections);
  const { saving, syncEnabled, selectedMediaSourceId } = useStore(
    form.store,
    (s) => ({
      saving: s.isSubmitting,
      syncEnabled: s.values.syncEnabled,
      selectedMediaSourceId: s.values.syncMediaSourceId,
    }),
  );

  const remoteSources = mediaSources.filter((s) => s.type !== 'local');
  const totalChanges = status.changes + (programsDirty ? 1 : 0);
  const changedSections = status.changedSections + (programsDirty ? 1 : 0);
  const missingPrograms = !syncEnabled && programCount === 0;
  const effectiveErrors = status.errors + (missingPrograms ? 1 : 0);

  const tabStatus = (id: CustomShowFormTab) => {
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

      <SectionTabs<CustomShowFormTab>
        aria-label={t`Playlist sections`}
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
          {
            id: 'sync',
            label: <Trans>Sync</Trans>,
            status: tabStatus('sync'),
          },
        ]}
      />

      <SectionPanel id="programs" value={tab} idPrefix={idPrefix}>
        {isSynced && !isNew && (
          <Alert severity="info" icon={<Sync />}>
            <Trans>
              This playlist is synced with a media server playlist. Content is
              updated automatically and cannot be edited manually.
            </Trans>
          </Alert>
        )}

        <FormSection
          title={<Trans>Programming</Trans>}
          action={
            !syncEnabled ? (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {sortMenu}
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
            ) : undefined
          }
        >
          {missingPrograms && (
            <Box sx={{ px: 2, pt: 1.5 }}>
              <Typography color="error" sx={{ fontSize: 13 }}>
                <Trans>
                  Add at least one program or enable external playlist sync.
                </Trans>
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
                    Chooses audio and subtitle streams for programs scheduled
                    from this playlist.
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

      <SectionPanel id="sync" value={tab} idPrefix={idPrefix}>
        <FormSection title={<Trans>External Playlist Sync</Trans>}>
          <form.Field name="syncEnabled">
            {(field) => (
              <FieldRow
                label={<Trans>Sync with external playlist</Trans>}
                help={
                  <Trans>
                    Keep this playlist automatically mirrored from a media
                    server playlist.
                  </Trans>
                }
                changed={!isNew && status.isChanged('syncEnabled')}
                width="inline"
              >
                {(ids) => (
                  <Switch
                    id={ids.controlId}
                    checked={field.state.value}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      field.handleChange(checked);
                      if (!checked) {
                        form.setFieldValue('syncMediaSourceId', '');
                        form.setFieldValue('syncExternalPlaylistId', '');
                      }
                    }}
                  />
                )}
              </FieldRow>
            )}
          </form.Field>

          {syncEnabled && (
            <>
              <form.Field name="syncMediaSourceId">
                {(field) => {
                  const error = firstError(field.state.meta.errors);
                  return (
                    <FieldRow
                      indent
                      label={<Trans>Media Source</Trans>}
                      changed={!isNew && status.isChanged('syncMediaSourceId')}
                      error={error}
                      labelFor={false}
                    >
                      {(ids) => (
                        <Autocomplete
                          options={[...remoteSources]}
                          getOptionLabel={(opt) => opt.name}
                          value={
                            remoteSources.find(
                              (s) => s.id === field.state.value,
                            ) ?? null
                          }
                          onChange={(_, newVal) => {
                            field.handleChange(newVal?.id ?? '');
                            form.setFieldValue('syncExternalPlaylistId', '');
                          }}
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              aria-labelledby={ids.labelId}
                              error={!!error}
                            />
                          )}
                        />
                      )}
                    </FieldRow>
                  );
                }}
              </form.Field>

              {selectedMediaSourceId && (
                <form.Field name="syncExternalPlaylistId">
                  {(field) => {
                    const error =
                      firstError(field.state.meta.errors) ??
                      (externalPlaylistsFailed
                        ? t`Could not load playlists from this media source. Check the server logs for details.`
                        : undefined);
                    return (
                      <FieldRow
                        indent
                        label={<Trans>Playlist</Trans>}
                        changed={
                          !isNew && status.isChanged('syncExternalPlaylistId')
                        }
                        error={error}
                        labelFor={false}
                      >
                        {(ids) => (
                          <Autocomplete
                            options={[...externalPlaylists]}
                            getOptionLabel={(opt) => opt.title}
                            value={
                              externalPlaylists.find(
                                (p) => p.externalId === field.state.value,
                              ) ?? null
                            }
                            onChange={(_, newVal) =>
                              field.handleChange(newVal?.externalId ?? '')
                            }
                            loading={externalPlaylistsLoading}
                            renderInput={(params) => (
                              <TextField
                                {...params}
                                aria-labelledby={ids.labelId}
                                error={!!error}
                                slotProps={{
                                  input: {
                                    ...params.InputProps,
                                    endAdornment: (
                                      <>
                                        {externalPlaylistsLoading && (
                                          <CircularProgress size={20} />
                                        )}
                                        {params.InputProps.endAdornment}
                                      </>
                                    ),
                                  },
                                }}
                              />
                            )}
                          />
                        )}
                      </FieldRow>
                    );
                  }}
                </form.Field>
              )}

              {!isNew && isSynced && onSyncNow && (
                <FieldRow
                  indent
                  label={<Trans>Manual Sync</Trans>}
                  help={
                    lastSyncedAt ? (
                      <Trans>Last synced {dayjs(lastSyncedAt).fromNow()}</Trans>
                    ) : undefined
                  }
                  width="auto"
                  labelFor={false}
                >
                  <Button
                    variant="outlined"
                    startIcon={
                      syncNowPending ? (
                        <CircularProgress size={16} />
                      ) : (
                        <Refresh />
                      )
                    }
                    onClick={onSyncNow}
                    disabled={syncNowPending || isSyncing}
                  >
                    <Trans>Sync Now</Trans>
                  </Button>
                </FieldRow>
              )}
            </>
          )}
        </FormSection>
      </SectionPanel>

      {isNew ? (
        <CreateBar
          layout={phone ? 'phone' : 'desktop'}
          title={<Trans>New playlist</Trans>}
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
