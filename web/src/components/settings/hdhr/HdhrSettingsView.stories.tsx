import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import { Box, useColorScheme } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type HdhrSettingsFormApi,
  type HdhrSettingsFormValues,
  useHdhrSettingsForm,
} from './hdhrSettingsForm.ts';
import { HdhrSettingsView } from './HdhrSettingsView.tsx';

const initialValues: HdhrSettingsFormValues = {
  autoDiscoveryEnabled: true,
  tunerCount: 4,
};

type StoryProps = {
  layout: 'desktop' | 'phone';
  edit?: (form: HdhrSettingsFormApi) => void;
};

const Page = ({ layout, edit }: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] =
    useState<HdhrSettingsFormValues>(initialValues);

  const form = useHdhrSettingsForm(defaultValues, async (values) => {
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
      active={resolveActiveNav(storyNav, '/settings/hdhr')}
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
      <HdhrSettingsView
        form={form}
        defaultValues={defaultValues}
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/settings/hdhr">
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
  title: 'Pages/Settings/HDHR',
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

export const DiscoveryChanged: Story = {
  args: {
    edit: (form) => {
      form.setFieldValue('autoDiscoveryEnabled', false);
    },
  },
};

export const ErrorBlocksSave: Story = {
  args: {
    edit: (form) => {
      form.setFieldValue('tunerCount', 0);
    },
  },
};

export const Phone: Story = { args: { layout: 'phone' } };

export const PhoneDiscoveryChanged: Story = {
  args: {
    layout: 'phone',
    edit: (form) => {
      form.setFieldValue('autoDiscoveryEnabled', false);
    },
  },
};
