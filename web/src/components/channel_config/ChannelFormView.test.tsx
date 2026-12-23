import { renderWithProviders, screen, within } from '@/test/utils';
import { Button, MenuItem, Select } from '@mui/material';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import type {
  Channel,
  ChannelStreamMode,
  FillerList,
  TranscodeConfig,
} from '@tunarr/types';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import {
  type ChannelFormTab,
  type ChannelFormValues,
  toChannelFormValues,
  useChannelForm,
} from './channelForm.ts';
import { ChannelFormView } from './ChannelFormView.tsx';

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

const enabledConfig: TranscodeConfig = {
  id: 'enabled-id',
  name: 'Watermarks On',
  threadCount: 0,
  resolution: { widthPx: 1920, heightPx: 1080 },
  audioBitRate: 192,
  audioBufferSize: 576,
  audioChannels: 2,
  audioSampleRate: 48,
  audioFormat: 'aac',
  hardwareAccelerationMode: 'none',
  normalizeFrameRate: false,
  deinterlaceVideo: true,
  videoBitRate: 3500,
  videoBufferSize: 7000,
  videoFormat: 'h264',
  isDefault: true,
  audioVolumePercent: 100,
  disableChannelOverlay: false,
  errorScreen: 'pic',
  errorScreenAudio: 'silent',
  vaapiDevice: '',
  amfDevice: null,
  vaapiDriver: 'system',
  videoBitDepth: 8,
  videoPreset: '',
  videoProfile: '',
  disableHardwareDecoder: false,
  disableHardwareEncoding: false,
  disableHardwareFilters: false,
  audioLoudnormConfig: null,
  fillerAudioVolumePercent: null,
  fillerAudioLoudnormConfig: null,
};

const disabledOverlayConfig: TranscodeConfig = {
  ...enabledConfig,
  id: 'disabled-id',
  name: 'No Overlays Config',
  isDefault: false,
  disableChannelOverlay: true,
};

const baseChannel: Channel = {
  id: 'channel-1',
  number: 4,
  name: 'Test Channel',
  duration: 0,
  startTime: 1_735_689_600_000,
  icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
  groupTitle: 'tunarr',
  stealth: false,
  disableFillerOverlay: false,
  guideMinimumDuration: 30_000,
  offline: { mode: 'pic' },
  streamMode: 'hls',
  transcodeConfigId: enabledConfig.id,
  useEtvNext: false,
  onDemand: { enabled: false },
  programCount: 0,
  streamSelectionProfileId: null,
  fallbackProgramId: null,
  watermark: {
    enabled: true,
    url: '',
    position: 'bottom-right',
    width: 10,
    horizontalMargin: 1,
    verticalMargin: 1,
    opacity: 100,
    duration: 2700,
    fixedSize: false,
    animated: false,
    fadeConfig: [{ periodMins: 5, leadingEdge: true, programType: 'episode' }],
  },
};

const fillerLists: FillerList[] = [
  { id: 'filler-1', name: 'Commercials', contentCount: 10 },
];

const Harness = ({
  channel = baseChannel,
  isNew = false,
  initialTab = 'general',
  onSave = vi.fn(),
  onCancel = vi.fn(),
}: {
  channel?: Channel;
  isNew?: boolean;
  initialTab?: ChannelFormTab;
  onSave?: (values: ChannelFormValues) => void;
  onCancel?: () => void;
}) => {
  const [defaultValues] = useState<ChannelFormValues>(() =>
    toChannelFormValues(channel),
  );
  const form = useChannelForm(
    defaultValues,
    {
      existingNumbers: [1, 4],
      initialNumber: isNew ? undefined : defaultValues.number,
    },
    async (values) => {
      onSave(values);
    },
  );

  return (
    <LocalizationProvider dateAdapter={AdapterDayjs}>
      <ChannelFormView
        form={form}
        defaultValues={defaultValues}
        isNew={isNew}
        title={isNew ? 'New Channel' : channel.name}
        channelId={channel.id}
        backendUri=""
        fillerLists={fillerLists}
        transcodeConfigs={[enabledConfig, disabledOverlayConfig]}
        etvNextEnabledGlobally={false}
        scheduleState={{ locked: false, rebuilding: false, failed: false }}
        initialTab={initialTab}
        onCancel={onCancel}
        onUploadImage={(_file, name) => Promise.resolve(`/images/${name}`)}
        onUploadAudio={(file) => Promise.resolve(`/audio/${file.name}`)}
        renderFallbackClip={({ value, onChange }) => (
          <Button onClick={() => onChange('clip-1')}>
            {value ? `Picked ${value}` : 'Pick clip'}
          </Button>
        )}
        renderKeptFallbackClip={() => null}
        renderStreamSelectionProfile={({ value, onChange }) => (
          <Select
            aria-label="Stream Selection Profile"
            value={value ?? '__default__'}
            onChange={(e) =>
              onChange(e.target.value === '__default__' ? null : e.target.value)
            }
          >
            <MenuItem value="__default__">Default</MenuItem>
            <MenuItem value="prof-1">Stereo</MenuItem>
          </Select>
        )}
        renderEtvNextNotice={() => null}
        layout="desktop"
      />
    </LocalizationProvider>
  );
};

describe('ChannelFormView', () => {
  test('shows CreateBar on new channels and calls Cancel and Create', async () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const { user } = renderWithProviders(
      <Harness
        isNew
        channel={{ ...baseChannel, number: 9, name: 'Channel 9' }}
        onSave={onSave}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('New channel');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  test('marks tabs with changes and errors, and blocks Save on error', async () => {
    const { user } = renderWithProviders(<Harness />);

    expect(
      screen.queryByRole('region', { name: 'Unsaved changes' }),
    ).toBeNull();

    const nameInput = screen.getByLabelText('Channel Name');
    await user.clear(nameInput);
    expect(screen.getByText('Channel name is required')).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Guide' }));
    expect(
      within(
        screen.getByRole('tab', { name: 'General has an error' }),
      ).getByRole('img', { name: 'has an error' }),
    ).toBeVisible();
    expect(screen.getByText('Fix 1 error to save.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('warns when watermarks are disabled on the selected transcode config', () => {
    renderWithProviders(
      <Harness
        initialTab="streaming"
        channel={{
          ...baseChannel,
          transcodeConfigId: disabledOverlayConfig.id,
        }}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      /Watermarks are disabled in this channel's selected transcode config/,
    );
    expect(
      within(alert).getByRole('link', { name: 'No Overlays Config' }),
    ).toHaveAttribute('href', '/profiles/transcode/disabled-id');
  });

  test.each<ChannelStreamMode>(['hls_direct', 'hls_direct_v2'])(
    'hides the overlay warning and watermark fields in %s mode',
    (streamMode) => {
      renderWithProviders(
        <Harness
          initialTab="streaming"
          channel={{
            ...baseChannel,
            streamMode,
            transcodeConfigId: disabledOverlayConfig.id,
          }}
        />,
      );

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Width %')).not.toBeInTheDocument();
    },
  );

  test('preserves partial decimal minutes and stores seconds for watermark time limit', async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(
      <Harness initialTab="streaming" onSave={onSave} />,
    );

    const limit = screen.getByLabelText('Hide Watermark After (minutes)');
    expect(limit).toHaveValue('45');

    await user.clear(limit);
    await user.type(limit, '1.5');
    expect(limit).toHaveValue('1.5');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        watermark: expect.objectContaining({ duration: 90 }),
      }),
    );
  });

  test('requires a clip when switching fallback mode to Library Clip', async () => {
    const { user } = renderWithProviders(<Harness initialTab="filler" />);

    await user.click(screen.getByRole('button', { name: 'Library Clip' }));
    expect(
      screen.getByText('Choose a clip to play during flex time.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Pick clip' }));
    expect(
      screen.queryByText('Choose a clip to play during flex time.'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('restores the last valid watermark values when toggling watermark off', async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(
      <Harness initialTab="streaming" onSave={onSave} />,
    );

    const limit = screen.getByLabelText('Hide Watermark After (minutes)');
    await user.clear(limit);
    await user.type(limit, '30x');
    expect(limit).toHaveAttribute('aria-invalid', 'true');

    const width = screen.getByLabelText('Width %');
    await user.clear(width);
    await user.type(width, '150');
    expect(width).toHaveAttribute('aria-invalid', 'true');

    const hMargin = screen.getByLabelText('Horizontal Margin %');
    await user.clear(hMargin);
    await user.type(hMargin, 'abc');
    expect(hMargin).toHaveAttribute('aria-invalid', 'true');

    const vMargin = screen.getByLabelText('Vertical Margin %');
    await user.clear(vMargin);
    await user.type(vMargin, '-5');
    expect(vMargin).toHaveAttribute('aria-invalid', 'true');

    const fade = screen.getByLabelText('Fade Period (mins)');
    await user.clear(fade);
    await user.type(fade, 'bad');
    expect(fade).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByLabelText('Enable Watermark'));
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        watermark: expect.objectContaining({
          enabled: false,
          duration: 1800,
          width: 15,
          horizontalMargin: 1,
          verticalMargin: 1,
          fadeConfig: [expect.objectContaining({ periodMins: 5 })],
        }),
      }),
    );
  });

  test('restores the last valid watermark limit when switching to HLS Direct', async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(
      <Harness initialTab="streaming" onSave={onSave} />,
    );

    const limit = screen.getByLabelText('Hide Watermark After (minutes)');
    await user.clear(limit);
    await user.type(limit, '45m');
    expect(limit).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByLabelText('Channel Stream Mode'));
    await user.click(screen.getByRole('option', { name: 'HLS Direct' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        streamMode: 'hls_direct',
        watermark: expect.objectContaining({
          duration: 2700,
        }),
      }),
    );
  });
});
