import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import { Box, useColorScheme } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type FeatureFlagMetadata,
  type FeatureFlagsFormValues,
  type FeaturesSettingsFormApi,
  useFeaturesSettingsForm,
} from './featuresSettingsForm.ts';
import { FeaturesSettingsView } from './FeaturesSettingsView.tsx';

const initialFlags: FeatureFlagsFormValues = {
  proxyArtwork: false,
  tonemapEnabled: false,
  webvttSidecarEnabled: true,
  xmltvCreditImagesEnabled: false,
  ersatzTvNextEnabled: false,
  disableSearchSnapshotInBackup: false,
  disableVulkan: false,
  disableVaapiPad: false,
};

const metadata: FeatureFlagMetadata[] = [
  {
    key: 'proxyArtwork',
    displayName: 'Proxy Artwork',
    description:
      'Route artwork requests through the Tunarr server instead of using direct media source URLs.',
    category: 'experimental',
    envOverride: false,
  },
  {
    key: 'tonemapEnabled',
    displayName: 'HDR Tonemapping',
    description:
      'Enable HDR to SDR tonemapping during hardware-accelerated video transcoding.',
    category: 'experimental',
    envOverride: false,
  },
  {
    key: 'webvttSidecarEnabled',
    displayName: 'WebVTT Sidecar Subtitles',
    description:
      'Enable generation of WebVTT subtitle sidecar files during streaming.',
    category: 'experimental',
    envOverride: true,
  },
  {
    key: 'xmltvCreditImagesEnabled',
    displayName: 'XMLTV Credit Images',
    description: 'Embed images of people in the XMLTV credits.',
    category: 'experimental',
    envOverride: false,
  },
  {
    key: 'ersatzTvNextEnabled',
    displayName: 'ErsatzTV next Streaming Backend',
    description:
      "Stream every channel through ErsatzTV next instead of Tunarr's own pipeline.",
    category: 'experimental',
    envOverride: false,
  },
  {
    key: 'disableSearchSnapshotInBackup',
    displayName: 'Disable Search Snapshot in Backup',
    description:
      'Skip the Meilisearch search snapshot when creating database backups.',
    category: 'escape-hatch',
    envOverride: false,
  },
  {
    key: 'disableVulkan',
    displayName: 'Disable Vulkan (NVIDIA)',
    description:
      'Disable Vulkan-based processing in the NVIDIA hardware acceleration pipeline.',
    category: 'escape-hatch',
    envOverride: false,
  },
  {
    key: 'disableVaapiPad',
    displayName: 'Disable VAAPI Pad',
    description:
      'Disable hardware-accelerated padding in the VAAPI video pipeline.',
    category: 'escape-hatch',
    envOverride: false,
  },
];

type StoryProps = {
  layout: 'desktop' | 'phone';
  edit?: (form: FeaturesSettingsFormApi) => void;
};

const Page = ({ layout, edit }: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] =
    useState<FeatureFlagsFormValues>(initialFlags);

  const form = useFeaturesSettingsForm(defaultValues, async (values) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    flushSync(() => setDefaultValues(values));
    form.reset(values);
  });

  useEffect(() => {
    edit?.(form);
  }, [edit, form]);

  return (
    <AppShell
      nav={storyNav}
      active={resolveActiveNav(storyNav, '/settings/features')}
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
      <FeaturesSettingsView
        form={form}
        defaultValues={defaultValues}
        metadata={metadata}
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/settings/features">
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
  title: 'Pages/Settings/Features',
  component: PageStory,
  args: { layout: 'desktop' },
  argTypes: { edit: { control: false } },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dense: Story = { globals: { density: 'dense' } };

export const Light: Story = { globals: { scheme: 'light' } };

export const UnsavedChanges: Story = {
  args: {
    edit: (form) => {
      form.setFieldValue('ersatzTvNextEnabled', true);
    },
  },
};

export const Phone: Story = { args: { layout: 'phone' } };

export const PhoneUnsavedChanges: Story = {
  args: {
    layout: 'phone',
    edit: (form) => {
      form.setFieldValue('ersatzTvNextEnabled', true);
    },
  },
};
