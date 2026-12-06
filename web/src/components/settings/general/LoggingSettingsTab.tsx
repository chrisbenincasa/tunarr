import type { FormStatus } from '@/components/ui/patterns/Form';
import {
  DisclosureRow,
  FieldRow,
  FormSection,
} from '@/components/ui/patterns/Form';
import { formatBytes } from '@/helpers/util.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { MenuItem, Select, Switch } from '@mui/material';
import { defaultLogRollConfig, LogLevels, type LogLevel } from '@tunarr/types';
import { useState } from 'react';
import { NumberField, ScheduleFields } from './GeneralSettingsFields.tsx';
import { firstError } from './generalSettingsForm.ts';
import type {
  CategoryLogLevel,
  GeneralSettingsFormApi,
  GeneralSettingsSectionId,
} from './generalSettingsForm.ts';

type Props = {
  form: GeneralSettingsFormApi;
  status: FormStatus<GeneralSettingsSectionId>;
};

const levelLabel = (level: LogLevel) =>
  level === 'http_out'
    ? 'HTTP (outgoing)'
    : level === 'http'
      ? 'HTTP'
      : level.charAt(0).toUpperCase() + level.slice(1);

const toLogLevel = (value: string): LogLevel | undefined =>
  LogLevels.find((level) => level === value);

export const LoggingSettingsTab = ({ form, status }: Props) => {
  const { t } = useLingui();
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const categoryRow = (category: 'streaming' | 'scheduling', label: string) => (
    <form.Field name={`logging.categories.${category}`}>
      {(field) => (
        <FieldRow
          indent
          label={label}
          changed={status.isChanged(`logging.categories.${category}`)}
          labelFor={false}
        >
          {(ids) => (
            <Select<CategoryLogLevel>
              labelId={ids.labelId}
              fullWidth
              value={field.state.value}
              onChange={(e) =>
                field.handleChange(toLogLevel(e.target.value) ?? 'inherit')
              }
            >
              <MenuItem value="inherit">
                <Trans>Follow Log Level</Trans>
              </MenuItem>
              {LogLevels.map((level) => (
                <MenuItem key={level} value={level}>
                  {levelLabel(level)}
                </MenuItem>
              ))}
            </Select>
          )}
        </FieldRow>
      )}
    </form.Field>
  );

  return (
    <FormSection aria-label={t`Logging`}>
      <form.Field name="logging.level">
        {(field) => (
          <FieldRow
            label={<Trans>Log Level</Trans>}
            help={
              <Trans>
                "Use environment settings" reads the LOG_LEVEL variable, or Info
                when it isn't set. Debug and Trace log a lot, so use them while
                you track down a problem.
              </Trans>
            }
            changed={status.isChanged('logging.level')}
            labelFor={false}
          >
            {(ids) => (
              <Select<LogLevel | 'env'>
                labelId={ids.labelId}
                fullWidth
                value={field.state.value}
                onChange={(e) =>
                  field.handleChange(toLogLevel(e.target.value) ?? 'env')
                }
                inputProps={{ 'aria-describedby': ids.helpId }}
              >
                <MenuItem value="env">
                  <Trans>Use environment settings</Trans>
                </MenuItem>
                {LogLevels.map((level) => (
                  <MenuItem key={level} value={level}>
                    {levelLabel(level)}
                  </MenuItem>
                ))}
              </Select>
            )}
          </FieldRow>
        )}
      </form.Field>

      <form.Subscribe selector={(s) => s.values.logging.categories}>
        {(categories) => {
          const set = Object.values(categories).filter(
            (level) => level !== 'inherit',
          ).length;
          return (
            <DisclosureRow
              label={<Trans>Category Log Levels</Trans>}
              summary={set === 0 ? t`all follow Log Level` : t`${set} set`}
              open={categoriesOpen}
              onToggle={() => setCategoriesOpen((open) => !open)}
            >
              {categoryRow('streaming', t`Streaming`)}
              {categoryRow('scheduling', t`Scheduling`)}
            </DisclosureRow>
          );
        }}
      </form.Subscribe>

      <form.Field name="logging.roll.enabled">
        {(field) => (
          <FieldRow
            label={<Trans>Enable Log File Rolling</Trans>}
            help={
              <Trans>
                Starts a new log file on a schedule or at a size, so one file
                never grows forever.
              </Trans>
            }
            changed={status.isChanged('logging.roll.enabled')}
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

      <form.Subscribe selector={(s) => s.values.logging.roll}>
        {(roll) =>
          roll.enabled && (
            <>
              <form.Field name="logging.roll.onSchedule">
                {(field) => (
                  <FieldRow
                    indent
                    label={<Trans>Roll on Schedule</Trans>}
                    help={
                      <Trans>
                        Starts a new file at set times, whatever its size.
                      </Trans>
                    }
                    changed={status.isChanged('logging.roll.onSchedule')}
                    width="inline"
                  >
                    {(ids) => (
                      <Switch
                        id={ids.controlId}
                        checked={field.state.value}
                        onChange={(_, checked) => field.handleChange(checked)}
                      />
                    )}
                  </FieldRow>
                )}
              </form.Field>
              {roll.onSchedule && (
                <form.Field name="logging.roll.increment">
                  {(field) => (
                    <FieldRow
                      indent
                      label={<Trans>Schedule</Trans>}
                      changed={
                        status.isChanged('logging.roll.increment') ||
                        status.isChanged('logging.roll.unit') ||
                        status.isChanged('logging.roll.offsetMs')
                      }
                      error={firstError(field.state.meta.errors)}
                      width="auto"
                    >
                      {(ids) => (
                        <ScheduleFields
                          form={form}
                          prefix="logging.roll"
                          incrementId={ids.controlId}
                          errorId={ids.errorId}
                        />
                      )}
                    </FieldRow>
                  )}
                </form.Field>
              )}
              <form.Field name="logging.roll.onSize">
                {(field) => (
                  <FieldRow
                    indent
                    label={<Trans>Roll based on size</Trans>}
                    help={
                      <Trans>
                        Starts a new file when the current one passes a size.
                      </Trans>
                    }
                    changed={status.isChanged('logging.roll.onSize')}
                    width="inline"
                  >
                    {(ids) => (
                      <Switch
                        id={ids.controlId}
                        checked={field.state.value}
                        onChange={(_, checked) => {
                          field.handleChange(checked);
                          if (
                            checked &&
                            !(
                              form.getFieldValue(
                                'logging.roll.maxFileSizeBytes',
                              ) > 0
                            )
                          ) {
                            form.setFieldValue(
                              'logging.roll.maxFileSizeBytes',
                              defaultLogRollConfig().maxFileSizeBytes ?? 0,
                            );
                          }
                        }}
                      />
                    )}
                  </FieldRow>
                )}
              </form.Field>
              {roll.onSize && (
                <form.Field name="logging.roll.maxFileSizeBytes">
                  {(field) => {
                    const error = firstError(field.state.meta.errors);
                    const size = field.state.value;
                    return (
                      <FieldRow
                        indent
                        label={<Trans>Max file size (bytes)</Trans>}
                        help={
                          size > 0 ? (
                            <Trans>About {formatBytes(size)}</Trans>
                          ) : undefined
                        }
                        changed={status.isChanged(
                          'logging.roll.maxFileSizeBytes',
                        )}
                        error={error}
                      >
                        {(ids) => (
                          <NumberField
                            id={ids.controlId}
                            value={size}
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
              )}
            </>
          )
        }
      </form.Subscribe>
    </FormSection>
  );
};
