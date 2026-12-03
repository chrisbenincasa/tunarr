import { describe, expect, test } from 'vitest';
import {
  DEFAULT_YT_DLP_FORMAT,
  allowedDurationBehaviorsForProvider,
  coerceDurationBehaviorForProvider,
  defaultQualityPreferenceForProvider,
  durationMsToSeconds,
  secondsToDurationMs,
} from './remoteSourceFormHelpers.ts';

describe('remoteSourceFormHelpers', () => {
  test('allowedDurationBehaviorsForProvider matches Plan 2.1 matrix', () => {
    expect(allowedDurationBehaviorsForProvider('raw')).toEqual([
      'finite',
      'live',
    ]);
    expect(allowedDurationBehaviorsForProvider('yt-dlp')).toEqual(['finite']);
    expect(allowedDurationBehaviorsForProvider('streamlink')).toEqual(['live']);
  });

  test('coerceDurationBehaviorForProvider switches disallowed behaviors', () => {
    expect(coerceDurationBehaviorForProvider('yt-dlp', 'live')).toBe('finite');
    expect(coerceDurationBehaviorForProvider('streamlink', 'finite')).toBe(
      'live',
    );
    expect(coerceDurationBehaviorForProvider('raw', 'live')).toBe('live');
    expect(coerceDurationBehaviorForProvider('raw', 'finite')).toBe('finite');
  });

  test('defaultQualityPreferenceForProvider returns sensible defaults', () => {
    expect(defaultQualityPreferenceForProvider('streamlink')).toBe('best');
    expect(defaultQualityPreferenceForProvider('yt-dlp')).toBe(
      DEFAULT_YT_DLP_FORMAT,
    );
    expect(defaultQualityPreferenceForProvider('raw')).toBe('');
  });

  test('duration conversion helpers round cleanly and guard non-positive values', () => {
    expect(secondsToDurationMs(90)).toBe(90_000);
    expect(secondsToDurationMs(0)).toBe(0);
    expect(secondsToDurationMs(-5)).toBe(0);
    expect(durationMsToSeconds(90_000)).toBe(90);
    expect(durationMsToSeconds(0)).toBe(0);
  });
});
