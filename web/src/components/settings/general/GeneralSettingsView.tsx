import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  SaveBar,
  SectionPanel,
  SectionTabs,
  sectionTabStatus,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { Trans, useLingui } from '@lingui/react/macro';
import { Box, useMediaQuery, useTheme } from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { useId, useState } from 'react';
import { BackupSettingsTab } from './BackupSettingsTab.tsx';
import {
  type BrowserSettings,
  BrowserSettingsTab,
} from './BrowserSettingsTab.tsx';
import type {
  GeneralSettingsFormApi,
  GeneralSettingsFormValues,
} from './generalSettingsForm.ts';
import { generalSettingsSections } from './generalSettingsForm.ts';
import { LoggingSettingsTab } from './LoggingSettingsTab.tsx';
import { type BackendStatus, ServerSettingsTab } from './ServerSettingsTab.tsx';

export type GeneralSettingsTab = 'server' | 'logging' | 'backups' | 'browser';

export type GeneralSettingsViewProps = {
  form: GeneralSettingsFormApi;

  // The values the form started from, to count changes against.
  defaultValues: GeneralSettingsFormValues;
  isInContainer: boolean;
  backendStatus: BackendStatus;
  browser: BrowserSettings;
  initialTab?: GeneralSettingsTab;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const GeneralSettingsView = ({
  form,
  defaultValues,
  isInContainer,
  backendStatus,
  browser,
  initialTab = 'server',
  layout,
}: GeneralSettingsViewProps) => {
  const { t } = useLingui();
  const theme = useTheme();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const idPrefix = useId();
  const [tab, setTab] = useState<GeneralSettingsTab>(initialTab);
  const status = useFormStatus(form, defaultValues, generalSettingsSections);
  const saving = useStore(form.store, (s) => s.isSubmitting);

  return (
    <Box
      component="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      {!phone && <PageHeader title={<Trans>General</Trans>} />}
      <SectionTabs
        aria-label={t`General settings sections`}
        idPrefix={idPrefix}
        value={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'server',
            label: <Trans>Server</Trans>,
            status: sectionTabStatus(status.sections.server),
          },
          {
            id: 'logging',
            label: <Trans>Logging</Trans>,
            status: sectionTabStatus(status.sections.logging),
          },
          {
            id: 'backups',
            label: <Trans>Backups</Trans>,
            status: sectionTabStatus(status.sections.backups),
          },
          { id: 'browser', label: <Trans>This browser</Trans> },
        ]}
      />
      <SectionPanel idPrefix={idPrefix} id="server" value={tab}>
        <ServerSettingsTab
          form={form}
          status={status}
          isInContainer={isInContainer}
          backendStatus={backendStatus}
        />
      </SectionPanel>
      <SectionPanel idPrefix={idPrefix} id="logging" value={tab}>
        <LoggingSettingsTab form={form} status={status} />
      </SectionPanel>
      <SectionPanel idPrefix={idPrefix} id="backups" value={tab}>
        <BackupSettingsTab form={form} status={status} />
      </SectionPanel>
      <SectionPanel idPrefix={idPrefix} id="browser" value={tab}>
        <BrowserSettingsTab {...browser} />
      </SectionPanel>
      <SaveBar
        layout={phone ? 'phone' : 'desktop'}
        changes={status.changes}
        changedSections={status.changedSections}
        errors={status.errors}
        saving={saving}
        notes={
          status.isChanged('server.port') ? (
            <Trans>Restart Tunarr to use the new port.</Trans>
          ) : undefined
        }
        onSave={() => void form.handleSubmit()}
        onReset={() => form.reset()}
      />
    </Box>
  );
};
