import { NumberField } from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { MenuItem, Select, Stack, Typography } from '@mui/material';
import { TimePicker } from '@mui/x-date-pickers';
import dayjs from 'dayjs';
import type { GeneralSettingsFormApi } from './generalSettingsForm.ts';

export { NumberField };

type ScheduleFieldsProps = {
  form: GeneralSettingsFormApi;
  prefix: 'logging.roll' | 'backups';
  incrementId: string;
  errorId: string;
};

const toOffsetMs = (value: dayjs.Dayjs | null) =>
  value
    ? dayjs
        .duration({ hours: value.hour(), minutes: value.minute() })
        .asMilliseconds()
    : 0;

// "Every [1] [Day] at [3:00 AM]". The time shows only for daily schedules.
export const ScheduleFields = ({
  form,
  prefix,
  incrementId,
  errorId,
}: ScheduleFieldsProps) => {
  const { t } = useLingui();
  const { dense } = useThemeTokens();

  return (
    <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
      <Typography component="span" color="text.secondary">
        <Trans>Every</Trans>
      </Typography>
      <form.Field name={`${prefix}.increment`}>
        {(field) => (
          <NumberField
            id={incrementId}
            width={80}
            value={field.state.value}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            invalid={field.state.meta.errors.length > 0}
            describedBy={field.state.meta.errors.length ? errorId : undefined}
          />
        )}
      </form.Field>
      <form.Subscribe
        selector={(s) => {
          const { increment, unit } =
            prefix === 'backups' ? s.values.backups : s.values.logging.roll;
          return { increment, unit };
        }}
      >
        {(schedule) => {
          return (
            <>
              <form.Field name={`${prefix}.unit`}>
                {(field) => (
                  <Select
                    value={field.state.value}
                    onChange={(e) =>
                      field.handleChange(
                        e.target.value === 'hour' ? 'hour' : 'day',
                      )
                    }
                    inputProps={{ 'aria-label': t`Unit` }}
                    sx={{ minWidth: 100 }}
                  >
                    <MenuItem value="hour">
                      {plural(schedule.increment, {
                        one: 'Hour',
                        other: 'Hours',
                      })}
                    </MenuItem>
                    <MenuItem value="day">
                      {plural(schedule.increment, {
                        one: 'Day',
                        other: 'Days',
                      })}
                    </MenuItem>
                  </Select>
                )}
              </form.Field>
              {schedule.unit === 'day' && (
                <>
                  <Typography component="span" color="text.secondary">
                    <Trans>at</Trans>
                  </Typography>
                  <form.Field name={`${prefix}.offsetMs`}>
                    {(field) => (
                      <TimePicker
                        aria-label={t`Time of day`}
                        value={dayjs().startOf('day').add(field.state.value)}
                        onChange={(value) =>
                          field.handleChange(toOffsetMs(value))
                        }
                        slotProps={{
                          textField: {
                            size: dense ? 'small' : 'medium',
                            sx: { width: 140 },
                          },
                        }}
                      />
                    )}
                  </form.Field>
                </>
              )}
            </>
          );
        }}
      </form.Subscribe>
    </Stack>
  );
};
