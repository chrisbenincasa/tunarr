import { Typography } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { CreateBar, type CreateBarProps } from './CreateBar.tsx';
import { StoryFrame } from './storyComponents.tsx';

const Demo = (props: CreateBarProps) => {
  const phone = props.layout === 'phone';
  return (
    <StoryFrame phone={phone} height={phone ? 420 : 280}>
      <Typography color="text.secondary">
        The bar floats at the bottom of a new-entity page.
      </Typography>
      <CreateBar {...props} />
    </StoryFrame>
  );
};

const meta = {
  title: 'Patterns/Form/CreateBar',
  component: Demo,
  args: {
    title: 'New channel',
    layout: 'desktop',
    onCreate: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const ErrorBlocksCreate: Story = {
  args: { errors: 2 },
};

export const WithNote: Story = {
  args: { notes: 'You can add programming after creating the channel.' },
};

export const Creating: Story = { args: { creating: true } };

export const Dense: Story = {
  globals: { density: 'dense' },
};

export const Light: Story = {
  args: { errors: 1 },
  globals: { scheme: 'light' },
};

export const Phone: Story = {
  args: { layout: 'phone' },
};

export const PhoneError: Story = {
  args: { layout: 'phone', errors: 1 },
};
