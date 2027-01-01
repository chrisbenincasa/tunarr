import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Select,
  Typography,
  useColorScheme,
} from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { Channel, FillerList, TranscodeConfig } from '@tunarr/types';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type ChannelFormApi,
  type ChannelFormTab,
  type ChannelFormValues,
  toChannelFormValues,
  useChannelForm,
} from './channelForm.ts';
import { ChannelFormView } from './ChannelFormView.tsx';

const sampleConfigs: TranscodeConfig[] = [
  {
    id: '00000000-0000-4000-8000-000000000010',
    name: 'Default (1080p H.264)',
    threadCount: 0,
    resolution: { widthPx: 1920, heightPx: 1080 },
    audioBitRate: 192,
    audioBufferSize: 576,
    audioChannels: 2,
    audioSampleRate: 48,
    audioFormat: 'aac',
    hardwareAccelerationMode: 'none',
    normalizeFrameRate: false,
    deinterlaceVideo: true,
    videoBitRate: 3500,
    videoBufferSize: 7000,
    videoFormat: 'h264',
    isDefault: true,
    audioVolumePercent: 100,
    disableChannelOverlay: false,
    errorScreen: 'pic',
    errorScreenAudio: 'silent',
    vaapiDevice: '',
    amfDevice: null,
    vaapiDriver: 'system',
    videoBitDepth: 8,
    videoPreset: '',
    videoProfile: '',
    disableHardwareDecoder: false,
    disableHardwareEncoding: false,
    disableHardwareFilters: false,
    audioLoudnormConfig: null,
    fillerAudioVolumePercent: null,
    fillerAudioLoudnormConfig: null,
  },
  {
    id: '00000000-0000-4000-8000-000000000011',
    name: 'No Overlays Config',
    threadCount: 0,
    resolution: { widthPx: 1920, heightPx: 1080 },
    audioBitRate: 192,
    audioBufferSize: 576,
    audioChannels: 2,
    audioSampleRate: 48,
    audioFormat: 'aac',
    hardwareAccelerationMode: 'none',
    normalizeFrameRate: false,
    deinterlaceVideo: true,
    videoBitRate: 3500,
    videoBufferSize: 7000,
    videoFormat: 'h264',
    isDefault: false,
    audioVolumePercent: 100,
    disableChannelOverlay: true,
    errorScreen: 'pic',
    errorScreenAudio: 'silent',
    vaapiDevice: '',
    amfDevice: null,
    vaapiDriver: 'system',
    videoBitDepth: 8,
    videoPreset: '',
    videoProfile: '',
    disableHardwareDecoder: false,
    disableHardwareEncoding: false,
    disableHardwareFilters: false,
    audioLoudnormConfig: null,
    fillerAudioVolumePercent: null,
    fillerAudioLoudnormConfig: null,
  },
];

const sampleFillers: FillerList[] = [
  { id: 'filler-1', name: '90s Commercials', contentCount: 24 },
  { id: 'filler-2', name: 'Station IDs', contentCount: 8 },
  { id: 'filler-3', name: 'Movie Trailers', contentCount: 15 },
];

const baseChannel: Channel = {
  id: '00000000-0000-4000-8000-000000000001',
  number: 4,
  name: 'Late Night Sci-Fi',
  duration: 0,
  startTime: 1_735_689_600_000,
  icon: {
    path: '',
    width: 0,
    duration: 0,
    position: 'bottom-right',
    useDefaultIconFallback: true,
  },
  groupTitle: 'tunarr',
  stealth: false,
  disableFillerOverlay: false,
  guideMinimumDuration: 30_000,
  fillerRepeatCooldown: 60_000,
  fillerCollections: [
    { id: 'filler-1', cooldownSeconds: 30, weight: 60 },
    { id: 'filler-2', cooldownSeconds: 120, weight: 40 },
  ],
  offline: { mode: 'pic' },
  streamMode: 'hls',
  transcodeConfigId: sampleConfigs[0].id,
  useEtvNext: false,
  onDemand: { enabled: false },
  programCount: 42,
  streamSelectionProfileId: null,
  fallbackProgramId: null,
  watermark: {
    enabled: true,
    url: '',
    position: 'bottom-right',
    width: 10,
    horizontalMargin: 1,
    verticalMargin: 1,
    opacity: 85,
    duration: 600,
    fixedSize: false,
    animated: false,
    fadeConfig: [{ periodMins: 5, leadingEdge: true, programType: 'episode' }],
  },
};

type StoryProps = {
  layout: 'desktop' | 'phone';
  isNew?: boolean;
  initialTab?: ChannelFormTab;
  channel?: Channel;
  edit?: (form: ChannelFormApi) => void;
};

const Page = ({
  layout,
  isNew = false,
  initialTab = 'general',
  channel = baseChannel,
  edit,
}: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] = useState<ChannelFormValues>(() =>
    toChannelFormValues(channel),
  );

  const form = useChannelForm(
    defaultValues,
    {
      existingNumbers: [1, 2, 4, 7],
      initialNumber: isNew ? undefined : defaultValues.number,
    },
    async (values) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      flushSync(() => setDefaultValues(values));
      form.reset(values);
    },
  );

  useEffect(() => {
    edit?.(form);
  }, [edit, form]);

  return (
    <AppShell
      nav={storyNav}
      active={resolveActiveNav(storyNav, '/channels')}
      layout={layout}
      isDark={isDark}
      onToggleColorScheme={() => setMode(isDark ? 'light' : 'dark')}
      onOpenSearch={() => {}}
      searchShortcut="⌘K"
      renderHelpMenu={(variant) => (
        <HelpMenu
          variant={variant}
          version={{ state: 'loaded', tunarr: '1.2.0', ffmpeg: '7.1.1' }}
          onCopyXmlTvUrl={() => {}}
          onCopyM3uUrl={() => {}}
        />
      )}
    >
      <ChannelFormView
        form={form}
        defaultValues={defaultValues}
        isNew={isNew}
        title={isNew ? 'New Channel' : channel.name}
        headerActions={
          !isNew ? <Button variant="outlined">Actions</Button> : undefined
        }
        channelId={channel.id}
        backendUri=""
        fillerLists={sampleFillers}
        transcodeConfigs={sampleConfigs}
        etvNextEnabledGlobally={false}
        scheduleState={{ locked: false, rebuilding: false, failed: false }}
        initialTab={initialTab}
        onCancel={() => {}}
        onUploadImage={(_file, name) => Promise.resolve(`/images/${name}`)}
        onUploadAudio={(file) => Promise.resolve(`/audio/${file.name}`)}
        renderFallbackClip={({ value, onChange, error }) => (
          <Select
            fullWidth
            value={value ?? ''}
            error={!!error}
            onChange={(e) => onChange(e.target.value || null)}
            displayEmpty
          >
            <MenuItem value="">Select a clip…</MenuItem>
            <MenuItem value="clip-1">Test Pattern</MenuItem>
          </Select>
        )}
        renderKeptFallbackClip={({ onRemove }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography color="text.secondary">
              Library Clip kept: Test Pattern
            </Typography>
            <Button size="small" onClick={onRemove}>
              Remove
            </Button>
          </Box>
        )}
        renderStreamSelectionProfile={({ value, onChange }) => (
          <Select
            fullWidth
            value={value ?? '__default__'}
            onChange={(e) =>
              onChange(e.target.value === '__default__' ? null : e.target.value)
            }
          >
            <MenuItem value="__default__">Default (Tunarr Default)</MenuItem>
            <MenuItem value="profile-1">English Stereo</MenuItem>
          </Select>
        )}
        renderEtvNextNotice={() => (
          <Alert severity="warning">
            Sample ErsatzTV next compatibility notice.
          </Alert>
        )}
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/channels/4/edit">
    <Box
      sx={{
        width: props.layout === 'phone' ? 390 : '100%',
        height: props.layout === 'phone' ? 844 : 900,
        mx: 'auto',
        overflowY: 'auto',
        border: 1,
        borderColor: 'divider',
        transform: 'translateZ(0)',
      }}
    >
      <Page {...props} />
    </Box>
  </StoryRouter>
);

const meta = {
  title: 'Pages/Channels/Edit',
  component: PageStory,
  args: { layout: 'desktop' },
  argTypes: { edit: { control: false } },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const General: Story = {};

export const NewChannel: Story = {
  args: {
    isNew: true,
    channel: { ...baseChannel, number: 8, name: 'Channel 8' },
  },
};

export const Filler: Story = { args: { initialTab: 'filler' } };

export const Guide: Story = { args: { initialTab: 'guide' } };

export const Streaming: Story = { args: { initialTab: 'streaming' } };

export const StreamingOverlayWarning: Story = {
  args: {
    initialTab: 'streaming',
    channel: { ...baseChannel, transcodeConfigId: sampleConfigs[1].id },
  },
};

export const ErrorBlocksSave: Story = {
  args: {
    initialTab: 'guide',
    edit: (form) => {
      form.setFieldValue('name', '');
    },
  },
};

export const Dense: Story = { globals: { density: 'dense' } };

export const Light: Story = { globals: { scheme: 'light' } };

export const Phone: Story = { args: { layout: 'phone' } };
