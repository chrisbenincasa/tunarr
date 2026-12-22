import { AppShell, resolveActiveNav } from '@/components/ui/patterns/AppShell';
import { HelpMenu } from '@/components/ui/patterns/AppShell/HelpMenu.tsx';
import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { storyNav } from '@/components/ui/patterns/AppShell/storyFixtures.tsx';
import {
  Box,
  MenuItem,
  Select,
  Typography,
  useColorScheme,
} from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CustomShow } from '@tunarr/types';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type CustomShowFormTab,
  type CustomShowFormValues,
  toCustomShowFormValues,
  useCustomShowForm,
} from './customShowForm.ts';
import { CustomShowFormView } from './CustomShowFormView.tsx';

const sampleShow: CustomShow = {
  id: 'show-1',
  name: 'Friday Night Sci-Fi',
  contentCount: 6,
  schedulableContentCount: 6,
  totalDuration: 14_400_000,
  isSyncing: false,
};

type StoryProps = {
  layout: 'desktop' | 'phone';
  isNew?: boolean;
  initialTab?: CustomShowFormTab;
  programsDirty?: boolean;
  programCount?: number;
};

const Page = ({
  layout,
  isNew = false,
  initialTab = 'programs',
  programsDirty = false,
  programCount = 6,
}: StoryProps) => {
  const { colorScheme, setMode } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [defaultValues, setDefaultValues] = useState<CustomShowFormValues>(() =>
    toCustomShowFormValues(sampleShow),
  );
  const form = useCustomShowForm(defaultValues, async (values) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    flushSync(() => setDefaultValues(values));
    form.reset(values);
  });

  return (
    <AppShell
      nav={storyNav}
      active={resolveActiveNav(storyNav, '/library/playlists')}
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
      <CustomShowFormView
        form={form}
        defaultValues={defaultValues}
        isNew={isNew}
        title={isNew ? 'New Playlist' : sampleShow.name}
        isSynced={false}
        programCount={programCount}
        programsDirty={programsDirty}
        mediaSources={[]}
        externalPlaylists={[]}
        programsList={
          <Box sx={{ p: 2 }}>
            <Typography color="text.secondary">
              Lineup editor placeholder ({programCount} programs)
            </Typography>
          </Box>
        }
        renderStreamSelectionProfile={({ value, onChange }) => (
          <Select
            fullWidth
            value={value ?? '__default__'}
            onChange={(e) =>
              onChange(e.target.value === '__default__' ? null : e.target.value)
            }
          >
            <MenuItem value="__default__">
              None (use the channel's profile)
            </MenuItem>
          </Select>
        )}
        onAddMedia={() => {}}
        onResetPrograms={() => {}}
        onCancel={() => {}}
        initialTab={initialTab}
        layout={layout}
      />
    </AppShell>
  );
};

const PageStory = (props: StoryProps) => (
  <StoryRouter path="/library/playlists/show-1/edit">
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
  title: 'Pages/Library/PlaylistEdit',
  component: PageStory,
  args: { layout: 'desktop' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof PageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Programs: Story = {};
export const General: Story = { args: { initialTab: 'general' } };
export const Sync: Story = { args: { initialTab: 'sync' } };
export const NewPlaylist: Story = { args: { isNew: true, programCount: 0 } };
export const DirtyPrograms: Story = { args: { programsDirty: true } };
export const Dense: Story = { globals: { density: 'dense' } };
export const Light: Story = { globals: { scheme: 'light' } };
export const Phone: Story = { args: { layout: 'phone' } };
