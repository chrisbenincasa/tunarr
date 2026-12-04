import type {
  RemoteDurationBehavior,
  RemoteStreamProvider,
} from '@tunarr/types';

export const STREAMLINK_QUALITY_OPTIONS = [
  'best',
  '1080p',
  '720p',
  '480p',
  'worst',
] as const;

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
