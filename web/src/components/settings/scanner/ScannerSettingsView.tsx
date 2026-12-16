import { FilterChip } from '@/components/ui/FilterChip.tsx';
import { MonoText } from '@/components/ui/MonoText.tsx';
import { PageHeader } from '@/components/ui/PageHeader.tsx';
import { Segmented } from '@/components/ui/Segmented.tsx';
import {
  FieldRow,
  FormSection,
  SaveBar,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { useDayjs } from '@/hooks/useDayjs.ts';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { TimePicker } from '@mui/x-date-pickers';
import { useStore } from '@tanstack/react-form';
import {
  type LibraryScanSchedule,
  LibraryScanIntervalHours,
} from '@tunarr/types/schemas';
import { isNumber, range } from 'lodash-es';
import { useMemo } from 'react';
import {
  type ScanScheduleFormValues,
  type ScannerSettingsFormApi,
  firstFormError,
  intervalSlotHours,
  isLibraryScanIntervalHour,
  previewNextScanTime,
  scannerSettingsSections,
} from './scannerSettingsForm.ts';

export type ScannerSettingsViewProps = {
  form: ScannerSettingsFormApi;
  defaultValues: ScanScheduleFormValues;
  nextScanEpoch?: number;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const ScannerSettingsView = ({
  form,
  defaultValues,
  nextScanEpoch,
  layout,
}: ScannerSettingsViewProps) => {
  const { t } = useLingui();
  const dayjs = useDayjs();
  const { theme, dense } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const status = useFormStatus(form, defaultValues, scannerSettingsSections);
  const { saving, values } = useStore(form.store, (s) => ({
    saving: s.isSubmitting,
    values: s.values,
  }));

  const weekdays = useMemo(() => {
    const localeData = dayjs().localeData();
    const names = localeData.weekdaysShort();
    const first = localeData.firstDayOfWeek();
    return range(0, 7).map((offset) => {
      const day = (first + offset) % 7;
      return { day, name: names[day] };
    });
  }, [dayjs]);

  const intervalSlotsHelp = useMemo(() => {
    const start = dayjs()
      .startOf('day')
      .hour(values.intervalStartHour)
      .minute(values.intervalMinute);

    if (values.intervalHours === 1) {
      const minute = String(values.intervalMinute).padStart(2, '0');
      return t`Runs at minute ${minute} of every hour.`;
    }

    const slots = intervalSlotHours(
      values.intervalStartHour,
      values.intervalHours,
    );
    if (slots.length > 6) {
      const step = values.intervalHours;
      const firstTime = start.format('LT');
      return t`Runs every ${step} hours from ${firstTime}, around the clock.`;
    }

    const times = slots.map((h) =>
      dayjs().startOf('day').hour(h).minute(values.intervalMinute).format('LT'),
    );
    const list =
      times.length > 1
        ? `${times.slice(0, -1).join(', ')} and ${times[times.length - 1]}`
        : (times[0] ?? '');
    return t`Runs at ${list}, server time.`;
  }, [
    dayjs,
    t,
    values.intervalHours,
    values.intervalMinute,
    values.intervalStartHour,
  ]);

  const renderNextScanControl = () => {
    if (values.type === 'off') {
      return (
        <Typography color="text.secondary" sx={{ fontSize: 'inherit' }}>
          <Trans>
            Off. You can still scan a library by hand from its media source.
          </Trans>
        </Typography>
      );
    }

    if (values.type === 'cron') {
      if (status.changes === 0 && isNumber(nextScanEpoch)) {
        return (
          <MonoText sx={{ fontWeight: 600 }}>
            {dayjs(nextScanEpoch * 1000).format('llll')}
          </MonoText>
        );
      }
      return (
        <Typography color="text.secondary" sx={{ fontSize: 'inherit' }}>
          <Trans>Shown after you save.</Trans>
        </Typography>
      );
    }

    if (status.changes === 0 && isNumber(nextScanEpoch)) {
      return (
        <MonoText sx={{ fontWeight: 600 }}>
          {dayjs(nextScanEpoch * 1000).format('llll')}
        </MonoText>
      );
    }

    const preview = previewNextScanTime(values, dayjs());
    return (
      <MonoText sx={{ fontWeight: 600 }}>
        {preview ? preview.format('llll') : '—'}
      </MonoText>
    );
  };

  const nextScanHelp =
    status.changes > 0 ? (
      <Trans>
        A preview of the schedule above. It takes effect when you save.
      </Trans>
    ) : values.type !== 'off' ? (
      <Trans>
        Scan times use the server's time zone, which can differ from yours.
      </Trans>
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
      {!phone && <PageHeader title={<Trans>Scanner</Trans>} />}

      <FormSection aria-label={t`Scanner`}>
        <form.Field name="type">
          {(field) => (
            <FieldRow
              label={<Trans>Scheduled Scans</Trans>}
              help={
                <Trans>
                  Scans every enabled library. Collection and playlist sync from
                  media servers run on the same schedule.
                </Trans>
              }
              changed={status.isChanged('type')}
              width="auto"
              labelFor={false}
            >
              <Segmented<LibraryScanSchedule['type']>
                aria-label={t`Scheduled Scans`}
                value={field.state.value}
                onChange={(next) => field.handleChange(next)}
                options={[
                  { value: 'off', label: <Trans>Off</Trans> },
                  { value: 'interval', label: <Trans>Every few hours</Trans> },
                  { value: 'days', label: <Trans>On days</Trans> },
                  { value: 'cron', label: <Trans>Cron</Trans> },
                ]}
              />
            </FieldRow>
          )}
        </form.Field>

        {values.type === 'interval' && (
          <>
            <form.Field name="intervalHours">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Frequency</Trans>}
                  changed={status.isChanged('intervalHours')}
                  labelFor={false}
                >
                  {(ids) => (
                    <Select
                      labelId={ids.labelId}
                      fullWidth
                      value={field.state.value}
                      onChange={(ev) => {
                        const hours = Number(ev.target.value);
                        if (isLibraryScanIntervalHour(hours)) {
                          field.handleChange(hours);
                        }
                      }}
                    >
                      {LibraryScanIntervalHours.map((hours) => (
                        <MenuItem key={hours} value={hours}>
                          {plural(hours, {
                            one: 'Every hour',
                            other: 'Every # hours',
                          })}
                        </MenuItem>
                      ))}
                    </Select>
                  )}
                </FieldRow>
              )}
            </form.Field>

            <form.Field name="intervalStartHour">
              {(hourField) => (
                <form.Field name="intervalMinute">
                  {(minuteField) => (
                    <FieldRow
                      indent
                      label={<Trans>First Scan At</Trans>}
                      help={intervalSlotsHelp}
                      changed={
                        status.isChanged('intervalStartHour') ||
                        status.isChanged('intervalMinute')
                      }
                      labelFor={false}
                    >
                      {(ids) => (
                        <TimePicker
                          value={dayjs()
                            .startOf('day')
                            .hour(hourField.state.value)
                            .minute(minuteField.state.value)}
                          onChange={(value) => {
                            if (!value || !value.isValid()) {
                              return;
                            }
                            hourField.handleChange(value.hour());
                            minuteField.handleChange(value.minute());
                          }}
                          slotProps={{
                            textField: {
                              fullWidth: true,
                              size: dense ? 'small' : 'medium',
                              inputProps: {
                                'aria-labelledby': ids.labelId,
                                'aria-describedby': ids.helpId,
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
              )}
            </form.Field>
          </>
        )}

        {values.type === 'days' && (
          <>
            <form.Field name="daysOfWeek">
              {(field) => {
                const error = firstFormError(field.state.meta.errors);
                return (
                  <FieldRow
                    indent
                    label={<Trans>Days</Trans>}
                    changed={status.isChanged('daysOfWeek')}
                    error={error}
                    labelFor={false}
                  >
                    {(ids) => (
                      <Stack
                        direction="row"
                        flexWrap="wrap"
                        gap={0.75}
                        role="group"
                        aria-labelledby={ids.labelId}
                        aria-describedby={error ? ids.errorId : undefined}
                      >
                        {weekdays.map(({ day, name }) => {
                          const selected = field.state.value.includes(day);
                          return (
                            <FilterChip
                              key={day}
                              label={name}
                              selected={selected}
                              onClick={() => {
                                const next = selected
                                  ? field.state.value.filter((d) => d !== day)
                                  : [...field.state.value, day].sort(
                                      (a, b) => a - b,
                                    );
                                field.handleChange(next);
                              }}
                            />
                          );
                        })}
                      </Stack>
                    )}
                  </FieldRow>
                );
              }}
            </form.Field>

            <form.Field name="hour">
              {(hourField) => (
                <form.Field name="minute">
                  {(minuteField) => (
                    <FieldRow
                      indent
                      label={<Trans>Time</Trans>}
                      changed={
                        status.isChanged('hour') || status.isChanged('minute')
                      }
                      labelFor={false}
                    >
                      {(ids) => (
                        <TimePicker
                          value={dayjs()
                            .startOf('day')
                            .hour(hourField.state.value)
                            .minute(minuteField.state.value)}
                          onChange={(value) => {
                            if (!value || !value.isValid()) {
                              return;
                            }
                            hourField.handleChange(value.hour());
                            minuteField.handleChange(value.minute());
                          }}
                          slotProps={{
                            textField: {
                              fullWidth: true,
                              size: dense ? 'small' : 'medium',
                              inputProps: {
                                'aria-labelledby': ids.labelId,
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
              )}
            </form.Field>
          </>
        )}

        {values.type === 'cron' && (
          <form.Field name="cron">
            {(field) => {
              const error = firstFormError(field.state.meta.errors);
              return (
                <FieldRow
                  indent
                  label={<Trans>Cron Expression</Trans>}
                  help={
                    <Trans>
                      Five fields, or six with seconds first.{' '}
                      <MonoText>0 4 * * 0</MonoText> scans at 4:00 AM every
                      Sunday.
                    </Trans>
                  }
                  changed={status.isChanged('cron')}
                  error={error}
                >
                  {(ids) => (
                    <TextField
                      id={ids.controlId}
                      fullWidth
                      placeholder="0 4 * * 0"
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      error={!!error}
                      sx={{
                        '& input': {
                          fontFamily: theme.typography.mono.fontFamily,
                        },
                      }}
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
        )}

        <FieldRow label={<Trans>Next Scan</Trans>} help={nextScanHelp}>
          {renderNextScanControl()}
        </FieldRow>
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
