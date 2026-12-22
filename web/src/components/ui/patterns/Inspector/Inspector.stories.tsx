import { Box, Typography } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { Inspector } from './Inspector.tsx';

const Demo = (props: { open: boolean; title: string }) => (
  <Box sx={{ display: 'flex', gap: 2, p: 2 }}>
    <Box
      sx={{
        flex: 1,
        p: 2,
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
      }}
    >
      <Typography color="text.secondary">Main content area</Typography>
    </Box>
    <Inspector open={props.open} title={props.title} onClose={fn()}>
      <Typography color="text.secondary">
        Inspect or test details for the current selection.
      </Typography>
    </Inspector>
  </Box>
);

const meta = {
  title: 'Patterns/Inspector',
  component: Demo,
  args: {
    open: true,
    title: 'Test rules',
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
export const Closed: Story = { args: { open: false } };
export const Dense: Story = { globals: { density: 'dense' } };
export const Light: Story = { globals: { scheme: 'light' } };
