import { Typography } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { SaveBar, type SaveBarProps } from './SaveBar.tsx';
import { StoryFrame } from './storyComponents.tsx';

const Demo = (props: SaveBarProps) => {
  const phone = props.layout === 'phone';
  return (
    <StoryFrame phone={phone} height={phone ? 420 : 280}>
      <Typography color="text.secondary">
        The bar floats at the bottom of the page.
      </Typography>
      <SaveBar {...props} />
    </StoryFrame>
  );
};

const meta = {
  title: 'Patterns/Form/SaveBar',
  component: Demo,
  args: {
    changes: 1,
    layout: 'desktop',
    onSave: fn(),
    onReset: fn(),
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OneChange: Story = {};

export const ChangesOnSeveralTabs: Story = {
  args: { changes: 3, changedSections: 2 },
};

export const ErrorBlocksSave: Story = {
  args: { changes: 2, changedSections: 2, errors: 1 },
};

export const RestartNote: Story = {
  args: { notes: 'Restart Tunarr to use the new port.' },
};

export const Saving: Story = { args: { changes: 2, saving: true } };

export const NoChangesHidesTheBar: Story = { args: { changes: 0 } };

export const Dense: Story = {
  args: { changes: 3, changedSections: 2 },
  globals: { density: 'dense' },
};

export const Light: Story = {
  args: { changes: 2, errors: 1 },
  globals: { scheme: 'light' },
};

export const DenseLight: Story = {
  args: { changes: 3, changedSections: 2 },
  globals: { density: 'dense', scheme: 'light' },
};

export const Phone: Story = {
  args: { layout: 'phone', changes: 3, changedSections: 2 },
};

export const PhoneDense: Story = {
  args: { layout: 'phone', changes: 1 },
  globals: { density: 'dense' },
};

export const PhoneLight: Story = {
  args: { layout: 'phone', changes: 2, errors: 1 },
  globals: { scheme: 'light' },
};
