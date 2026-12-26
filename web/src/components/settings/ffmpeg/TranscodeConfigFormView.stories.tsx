import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import { FieldRow, useFormStatus } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import {
  Alert,
  Box,
  Button,
  Switch,
  TextField,
  Typography,
  useColorScheme,
} from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useStore } from '@tanstack/react-form';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { defaultNewTranscodeConfig } from './defaultNewTranscodeConfig.ts';
import {
  type TranscodeConfigFormTab,
  transcodeConfigFormSections,
} from './transcodeConfigForm.ts';
import { TranscodeConfigFormView } from './TranscodeConfigFormView.tsx';

type StoryProps = {
  layout: 'desktop' | 'phone';
  isNew?: boolean;
  initialTab?: TranscodeConfigFormTab;
  showNotice?: boolean;
};

const Page = ({
  layout,
  isNew = false,
  initialTab = 'general',
  showNotice = true,
}: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] = useState(defaultNewTranscodeConfig);
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      flushSync(() => setDefaultValues(value));
      form.reset(value);
    },
  });
  const status = useFormStatus(
    form,
    defaultValues,
    transcodeConfigFormSections,
  );
  const saving = useStore(form.store, (s) => s.isSubmitting);

  return (
    <AppShell
      nav={storyNav}
      active={resolveActiveNav(storyNav, '/profiles/transcode')}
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
      <TranscodeConfigFormView
        status={status}
        saving={saving}
        isNew={isNew}
        title={isNew ? 'New Transcode Config' : 'Default (1080p H.264)'}
        headerActions={<Button variant="outlined">Show Advanced</Button>}
        etvNextNotice={
          showNotice ? (
            <Alert severity="warning">
              Sample ErsatzTV next compatibility notice.
            </Alert>
          ) : undefined
        }
        generalSection={
          <>
            <form.Field name="name">
              {(field) => (
                <FieldRow
                  label="Name"
                  changed={!isNew && status.isChanged('name')}
                >
                  {(ids) => (
                    <TextField
                      id={ids.controlId}
                      fullWidth
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                  )}
                </FieldRow>
              )}
            </form.Field>
            <form.Field name="disableChannelOverlay">
              {(field) => (
                <FieldRow
                  label="Disable Watermarks"
                  changed={!isNew && status.isChanged('disableChannelOverlay')}
                  width="inline"
                >
                  {(ids) => (
                    <Switch
                      id={ids.controlId}
                      checked={field.state.value}
                      onChange={(e) => field.handleChange(e.target.checked)}
                    />
                  )}
                </FieldRow>
              )}
            </form.Field>
          </>
        }
        videoSection={
          <Typography color="text.secondary">
            Video settings fields placeholder
          </Typography>
        }
        audioSection={
          <Typography color="text.secondary">
            Audio settings fields placeholder
          </Typography>
        }
        errorSection={
          <Typography color="text.secondary">
            Error screen settings fields placeholder
          </Typography>
        }
        initialTab={initialTab}
        onSubmit={() => void form.handleSubmit()}
        onReset={() => form.reset()}
        onCancel={() => {}}
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/profiles/transcode/default">
    <Box
      sx={{
        width: props.layout === 'phone' ? 390 : '100%',
        height: props.layout === 'phone' ? 844 : 760,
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
  title: 'Pages/Profiles/TranscodeConfigEdit',
  component: PageStory,
  args: { layout: 'desktop' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const General: Story = {};
export const Video: Story = { args: { initialTab: 'video' } };
export const Audio: Story = { args: { initialTab: 'audio' } };
export const Errors: Story = { args: { initialTab: 'errors' } };
export const NewConfig: Story = { args: { isNew: true, showNotice: false } };
export const Dense: Story = { globals: { density: 'dense' } };
export const Light: Story = { globals: { scheme: 'light' } };
export const Phone: Story = { args: { layout: 'phone' } };
