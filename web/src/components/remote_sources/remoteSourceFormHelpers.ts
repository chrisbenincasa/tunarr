import type {
  CreateRemoteProgramRequest,
  RemoteDurationBehavior,
  RemoteStreamProvider,
  UpdateRemoteProgramRequest,
} from '@tunarr/types';

export const STREAMLINK_QUALITY_OPTIONS = [
  'best',
  '1080p60',
  '1080p',
  '720p60',
  '720p',
  '480p',
  'worst',
] as const;

export function streamlinkQualityOptionsForValue(
  current: string,
): readonly string[] {
  const trimmed = current.trim();
  if (
    trimmed.length > 0 &&
    !(STREAMLINK_QUALITY_OPTIONS as readonly string[]).includes(trimmed)
  ) {
    return [...STREAMLINK_QUALITY_OPTIONS, trimmed];
  }
  return STREAMLINK_QUALITY_OPTIONS;
}

export const DEFAULT_YT_DLP_FORMAT = 'bv*[height<=1080]+ba/b';
export const DEFAULT_LIVE_DURATION_MINS = 30;

export function allowedDurationBehaviorsForProvider(
  provider: RemoteStreamProvider,
): readonly RemoteDurationBehavior[] {
  switch (provider) {
    case 'raw':
      return ['finite', 'live'];
    case 'yt-dlp':
      return ['finite'];
    case 'streamlink':
      return ['live'];
  }
}

export function coerceDurationBehaviorForProvider(
  provider: RemoteStreamProvider,
  current: RemoteDurationBehavior,
): RemoteDurationBehavior {
  const allowed = allowedDurationBehaviorsForProvider(provider);
  return allowed.includes(current) ? current : allowed[0];
}

export function defaultQualityPreferenceForProvider(
  provider: RemoteStreamProvider,
): string {
  switch (provider) {
    case 'streamlink':
      return 'best';
    case 'yt-dlp':
      return DEFAULT_YT_DLP_FORMAT;
    case 'raw':
      return '';
  }
}

export function secondsToDurationMs(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.floor(seconds * 1000);
}

export function durationMsToSeconds(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }
  return Math.round(durationMs / 1000);
}

export function resolveSubmittedDurationMs(
  durationSeconds: number,
  exactDurationMs: number | null,
): number {
  if (
    exactDurationMs !== null &&
    durationSeconds === durationMsToSeconds(exactDurationMs)
  ) {
    return exactDurationMs;
  }
  return secondsToDurationMs(durationSeconds);
}

export type RemoteSourceFormFields = {
  title: string;
  description: string;
  thumbnailUrl: string;
  streamUrl: string;
  provider: RemoteStreamProvider;
  durationBehavior: RemoteDurationBehavior;
  durationMs: number;
  qualityPreference: string;
};

export function buildCreateRemoteProgramPayload(
  fields: RemoteSourceFormFields,
): CreateRemoteProgramRequest {
  return {
    title: fields.title.trim(),
    description: fields.description.trim() || undefined,
    thumbnailUrl: fields.thumbnailUrl.trim() || undefined,
    streamUrl: fields.streamUrl.trim(),
    provider: fields.provider,
    durationBehavior: fields.durationBehavior,
    durationMs: fields.durationMs,
    qualityPreference: fields.qualityPreference.trim() || undefined,
  };
}

export function buildUpdateRemoteProgramPayload(
  fields: RemoteSourceFormFields,
): UpdateRemoteProgramRequest {
  return {
    title: fields.title.trim(),
    description: fields.description.trim() || null,
    thumbnailUrl: fields.thumbnailUrl.trim() || null,
    streamUrl: fields.streamUrl.trim(),
    provider: fields.provider,
    durationBehavior: fields.durationBehavior,
    durationMs: fields.durationMs,
    qualityPreference: fields.qualityPreference.trim() || null,
  };
}
