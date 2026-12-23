import dayjs from 'dayjs';
import 'dayjs/locale/ar';
import 'dayjs/locale/de';
import 'dayjs/locale/en-gb';
import 'dayjs/locale/es';
import 'dayjs/locale/it';
import 'dayjs/locale/zh-cn';
import { describe, expect, test } from 'vitest';
import { formatMonthDay, formatMonthSpan, localeWeekdays } from './dayjs.ts';

describe('formatMonthSpan', () => {
  const date = (month: number, day: number, year = 2026) =>
    dayjs(new Date(year, month, day));

  test('names one month when the span stays inside it', () => {
    expect(formatMonthSpan(date(11, 6), date(11, 12))).toBe('Dec 2026');
  });

  test('names both months and the year once inside one year', () => {
    expect(formatMonthSpan(date(10, 29), date(11, 5))).toBe('Nov - Dec 2026');
  });

  test('names both years when the span crosses one', () => {
    expect(formatMonthSpan(date(11, 27), date(0, 2, 2027))).toBe(
      'Dec 2026 - Jan 2027',
    );
  });

  test('capitalizes month names that the locale writes in lowercase', () => {
    expect(
      formatMonthSpan(date(11, 28).locale('it'), date(0, 3, 2027).locale('it')),
    ).toBe('Dic 2026 - Gen 2027');
    expect(
      formatMonthSpan(date(0, 26).locale('it'), date(1, 1).locale('it')),
    ).toBe('Gen - Feb 2026');
  });
});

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

describe('localeWeekdays', () => {
  // Wednesday, December 16 2026.
  const wednesday = dayjs(new Date(2026, 11, 16, 15, 30));

  test('starts on Sunday in English', () => {
    expect(localeWeekdays(wednesday.locale('en'))).toEqual([
      { day: 0, name: 'Sun' },
      { day: 1, name: 'Mon' },
      { day: 2, name: 'Tue' },
      { day: 3, name: 'Wed' },
      { day: 4, name: 'Thu' },
      { day: 5, name: 'Fri' },
      { day: 6, name: 'Sat' },
    ]);
  });

  test('starts on Monday in Italian and keeps Sunday as day 0', () => {
    expect(localeWeekdays(wednesday.locale('it'))).toEqual([
      { day: 1, name: 'Lun' },
      { day: 2, name: 'Mar' },
      { day: 3, name: 'Mer' },
      { day: 4, name: 'Gio' },
      { day: 5, name: 'Ven' },
      { day: 6, name: 'Sab' },
      { day: 0, name: 'Dom' },
    ]);
  });

  // Other languages whose week starts on Monday. Names keep their own
  // spelling apart from the first letter.
  test.each([
    ['zh-cn', ['周一', '周二', '周三', '周四', '周五', '周六', '周日']],
    ['es', ['Lun.', 'Mar.', 'Mié.', 'Jue.', 'Vie.', 'Sáb.', 'Dom.']],
    // Before #2658 the 24-hour setting switched English to en-gb.
    ['en-gb', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']],
    ['de', ['Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.', 'So.']],
  ])('starts on Monday in %s', (locale, names) => {
    const weekdays = localeWeekdays(wednesday.locale(locale));
    expect(weekdays.map(({ day }) => day)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(weekdays.map(({ name }) => name)).toEqual(names);
  });

  test('starts on Saturday in Arabic', () => {
    expect(
      localeWeekdays(wednesday.locale('ar')).map(({ day }) => day),
    ).toEqual([6, 0, 1, 2, 3, 4, 5]);
  });

  test('capitalizes the long names', () => {
    expect(
      localeWeekdays(wednesday.locale('it'), 'long').map(({ name }) => name),
    ).toEqual([
      'Lunedì',
      'Martedì',
      'Mercoledì',
      'Giovedì',
      'Venerdì',
      'Sabato',
      'Domenica',
    ]);
  });
});
