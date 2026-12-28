import { EtvNextCompatibilityNotice } from '@/components/settings/ffmpeg/EtvNextCompatibilityNotice.tsx';
import { TranscodeConfigAdvancedOptions } from '@/components/settings/ffmpeg/TranscodeConfigAdvancedOptions.tsx';
import { TranscodeConfigAudioSettingsForm } from '@/components/settings/ffmpeg/TranscodeConfigAudioSettingsForm.tsx';
import { TranscodeConfigErrorOptions } from '@/components/settings/ffmpeg/TranscodeConfigErrorOptions.tsx';
import { transcodeConfigFormSections } from '@/components/settings/ffmpeg/transcodeConfigForm.ts';
import { TranscodeConfigFormView } from '@/components/settings/ffmpeg/TranscodeConfigFormView.tsx';
import { TranscodeConfigVideoSettingsForm } from '@/components/settings/ffmpeg/TranscodeConfigVideoSettingsForm.tsx';
import { useTranscodeConfigFormOptions } from '@/components/settings/ffmpeg/useTranscodeConfigFormOptions.ts';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import {
  FieldRow,
  changedPaths,
  firstError,
  summarizeForm,
} from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans } from '@lingui/react/macro';
import { Check, VisibilityOff } from '@mui/icons-material';
import { Button, Link as MuiLink, Switch, TextField } from '@mui/material';
import { useStore as useFormStore } from '@tanstack/react-form';
import { useNavigate } from '@tanstack/react-router';
import type { TranscodeConfig } from '@tunarr/types';
import type { TranscodeConfigSchema } from '@tunarr/types/schemas';
import { type ReactNode, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import type z from 'zod';
import { defaultNewTranscodeConfig } from '../../components/settings/ffmpeg/defaultNewTranscodeConfig.ts';
import { useTranscodeConfig } from '../../hooks/settingsHooks.ts';
import useStore from '../../store/index.ts';
import { setShowAdvancedSettings } from '../../store/settings/actions.ts';

type Props = {
  configId: string;
};

export default function TranscodeConfigPage({ configId }: Props) {
  const transcodeConfig = useTranscodeConfig(configId);
  return (
    <TranscodeConfigEditor
      key={transcodeConfig.data.id}
      title={transcodeConfig.data.name}
      initialConfig={transcodeConfig.data}
    />
  );
}

export function NewTranscodeConfigPage() {
  const navigate = useNavigate();

  return (
    <TranscodeConfigEditor
      title={<Trans>New Transcode Config</Trans>}
      initialConfig={defaultNewTranscodeConfig}
      isNew
      onCancel={() => {
        navigate({ to: '/profiles/transcode' }).catch(console.warn);
      }}
      onCreated={(config) =>
        navigate({
          to: '/profiles/transcode/$configId',
          params: { configId: config.id },
          replace: true,
        })
      }
    />
  );
}

const TranscodeConfigEditor = ({
  title,
  initialConfig,
  isNew = false,
  onCreated,
  onCancel,
}: {
  title: ReactNode;
  initialConfig: z.input<typeof TranscodeConfigSchema>;
  isNew?: boolean;
  onCreated?: (config: TranscodeConfig) => void;
  onCancel?: () => void;
}) => {
  const { theme } = useThemeTokens();
  const showAdvancedSettings = useStore(
    (s) => s.settings.ui.showAdvancedSettings,
  );
  const [defaultValues, setDefaultValues] = useState(initialConfig);

  const formOpts = useTranscodeConfigFormOptions({
    initialConfig: defaultValues,
    isNew,
    onSave: (newConfig) => {
      flushSync(() => setDefaultValues(newConfig));
      form.reset(newConfig);
    },
    onCreated,
  });
  const form = useAppForm({ ...formOpts });
  const { hardwareAccelerationMode, saving, values, fieldMeta } = useFormStore(
    form.store,
    (s) => ({
      hardwareAccelerationMode: s.values.hardwareAccelerationMode,
      saving: s.isSubmitting,
      values: s.values,
      fieldMeta: s.fieldMeta,
    }),
  );
  const status = useMemo(() => {
    const errored = Object.entries(fieldMeta)
      .filter(([, meta]) => (meta?.errors.length ?? 0) > 0)
      .map(([path]) => path);
    return summarizeForm(
      transcodeConfigFormSections,
      changedPaths(values, defaultValues),
      errored,
    );
  }, [values, defaultValues, fieldMeta]);

  return (
    <form.AppForm>
      <TranscodeConfigFormView
        status={status}
        saving={saving}
        isNew={isNew}
        title={title}
        headerActions={
          <Button
            variant="outlined"
            aria-pressed={showAdvancedSettings}
            onClick={() => setShowAdvancedSettings(!showAdvancedSettings)}
            startIcon={showAdvancedSettings ? <VisibilityOff /> : <Check />}
          >
            {showAdvancedSettings ? (
              <Trans>Hide Advanced</Trans>
            ) : (
              <Trans>Show Advanced</Trans>
            )}
          </Button>
        }
        etvNextNotice={
          !isNew ? (
            <EtvNextCompatibilityNotice configId={initialConfig.id} />
          ) : undefined
        }
        generalSection={
          <>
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

            <form.Field name="threadCount">
              {(field) => {
                const error = firstError(field.state.meta.errors);
                return (
                  <FieldRow
                    label={<Trans>Threads</Trans>}
                    help={
                      <Trans>
                        Sets the number of threads used to decode the input
                        stream. Set to 0 to let ffmpeg decide automatically.
                        Read more{' '}
                        <MuiLink
                          target="_blank"
                          href="https://ffmpeg.org/ffmpeg-codecs.html#:~:text=threads%20integer%20(decoding/encoding%2Cvideo)"
                        >
                          here
                        </MuiLink>
                        . Overridden to 1 when using hardware acceleration.
                      </Trans>
                    }
                    changed={!isNew && status.isChanged('threadCount')}
                    error={error}
                  >
                    {(ids) => (
                      <TextField
                        id={ids.controlId}
                        fullWidth
                        value={
                          typeof field.state.value === 'string' ||
                          typeof field.state.value === 'number'
                            ? String(field.state.value)
                            : ''
                        }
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
                            'aria-describedby': error
                              ? ids.errorId
                              : ids.helpId,
                            'aria-invalid': !!error,
                          },
                        }}
                      />
                    )}
                  </FieldRow>
                );
              }}
            </form.Field>

            <form.Field name="disableChannelOverlay">
              {(field) => (
                <FieldRow
                  label={<Trans>Disable Watermarks</Trans>}
                  help={
                    <Trans>
                      If set, all watermark overlays are disabled for channels
                      assigned this transcode config.
                    </Trans>
                  }
                  changed={!isNew && status.isChanged('disableChannelOverlay')}
                  width="inline"
                >
                  {(ids) => (
                    <Switch
                      id={ids.controlId}
                      checked={field.state.value}
                      onChange={(e) => field.handleChange(e.target.checked)}
                      slotProps={{ input: { 'aria-describedby': ids.helpId } }}
                    />
                  )}
                </FieldRow>
              )}
            </form.Field>
          </>
        }
        videoSection={
          <TranscodeConfigVideoSettingsForm initialConfig={defaultValues} />
        }
        advancedVideoSection={
          showAdvancedSettings && hardwareAccelerationMode !== 'none' ? (
            <TranscodeConfigAdvancedOptions initialConfig={defaultValues} />
          ) : undefined
        }
        audioSection={
          <TranscodeConfigAudioSettingsForm
            initialConfig={defaultValues}
            showAdvancedSettings={showAdvancedSettings}
          />
        }
        errorSection={
          <TranscodeConfigErrorOptions initialConfig={defaultValues} />
        }
        onSubmit={() => void form.handleSubmit()}
        onReset={() => form.reset()}
        onCancel={onCancel}
      />
      {!isNew && <UnsavedNavigationAlert isDirty={status.changes > 0} />}
    </form.AppForm>
  );
};
