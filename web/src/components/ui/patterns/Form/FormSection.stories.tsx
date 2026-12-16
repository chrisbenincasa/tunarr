import { Button, MenuItem, Select, Switch, TextField } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Segmented } from '../../Segmented.tsx';
import { DisclosureRow } from './DisclosureRow.tsx';
import { FieldRow, FieldTag } from './FieldRow.tsx';
import { FormSection } from './FormSection.tsx';
import { StoryFrame } from './storyComponents.tsx';

type DemoProps = {
  phone?: boolean;
  header?: boolean;
  errors?: boolean;
  changed?: boolean;
  longText?: boolean;
};

const Demo = ({ phone, header, errors, changed, longText }: DemoProps) => {
  const [open, setOpen] = useState(true);
  const [rolling, setRolling] = useState(true);
  const [mode, setMode] = useState<'hls' | 'mpegts'>('hls');

  return (
    <StoryFrame phone={phone}>
      <FormSection
        aria-label="Channel"
        title={header ? 'Filler' : undefined}
        description={
          header ? 'Plays in Flex time between programs.' : undefined
        }
        action={
          header ? (
            <Button variant="outlined" size="small">
              Add Filler List
            </Button>
          ) : undefined
        }
      >
        <FieldRow
          label={
            longText
              ? 'Minimum Visible in Guide Duration for Very Short Programs (seconds)'
              : 'Channel Number'
          }
          help={
            longText
              ? 'Programs shorter than this merge into the placeholder program, so the guide never shows a sliver that nobody can click. This keeps busy channels readable.'
              : undefined
          }
          changed={changed}
          error={
            errors
              ? 'Channel 7 is already Movie Trailers. Pick another number.'
              : undefined
          }
        >
          {(ids) => (
            <TextField
              id={ids.controlId}
              type="number"
              defaultValue={longText ? 1234 : 7}
              error={errors}
              sx={{ width: 120 }}
            />
          )}
        </FieldRow>
        <FieldRow
          label="Channel Name"
          help="Shown in the guide and in players."
          changed={changed}
        >
          {(ids) => (
            <TextField
              id={ids.controlId}
              fullWidth
              defaultValue={
                longText
                  ? 'A Very Long Channel Name That Goes On And On Past Sixty Chars'
                  : 'Sci-Fi Marathon'
              }
            />
          )}
        </FieldRow>
        <FieldRow label="Channel Stream Mode" labelFor={false}>
          {(ids) => (
            <Select labelId={ids.labelId} fullWidth defaultValue="hls">
              <MenuItem value="hls">HLS</MenuItem>
              <MenuItem value="mpegts">MPEG-TS</MenuItem>
            </Select>
          )}
        </FieldRow>
        <FieldRow
          label="Discovery"
          help="Lets players on your network find Tunarr as a tuner."
          tags={<FieldTag tone="warning">Restart required</FieldTag>}
          width="inline"
        >
          {(ids) => <Switch id={ids.controlId} defaultChecked />}
        </FieldRow>
        <FieldRow label="Output" width="auto">
          <Segmented
            aria-label="Output"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'hls', label: 'HLS' },
              { value: 'mpegts', label: 'MPEG-TS' },
            ]}
          />
        </FieldRow>
        <DisclosureRow
          label="Category Log Levels"
          summary="all follow Log Level"
          open={open}
          onToggle={() => setOpen((o) => !o)}
        >
          <FieldRow indent label="Streaming" labelFor={false}>
            {(ids) => (
              <Select labelId={ids.labelId} fullWidth defaultValue="inherit">
                <MenuItem value="inherit">Follow Log Level</MenuItem>
                <MenuItem value="debug">Debug</MenuItem>
              </Select>
            )}
          </FieldRow>
        </DisclosureRow>
        <FieldRow
          label="Enable Log File Rolling"
          width="inline"
          changed={changed}
        >
          {(ids) => (
            <Switch
              id={ids.controlId}
              checked={rolling}
              onChange={(_, checked) => setRolling(checked)}
            />
          )}
        </FieldRow>
        {rolling && (
          <FieldRow indent label="Roll based on size" width="inline">
            {(ids) => <Switch id={ids.controlId} />}
          </FieldRow>
        )}
      </FormSection>
    </StoryFrame>
  );
};

const meta = {
  title: 'Patterns/Form/FormSection',
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dense: Story = { globals: { density: 'dense' } };

export const Light: Story = { globals: { scheme: 'light' } };

export const DenseLight: Story = {
  globals: { density: 'dense', scheme: 'light' },
};

export const WithHeader: Story = { args: { header: true } };

export const ChangedAndErrors: Story = {
  args: { changed: true, errors: true },
};

export const LongText: Story = { args: { longText: true } };

export const Phone: Story = { args: { phone: true, changed: true } };

export const PhoneDense: Story = {
  args: { phone: true },
  globals: { density: 'dense' },
};

export const PhoneLight: Story = {
  args: { phone: true, errors: true },
  globals: { scheme: 'light' },
};
