import { describe, expect, test } from 'vitest';
import { minutesToSeconds, secondsToMinutes } from './watermarkTimeLimit.ts';

describe('limit unit conversion', () => {
  test('shows seconds as minutes', () => {
    expect(secondsToMinutes(2700)).toBe(45);
    expect(secondsToMinutes(90)).toBe(1.5);
    expect(secondsToMinutes(0)).toBe(0);
  });

  test('turns typed minutes into whole seconds', () => {
    expect(minutesToSeconds('45')).toBe(2700);
    expect(minutesToSeconds('1.01')).toBe(61);
    expect(minutesToSeconds('')).toBe(0);
    expect(minutesToSeconds('0')).toBe(0);
  });

  test('rejects text that is not a number of 0 or more', () => {
    expect(minutesToSeconds('-5')).toBeNaN();
    expect(minutesToSeconds('abc')).toBeNaN();
    expect(minutesToSeconds('45m')).toBeNaN();
  });

  test('round-trips every whole-second value without drifting', () => {
    for (let seconds = 0; seconds <= 7200; seconds++) {
      expect(minutesToSeconds(String(secondsToMinutes(seconds)))).toBe(seconds);
    }
  });
});
