import { SaveBar, useFormStatus } from '@/components/ui/patterns/Form';
import { fireEvent, renderWithProviders, screen, within } from '@/test/utils';
import { MenuItem, Select } from '@mui/material';
import type {
  Channel,
  ChannelStreamMode,
  TranscodeConfig,
} from '@tunarr/types';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import {
  type ChannelFormValues,
  channelFormSections,
  toChannelFormValues,
  useChannelForm,
} from './channelForm.ts';
import { ChannelStreamingTab } from './ChannelStreamingTab.tsx';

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

const StreamingHarness = ({
  channel = baseChannel,
  onSave = vi.fn(),
}: {
  channel?: Channel;
  onSave?: (values: ChannelFormValues) => void;
}) => {
  const [defaultValues] = useState<ChannelFormValues>(() =>
    toChannelFormValues(channel),
  );
  const form = useChannelForm(
    defaultValues,
    { existingNumbers: [1, 4], initialNumber: defaultValues.number },
    async (values) => {
      onSave(values);
    },
  );
  const status = useFormStatus(form, defaultValues, channelFormSections);

  return (
    <>
      <ChannelStreamingTab
        form={form}
        status={status}
        isNew={false}
        backendUri=""
        transcodeConfigs={[enabledConfig, disabledOverlayConfig]}
        etvNextEnabledGlobally={false}
        onUploadImage={(_file, name) => Promise.resolve(`/images/${name}`)}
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
      />
      <SaveBar
        layout="desktop"
        changes={status.changes}
        changedSections={status.changedSections}
        errors={status.errors}
        saving={false}
        onSave={() => void form.handleSubmit()}
        onReset={() => form.reset()}
      />
    </>
  );
};

describe('ChannelStreamingTab', () => {
  test('warns when watermarks are disabled on the selected transcode config', () => {
    renderWithProviders(
      <StreamingHarness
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
        <StreamingHarness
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
    const { user } = renderWithProviders(<StreamingHarness onSave={onSave} />);

    const limit = screen.getByLabelText('Hide Watermark After (minutes)');
    expect(limit).toHaveValue('45');

    fireEvent.change(limit, { target: { value: '1.' } });
    expect(limit).toHaveValue('1.');

    fireEvent.change(limit, { target: { value: '1.5' } });
    expect(limit).toHaveValue('1.5');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        watermark: expect.objectContaining({ duration: 90 }),
      }),
    );
  });

  test('restores the last valid watermark values when toggling watermark off', async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(<StreamingHarness onSave={onSave} />);

    const limit = screen.getByLabelText('Hide Watermark After (minutes)');
    fireEvent.change(limit, { target: { value: '30' } });
    fireEvent.change(limit, { target: { value: '30x' } });
    expect(limit).toHaveAttribute('aria-invalid', 'true');

    const width = screen.getByLabelText('Width %');
    fireEvent.change(width, { target: { value: '15' } });
    fireEvent.change(width, { target: { value: '150' } });
    expect(width).toHaveAttribute('aria-invalid', 'true');

    const hMargin = screen.getByLabelText('Horizontal Margin %');
    fireEvent.change(hMargin, { target: { value: 'abc' } });
    expect(hMargin).toHaveAttribute('aria-invalid', 'true');

    const vMargin = screen.getByLabelText('Vertical Margin %');
    fireEvent.change(vMargin, { target: { value: '-5' } });
    expect(vMargin).toHaveAttribute('aria-invalid', 'true');

    const fade = screen.getByLabelText('Fade Period (mins)');
    fireEvent.change(fade, { target: { value: 'bad' } });
    expect(fade).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByLabelText('Enable Watermark'));
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeEnabled();

    await user.click(saveButton);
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
    const { user } = renderWithProviders(<StreamingHarness onSave={onSave} />);

    const limit = screen.getByLabelText('Hide Watermark After (minutes)');
    fireEvent.change(limit, { target: { value: '45m' } });
    expect(limit).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByLabelText('Channel Stream Mode'));
    await user.click(screen.getByRole('option', { name: 'HLS Direct' }));
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeEnabled();

    await user.click(saveButton);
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
