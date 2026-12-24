import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import { Box, Typography, useColorScheme } from '@mui/material';
import type { VersionApiResponse } from '@tunarr/types/api';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { defaultFfmpegSettings } from '@tunarr/types';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type FfmpegSettingsFormApi,
  type FfmpegSettingsFormValues,
  toFfmpegFormValues,
  useFfmpegSettingsForm,
} from './ffmpegSettingsForm.ts';
import {
  type FfmpegSettingsTab,
  FfmpegSettingsView,
} from './FfmpegSettingsView.tsx';

const initialValues: FfmpegSettingsFormValues = toFfmpegFormValues({
  ...defaultFfmpegSettings,
  ffmpegExecutablePath: '/usr/local/bin/ffmpeg',
  ffprobeExecutablePath: '/usr/local/bin/ffprobe',
});

type StoryProps = {
  layout: 'desktop' | 'phone';
  initialTab?: FfmpegSettingsTab;
  isInContainer?: boolean;
  ffmpegVersion?: string;
  ffmpegError?: VersionApiResponse['ffmpegError'];
  withRemoteTools?: boolean;
  edit?: (form: FfmpegSettingsFormApi) => void;
};

const Page = ({
  layout,
  initialTab = 'general',
  isInContainer = false,
  ffmpegVersion = '7.1.1',
  ffmpegError,
  withRemoteTools = false,
  edit,
}: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] =
    useState<FfmpegSettingsFormValues>(initialValues);

  const form = useFfmpegSettingsForm(defaultValues, async (values) => {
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
      active={resolveActiveNav(storyNav, '/settings/ffmpeg')}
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
      <FfmpegSettingsView
        form={form}
        defaultValues={defaultValues}
        isInContainer={isInContainer}
        ffmpegVersion={ffmpegVersion}
        ffmpegError={ffmpegError}
        remoteToolsPanel={
          withRemoteTools ? (
            <Typography>
              yt-dlp 2026.11.30 and streamlink 7.4.0 are installed.
            </Typography>
          ) : undefined
        }
        initialTab={initialTab}
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/settings/ffmpeg">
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
  title: 'Pages/Settings/FFmpeg',
  component: PageStory,
  args: { layout: 'desktop' },
  argTypes: { edit: { control: false } },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const General: Story = {};

export const Dense: Story = { globals: { density: 'dense' } };

export const Light: Story = { globals: { scheme: 'light' } };

export const InContainer: Story = { args: { isInContainer: true } };

export const Logging: Story = {
  args: {
    initialTab: 'logging',
    edit: (form) => {
      form.setFieldValue('logging.logMethod', 'file');
    },
  },
};

export const Subtitles: Story = { args: { initialTab: 'subtitles' } };

export const ErrorBlocksSave: Story = {
  args: {
    initialTab: 'logging',
    edit: (form) => {
      form.setFieldValue('logging.fileLogRetentionCount', 0);
    },
  },
};

export const Phone: Story = { args: { layout: 'phone' } };

export const FfmpegNotFound: Story = {
  args: {
    ffmpegVersion: 'unknown',
    ffmpegError: { reason: 'not_found', message: 'spawn ffmpeg ENOENT' },
  },
};

export const FfmpegFailedToRun: Story = {
  args: {
    ffmpegVersion: 'unknown',
    ffmpegError: {
      reason: 'failed_to_run',
      message: 'spawn /usr/bin/ffmpeg EACCES',
    },
  },
};

export const RemoteTools: Story = {
  args: { initialTab: 'remoteTools', withRemoteTools: true },
};
