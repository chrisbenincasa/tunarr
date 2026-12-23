import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import { Box, useColorScheme } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type ScanScheduleFormValues,
  type ScannerSettingsFormApi,
  scanScheduleToFormValues,
  useScannerSettingsForm,
} from './scannerSettingsForm.ts';
import { ScannerSettingsView } from './ScannerSettingsView.tsx';

const initialValues = scanScheduleToFormValues({
  type: 'interval',
  hours: 6,
  startHour: 0,
  minute: 30,
});

type StoryProps = {
  layout: 'desktop' | 'phone';
  initial?: ScanScheduleFormValues;
  edit?: (form: ScannerSettingsFormApi) => void;
};

const Page = ({ layout, initial = initialValues, edit }: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] =
    useState<ScanScheduleFormValues>(initial);

  const form = useScannerSettingsForm(defaultValues, async (values) => {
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
      active={resolveActiveNav(storyNav, '/settings/scanner')}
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
      <ScannerSettingsView
        form={form}
        defaultValues={defaultValues}
        serverTimeZone="UTC"
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/settings/scanner">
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
  title: 'Pages/Settings/Scanner',
  component: PageStory,
  args: { layout: 'desktop' },
  argTypes: { edit: { control: false }, initial: { control: false } },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Interval: Story = {};

export const Dense: Story = { globals: { density: 'dense' } };

export const Light: Story = { globals: { scheme: 'light' } };

export const OnDays: Story = {
  args: {
    initial: scanScheduleToFormValues({
      type: 'days',
      daysOfWeek: [1, 3, 5],
      hour: 3,
      minute: 0,
    }),
  },
};

export const CronError: Story = {
  args: {
    edit: (form) => {
      form.setFieldValue('type', 'cron');
      form.setFieldValue('cron', '0 4 *');
    },
  },
};

export const Off: Story = {
  args: {
    initial: scanScheduleToFormValues({ type: 'off' }),
  },
};

export const Phone: Story = { args: { layout: 'phone' } };
