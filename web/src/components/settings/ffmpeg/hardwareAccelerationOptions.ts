import type { I18n, MessageDescriptor } from '@lingui/core';
import { i18n as defaultI18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import {
  isEtvNextOnlyHardwareAccel,
  type SupportedHardwareAccels,
} from '@tunarr/types/schemas';
import type { DropdownOption } from '../../../helpers/DropdownOption.ts';

export type HardwareAccelerationOption = {
  value: SupportedHardwareAccels;
  description: MessageDescriptor;
};

export const VideoHardwareAccelerationOptions: readonly HardwareAccelerationOption[] =
  [
    {
      description: msg`Software (no GPU)`,
      value: 'none',
    },
    {
      description: msg`Nvidia (CUDA)`,
      value: 'cuda',
    },
    {
      description: msg`Video Acceleration API (VA-API)`,
      value: 'vaapi',
    },
    {
      description: msg`Intel QuickSync`,
      value: 'qsv',
    },
    {
      description: msg`VideoToolbox`,
      value: 'videotoolbox',
    },
    {
      description: msg`AMD AMF (ErsatzTV next only)`,
      value: 'amf',
    },
    {
      description: msg`Rockchip MPP (ErsatzTV next only)`,
      value: 'rkmpp',
    },
    {
      description: msg`Vulkan (ErsatzTV next only)`,
      value: 'vulkan',
    },
  ] as const;

export function isHardwareAccelSupportedByFfmpeg(
  accel: SupportedHardwareAccels,
  hardwareAccelerationTypes: readonly string[],
  videoEncoders: readonly { ffmpegName: string }[],
): boolean {
  switch (accel) {
    case 'none':
      return true;
    case 'amf':
      return (
        hardwareAccelerationTypes.includes('amf') ||
        videoEncoders.some((e) => e.ffmpegName.endsWith('_amf'))
      );
    case 'rkmpp':
      return (
        hardwareAccelerationTypes.includes('rkmpp') ||
        videoEncoders.some((e) => e.ffmpegName.endsWith('_rkmpp'))
      );
    case 'vulkan':
      return (
        hardwareAccelerationTypes.includes('vulkan') ||
        videoEncoders.some((e) => e.ffmpegName.endsWith('_vulkan'))
      );
    case 'cuda':
    case 'vaapi':
    case 'qsv':
    case 'videotoolbox':
      return hardwareAccelerationTypes.includes(accel);
  }
}

export function buildHardwareAccelerationOptions({
  hardwareAccelerationTypes,
  videoEncoders,
  etvNextEnabled,
  currentMode,
  i18n = defaultI18n,
}: {
  hardwareAccelerationTypes: readonly string[];
  videoEncoders: readonly { ffmpegName: string }[];
  etvNextEnabled: boolean;
  currentMode?: SupportedHardwareAccels;
  i18n?: I18n;
}): DropdownOption<SupportedHardwareAccels>[] {
  return VideoHardwareAccelerationOptions.filter(
    ({ value }) =>
      value === currentMode ||
      isHardwareAccelSupportedByFfmpeg(
        value,
        hardwareAccelerationTypes,
        videoEncoders,
      ),
  ).map((option) => ({
    value: option.value,
    description: i18n.t(option.description),
    disabled: isEtvNextOnlyHardwareAccel(option.value) && !etvNextEnabled,
  }));
}
