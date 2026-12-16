import dayjs from 'dayjs';
import 'dayjs/locale/ar';
import 'dayjs/locale/de';
import 'dayjs/locale/en-gb';
import 'dayjs/locale/es';
import 'dayjs/locale/it';
import 'dayjs/locale/zh-cn';
import localeData from 'dayjs/plugin/localeData';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { describe, expect, test } from 'vitest';
import { OneDayMillis } from './constants.ts';
import {
  formatTimeSlotStart,
  localeWeekdays,
  startOfSlotPeriod,
} from './weekdays.ts';

dayjs.extend(localeData);
dayjs.extend(localizedFormat);

// Wednesday, December 16 2026.
const wednesday = dayjs(new Date(2026, 11, 16, 15, 30));

describe('localeWeekdays', () => {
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

describe('startOfSlotPeriod', () => {
  test('starts a week on Sunday in English', () => {
    const start = startOfSlotPeriod(wednesday.locale('en'), 'week');
    expect(start.day()).toBe(0);
    expect(start.format('YYYY-MM-DD HH:mm')).toBe('2026-12-13 00:00');
  });

  test('starts a week on Sunday in Italian too, where weeks start on Monday', () => {
    const start = startOfSlotPeriod(wednesday.locale('it'), 'week');
    expect(start.day()).toBe(0);
    expect(start.format('YYYY-MM-DD HH:mm')).toBe('2026-12-13 00:00');
  });

  test.each(['zh-cn', 'es', 'en-gb', 'de', 'ar'])(
    'starts a week on Sunday in %s',
    (locale) => {
      const start = startOfSlotPeriod(wednesday.locale(locale), 'week');
      expect(start.day()).toBe(0);
      expect(start.format('YYYY-MM-DD HH:mm')).toBe('2026-12-13 00:00');
    },
  );

  test('labels a Sunday 8:00 slot as Sunday in Italian', () => {
    // Weekly slots store their start as an offset from Sunday 00:00.
    const sundayAtEight = 8 * 60 * 60 * 1000;
    const start = startOfSlotPeriod(wednesday.locale('it'), 'week');
    expect(start.add(sundayAtEight).format('dddd LT')).toBe('domenica 08:00');
    // A Monday slot stays on Monday.
    expect(start.add(OneDayMillis + sundayAtEight).format('dddd LT')).toBe(
      'lunedì 08:00',
    );
  });

  test('starts a day at midnight', () => {
    expect(
      startOfSlotPeriod(wednesday.locale('it'), 'day').format(
        'YYYY-MM-DD HH:mm',
      ),
    ).toBe('2026-12-16 00:00');
  });
});

describe('formatTimeSlotStart', () => {
  // Tuesday 8:00, counted from Sunday 00:00 like stored weekly slots.
  const tuesdayAtEight = 2 * OneDayMillis + 8 * 60 * 60 * 1000;

  test('labels a weekly slot with its own day in Italian', () => {
    const now = wednesday.locale('it');
    expect(formatTimeSlotStart(now, 'week', tuesdayAtEight)).toBe(
      'Martedì 08:00',
    );
    // The slot linking menu uses the short name.
    expect(formatTimeSlotStart(now, 'week', tuesdayAtEight, 'short')).toBe(
      'Mar 08:00',
    );
  });

  test('labels a weekly slot with its own day with the 24-hour English locale', () => {
    expect(
      formatTimeSlotStart(
        wednesday.locale('en-gb'),
        'week',
        tuesdayAtEight,
        'short',
      ),
    ).toBe('Tue 08:00');
  });

  test('labels a weekly slot in US English', () => {
    expect(
      formatTimeSlotStart(
        wednesday.locale('en'),
        'week',
        tuesdayAtEight,
        'short',
      ),
    ).toBe('Tue 8:00 AM');
  });

  test('shows only the time for a daily slot', () => {
    expect(
      formatTimeSlotStart(wednesday.locale('it'), 'day', 8 * 60 * 60 * 1000),
    ).toBe('08:00');
  });
});
