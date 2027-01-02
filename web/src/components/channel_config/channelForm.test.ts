import type { Channel } from '@tunarr/types';
import { describe, expect, test } from 'vitest';
import {
  addFillerListItem,
  adjustFillerListWeights,
  firstTabWithError,
  removeFillerListItem,
  resolveChannelTab,
  toChannelFormValues,
  toChannelSavePayload,
  toChannelUpdatePayload,
  updateAutoChannelName,
  validateChannelForm,
} from './channelForm.ts';

const baseChannel: Channel = {
  id: '00000000-0000-4000-8000-000000000001',
  number: 4,
  name: 'Channel 4',
  duration: 0,
  startTime: 1_700_000_000_000,
  icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
  groupTitle: 'tunarr',
  stealth: false,
  disableFillerOverlay: false,
  guideMinimumDuration: 30_000,
  fillerRepeatCooldown: 60_000,
  offline: { mode: 'pic' },
  streamMode: 'hls',
  transcodeConfigId: '00000000-0000-4000-8000-000000000002',
  useEtvNext: false,
  onDemand: { enabled: false },
  programCount: 0,
  streamSelectionProfileId: null,
  fallbackProgramId: null,
};

describe('channelForm conversions', () => {
  test('converts milliseconds to seconds for display and back for save', () => {
    const values = toChannelFormValues(baseChannel);
    expect(values.guideMinimumDuration).toBe(30);
    expect(values.fillerRepeatCooldown).toBe(60);

    const payload = toChannelSavePayload(values, false);
    expect(payload.guideMinimumDuration).toBe(30_000);
    expect(payload.fillerRepeatCooldown).toBe(60_000);
    expect(payload.fallbackProgramId).toBeUndefined();
  });

  test('omits startTime from update payload when unchanged', () => {
    const values = toChannelFormValues(baseChannel);
    const unchanged = toChannelUpdatePayload(
      values,
      false,
      baseChannel.startTime,
    );
    expect('startTime' in unchanged).toBe(false);

    const changed = toChannelUpdatePayload(
      { ...values, startTime: baseChannel.startTime + 60_000 },
      false,
      baseChannel.startTime,
    );
    expect(changed.startTime).toBe(baseChannel.startTime + 60_000);
  });

  test('resolves both new and legacy tab names', () => {
    expect(resolveChannelTab('properties')).toBe('general');
    expect(resolveChannelTab('flex')).toBe('filler');
    expect(resolveChannelTab('epg')).toBe('guide');
    expect(resolveChannelTab('ffmpeg')).toBe('streaming');
    expect(resolveChannelTab('streaming')).toBe('streaming');
    expect(resolveChannelTab(undefined)).toBe('general');
  });

  test('updates default Channel N names when the number changes', () => {
    expect(updateAutoChannelName('Channel 4', 12)).toBe('Channel 12');
    expect(updateAutoChannelName('Movie Night', 12)).toBe('Movie Night');
    expect(updateAutoChannelName('Channel 4', NaN)).toBe('Channel 4');
  });
});

describe('filler list weight helpers', () => {
  test('adds first list at 100% and splits subsequent lists', () => {
    const one = addFillerListItem([], 'a');
    expect(one).toEqual([{ id: 'a', cooldownSeconds: 30, weight: 100 }]);

    const two = addFillerListItem(one, 'b');
    expect(two.map((l) => l.id)).toEqual(['b', 'a']);
    expect(two.reduce((sum, l) => sum + l.weight, 0)).toBe(100);
  });

  test('redistributes removed weight across remaining lists', () => {
    const lists = [
      { id: 'a', cooldownSeconds: 30, weight: 50 },
      { id: 'b', cooldownSeconds: 30, weight: 25 },
      { id: 'c', cooldownSeconds: 30, weight: 25 },
    ];
    const next = removeFillerListItem(lists, 0);
    expect(next).toEqual([
      { id: 'b', cooldownSeconds: 30, weight: 50 },
      { id: 'c', cooldownSeconds: 30, weight: 50 },
    ]);
  });

  test('adjusts other weights proportionally when one changes', () => {
    const lists = [
      { id: 'a', cooldownSeconds: 30, weight: 50 },
      { id: 'b', cooldownSeconds: 30, weight: 25 },
      { id: 'c', cooldownSeconds: 30, weight: 25 },
    ];
    const next = adjustFillerListWeights(lists, 0, 80);
    expect(next.map((l) => l.weight)).toEqual([80, 10, 10]);
  });

  test('normalizes skewed and over-100 weights across add, remove, and adjust', () => {
    const skewed = [
      { id: 'a', cooldownSeconds: 15, weight: 90 },
      { id: 'b', cooldownSeconds: 45, weight: 10 },
    ];
    expect(addFillerListItem(skewed, 'c')).toEqual([
      { id: 'c', cooldownSeconds: 30, weight: 33.33 },
      { id: 'a', cooldownSeconds: 15, weight: 60 },
      { id: 'b', cooldownSeconds: 45, weight: 6.67 },
    ]);

    const over100 = [
      { id: 'a', cooldownSeconds: 30, weight: 65 },
      { id: 'b', cooldownSeconds: 45, weight: 90 },
    ];
    expect(adjustFillerListWeights(over100, 0, 70)).toEqual([
      { id: 'a', cooldownSeconds: 30, weight: 70 },
      { id: 'b', cooldownSeconds: 45, weight: 30 },
    ]);
  });
});

describe('validateChannelForm', () => {
  test('accepts a valid channel', () => {
    const values = toChannelFormValues(baseChannel);
    expect(
      validateChannelForm(values, {
        existingNumbers: [4, 7],
        initialNumber: 4,
      }),
    ).toEqual({});
  });

  test('flags duplicate number, empty name, and missing clip in clip mode', () => {
    const base = toChannelFormValues(baseChannel);
    const values = {
      ...base,
      number: 7,
      name: '  ',
      offline: { ...base.offline, mode: 'clip' as const },
      fallbackProgramId: null,
    };
    const errors = validateChannelForm(values, {
      existingNumbers: [4, 7],
      initialNumber: 4,
    });
    expect(errors['number']).toBe('This channel number has already been used');
    expect(errors['name']).toBe('Channel name is required');
    expect(errors['fallbackProgramId']).toBe(
      'Choose a clip to play during flex time.',
    );
    expect(firstTabWithError(errors)).toBe('general');
  });

  test('validates watermark fields only when watermark is active', () => {
    const base = toChannelFormValues(baseChannel);
    const invalidInactive = {
      ...base,
      watermark: { ...base.watermark, enabled: false, duration: NaN },
    };
    expect(
      validateChannelForm(invalidInactive, { existingNumbers: [] }),
    ).toEqual({});

    const invalidActive = {
      ...base,
      watermark: {
        ...base.watermark,
        enabled: true,
        duration: NaN,
        width: 120,
      },
    };
    const errors = validateChannelForm(invalidActive, { existingNumbers: [] });
    expect(errors['watermark.duration']).toBe(
      'Enter a number of minutes, 0 or more.',
    );
    expect(errors['watermark.width']).toBe(
      'Enter a percentage between 0 and 100.',
    );
    expect(firstTabWithError(errors)).toBe('streaming');
  });
});
