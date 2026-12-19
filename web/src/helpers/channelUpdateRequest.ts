import type { SaveableChannel, UpdateChannelRequest } from '@tunarr/types';
import { isEmpty, isNil, map, reject } from 'lodash-es';
import { isNonEmptyString } from './util.ts';

/**
 * Converts form values into the channel payload sent to create/update endpoints.
 * Leaves fallbackProgramId omitted unless the field was edited, so saving an
 * existing channel without touching the clip cannot clear it by accident.
 */
export function toSaveableChannel(
  data: SaveableChannel,
  fallbackProgramIdDirty: boolean,
): SaveableChannel {
  const fadeConfigs = reject(
    data.watermark?.fadeConfig,
    (conf) => conf.periodMins <= 0,
  );

  const preferences =
    !data.subtitlePreferences || data.subtitlePreferences.length === 0
      ? undefined
      : map(data.subtitlePreferences, (pref, idx) => ({
          ...pref,
          priority: idx,
        }));

  return {
    ...data,
    // Transform this to milliseconds before we send it over
    guideMinimumDuration: data.guideMinimumDuration * 1000,
    fillerRepeatCooldown: !isNil(data.fillerRepeatCooldown)
      ? data.fillerRepeatCooldown * 1000
      : undefined,
    guideFlexTitle: isNonEmptyString(data.guideFlexTitle)
      ? data.guideFlexTitle
      : undefined,
    fillerCollections: data.fillerCollections,
    watermark: data.watermark
      ? {
          ...data.watermark,
          enabled: !!data.watermark.enabled,
          fadeConfig: isEmpty(fadeConfigs) ? undefined : fadeConfigs,
        }
      : undefined,
    subtitlePreferences: preferences,
    fallbackProgramId: fallbackProgramIdDirty
      ? data.fallbackProgramId
      : undefined,
  };
}

/**
 * Sends startTime only when the user changed it. The server may rebase
 * startTime while the form is open, and resending the loaded value would
 * revert that rebase.
 */
export function toChannelUpdateRequest(
  channel: SaveableChannel,
  loadedStartTime: number | undefined,
): UpdateChannelRequest {
  if (channel.startTime !== loadedStartTime) {
    return channel;
  }

  const { startTime: _, ...rest } = channel;
  return rest;
}
