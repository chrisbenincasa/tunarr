import type { FormStatus } from '@/components/ui/patterns/Form';
import { FieldRow, FormSection } from '@/components/ui/patterns/Form';
import { Trans, useLingui } from '@lingui/react/macro';
import { MenuItem, Select, Switch, TextField } from '@mui/material';
import { NumberField, ScheduleFields } from './GeneralSettingsFields.tsx';
import { firstError } from './generalSettingsForm.ts';
import type {
  ArchiveFormat,
  GeneralSettingsFormApi,
  GeneralSettingsSectionId,
} from './generalSettingsForm.ts';

type Props = {
  form: GeneralSettingsFormApi;
  status: FormStatus<GeneralSettingsSectionId>;
};

const archiveFormats: readonly ArchiveFormat[] = ['targz', 'tar', 'zip'];
const archiveLabel: Record<ArchiveFormat, string> = {
  targz: '.tar.gz',
  tar: '.tar',
  zip: '.zip',
};

export const BackupSettingsTab = ({ form, status }: Props) => {
  const { t } = useLingui();

  return (
    <FormSection aria-label={t`Backups`}>
      <form.Field name="backups.enabled">
        {(field) => (
          <FieldRow
            label={<Trans>Enable Backups</Trans>}
            help={
              <Trans>
                Copies the database and settings to an archive on a schedule.
                Turning backups on makes the first one right away.
              </Trans>
            }
            changed={status.isChanged('backups.enabled')}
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

      <form.Subscribe selector={(s) => s.values.backups.enabled}>
        {(enabled) =>
          enabled && (
            <>
              <form.Field name="backups.outputPath">
                {(field) => (
                  <FieldRow
                    label={<Trans>Output Path</Trans>}
                    help={
                      <Trans>
                        Leave it empty to save backups in the server's run
                        directory, or in /config/tunarr/backups when running in
                        Docker.
                      </Trans>
                    }
                    changed={status.isChanged('backups.outputPath')}
                  >
                    {(ids) => (
                      <TextField
                        id={ids.controlId}
                        fullWidth
                        placeholder={t`Default location`}
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        onBlur={field.handleBlur}
                        sx={(theme) => ({
                          '& input': {
                            fontFamily: theme.typography.mono.fontFamily,
                          },
                        })}
                        slotProps={{
                          htmlInput: { 'aria-describedby': ids.helpId },
                        }}
                      />
                    )}
                  </FieldRow>
                )}
              </form.Field>
              <form.Field name="backups.maxBackups">
                {(field) => {
                  const error = firstError(field.state.meta.errors);
                  return (
                    <FieldRow
                      label={<Trans>Max Backups</Trans>}
                      help={<Trans>Set to 0 to keep every backup.</Trans>}
                      changed={status.isChanged('backups.maxBackups')}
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
              <form.Field name="backups.archiveFormat">
                {(field) => (
                  <FieldRow
                    label={<Trans>Archive Format</Trans>}
                    changed={status.isChanged('backups.archiveFormat')}
                    labelFor={false}
                  >
                    {(ids) => (
                      <Select<ArchiveFormat>
                        labelId={ids.labelId}
                        fullWidth
                        value={field.state.value}
                        onChange={(e) =>
                          field.handleChange(
                            archiveFormats.find((f) => f === e.target.value) ??
                              'tar',
                          )
                        }
                        sx={(theme) => ({
                          fontFamily: theme.typography.mono.fontFamily,
                        })}
                      >
                        {archiveFormats.map((format) => (
                          <MenuItem
                            key={format}
                            value={format}
                            sx={(theme) => ({
                              fontFamily: theme.typography.mono.fontFamily,
                            })}
                          >
                            {archiveLabel[format]}
                          </MenuItem>
                        ))}
                      </Select>
                    )}
                  </FieldRow>
                )}
              </form.Field>
              <form.Field name="backups.increment">
                {(field) => (
                  <FieldRow
                    label={<Trans>Schedule</Trans>}
                    changed={
                      status.isChanged('backups.increment') ||
                      status.isChanged('backups.unit') ||
                      status.isChanged('backups.offsetMs')
                    }
                    error={firstError(field.state.meta.errors)}
                    width="auto"
                  >
                    {(ids) => (
                      <ScheduleFields
                        form={form}
                        prefix="backups"
                        incrementId={ids.controlId}
                        errorId={ids.errorId}
                      />
                    )}
                  </FieldRow>
                )}
              </form.Field>
            </>
          )
        }
      </form.Subscribe>
    </FormSection>
  );
};
