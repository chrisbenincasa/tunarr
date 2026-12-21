import { describe, expect, test } from 'vitest';
import {
  type ScanScheduleFormValues,
  intervalSlotHours,
  previewNextScanTime,
  scanScheduleToFormValues,
  validateScannerSettings,
} from './scannerSettingsForm.ts';

const at = (iso: string) => new Date(iso).getTime();

const interval = (
  hours: 1 | 2 | 3 | 4 | 6 | 8 | 12,
  startHour: number,
  minute: number,
): ScanScheduleFormValues =>
  scanScheduleToFormValues({ type: 'interval', hours, startHour, minute });

const days = (
  daysOfWeek: number[],
  hour: number,
  minute: number,
): ScanScheduleFormValues =>
  scanScheduleToFormValues({ type: 'days', daysOfWeek, hour, minute });

describe('previewNextScanTime', () => {
  // 12/17/2026 is a Thursday.
  const thursday10Utc = at('2026-12-17T10:00:00Z');

  test('returns the next interval slot in a UTC server', () => {
    expect(previewNextScanTime(interval(6, 3, 30), thursday10Utc, 'UTC')).toBe(
      at('2026-12-17T15:30:00Z'),
    );
  });

  test('places interval slots on the server clock, not the browser clock', () => {
    // 10:00 UTC is 05:00 in New York, so the next 3:30/9:30/15:30/21:30 slot
    // there is 9:30 AM EST.
    expect(
      previewNextScanTime(
        interval(6, 3, 30),
        thursday10Utc,
        'America/New_York',
      ),
    ).toBe(at('2026-12-17T14:30:00Z'));
  });

  test('picks the weekday as the server sees it', () => {
    // Sunday 11 PM UTC is Sunday 6 PM in New York. A Monday 3:00 AM schedule
    // runs at 03:00 UTC on a UTC server and 08:00 UTC on a New York server.
    const sundayLate = at('2026-12-20T23:00:00Z');
    const monday3am = days([1], 3, 0);

    expect(previewNextScanTime(monday3am, sundayLate, 'UTC')).toBe(
      at('2026-12-21T03:00:00Z'),
    );
    expect(previewNextScanTime(monday3am, sundayLate, 'America/New_York')).toBe(
      at('2026-12-21T08:00:00Z'),
    );
  });

  test('rolls over midnight to the first slot of the next day', () => {
    expect(
      previewNextScanTime(
        interval(12, 0, 0),
        at('2026-12-17T23:59:00Z'),
        'UTC',
      ),
    ).toBe(at('2026-12-18T00:00:00Z'));
  });

  test('skips a slot that is exactly now', () => {
    expect(
      previewNextScanTime(interval(1, 0, 0), at('2026-12-17T10:00:00Z'), 'UTC'),
    ).toBe(at('2026-12-17T11:00:00Z'));
  });

  test('waits a week when the only day has already passed', () => {
    expect(
      previewNextScanTime(days([4], 4, 0), at('2026-12-17T05:00:00Z'), 'UTC'),
    ).toBe(at('2026-12-24T04:00:00Z'));
  });

  test('uses the post-DST offset on the day clocks spring forward', () => {
    // New York moves to EDT (UTC-4) at 2 AM on 03/08/2026.
    expect(
      previewNextScanTime(
        days([0, 1, 2, 3, 4, 5, 6], 3, 0),
        at('2026-03-07T12:00:00Z'),
        'America/New_York',
      ),
    ).toBe(at('2026-03-08T07:00:00Z'));
  });

  test('has no preview for off, cron, or a days schedule with no days', () => {
    const now = thursday10Utc;
    expect(
      previewNextScanTime(
        scanScheduleToFormValues({ type: 'off' }),
        now,
        'UTC',
      ),
    ).toBeNull();
    expect(
      previewNextScanTime(
        scanScheduleToFormValues({ type: 'cron', cron: '0 4 * * 0' }),
        now,
        'UTC',
      ),
    ).toBeNull();
    expect(previewNextScanTime(days([], 4, 0), now, 'UTC')).toBeNull();
  });
});

describe('intervalSlotHours', () => {
  test.each([
    [0, 6, [0, 6, 12, 18]],
    [3, 6, [3, 9, 15, 21]],
    [20, 8, [4, 12, 20]],
    [5, 12, [5, 17]],
  ])('start %i every %i hours runs at %j', (start, step, expected) => {
    expect(intervalSlotHours(start, step)).toEqual(expected);
  });

  test('every hour covers all 24 hours', () => {
    expect(intervalSlotHours(7, 1)).toHaveLength(24);
  });
});

describe('validateScannerSettings', () => {
  test('requires a day for a days schedule', () => {
    expect(validateScannerSettings(days([], 4, 0))).toEqual({
      daysOfWeek: 'Pick at least one day.',
    });
    expect(validateScannerSettings(days([2], 4, 0))).toEqual({});
  });

  test.each([
    ['', 'Enter a cron expression.'],
    ['   ', 'Enter a cron expression.'],
    ['0 4 *', 'Use five fields, or six with seconds first. This one has 3.'],
    [
      '0 0 4 * * 0 1',
      'Use five fields, or six with seconds first. This one has 7.',
    ],
  ])('rejects cron %j', (cron, message) => {
    expect(
      validateScannerSettings(scanScheduleToFormValues({ type: 'cron', cron })),
    ).toEqual({ cron: message });
  });

  test.each(['0 4 * * 0', ' 0 0 4 * * 0 '])('accepts cron %j', (cron) => {
    expect(
      validateScannerSettings(scanScheduleToFormValues({ type: 'cron', cron })),
    ).toEqual({});
  });
});
