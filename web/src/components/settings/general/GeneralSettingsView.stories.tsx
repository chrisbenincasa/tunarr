import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import type { TimeFormat } from '@/store/settings/store.ts';
import { Box, useColorScheme } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { SystemSettings } from '@tunarr/types';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Density } from '../../../themeTokens.ts';
import {
  type GeneralSettingsFormApi,
  toFormValues,
  useGeneralSettingsForm,
} from './generalSettingsForm.ts';
import {
  type GeneralSettingsTab,
  GeneralSettingsView,
} from './GeneralSettingsView.tsx';

const settings: SystemSettings = {
  server: { port: 8000, searchSettings: { snapshotIntervalHours: 4 } },
  logging: {
    logLevel: 'info',
    useEnvVarLevel: false,
    logsDirectory: '/config/tunarr/logs',
    logRollConfig: {
      enabled: true,
      maxFileSizeBytes: 50 * 1024 * 1024,
      rolledFileLimit: 3,
      schedule: { type: 'every', increment: 1, unit: 'day', offsetMs: 0 },
    },
  },
  backup: {
    configurations: [
      {
        enabled: true,
        schedule: {
          type: 'every',
          increment: 1,
          unit: 'day',
          offsetMs: 3 * 60 * 60 * 1000,
        },
        outputs: [
          {
            type: 'file',
            outputPath: '',
            archiveFormat: 'tar',
            gzip: true,
            maxBackups: 3,
          },
        ],
      },
    ],
  },
};

type StoryProps = {
  layout: 'desktop' | 'phone';
  initialTab?: GeneralSettingsTab;
  isInContainer?: boolean;
  backupsOff?: boolean;

  // Runs once after mount, to show the page with unsaved edits.
  edit?: (form: GeneralSettingsFormApi) => void;
};

const Page = ({
  layout,
  initialTab,
  isInContainer = false,
  backupsOff = false,
  edit,
}: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [timeFormat, setTimeFormat] = useState<TimeFormat>('auto');
  const [density, setDensity] = useState<Density>('comfortable');
  const [defaultValues, setDefaultValues] = useState(() =>
    toFormValues(
      backupsOff ? { ...settings, backup: { configurations: [] } } : settings,
      '',
    ),
  );
  const form = useGeneralSettingsForm(defaultValues, async (values) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => setDefaultValues(values));
    form.reset(values);
  });

  useEffect(() => {
    edit?.(form);
  }, [edit, form]);

  return (
    <AppShell
      nav={storyNav}
      active={resolveActiveNav(storyNav, '/settings/general')}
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
      <GeneralSettingsView
        form={form}
        defaultValues={defaultValues}
        layout={layout}
        initialTab={initialTab}
        isInContainer={isInContainer}
        backendStatus="connected"
        browser={{
          locale: 'en',
          timeFormat,
          density,
          onLocaleChange: () => {},
          onTimeFormatChange: setTimeFormat,
          onDensityChange: setDensity,
        }}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/settings/general">
    <Box
      sx={{
        width: props.layout === 'phone' ? 390 : '100%',
        height: props.layout === 'phone' ? 844 : 900,
        mx: 'auto',
        overflowY: 'auto',
        border: 1,
        borderColor: 'divider',

        // Makes the fixed SaveBar and phone bottom bar relative to this frame.
        transform: 'translateZ(0)',
      }}
    >
      <Page {...props} />
    </Box>
  </StoryRouter>
);

const editLoggingAndServer = (form: GeneralSettingsFormApi) => {
  form.setFieldValue('logging.level', 'debug');
  form.setFieldValue('logging.roll.onSize', false);
  form.setFieldValue('server.backendUri', 'http://tunarr.local:8000');
};

const meta = {
  title: 'Pages/Settings/General',
  component: PageStory,
  args: { layout: 'desktop' },
  argTypes: { edit: { control: false } },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Server: Story = {};

export const Dense: Story = { globals: { density: 'dense' } };

export const Light: Story = { globals: { scheme: 'light' } };

export const DenseLight: Story = {
  globals: { density: 'dense', scheme: 'light' },
};

export const InContainerHidesPort: Story = { args: { isInContainer: true } };

export const Logging: Story = { args: { initialTab: 'logging' } };

export const BackupsOff: Story = {
  args: { initialTab: 'backups', backupsOff: true },
};

export const Backups: Story = { args: { initialTab: 'backups' } };

export const ThisBrowser: Story = { args: { initialTab: 'browser' } };

// Three changes on two tabs. The tab dots and the SaveBar count them.
export const UnsavedChanges: Story = {
  args: { initialTab: 'logging', edit: editLoggingAndServer },
};

export const ErrorBlocksSave: Story = {
  args: {
    initialTab: 'server',
    edit: (form) => {
      form.setFieldValue('server.backendUri', 'tunarr.local');
      form.setFieldValue('logging.level', 'debug');
    },
  },
};

export const UnsavedChangesDenseLight: Story = {
  args: { initialTab: 'logging', edit: editLoggingAndServer },
  globals: { density: 'dense', scheme: 'light' },
};

export const Phone: Story = { args: { layout: 'phone' } };

export const PhoneUnsavedChanges: Story = {
  args: { layout: 'phone', initialTab: 'logging', edit: editLoggingAndServer },
};

export const PhoneDense: Story = {
  args: { layout: 'phone', initialTab: 'logging' },
  globals: { density: 'dense' },
};

export const PhoneLight: Story = {
  args: { layout: 'phone', initialTab: 'backups' },
  globals: { scheme: 'light' },
};
