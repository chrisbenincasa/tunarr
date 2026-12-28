import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  CreateBar,
  FormSection,
  type FormStatus,
  SaveBar,
  SectionPanel,
  SectionTabs,
  sectionTabStatus,
} from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Box, useMediaQuery } from '@mui/material';
import { type ReactNode, useId, useState } from 'react';
import type { TranscodeConfigFormTab } from './transcodeConfigForm.ts';

export type TranscodeConfigFormViewProps = {
  status: FormStatus<TranscodeConfigFormTab>;
  saving: boolean;
  isNew: boolean;
  title: ReactNode;
  headerActions?: ReactNode;
  etvNextNotice?: ReactNode;
  generalSection: ReactNode;
  videoSection: ReactNode;
  advancedVideoSection?: ReactNode;
  audioSection: ReactNode;
  errorSection: ReactNode;
  initialTab?: TranscodeConfigFormTab;
  onSubmit: () => void;
  onReset: () => void;
  onCancel?: () => void;
  layout?: 'desktop' | 'phone';
};

export const TranscodeConfigFormView = ({
  status,
  saving,
  isNew,
  title,
  headerActions,
  etvNextNotice,
  generalSection,
  videoSection,
  advancedVideoSection,
  audioSection,
  errorSection,
  initialTab = 'general',
  onSubmit,
  onReset,
  onCancel,
  layout,
}: TranscodeConfigFormViewProps) => {
  const { t } = useLingui();
  const { theme } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const idPrefix = useId();
  const [tab, setTab] = useState<TranscodeConfigFormTab>(initialTab);

  const tabStatus = (id: TranscodeConfigFormTab) => {
    const section = status.sections[id];
    if (isNew) {
      return section.errors > 0 ? 'error' : undefined;
    }
    return sectionTabStatus(section);
  };

  return (
    <Box
      component="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onSubmit();
      }}
    >
      {!phone && <PageHeader title={title} actions={headerActions} />}

      {!isNew && etvNextNotice && <Box sx={{ mb: 2 }}>{etvNextNotice}</Box>}

      <SectionTabs<TranscodeConfigFormTab>
        aria-label={t`Transcode config sections`}
        idPrefix={idPrefix}
        value={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'general',
            label: <Trans>General</Trans>,
            status: tabStatus('general'),
          },
          {
            id: 'video',
            label: <Trans>Video</Trans>,
            status: tabStatus('video'),
          },
          {
            id: 'audio',
            label: <Trans>Audio</Trans>,
            status: tabStatus('audio'),
          },
          {
            id: 'errors',
            label: <Trans>Errors</Trans>,
            status: tabStatus('errors'),
          },
        ]}
      />

      <SectionPanel id="general" value={tab} idPrefix={idPrefix}>
        <FormSection title={<Trans>General</Trans>}>
          {generalSection}
        </FormSection>
      </SectionPanel>

      <SectionPanel id="video" value={tab} idPrefix={idPrefix}>
        <FormSection title={<Trans>Video Options</Trans>}>
          <Box sx={{ p: 2.5 }}>{videoSection}</Box>
        </FormSection>
        {advancedVideoSection && (
          <FormSection
            title={<Trans>Advanced Video Options</Trans>}
            description={
              <Trans>
                Advanced transcoding options for compatibility and debugging.
                Leave these at their defaults unless you know you need them.
              </Trans>
            }
          >
            <Box sx={{ p: 2.5 }}>{advancedVideoSection}</Box>
          </FormSection>
        )}
      </SectionPanel>

      <SectionPanel id="audio" value={tab} idPrefix={idPrefix}>
        <FormSection title={<Trans>Audio Options</Trans>}>
          <Box sx={{ p: 2.5 }}>{audioSection}</Box>
        </FormSection>
      </SectionPanel>

      <SectionPanel id="errors" value={tab} idPrefix={idPrefix}>
        <FormSection title={<Trans>Error Options</Trans>}>
          <Box sx={{ p: 2.5 }}>{errorSection}</Box>
        </FormSection>
      </SectionPanel>

      {isNew ? (
        <CreateBar
          layout={phone ? 'phone' : 'desktop'}
          title={<Trans>New transcode config</Trans>}
          errors={status.errors}
          creating={saving}
          onCreate={onSubmit}
          onCancel={() => onCancel?.()}
        />
      ) : (
        <SaveBar
          layout={phone ? 'phone' : 'desktop'}
          changes={status.changes}
          changedSections={status.changedSections}
          errors={status.errors}
          saving={saving}
          onSave={onSubmit}
          onReset={onReset}
        />
      )}
    </Box>
  );
};
