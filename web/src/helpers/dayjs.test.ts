import dayjs from 'dayjs';
import { describe, expect, test } from 'vitest';
import { formatMonthDay, weekdayNames } from './dayjs.ts';

describe('formatMonthDay', () => {
  const date = dayjs(new Date(2026, 10, 26, 12, 0));

  test('uses English word order for en', () => {
    expect(formatMonthDay(date, 'en')).toBe('November 26');
  });

  test('puts the day first for Italian', () => {
    expect(formatMonthDay(date, 'it')).toBe('26 novembre');
  });

  test('uses the locale month and day markers for Chinese', () => {
    expect(formatMonthDay(date, 'zh-CN')).toBe('11月26日');
  });
});

describe('weekdayNames', () => {
  test('starts on Sunday in English', () => {
    expect(weekdayNames('en')).toEqual([
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ]);
  });

  test('translates and capitalizes the names for Italian', () => {
    expect(weekdayNames('it')).toEqual([
      'Domenica',
      'Lunedì',
      'Martedì',
      'Mercoledì',
      'Giovedì',
      'Venerdì',
      'Sabato',
    ]);
  });
});
