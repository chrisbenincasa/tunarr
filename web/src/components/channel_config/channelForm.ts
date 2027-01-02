import type { FormSectionDef } from '@/components/ui/patterns/Form';
import {
  toChannelUpdateRequest,
  toSaveableChannel,
} from '@/helpers/channelUpdateRequest.ts';
import { DefaultChannel } from '@/helpers/constants.ts';
import { isNonEmptyString } from '@/helpers/util.ts';
import { useAppForm } from '@/hooks/form.ts';
import { t } from '@lingui/core/macro';
import type {
  Channel,
  ChannelStreamMode,
  FillerCollection,
  SaveableChannel,
  UpdateChannelRequest,
} from '@tunarr/types';
import { isEmpty, map, range, round, sumBy } from 'lodash-es';
import type { DeepRequired } from 'ts-essentials';

export type ChannelFormTab = 'general' | 'filler' | 'guide' | 'streaming';

export const channelFormSections: readonly FormSectionDef<ChannelFormTab>[] = [
  {
    id: 'general',
    fields: ['number', 'name', 'groupTitle', 'startTime', 'icon', 'onDemand'],
  },
  {
    id: 'filler',
    fields: [
      'fillerCollections',
      'fillerRepeatCooldown',
      'disableFillerOverlay',
      'offline',
      'fallbackProgramId',
    ],
  },
  {
    id: 'guide',
    fields: ['stealth', 'guideFlexTitle', 'guideMinimumDuration'],
  },
  {
    id: 'streaming',
    fields: [
      'streamMode',
      'transcodeConfigId',
      'useEtvNext',
      'streamSelectionProfileId',
      'watermark',
    ],
  },
];

// Accepts both the current tab IDs and the legacy `?tab=` query values so old
// deep links keep opening the right section.
export function resolveChannelTab(tab?: string): ChannelFormTab {
  switch (tab) {
    case 'filler':
    case 'flex':
      return 'filler';
    case 'guide':
    case 'epg':
      return 'guide';
    case 'streaming':
    case 'ffmpeg':
      return 'streaming';
    case 'general':
    case 'properties':
    default:
      return 'general';
  }
}

/**
 * Stream modes the ErsatzTV next worker can serve. Mirrors
 * `EtvNextRoutableModes` in `server/src/stream/etv/EtvNextRouting.ts`.
 */
export const EtvNextRoutableModes: readonly ChannelStreamMode[] = [
  'hls',
  'hls_direct_v2',
  'mpegts',
];

export type ChannelFormValues = DeepRequired<SaveableChannel>;
export type ChannelFormFillerCollection = DeepRequired<FillerCollection>;

export function toChannelFormValues(channel: Channel): ChannelFormValues {
  return {
    id: channel.id,
    number: channel.number,
    name: channel.name,
    groupTitle: channel.groupTitle,
    duration: channel.duration,
    startTime: channel.startTime,
    stealth: channel.stealth,
    disableFillerOverlay: channel.disableFillerOverlay,
    streamMode: channel.streamMode ?? 'hls',
    transcodeConfigId: channel.transcodeConfigId,
    fillerCollections: (channel.fillerCollections ?? []).map((fc) => ({
      ...fc,
      sourceType: fc.sourceType ?? 'collection',
    })),
    fillerRepeatCooldown:
      (channel.fillerRepeatCooldown ??
        DefaultChannel.fillerRepeatCooldown ??
        30_000) / 1000,
    guideFlexTitle: channel.guideFlexTitle ?? '',
    guideMinimumDuration: channel.guideMinimumDuration / 1000,
    offline: {
      ...channel.offline,
      picture: channel.offline.picture ?? DefaultChannel.offline.picture ?? '',
      soundtrack:
        channel.offline.soundtrack ?? DefaultChannel.offline.soundtrack ?? '',
    },
    watermark: {
      ...(channel.watermark ?? {}),
      enabled: channel.watermark?.enabled ?? false,
      url: channel.watermark?.url ?? '',
      width: channel.watermark?.width ?? 10,
      horizontalMargin: channel.watermark?.horizontalMargin ?? 1,
      verticalMargin: channel.watermark?.verticalMargin ?? 1,
      fixedSize: channel.watermark?.fixedSize ?? false,
      animated: channel.watermark?.animated ?? false,
      duration: channel.watermark?.duration ?? 0,
      position: channel.watermark?.position ?? 'bottom-right',
      opacity: channel.watermark?.opacity ?? 100,
      fadeConfig: channel.watermark?.fadeConfig?.map((conf) => ({
        ...conf,
        leadingEdge: conf.leadingEdge ?? false,
        programType: conf.programType ?? 'episode',
      })) ?? [
        {
          periodMins: 0,
          leadingEdge: true,
          programType: 'episode',
        },
      ],
    },
    icon: {
      ...channel.icon,
      useDefaultIconFallback: channel.icon?.useDefaultIconFallback ?? true,
    },
    onDemand: {
      enabled: channel.onDemand.enabled,
    },
    useEtvNext: channel.useEtvNext,
    streamSelectionProfileId: channel.streamSelectionProfileId ?? null,
    fallbackProgramId: channel.fallbackProgramId ?? null,
  };
}

export function toChannelSavePayload(
  values: ChannelFormValues,
  fallbackProgramIdDirty: boolean,
): SaveableChannel {
  return toSaveableChannel(values, fallbackProgramIdDirty);
}

export function toChannelUpdatePayload(
  values: ChannelFormValues,
  fallbackProgramIdDirty: boolean,
  loadedStartTime: number | undefined,
): UpdateChannelRequest {
  return toChannelUpdateRequest(
    toSaveableChannel(values, fallbackProgramIdDirty),
    loadedStartTime,
  );
}

const channelNumberNameRegex = /\bChannel\s\d+\b/;

// Updates default names like "Channel 4" when the channel number changes.
export function updateAutoChannelName(name: string, newNumber: number): string {
  if (!Number.isFinite(newNumber) || newNumber <= 0) {
    return name;
  }
  if (!channelNumberNameRegex.test(name)) {
    return name;
  }
  return name.replace(channelNumberNameRegex, `Channel ${newNumber}`);
}

export function addFillerListItem(
  existing: readonly ChannelFormFillerCollection[],
  id: string,
): ChannelFormFillerCollection[] {
  const count = existing.length;
  const newWeight = round(100 / (count + 1), 2);
  const distributeWeight = count > 0 ? round(newWeight / count, 2) : 0;
  return [
    {
      id,
      sourceType: 'collection',
      cooldownSeconds: 30,
      weight: newWeight,
    },
    ...map(existing, (list) => ({
      ...list,
      weight: Math.max(0, round(list.weight - distributeWeight, 2)),
    })),
  ];
}

export function removeFillerListItem(
  existing: readonly ChannelFormFillerCollection[],
  idx: number,
): ChannelFormFillerCollection[] {
  const removed = existing[idx];
  const rest = existing.filter((_, i) => i !== idx);
  if (!removed || rest.length === 0) {
    return rest;
  }
  const distributeWeight = round(sumBy([removed], 'weight') / rest.length, 2);
  return map(rest, (list) => ({
    ...list,
    weight: round(list.weight + distributeWeight, 2),
  }));
}

export function adjustFillerListWeights(
  existing: readonly ChannelFormFillerCollection[],
  idx: number,
  rawWeight: number,
): ChannelFormFillerCollection[] {
  if (!Number.isFinite(rawWeight) || existing.length <= 1) {
    return [...existing];
  }
  const newWeight = Math.min(100, Math.max(0, round(rawWeight, 2)));
  const oldWeight = existing[idx]?.weight ?? 0;
  if (newWeight === oldWeight) {
    return [...existing];
  }
  const newRemainingWeight = 100 - newWeight;
  const oldRemainingWeight = 100 - oldWeight;

  return map(range(existing.length), (i) => {
    const item = existing[i];
    if (i === idx) {
      return { ...item, weight: newWeight };
    }
    if (item.weight === 0 || oldRemainingWeight === 0) {
      return {
        ...item,
        weight: round(newRemainingWeight / (existing.length - 1), 2),
      };
    }
    const prevPortion = round(item.weight / oldRemainingWeight, 4);
    return {
      ...item,
      weight: round(newRemainingWeight * prevPortion, 2),
    };
  });
}

export function isWatermarkPercent(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

export function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export type ChannelValidationContext = {
  existingNumbers: readonly number[];
  initialNumber?: number;
};

export type ChannelFieldErrors = Partial<Record<string, string>>;

export function validateChannelForm(
  values: ChannelFormValues,
  ctx: ChannelValidationContext,
): ChannelFieldErrors {
  const errors: ChannelFieldErrors = {};

  if (!Number.isFinite(values.number)) {
    errors['number'] = t`Not a valid number`;
  } else if (values.number <= 0) {
    errors['number'] = t`Cannot use a channel number <= 0`;
  } else if (
    values.number !== ctx.initialNumber &&
    ctx.existingNumbers.includes(values.number)
  ) {
    errors['number'] = t`This channel number has already been used`;
  }

  if (!isNonEmptyString(values.name.trim())) {
    errors['name'] = t`Channel name is required`;
  }

  if (!isNonEmptyString(values.groupTitle.trim())) {
    errors['groupTitle'] = t`Channel group is required`;
  }

  if (
    !Number.isFinite(values.fillerRepeatCooldown) ||
    values.fillerRepeatCooldown < 0
  ) {
    errors['fillerRepeatCooldown'] = t`Filler cooldown must be a number`;
  }

  values.fillerCollections.forEach((fc, index) => {
    if (
      !Number.isFinite(fc.cooldownSeconds) ||
      fc.cooldownSeconds < 0 ||
      fc.cooldownSeconds > 525600
    ) {
      errors[`fillerCollections[${index}].cooldownSeconds`] =
        t`Enter a number between 0 and 525600.`;
    }
  });

  if (
    values.offline.mode === 'clip' &&
    !isNonEmptyString(values.fallbackProgramId)
  ) {
    errors['fallbackProgramId'] = t`Choose a clip to play during flex time.`;
  }

  if (
    !Number.isFinite(values.guideMinimumDuration) ||
    values.guideMinimumDuration < 0
  ) {
    errors['guideMinimumDuration'] = t`Enter a number of seconds, 0 or more.`;
  }

  const watermarkActive =
    values.watermark.enabled &&
    values.streamMode !== 'hls_direct' &&
    values.streamMode !== 'hls_direct_v2';

  if (watermarkActive) {
    if (!isWatermarkPercent(values.watermark.width)) {
      errors['watermark.width'] = t`Enter a percentage between 0 and 100.`;
    }
    if (!isWatermarkPercent(values.watermark.horizontalMargin)) {
      errors['watermark.horizontalMargin'] =
        t`Enter a percentage between 0 and 100.`;
    }
    if (!isWatermarkPercent(values.watermark.verticalMargin)) {
      errors['watermark.verticalMargin'] =
        t`Enter a percentage between 0 and 100.`;
    }
    const fadePeriod = values.watermark.fadeConfig[0]?.periodMins ?? 0;
    if (!isNonNegativeFinite(fadePeriod)) {
      errors['watermark.fadeConfig[0].periodMins'] =
        t`Enter a number of minutes, 0 or more.`;
    }
    if (!isNonNegativeFinite(values.watermark.duration)) {
      errors['watermark.duration'] = t`Enter a number of minutes, 0 or more.`;
    }
  }

  return errors;
}

export function firstTabWithError(
  errors: ChannelFieldErrors,
): ChannelFormTab | undefined {
  const errorPaths = Object.keys(errors);
  return channelFormSections.find((section) =>
    errorPaths.some((path) =>
      section.fields.some(
        (prefix) =>
          path === prefix ||
          path.startsWith(`${prefix}.`) ||
          path.startsWith(`${prefix}[`),
      ),
    ),
  )?.id;
}

export const useChannelForm = (
  defaultValues: ChannelFormValues,
  validationContext: ChannelValidationContext,
  onSubmit: (values: ChannelFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    validators: {
      onChange: ({ value }) => {
        const fields = validateChannelForm(value, validationContext);
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => onSubmit(value),
  });

export type ChannelFormApi = ReturnType<typeof useChannelForm>;
