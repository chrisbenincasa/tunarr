import { describe, expect, test } from 'vitest';
import {
  DEFAULT_YT_DLP_FORMAT,
  allowedDurationBehaviorsForProvider,
  buildCreateRemoteProgramPayload,
  buildUpdateRemoteProgramPayload,
  coerceDurationBehaviorForProvider,
  defaultQualityPreferenceForProvider,
  durationMsToSeconds,
  resolveSubmittedDurationMs,
  secondsToDurationMs,
  streamlinkQualityOptionsForValue,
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

  test('resolveSubmittedDurationMs preserves exact sub-second duration when seconds input is unchanged', () => {
    // 90_420 ms rounds to 90 s; saving without changing the field keeps 90_420 ms
    expect(resolveSubmittedDurationMs(90, 90_420)).toBe(90_420);
    // Changing the seconds input recomputes from seconds
    expect(resolveSubmittedDurationMs(95, 90_420)).toBe(95_000);
    // Without an exact duration, computes from seconds
    expect(resolveSubmittedDurationMs(90, null)).toBe(90_000);
  });

  test('streamlinkQualityOptionsForValue includes 1080p60, 720p60, and preserves custom values', () => {
    const standard = streamlinkQualityOptionsForValue('best');
    expect(standard).toContain('1080p60');
    expect(standard).toContain('720p60');

    const withCustom = streamlinkQualityOptionsForValue('audio_only');
    expect(withCustom).toContain('audio_only');
    expect(withCustom).toHaveLength(standard.length + 1);
  });

  test('buildUpdateRemoteProgramPayload sends null for cleared optional fields', () => {
    const payload = buildUpdateRemoteProgramPayload({
      title: '  My Stream  ',
      description: '   ',
      thumbnailUrl: '',
      streamUrl: ' https://example.com/stream.m3u8 ',
      provider: 'streamlink',
      durationBehavior: 'live',
      durationMs: 1_800_000,
      qualityPreference: '  ',
    });

    expect(payload).toEqual({
      title: 'My Stream',
      description: null,
      thumbnailUrl: null,
      streamUrl: 'https://example.com/stream.m3u8',
      provider: 'streamlink',
      durationBehavior: 'live',
      durationMs: 1_800_000,
      qualityPreference: null,
    });
  });

  test('buildCreateRemoteProgramPayload omits empty optional fields as undefined', () => {
    const payload = buildCreateRemoteProgramPayload({
      title: '  My Stream  ',
      description: '   ',
      thumbnailUrl: '',
      streamUrl: ' https://example.com/stream.m3u8 ',
      provider: 'raw',
      durationBehavior: 'finite',
      durationMs: 90_000,
      qualityPreference: '',
    });

    expect(payload).toEqual({
      title: 'My Stream',
      description: undefined,
      thumbnailUrl: undefined,
      streamUrl: 'https://example.com/stream.m3u8',
      provider: 'raw',
      durationBehavior: 'finite',
      durationMs: 90_000,
      qualityPreference: undefined,
    });
  });
});
