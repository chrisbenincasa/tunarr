import type { FormSectionDef } from '@/components/ui/patterns/Form';

export type TranscodeConfigFormTab = 'general' | 'video' | 'audio' | 'errors';

export const transcodeConfigFormSections: readonly FormSectionDef<TranscodeConfigFormTab>[] =
  [
    {
      id: 'general',
      fields: ['name', 'threadCount', 'disableChannelOverlay'],
    },
    {
      id: 'video',
      fields: [
        'videoFormat',
        'hardwareAccelerationMode',
        'amfDevice',
        'vaapiDevice',
        'vaapiDriver',
        'videoBitDepth',
        'videoPreset',
        'videoProfile',
        'resolution',
        'videoBitRate',
        'videoBufferSize',
        'deinterlaceVideo',
        'normalizeFrameRate',
        'disableHardwareDecoder',
        'disableHardwareEncoding',
        'disableHardwareFilters',
      ],
    },
    {
      id: 'audio',
      fields: [
        'audioFormat',
        'audioBitRate',
        'audioBufferSize',
        'audioSampleRate',
        'audioChannels',
        'audioVolumePercent',
        'fillerAudioVolumePercent',
        'audioLoudnormConfig',
        'fillerAudioLoudnormConfig',
      ],
    },
    {
      id: 'errors',
      fields: ['errorScreen', 'errorScreenAudio'],
    },
  ];
