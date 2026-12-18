import { Typography } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { SectionTabStatus } from './formStatus.ts';
import { SectionPanel, SectionTabs } from './SectionTabs.tsx';
import { StoryFrame } from './storyComponents.tsx';

type DemoProps = {
  phone?: boolean;
  statuses?: Partial<Record<string, SectionTabStatus>>;
  labels?: string[];
};

const defaultLabels = ['General', 'Filler', 'Guide', 'Streaming'];

const Demo = ({ phone, statuses = {}, labels = defaultLabels }: DemoProps) => {
  const [tab, setTab] = useState(labels[0] ?? '');
  return (
    <StoryFrame phone={phone} height={phone ? 320 : 240}>
      <SectionTabs
        aria-label="Channel sections"
        idPrefix="story"
        value={tab}
        onChange={setTab}
        tabs={labels.map((label) => ({
          id: label,
          label,
          status: statuses[label],
        }))}
      />
      {labels.map((label) => (
        <SectionPanel key={label} idPrefix="story" id={label} value={tab}>
          <Typography color="text.secondary">
            {label} fields go here.
          </Typography>
        </SectionPanel>
      ))}
    </StoryFrame>
  );
};

const meta = {
  title: 'Patterns/Form/SectionTabs',
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const ChangeAndErrorDots: Story = {
  args: { statuses: { General: 'error', Guide: 'changed' } },
};

export const Dense: Story = {
  args: { statuses: { Guide: 'changed' } },
  globals: { density: 'dense' },
};

export const Light: Story = {
  args: { statuses: { General: 'error', Guide: 'changed' } },
  globals: { scheme: 'light' },
};

export const DenseLight: Story = {
  args: { statuses: { Guide: 'changed' } },
  globals: { density: 'dense', scheme: 'light' },
};

// Five tabs overflow a phone, so the row scrolls sideways.
export const PhoneScrolls: Story = {
  args: {
    phone: true,
    labels: ['General', 'Video', 'Audio', 'Error screen', 'Advanced'],
    statuses: { Audio: 'changed', Advanced: 'error' },
  },
};

export const PhoneDense: Story = {
  args: { phone: true },
  globals: { density: 'dense' },
};

export const PhoneLight: Story = {
  args: { phone: true, statuses: { Filler: 'changed' } },
  globals: { scheme: 'light' },
};
