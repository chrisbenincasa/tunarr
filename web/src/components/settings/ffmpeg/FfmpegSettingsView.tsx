import { NumberField } from '@/components/settings/general/GeneralSettingsFields.tsx';
import { MonoText } from '@/components/ui/MonoText.tsx';
import { PageHeader } from '@/components/ui/PageHeader.tsx';
import { Segmented } from '@/components/ui/Segmented.tsx';
import {
  FieldRow,
  FormSection,
  SaveBar,
  SectionPanel,
  SectionTabs,
  sectionTabStatus,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  Button,
  MenuItem,
  Link as MuiLink,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { Link } from '@tanstack/react-router';
import type { FfmpegSettings } from '@tunarr/types';
import type { VersionApiResponse } from '@tunarr/types/api';
import { FfmpegLogLevels } from '@tunarr/types/schemas';
import { isNonEmptyString } from '@tunarr/shared/util';
import { capitalize } from 'lodash-es';
import { type ReactNode, useId, useState } from 'react';
import {
  type FfmpegLogMethod,
  type FfmpegSettingsFormApi,
  type FfmpegSettingsFormValues,
  defaultFfmpegFormValues,
  differsFromFfmpegDefaults,
  ffmpegSettingsSections,
  firstFormError,
} from './ffmpegSettingsForm.ts';

// The server reports this version when it can't run the configured ffmpeg or
// can't read a version from its output.
const UnknownFfmpegVersion = 'unknown';

export type FfmpegSettingsTab =
  | 'general'
  | 'logging'
  | 'subtitles'
  | 'remoteTools';

export type FfmpegSettingsViewProps = {
  form: FfmpegSettingsFormApi;
  defaultValues: FfmpegSettingsFormValues;
  isInContainer: boolean;
  ffmpegVersion?: string;
  ffmpegError?: VersionApiResponse['ffmpegError'];
  remoteToolsPanel?: ReactNode;
  initialTab?: FfmpegSettingsTab;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const FfmpegSettingsView = ({
  form,
  defaultValues,
  isInContainer,
  ffmpegVersion,
  ffmpegError,
  remoteToolsPanel,
  initialTab = 'general',
  layout,
}: FfmpegSettingsViewProps) => {
  const { t } = useLingui();
  const { theme } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const idPrefix = useId();
  const [tab, setTab] = useState<FfmpegSettingsTab>(initialTab);
  const status = useFormStatus(form, defaultValues, ffmpegSettingsSections);
  const { saving, values } = useStore(form.store, (s) => ({
    saving: s.isSubmitting,
    values: s.values,
  }));

  const showRestoreDefaults = differsFromFfmpegDefaults(values, isInContainer);

  const handleRestoreDefaults = () => {
    if (!isInContainer) {
      form.setFieldValue(
        'general.ffmpegExecutablePath',
        defaultFfmpegFormValues.general.ffmpegExecutablePath,
      );
      form.setFieldValue(
        'general.ffprobeExecutablePath',
        defaultFfmpegFormValues.general.ffprobeExecutablePath,
      );
    }
    form.setFieldValue(
      'general.transcodeDirectory',
      defaultFfmpegFormValues.general.transcodeDirectory,
    );
    form.setFieldValue(
      'general.hlsDirectOutputFormat',
      defaultFfmpegFormValues.general.hlsDirectOutputFormat,
    );
    form.setFieldValue(
      'logging.logMethod',
      defaultFfmpegFormValues.logging.logMethod,
    );
    form.setFieldValue(
      'logging.logLevel',
      defaultFfmpegFormValues.logging.logLevel,
    );
    form.setFieldValue(
      'logging.fileLogRetentionCount',
      defaultFfmpegFormValues.logging.fileLogRetentionCount,
    );
    form.setFieldValue(
      'subtitles.enableSubtitleExtraction',
      defaultFfmpegFormValues.subtitles.enableSubtitleExtraction,
    );
  };

  const restoreButton = showRestoreDefaults ? (
    <Button variant="outlined" onClick={handleRestoreDefaults}>
      <Trans>Restore defaults</Trans>
    </Button>
  ) : undefined;

  const tabs: Array<{
    id: FfmpegSettingsTab;
    label: ReactNode;
    status?: ReturnType<typeof sectionTabStatus>;
  }> = [
    {
      id: 'general',
      label: <Trans>General</Trans>,
      status: sectionTabStatus(status.sections.general),
    },
    {
      id: 'logging',
      label: <Trans>Logging</Trans>,
      status: sectionTabStatus(status.sections.logging),
    },
    {
      id: 'subtitles',
      label: <Trans>Subtitles</Trans>,
      status: sectionTabStatus(status.sections.subtitles),
    },
  ];
  if (remoteToolsPanel) {
    tabs.push({
      id: 'remoteTools',
      label: <Trans>Remote tools</Trans>,
    });
  }

  return (
    <>
      {!phone ? (
        <PageHeader title={<Trans>FFmpeg</Trans>} actions={restoreButton} />
      ) : (
        restoreButton && (
          <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}>
            {restoreButton}
          </Stack>
        )
      )}

      <SectionTabs
        aria-label={t`FFmpeg settings sections`}
        idPrefix={idPrefix}
        value={tab}
        onChange={setTab}
        tabs={tabs}
      />

      <Box
        component="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <SectionPanel idPrefix={idPrefix} id="general" value={tab}>
          <FormSection aria-label={t`General`}>
            {!isInContainer && (
              <>
                <form.Field name="general.ffmpegExecutablePath">
                  {(field) => {
                    const changed = status.isChanged(
                      'general.ffmpegExecutablePath',
                    );
                    return (
                      <FieldRow
                        label={<Trans>FFmpeg Executable</Trans>}
                        help={
                          <Trans>
                            Version 9.1 or newer works best, such as the
                            ErsatzTV-ffmpeg build.
                          </Trans>
                        }
                        changed={changed}
                      >
                        {(ids) => (
                          <>
                            <TextField
                              id={ids.controlId}
                              fullWidth
                              value={field.state.value}
                              onChange={(e) =>
                                field.handleChange(e.target.value)
                              }
                              onBlur={field.handleBlur}
                              sx={{
                                '& input': {
                                  fontFamily: theme.typography.mono.fontFamily,
                                },
                              }}
                              slotProps={{
                                htmlInput: { 'aria-describedby': ids.helpId },
                              }}
                            />
                            {(changed || isNonEmptyString(ffmpegVersion)) && (
                              <Typography
                                color="text.secondary"
                                sx={{
                                  mt: 0.75,
                                  fontSize: 12,
                                  fontFamily: theme.typography.mono.fontFamily,
                                }}
                              >
                                {changed ? (
                                  <Trans>Checked when you save</Trans>
                                ) : ffmpegError?.reason === 'not_found' ? (
                                  <Trans>FFmpeg not found at this path</Trans>
                                ) : ffmpegError ? (
                                  <Trans>
                                    Found ffmpeg, but could not run it:{' '}
                                    {ffmpegError.message}
                                  </Trans>
                                ) : ffmpegVersion === UnknownFfmpegVersion ? (
                                  <Trans>
                                    Found ffmpeg, but could not read its version
                                  </Trans>
                                ) : (
                                  <Trans>Found ffmpeg {ffmpegVersion}</Trans>
                                )}
                              </Typography>
                            )}
                          </>
                        )}
                      </FieldRow>
                    );
                  }}
                </form.Field>

                <form.Field name="general.ffprobeExecutablePath">
                  {(field) => {
                    const changed = status.isChanged(
                      'general.ffprobeExecutablePath',
                    );
                    return (
                      <FieldRow
                        label={<Trans>FFprobe Executable</Trans>}
                        help={
                          <Trans>
                            Version 9.1 or newer works best, such as the
                            ErsatzTV-ffmpeg build.
                          </Trans>
                        }
                        changed={changed}
                      >
                        {(ids) => (
                          <>
                            <TextField
                              id={ids.controlId}
                              fullWidth
                              value={field.state.value}
                              onChange={(e) =>
                                field.handleChange(e.target.value)
                              }
                              onBlur={field.handleBlur}
                              sx={{
                                '& input': {
                                  fontFamily: theme.typography.mono.fontFamily,
                                },
                              }}
                              slotProps={{
                                htmlInput: { 'aria-describedby': ids.helpId },
                              }}
                            />
                            {changed && (
                              <Typography
                                color="text.secondary"
                                sx={{
                                  mt: 0.75,
                                  fontSize: 12,
                                  fontFamily: theme.typography.mono.fontFamily,
                                }}
                              >
                                <Trans>Checked when you save</Trans>
                              </Typography>
                            )}
                          </>
                        )}
                      </FieldRow>
                    );
                  }}
                </form.Field>
              </>
            )}

            <form.Field name="general.transcodeDirectory">
              {(field) => (
                <FieldRow
                  label={<Trans>Transcode Folder</Trans>}
                  help={
                    <Trans>
                      Where HLS segments go while transcoding. Tunarr creates
                      the folder but not its parents. Running streams keep the
                      old folder until they end.
                    </Trans>
                  }
                  changed={status.isChanged('general.transcodeDirectory')}
                >
                  {(ids) => (
                    <TextField
                      id={ids.controlId}
                      fullWidth
                      placeholder={t`Tunarr's working folder`}
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      sx={{
                        '& input': {
                          fontFamily: theme.typography.mono.fontFamily,
                        },
                      }}
                      slotProps={{
                        htmlInput: { 'aria-describedby': ids.helpId },
                      }}
                    />
                  )}
                </FieldRow>
              )}
            </form.Field>

            <form.Field name="general.hlsDirectOutputFormat">
              {(field) => (
                <FieldRow
                  label={<Trans>HLS Direct Format</Trans>}
                  help={
                    <Trans>
                      The container for channels that use HLS Direct.
                    </Trans>
                  }
                  changed={status.isChanged('general.hlsDirectOutputFormat')}
                  labelFor={false}
                >
                  {(ids) => (
                    <Select<FfmpegSettings['hlsDirectOutputFormat']>
                      labelId={ids.labelId}
                      fullWidth
                      value={field.state.value}
                      onChange={(e) =>
                        field.handleChange(
                          e.target
                            .value as FfmpegSettings['hlsDirectOutputFormat'],
                        )
                      }
                      inputProps={{ 'aria-describedby': ids.helpId }}
                    >
                      <MenuItem value="mkv">MKV</MenuItem>
                      <MenuItem value="mp4">MP4</MenuItem>
                      <MenuItem value="mpegts">MPEG-TS</MenuItem>
                    </Select>
                  )}
                </FieldRow>
              )}
            </form.Field>

            <FieldRow
              label={<Trans>Transcode Configs</Trans>}
              help={
                <Trans>Each channel uses one. They live under Profiles.</Trans>
              }
              width="auto"
            >
              <Button
                variant="outlined"
                component={Link}
                to="/profiles/transcode"
              >
                <Trans>Open Profiles → Transcode configs</Trans>
              </Button>
            </FieldRow>
          </FormSection>
        </SectionPanel>

        <SectionPanel idPrefix={idPrefix} id="logging" value={tab}>
          <FormSection aria-label={t`Logging`}>
            <form.Field name="logging.logMethod">
              {(field) => (
                <FieldRow
                  label={<Trans>Log Method</Trans>}
                  help={
                    <Trans>
                      File writes one log per ffmpeg run to Tunarr's log folder.
                      A background task deletes old ones.
                    </Trans>
                  }
                  changed={status.isChanged('logging.logMethod')}
                  width="auto"
                  labelFor={false}
                >
                  <Segmented<FfmpegLogMethod>
                    aria-label={t`Log Method`}
                    value={field.state.value}
                    onChange={(next) => field.handleChange(next)}
                    options={[
                      { value: 'disable', label: <Trans>Off</Trans> },
                      { value: 'console', label: <Trans>Console</Trans> },
                      { value: 'file', label: <Trans>File</Trans> },
                    ]}
                  />
                </FieldRow>
              )}
            </form.Field>

            {values.logging.logMethod !== 'disable' && (
              <form.Field name="logging.logLevel">
                {(field) => (
                  <FieldRow
                    indent
                    label={<Trans>Log Level</Trans>}
                    help={
                      <Trans>
                        Passed to ffmpeg as <MonoText>-loglevel</MonoText>.{' '}
                        <MuiLink
                          target="_blank"
                          rel="noreferrer"
                          href="https://ffmpeg.org/ffmpeg.html#:~:text=%2Dloglevel%20%5Bflags%2B%5Dloglevel%20%7C%20%2Dv%20%5Bflags%2B%5Dloglevel"
                        >
                          FFmpeg docs
                        </MuiLink>
                      </Trans>
                    }
                    changed={status.isChanged('logging.logLevel')}
                    labelFor={false}
                  >
                    {(ids) => (
                      <Select<FfmpegSettings['logLevel']>
                        labelId={ids.labelId}
                        fullWidth
                        value={field.state.value}
                        onChange={(e) =>
                          field.handleChange(
                            e.target.value as FfmpegSettings['logLevel'],
                          )
                        }
                        inputProps={{ 'aria-describedby': ids.helpId }}
                      >
                        {FfmpegLogLevels.map((level) => (
                          <MenuItem key={level} value={level}>
                            {capitalize(level)}
                          </MenuItem>
                        ))}
                      </Select>
                    )}
                  </FieldRow>
                )}
              </form.Field>
            )}

            <form.Field name="logging.fileLogRetentionCount">
              {(field) => {
                const error = firstFormError(field.state.meta.errors);
                return (
                  <FieldRow
                    label={<Trans>Log Files to Keep</Trans>}
                    help={
                      <Trans>
                        Tunarr deletes the oldest ffmpeg report and error log
                        files beyond this count every hour, whatever the log
                        method.
                      </Trans>
                    }
                    changed={status.isChanged('logging.fileLogRetentionCount')}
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
        </SectionPanel>

        <SectionPanel idPrefix={idPrefix} id="subtitles" value={tab}>
          <FormSection aria-label={t`Subtitles`}>
            <form.Field name="subtitles.enableSubtitleExtraction">
              {(field) => (
                <FieldRow
                  label={<Trans>Extract Embedded Subtitles</Trans>}
                  help={
                    <Trans>
                      Scans upcoming programs for text subtitles inside the
                      video file and saves them to a local cache. Burning in
                      text subtitles needs this.
                    </Trans>
                  }
                  changed={status.isChanged(
                    'subtitles.enableSubtitleExtraction',
                  )}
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
        </SectionPanel>

        <SaveBar
          layout={phone ? 'phone' : 'desktop'}
          changes={status.changes}
          changedSections={status.changedSections}
          errors={status.errors}
          saving={saving}
          onSave={() => void form.handleSubmit()}
          onReset={() => form.reset()}
        />
      </Box>

      {remoteToolsPanel && (
        <SectionPanel idPrefix={idPrefix} id="remoteTools" value={tab}>
          {remoteToolsPanel}
        </SectionPanel>
      )}
    </>
  );
};
