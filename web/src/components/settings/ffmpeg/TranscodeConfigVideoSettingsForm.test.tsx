import {
  getApiFfmpegInfoQueryKey,
  getApiSystemFeatureFlagsQueryKey,
  getChannelsQueryKey,
} from '@/generated/@tanstack/react-query.gen.ts';
import type { GetApiFfmpegInfoResponse } from '@/generated/types.gen.ts';
import { useAppForm } from '@/hooks/form.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  within,
} from '@/test/utils';
import type { TranscodeConfig } from '@tunarr/types';
import { describe, expect, test } from 'vitest';
import {
  buildHardwareAccelerationOptions,
  isHardwareAccelSupportedByFfmpeg,
} from './hardwareAccelerationOptions.ts';
import { TranscodeConfigVideoSettingsForm } from './TranscodeConfigVideoSettingsForm.tsx';
import { useBaseTranscodeConfigFormOptions } from './useTranscodeConfigFormOptions.ts';

describe('isHardwareAccelSupportedByFfmpeg', () => {
  test('always allows software (none)', () => {
    expect(isHardwareAccelSupportedByFfmpeg('none', [], [])).toBe(true);
  });

  test('detects amf via either hwaccels or video encoders', () => {
    expect(isHardwareAccelSupportedByFfmpeg('amf', ['amf'], [])).toBe(true);
    expect(
      isHardwareAccelSupportedByFfmpeg(
        'amf',
        ['d3d11va'],
        [{ ffmpegName: 'h264_amf' }],
      ),
    ).toBe(true);
    expect(
      isHardwareAccelSupportedByFfmpeg(
        'amf',
        ['d3d11va'],
        [{ ffmpegName: 'libx264' }],
      ),
    ).toBe(false);
  });

  test('detects rkmpp and vulkan via hwaccels or video encoders', () => {
    expect(
      isHardwareAccelSupportedByFfmpeg(
        'rkmpp',
        [],
        [{ ffmpegName: 'hevc_rkmpp' }],
      ),
    ).toBe(true);
    expect(
      isHardwareAccelSupportedByFfmpeg(
        'vulkan',
        ['vulkan'],
        [{ ffmpegName: 'libx264' }],
      ),
    ).toBe(true);
    expect(
      isHardwareAccelSupportedByFfmpeg(
        'vulkan',
        [],
        [{ ffmpegName: 'h264_vulkan' }],
      ),
    ).toBe(true);
  });
});

describe('buildHardwareAccelerationOptions', () => {
  test('disables etv-next-only options when etv-next is not enabled', () => {
    const options = buildHardwareAccelerationOptions({
      hardwareAccelerationTypes: ['cuda', 'vulkan', 'rkmpp'],
      videoEncoders: [{ ffmpegName: 'h264_amf' }],
      etvNextEnabled: false,
    });

    expect(options.map((o) => [o.value, o.disabled])).toEqual([
      ['none', false],
      ['cuda', false],
      ['amf', true],
      ['rkmpp', true],
      ['vulkan', true],
    ]);
  });

  test('enables etv-next-only options when etv-next is enabled', () => {
    const options = buildHardwareAccelerationOptions({
      hardwareAccelerationTypes: ['vaapi', 'vulkan', 'rkmpp'],
      videoEncoders: [{ ffmpegName: 'h264_amf' }],
      etvNextEnabled: true,
    });

    expect(options.map((o) => [o.value, o.disabled])).toEqual([
      ['none', false],
      ['vaapi', false],
      ['amf', false],
      ['rkmpp', false],
      ['vulkan', false],
    ]);
  });

  test('retains currentMode even if ffmpeg does not advertise it', () => {
    const options = buildHardwareAccelerationOptions({
      hardwareAccelerationTypes: [],
      videoEncoders: [],
      etvNextEnabled: false,
      currentMode: 'rkmpp',
    });

    expect(options.map((o) => [o.value, o.disabled])).toEqual([
      ['none', false],
      ['rkmpp', true],
    ]);
  });
});

const baseConfig: TranscodeConfig = {
  id: 'config-1',
  name: 'Test Config',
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
  isDefault: false,
  audioVolumePercent: 100,
  disableChannelOverlay: false,
  errorScreen: 'pic',
  errorScreenAudio: 'silent',
  vaapiDevice: '',
  vaapiDriver: 'system',
  amfDevice: null,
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

const defaultFfmpegInfo: GetApiFfmpegInfoResponse = {
  audioEncoders: [],
  videoEncoders: [{ name: 'h264_amf', ffmpegName: 'h264_amf' }],
  hardwareAccelerationTypes: ['cuda', 'amf', 'rkmpp', 'vulkan'],
};

function FormHarness({
  initialConfig,
  onAmfDeviceChange,
}: {
  initialConfig: TranscodeConfig;
  onAmfDeviceChange?: (value: number | null) => void;
}) {
  const formOpts = useBaseTranscodeConfigFormOptions(initialConfig);
  const form = useAppForm({ ...formOpts });

  return (
    <form.AppForm>
      <TranscodeConfigVideoSettingsForm initialConfig={initialConfig} />
      {onAmfDeviceChange && (
        <form.Subscribe
          selector={(s) => s.values.amfDevice}
          children={(val) => {
            onAmfDeviceChange(val ?? null);
            return null;
          }}
        />
      )}
    </form.AppForm>
  );
}

function renderForm({
  config = {},
  ersatzTvNextEnabled = false,
  channels = [],
  ffmpegInfo = defaultFfmpegInfo,
  onAmfDeviceChange,
}: {
  config?: Partial<TranscodeConfig>;
  ersatzTvNextEnabled?: boolean;
  channels?: Array<{ useEtvNext?: boolean }>;
  ffmpegInfo?: GetApiFfmpegInfoResponse;
  onAmfDeviceChange?: (value: number | null) => void;
} = {}) {
  const initialConfig: TranscodeConfig = { ...baseConfig, ...config };
  return renderWithProviders(
    <FormHarness
      initialConfig={initialConfig}
      onAmfDeviceChange={onAmfDeviceChange}
    />,
    {
      queryClient: seededQueryClient([
        [getApiFfmpegInfoQueryKey(), ffmpegInfo],
        [
          getApiSystemFeatureFlagsQueryKey(),
          { flags: { ersatzTvNextEnabled } },
        ],
        [getChannelsQueryKey(), channels],
      ]),
    },
  );
}

function getHardwareAccelCombobox() {
  const label = screen.getByText('Hardware Acceleration', {
    selector: 'label',
  });
  const formControl = label.closest<HTMLElement>('.MuiFormControl-root');
  if (!formControl) {
    throw new Error('Could not find Hardware Acceleration FormControl');
  }
  return within(formControl).getByRole('combobox');
}

describe('TranscodeConfigVideoSettingsForm', () => {
  test('renders AMF Device field only when hardwareAccelerationMode is amf and updates form value', async () => {
    let latestAmfDevice: number | null = null;
    const { user, unmount } = renderForm({
      config: { hardwareAccelerationMode: 'amf', amfDevice: 1 },
      ersatzTvNextEnabled: true,
      onAmfDeviceChange: (val) => {
        latestAmfDevice = val;
      },
    });

    const amfInput = screen.getByLabelText('AMF Device');
    expect(amfInput).toHaveValue(1);
    expect(latestAmfDevice).toBe(1);

    await user.clear(amfInput);
    expect(amfInput).toHaveValue(null);
    expect(latestAmfDevice).toBeNull();

    await user.type(amfInput, '2');
    expect(amfInput).toHaveValue(2);
    expect(latestAmfDevice).toBe(2);

    unmount();

    renderForm({
      config: { hardwareAccelerationMode: 'vulkan' },
      ersatzTvNextEnabled: true,
    });
    expect(screen.queryByLabelText('AMF Device')).not.toBeInTheDocument();
  });

  test('shows the enabled warning alert when ersatzTvNextEnabled flag is true', () => {
    renderForm({
      config: { hardwareAccelerationMode: 'rkmpp' },
      ersatzTvNextEnabled: true,
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      /only supported by the ErsatzTV next backend/i,
    );
    expect(alert).not.toHaveTextContent(/not currently enabled/i);
  });

  test('shows the not-enabled warning alert and disables etv-next options when etv-next is off', async () => {
    const { user } = renderForm({
      config: { hardwareAccelerationMode: 'vulkan' },
      ersatzTvNextEnabled: false,
      channels: [{ useEtvNext: false }],
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/not currently enabled/i);

    await user.click(getHardwareAccelCombobox());
    expect(
      screen.getByRole('option', { name: 'AMD AMF (ErsatzTV next only)' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('option', {
        name: 'Rockchip MPP (ErsatzTV next only)',
      }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('option', { name: 'Vulkan (ErsatzTV next only)' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('option', { name: 'Nvidia (CUDA)' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('enables etv-next options and enabled alert when a channel opts into useEtvNext', async () => {
    const { user } = renderForm({
      config: { hardwareAccelerationMode: 'amf' },
      ersatzTvNextEnabled: false,
      channels: [{ useEtvNext: true }],
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      /only supported by the ErsatzTV next backend/i,
    );
    expect(alert).not.toHaveTextContent(/not currently enabled/i);

    await user.click(getHardwareAccelCombobox());
    expect(
      screen.getByRole('option', { name: 'AMD AMF (ErsatzTV next only)' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('option', {
        name: 'Rockchip MPP (ErsatzTV next only)',
      }),
    ).not.toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('option', { name: 'Vulkan (ErsatzTV next only)' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('does not show the etv-next warning alert for non-etv-next hardware modes', () => {
    renderForm({
      config: { hardwareAccelerationMode: 'cuda' },
      ersatzTvNextEnabled: false,
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
