import {
  isEtvNextOnlyHardwareAccel,
  type SupportedHardwareAccels,
} from '@tunarr/types/schemas';
import type { DropdownOption } from '../../../helpers/DropdownOption.ts';

export const VideoHardwareAccelerationOptions: DropdownOption<SupportedHardwareAccels>[] =
  [
    {
      description: 'Software (no GPU)',
      value: 'none',
    },
    {
      description: 'Nvidia (CUDA)',
      value: 'cuda',
    },
    {
      description: 'Video Acceleration API (VA-API)',
      value: 'vaapi',
    },
    {
      description: 'Intel QuickSync',
      value: 'qsv',
    },
    {
      description: 'VideoToolbox',
      value: 'videotoolbox',
    },
    {
      description: 'AMD AMF (ErsatzTV next only)',
      value: 'amf',
    },
    {
      description: 'Rockchip MPP (ErsatzTV next only)',
      value: 'rkmpp',
    },
    {
      description: 'Vulkan (ErsatzTV next only)',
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
}: {
  hardwareAccelerationTypes: readonly string[];
  videoEncoders: readonly { ffmpegName: string }[];
  etvNextEnabled: boolean;
  currentMode?: SupportedHardwareAccels;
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
    ...option,
    disabled: isEtvNextOnlyHardwareAccel(option.value) && !etvNextEnabled,
  }));
}
