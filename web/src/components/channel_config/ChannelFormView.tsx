import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  CreateBar,
  SaveBar,
  SectionPanel,
  SectionTabs,
  sectionTabStatus,
  useFormStatus,
} from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Box, useMediaQuery } from '@mui/material';
import { useStore } from '@tanstack/react-form';
import type { FillerList, TranscodeConfig } from '@tunarr/types';
import { type ReactNode, useId, useState } from 'react';
import { ChannelFillerTab } from './ChannelFillerTab.tsx';
import {
  type ChannelFormApi,
  type ChannelFormTab,
  type ChannelFormValues,
  channelFormSections,
} from './channelForm.ts';
import {
  ChannelGeneralTab,
  type ChannelScheduleState,
} from './ChannelGeneralTab.tsx';
import { ChannelGuideTab } from './ChannelGuideTab.tsx';
import { ChannelStreamingTab } from './ChannelStreamingTab.tsx';

export type ChannelFormViewProps = {
  form: ChannelFormApi;
  defaultValues: ChannelFormValues;
  isNew: boolean;
  title: ReactNode;
  headerActions?: ReactNode;
  channelId: string;
  backendUri: string;
  fillerLists: readonly FillerList[];
  fillerListsLoading?: boolean;
  transcodeConfigs: readonly TranscodeConfig[];
  etvNextEnabledGlobally: boolean;
  scheduleState: ChannelScheduleState;
  initialTab?: ChannelFormTab;
  onCancel?: () => void;
  onUploadImage: (file: File, filename: string) => Promise<string>;
  onUploadAudio: (file: File) => Promise<string>;
  renderFallbackClip: (args: {
    value: string | null;
    onChange: (id: string | null) => void;
    error?: string;
  }) => ReactNode;
  renderKeptFallbackClip: (args: {
    value: string | null;
    onRemove: () => void;
  }) => ReactNode;
  renderStreamSelectionProfile: (args: {
    value: string | null;
    onChange: (id: string | null) => void;
  }) => ReactNode;
  renderEtvNextNotice: (args: {
    configId: string;
    channelOptedIn: boolean;
  }) => ReactNode;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const ChannelFormView = ({
  form,
  defaultValues,
  isNew,
  title,
  headerActions,
  channelId,
  backendUri,
  fillerLists,
  fillerListsLoading = false,
  transcodeConfigs,
  etvNextEnabledGlobally,
  scheduleState,
  initialTab = 'general',
  onCancel,
  onUploadImage,
  onUploadAudio,
  renderFallbackClip,
  renderKeptFallbackClip,
  renderStreamSelectionProfile,
  renderEtvNextNotice,
  layout,
}: ChannelFormViewProps) => {
  const { t } = useLingui();
  const { theme } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const idPrefix = useId();
  const [tab, setTab] = useState<ChannelFormTab>(initialTab);
  const status = useFormStatus(form, defaultValues, channelFormSections);
  const saving = useStore(form.store, (s) => s.isSubmitting);

  const tabStatus = (id: ChannelFormTab) => {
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
        void form.handleSubmit();
      }}
    >
      {!phone && <PageHeader title={title} actions={headerActions} />}

      <SectionTabs<ChannelFormTab>
        aria-label={t`Channel sections`}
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
            id: 'filler',
            label: <Trans>Filler</Trans>,
            status: tabStatus('filler'),
          },
          {
            id: 'guide',
            label: <Trans>Guide</Trans>,
            status: tabStatus('guide'),
          },
          {
            id: 'streaming',
            label: <Trans>Streaming</Trans>,
            status: tabStatus('streaming'),
          },
        ]}
      />

      <SectionPanel id="general" value={tab} idPrefix={idPrefix}>
        <ChannelGeneralTab
          form={form}
          status={status}
          isNew={isNew}
          channelId={channelId}
          scheduleState={scheduleState}
          onUploadImage={onUploadImage}
        />
      </SectionPanel>

      <SectionPanel id="filler" value={tab} idPrefix={idPrefix}>
        <ChannelFillerTab
          form={form}
          status={status}
          isNew={isNew}
          backendUri={backendUri}
          fillerLists={fillerLists}
          fillerListsLoading={fillerListsLoading}
          onUploadImage={onUploadImage}
          onUploadAudio={onUploadAudio}
          renderFallbackClip={renderFallbackClip}
          renderKeptFallbackClip={renderKeptFallbackClip}
        />
      </SectionPanel>

      <SectionPanel id="guide" value={tab} idPrefix={idPrefix}>
        <ChannelGuideTab form={form} status={status} isNew={isNew} />
      </SectionPanel>

      <SectionPanel id="streaming" value={tab} idPrefix={idPrefix}>
        <ChannelStreamingTab
          form={form}
          status={status}
          isNew={isNew}
          backendUri={backendUri}
          transcodeConfigs={transcodeConfigs}
          etvNextEnabledGlobally={etvNextEnabledGlobally}
          onUploadImage={onUploadImage}
          renderStreamSelectionProfile={renderStreamSelectionProfile}
          renderEtvNextNotice={renderEtvNextNotice}
        />
      </SectionPanel>

      {isNew ? (
        <CreateBar
          layout={phone ? 'phone' : 'desktop'}
          title={<Trans>New channel</Trans>}
          errors={status.errors}
          creating={saving}
          onCreate={() => void form.handleSubmit()}
          onCancel={() => onCancel?.()}
        />
      ) : (
        <SaveBar
          layout={phone ? 'phone' : 'desktop'}
          changes={status.changes}
          changedSections={status.changedSections}
          errors={status.errors}
          saving={saving}
          onSave={() => void form.handleSubmit()}
          onReset={() => form.reset()}
        />
      )}
    </Box>
  );
};
