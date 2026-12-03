import { describe, expect, test } from 'vitest';
import {
  buildHardwareAccelerationOptions,
  isHardwareAccelSupportedByFfmpeg,
} from './hardwareAccelerationOptions.ts';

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
