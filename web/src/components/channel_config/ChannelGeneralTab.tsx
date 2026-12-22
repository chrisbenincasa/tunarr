import TunarrLogo from '@/components/TunarrLogo.tsx';
import { FileUploadInput } from '@/components/settings/FileUploadInput.tsx';
import {
  FieldRow,
  FormSection,
  type FormStatus,
  NumberField,
  firstError,
} from '@/components/ui/patterns/Form';
import { useDayjs } from '@/hooks/useDayjs.ts';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import ClearIcon from '@mui/icons-material/Clear';
import HideImageOutlinedIcon from '@mui/icons-material/HideImageOutlined';
import RestoreIcon from '@mui/icons-material/Restore';
import {
  Box,
  IconButton,
  Stack,
  Switch,
  TextField,
  Tooltip,
} from '@mui/material';
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker';
import { useStore } from '@tanstack/react-form';
import { useCallback } from 'react';
import {
  type ChannelFormApi,
  type ChannelFormTab,
  updateAutoChannelName,
} from './channelForm.ts';

export type ChannelScheduleState = {
  locked: boolean;
  rebuilding: boolean;
  failed: boolean;
};

export type ChannelGeneralTabProps = {
  form: ChannelFormApi;
  status: FormStatus<ChannelFormTab>;
  isNew: boolean;
  channelId: string;
  scheduleState: ChannelScheduleState;
  onUploadImage: (file: File, filename: string) => Promise<string>;
};

export const ChannelGeneralTab = ({
  form,
  status,
  isNew,
  channelId,
  scheduleState,
  onUploadImage,
}: ChannelGeneralTabProps) => {
  const { t } = useLingui();
  const dayjs = useDayjs();
  const { theme, dense } = useThemeTokens();
  const icon = useStore(form.store, (s) => s.values.icon);

  const uploadIcon = useCallback(
    (file: File) => {
      const idx = file.name.lastIndexOf('.');
      const newName =
        idx === -1
          ? `${channelId}_icon`
          : `${channelId}_icon.${file.name.slice(idx + 1)}`;
      return onUploadImage(file, newName);
    },
    [channelId, onUploadImage],
  );

  const startTimeHelp = scheduleState.rebuilding ? (
    <Trans>
      This channel rebuilds its schedule each cycle, so the schedule moves the
      start time forward as programs air.
    </Trans>
  ) : scheduleState.failed ? (
    <Trans>
      The channel's schedule didn't load, so the start time can't be changed.
      Reload the page to try again.
    </Trans>
  ) : undefined;

  return (
    <>
      <FormSection title={<Trans>General</Trans>}>
        <form.Field name="number">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Channel Number</Trans>}
                changed={!isNew && status.isChanged('number')}
                error={error}
              >
                {(ids) => (
                  <NumberField
                    id={ids.controlId}
                    value={field.state.value}
                    onChange={(next) => {
                      field.handleChange(next);
                      const currentName = form.getFieldValue('name');
                      const updated = updateAutoChannelName(currentName, next);
                      if (updated !== currentName) {
                        form.setFieldValue('name', updated);
                      }
                    }}
                    onBlur={field.handleBlur}
                    invalid={!!error}
                    describedBy={error ? ids.errorId : undefined}
                  />
                )}
              </FieldRow>
            );
          }}
        </form.Field>

        <form.Field name="name">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Channel Name</Trans>}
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

        <form.Field name="groupTitle">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Channel Group</Trans>}
                help={
                  <Trans>
                    Used by IPTV clients to categorize channels. Leave it as
                    'tunarr' if you don't need grouping.
                  </Trans>
                }
                changed={!isNew && status.isChanged('groupTitle')}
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
                        'aria-describedby': error ? ids.errorId : ids.helpId,
                        'aria-invalid': !!error,
                      },
                    }}
                  />
                )}
              </FieldRow>
            );
          }}
        </form.Field>

        <form.Field name="startTime">
          {(field) => (
            <FieldRow
              label={<Trans>Programming Start</Trans>}
              help={startTimeHelp}
              changed={!isNew && status.isChanged('startTime')}
              labelFor={false}
            >
              {(ids) => (
                <DateTimePicker
                  disabled={scheduleState.locked}
                  value={dayjs(field.state.value)}
                  onChange={(newDateTime) => {
                    if (newDateTime && newDateTime.isValid()) {
                      field.handleChange(+newDateTime);
                    }
                  }}
                  slotProps={{
                    textField: {
                      fullWidth: true,
                      size: dense ? 'small' : 'medium',
                      onBlur: field.handleBlur,
                      inputProps: {
                        'aria-labelledby': ids.labelId,
                        'aria-describedby': startTimeHelp
                          ? ids.helpId
                          : undefined,
                      },
                      sx: {
                        '& input': {
                          fontFamily: theme.typography.mono.fontFamily,
                        },
                      },
                    },
                  }}
                />
              )}
            </FieldRow>
          )}
        </form.Field>

        <form.Field name="icon.path">
          {(field) => {
            const hasIcon = !!icon.path;
            const showDefaultLogo =
              !hasIcon && icon.useDefaultIconFallback !== false;

            return (
              <FieldRow
                label={<Trans>Channel Icon</Trans>}
                help={
                  <Trans>
                    Upload an image or paste an http(s) URL for the channel
                    thumbnail.
                  </Trans>
                }
                changed={!isNew && status.isChanged('icon')}
                labelFor={false}
              >
                {(ids) => (
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <Box
                      sx={{
                        width: 56,
                        height: 44,
                        flexShrink: 0,
                        borderRadius: 1,
                        border: 1,
                        borderStyle:
                          hasIcon || showDefaultLogo ? 'solid' : 'dashed',
                        borderColor: 'divider',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                        p: showDefaultLogo ? 0.5 : 0,
                      }}
                    >
                      {hasIcon ? (
                        <Box
                          component="img"
                          src={icon.path}
                          alt=""
                          sx={{
                            maxWidth: '100%',
                            maxHeight: '100%',
                            objectFit: 'contain',
                          }}
                        />
                      ) : showDefaultLogo ? (
                        <TunarrLogo
                          style={{ maxWidth: '100%', maxHeight: '100%' }}
                        />
                      ) : (
                        <HideImageOutlinedIcon
                          sx={{ fontSize: 22, color: 'text.disabled' }}
                        />
                      )}
                    </Box>

                    <FileUploadInput
                      FormControlProps={{ fullWidth: true }}
                      InputProps={{
                        inputProps: {
                          'aria-labelledby': ids.labelId,
                          'aria-describedby': ids.helpId,
                        },
                      }}
                      accept="image/*"
                      upload={uploadIcon}
                      label={t`Thumbnail URL`}
                      value={field.state.value ?? ''}
                      onFormValueChange={(newPath) => {
                        field.handleChange(newPath);
                        if (newPath) {
                          form.setFieldValue(
                            'icon.useDefaultIconFallback',
                            true,
                          );
                        }
                      }}
                      onUploadError={console.error}
                    />

                    {hasIcon || showDefaultLogo ? (
                      <Tooltip title={t`Remove icon`}>
                        <IconButton
                          aria-label={t`Remove channel icon`}
                          onClick={() => {
                            field.handleChange('');
                            form.setFieldValue(
                              'icon.useDefaultIconFallback',
                              false,
                            );
                          }}
                        >
                          <ClearIcon />
                        </IconButton>
                      </Tooltip>
                    ) : (
                      <Tooltip title={t`Restore default logo`}>
                        <IconButton
                          aria-label={t`Restore default channel logo`}
                          onClick={() =>
                            form.setFieldValue(
                              'icon.useDefaultIconFallback',
                              true,
                            )
                          }
                        >
                          <RestoreIcon />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                )}
              </FieldRow>
            );
          }}
        </form.Field>
      </FormSection>

      <FormSection title={<Trans>On-Demand</Trans>}>
        <form.Field name="onDemand.enabled">
          {(field) => (
            <FieldRow
              label={<Trans>Enable On-Demand</Trans>}
              help={
                <Trans>
                  On-Demand channels resume from where you left off. Programming
                  pauses when nobody is watching, and the TV Guide stays empty
                  while inactive.
                </Trans>
              }
              changed={!isNew && status.isChanged('onDemand')}
              width="inline"
            >
              {(ids) => (
                <Switch
                  id={ids.controlId}
                  checked={field.state.value}
                  onChange={(e) => field.handleChange(e.target.checked)}
                  slotProps={{
                    input: { 'aria-describedby': ids.helpId },
                  }}
                />
              )}
            </FieldRow>
          )}
        </form.Field>
      </FormSection>
    </>
  );
};
