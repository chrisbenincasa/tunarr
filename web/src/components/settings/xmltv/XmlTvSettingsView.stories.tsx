import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import { Box, useColorScheme } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  useXmlTvSettingsForm,
  type XmlTvSettingsFormApi,
  type XmlTvSettingsFormValues,
} from './xmlTvSettingsForm.ts';
import { XmlTvSettingsView } from './XmlTvSettingsView.tsx';

const initialValues: XmlTvSettingsFormValues = {
  programmingHours: 24,
  refreshHours: 4,
  useShowPoster: false,
};

type StoryProps = {
  layout: 'desktop' | 'phone';
  edit?: (form: XmlTvSettingsFormApi) => void;
};

const Page = ({ layout, edit }: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] =
    useState<XmlTvSettingsFormValues>(initialValues);

  const form = useXmlTvSettingsForm(defaultValues, async (values) => {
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
      active={resolveActiveNav(storyNav, '/settings/xmltv')}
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
      <XmlTvSettingsView
        form={form}
        defaultValues={defaultValues}
        guideUrl="http://localhost:8000/api/xmltv.xml"
        outputPath="/config/tunarr/xmltv.xml"
        onCopyGuideUrl={() => {}}
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/settings/xmltv">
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
  title: 'Pages/Settings/XMLTV',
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
      form.setFieldValue('useShowPoster', true);
    },
  },
};

export const ErrorBlocksSave: Story = {
  args: {
    edit: (form) => {
      form.setFieldValue('programmingHours', 0);
    },
  },
};

export const Phone: Story = { args: { layout: 'phone' } };

export const PhoneUnsavedChanges: Story = {
  args: {
    layout: 'phone',
    edit: (form) => {
      form.setFieldValue('useShowPoster', true);
    },
  },
};
