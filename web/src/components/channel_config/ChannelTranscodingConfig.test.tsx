import {
  getApiStreamSelectionProfilesQueryKey,
  getApiSystemFeatureFlagsQueryKey,
  getApiTranscodeConfigsQueryKey,
} from '@/generated/@tanstack/react-query.gen.ts';
import useStore from '@/store/index.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  within,
} from '@/test/utils';
import type {
  Channel,
  ChannelStreamMode,
  SaveableChannel,
  TranscodeConfig,
} from '@tunarr/types';
import { FormProvider, useForm } from 'react-hook-form';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import ChannelTranscodingConfig from './ChannelTranscodingConfig.tsx';

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

const baseConfig: TranscodeConfig = {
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
  ...baseConfig,
  id: 'disabled-id',
  name: 'No Overlays Config',
  isDefault: false,
  disableChannelOverlay: true,
};

const configs = [baseConfig, disabledOverlayConfig];

const baseWatermark: NonNullable<Channel['watermark']> = {
  enabled: true,
  url: '',
  position: 'bottom-right',
  width: 10,
  horizontalMargin: 1,
  verticalMargin: 1,
  opacity: 100,
  duration: 0,
  fixedSize: false,
  animated: false,
  fadeConfig: [],
};

const baseChannel: Channel = {
  id: 'channel-1',
  number: 1,
  name: 'Test Channel',
  duration: 0,
  startTime: 0,
  icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
  groupTitle: 'tunarr',
  stealth: false,
  disableFillerOverlay: false,
  guideMinimumDuration: 30000,
  offline: { mode: 'pic' },
  streamMode: 'hls',
  transcodeConfigId: disabledOverlayConfig.id,
  useEtvNext: false,
  onDemand: { enabled: false },
  programCount: 0,
  subtitlesEnabled: false,
  streamSelectionProfileId: null,
  watermark: baseWatermark,
};

const FormWrapper = ({
  defaultValues,
}: {
  defaultValues: Partial<SaveableChannel>;
}) => {
  const methods = useForm<SaveableChannel>({ defaultValues });
  return (
    <FormProvider {...methods}>
      <ChannelTranscodingConfig />
    </FormProvider>
  );
};

function renderConfig({
  watermarkEnabled = true,
  transcodeConfigId = disabledOverlayConfig.id,
  streamMode = 'hls',
}: {
  watermarkEnabled?: boolean;
  transcodeConfigId?: string;
  streamMode?: ChannelStreamMode;
} = {}) {
  const channel: Channel = {
    ...baseChannel,
    streamMode,
    transcodeConfigId,
    watermark: {
      ...baseWatermark,
      enabled: watermarkEnabled,
    },
  };

  useStore.setState((state) => {
    state.channelEditor.currentEntity = channel;
  });

  return renderWithProviders(<FormWrapper defaultValues={channel} />, {
    queryClient: seededQueryClient([
      [getApiTranscodeConfigsQueryKey(), configs],
      [
        getApiSystemFeatureFlagsQueryKey(),
        { flags: { ersatzTvNextEnabled: false } },
      ],
      [getApiStreamSelectionProfilesQueryKey(), []],
    ]),
  });
}

describe('ChannelTranscodingConfig watermark disabled warning', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('shows a warning with a link to the transcode config when watermarks are disabled on it', () => {
    renderConfig({
      watermarkEnabled: true,
      transcodeConfigId: disabledOverlayConfig.id,
      streamMode: 'hls',
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      /Watermarks are disabled in this channel's selected transcode config/,
    );
    const link = within(alert).getByRole('link', {
      name: 'No Overlays Config',
    });
    expect(link).toHaveAttribute('href', '/profiles/transcode/disabled-id');

    // Watermark fields remain editable while the warning is visible.
    expect(screen.getByLabelText('Width %')).toBeEnabled();
  });

  test('does not show the warning when the channel watermark is disabled', () => {
    renderConfig({
      watermarkEnabled: false,
      transcodeConfigId: disabledOverlayConfig.id,
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('does not show the warning when the selected transcode config allows watermarks', () => {
    renderConfig({
      watermarkEnabled: true,
      transcodeConfigId: baseConfig.id,
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test.each<ChannelStreamMode>(['hls_direct', 'hls_direct_v2'])(
    'does not show the warning when streamMode is %s',
    (streamMode) => {
      renderConfig({
        watermarkEnabled: true,
        transcodeConfigId: disabledOverlayConfig.id,
        streamMode,
      });

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  test('toggles the warning reactively when switching transcode configs or toggling watermark', async () => {
    const { user } = renderConfig({
      watermarkEnabled: true,
      transcodeConfigId: baseConfig.id,
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Switch to the config that disables watermarks.
    await user.click(screen.getByText('Watermarks On'));
    await user.click(
      screen.getByRole('option', { name: 'No Overlays Config' }),
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // Turn off the channel watermark.
    await user.click(screen.getByLabelText('Enable Watermark'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Turn it back on, then switch back to the config that allows watermarks.
    await user.click(screen.getByLabelText('Enable Watermark'));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await user.click(
      screen.getByText('No Overlays Config', {
        selector: '[role="combobox"]',
      }),
    );
    await user.click(screen.getByRole('option', { name: 'Watermarks On' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
