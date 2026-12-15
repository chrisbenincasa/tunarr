import { RotatingLoopIcon } from '@/components/base/LoadingIcon.tsx';
import type { FormStatus } from '@/components/ui/patterns/Form';
import { FieldRow, FieldTag, FormSection } from '@/components/ui/patterns/Form';
import { Trans, useLingui } from '@lingui/react/macro';
import { CloudDoneOutlined, CloudOff } from '@mui/icons-material';
import { InputAdornment, TextField, Tooltip } from '@mui/material';
import { NumberField } from './GeneralSettingsFields.tsx';
import { firstError } from './generalSettingsForm.ts';
import type {
  GeneralSettingsFormApi,
  GeneralSettingsSectionId,
} from './generalSettingsForm.ts';

export type BackendStatus = 'checking' | 'connected' | 'unreachable';

type Props = {
  form: GeneralSettingsFormApi;
  status: FormStatus<GeneralSettingsSectionId>;
  isInContainer: boolean;
  backendStatus: BackendStatus;
};

const BackendStatusIcon = ({ status }: { status: BackendStatus }) => {
  const { t } = useLingui();
  switch (status) {
    case 'checking':
      return <RotatingLoopIcon />;
    case 'connected':
      return (
        <Tooltip title={t`Connected`}>
          <CloudDoneOutlined color="success" aria-label={t`Connected`} />
        </Tooltip>
      );
    case 'unreachable':
      return (
        <Tooltip title={t`Can't reach the server`}>
          <CloudOff color="error" aria-label={t`Can't reach the server`} />
        </Tooltip>
      );
  }
};

export const ServerSettingsTab = ({
  form,
  status,
  isInContainer,
  backendStatus,
}: Props) => {
  const { t } = useLingui();

  return (
    <FormSection aria-label={t`Server`}>
      {!isInContainer && (
        <form.Field name="server.port">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Server Listen Port</Trans>}
                help={<Trans>The port the Tunarr server listens on.</Trans>}
                changed={status.isChanged('server.port')}
                tags={
                  <FieldTag tone="warning">
                    <Trans>Restart required</Trans>
                  </FieldTag>
                }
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
      )}
      <form.Field name="server.backendUri">
        {(field) => {
          const error = firstError(field.state.meta.errors);
          return (
            <FieldRow
              label={<Trans>Tunarr Backend URL</Trans>}
              help={
                <Trans>
                  The server address this browser uses. Leave it empty to use
                  the address this page loaded from.
                </Trans>
              }
              changed={status.isChanged('server.backendUri')}
              error={error}
            >
              {(ids) => (
                <TextField
                  id={ids.controlId}
                  fullWidth
                  type="url"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  error={!!error}
                  sx={(theme) => ({
                    '& input': { fontFamily: theme.typography.mono.fontFamily },
                  })}
                  slotProps={{
                    htmlInput: {
                      'aria-describedby': error ? ids.errorId : ids.helpId,
                    },
                    input: {
                      endAdornment: (
                        <InputAdornment position="end">
                          <BackendStatusIcon status={backendStatus} />
                        </InputAdornment>
                      ),
                    },
                  }}
                />
              )}
            </FieldRow>
          );
        }}
      </form.Field>
    </FormSection>
  );
};
