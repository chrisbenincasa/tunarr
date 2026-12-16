import dayjs, { type Dayjs } from 'dayjs';
import localeData from 'dayjs/plugin/localeData';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { range, upperFirst } from 'lodash-es';

dayjs.extend(localeData);
dayjs.extend(localizedFormat);

export type LocaleWeekday = {
  // dayjs numbering: 0 is Sunday, whatever the locale.
  day: number;
  name: string;
};

/**
 * Weekday names in the order the date's locale starts the week: Sunday first
 * in US English, Monday first in Italian and most other locales. `day` keeps
 * dayjs's numbering, so values stored from it don't depend on the UI
 * language. Names start with a capital letter, because they are used as
 * labels and some locales (Italian, Spanish, French) write them in lowercase.
 */
export function localeWeekdays(
  date: Dayjs,
  style: 'short' | 'long' = 'short',
): LocaleWeekday[] {
  const data = date.localeData();
  const names = style === 'short' ? data.weekdaysShort() : data.weekdays();
  const first = data.firstDayOfWeek();
  return range(0, 7).map((offset) => {
    const day = (first + offset) % 7;
    return { day, name: upperFirst(names[day]) };
  });
}

/**
 * The moment a time slot schedule's offsets count from. Weekly slots store
 * their start as an offset from Sunday 00:00, the same on the server, so the
 * week has to start on Sunday here too. `startOf('week')` follows the locale
 * and starts on Monday in Italian, which would label every slot with the next
 * day.
 */
export function startOfSlotPeriod(date: Dayjs, period: 'day' | 'week'): Dayjs {
  switch (period) {
    case 'day':
      return date.startOf('day');
    case 'week':
      return date.day(0).startOf('day');
  }
}

/**
 * Labels a time slot by its start: "08:00" for a daily slot, and the weekday
 * and time for a weekly one, such as "Martedì 08:00" or "Mar 08:00" in
 * Italian. `now` picks the locale.
 */
export function formatTimeSlotStart(
  now: Dayjs,
  period: 'day' | 'week',
  startTime: number,
  weekday: 'short' | 'long' = 'long',
): string {
  const start = startOfSlotPeriod(now, period).add(startTime);
  switch (period) {
    case 'day':
      return start.format('LT');
    case 'week':
      return upperFirst(
        start.format(weekday === 'short' ? 'ddd LT' : 'dddd LT'),
      );
  }
}
