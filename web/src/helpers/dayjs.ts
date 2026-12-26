import { t, plural } from '@lingui/core/macro';
import { deepMerge } from '@tunarr/shared/util';
import dayjs, { type Dayjs } from 'dayjs';
import duration from 'dayjs/plugin/duration';
import localeData from 'dayjs/plugin/localeData';
import relativeTime from 'dayjs/plugin/relativeTime';
import { padStart, range, upperFirst } from 'lodash-es';

dayjs.extend(duration);
dayjs.extend(localeData);
dayjs.extend(relativeTime);

type Options = {
  exact: boolean;
  style: 'short' | 'full';
};

const defaultOptions: Options = {
  exact: false,
  style: 'full',
};

const styleStrings = {
  full: {
    day: 'day',
    hour: 'hour',
    minutes: 'min',
    seconds: 'second',
  },
  short: {
    day: 'd',
    hour: 'h',
    minutes: 'm',
    seconds: 's',
  },
};

function pluralizeUnit(unit: string, count: number): string {
  switch (unit) {
    case 'day':
      return plural(count, { one: 'day', other: 'days' });
    case 'hour':
      return plural(count, { one: 'hour', other: 'hours' });
    case 'min':
      return plural(count, { one: 'min', other: 'mins' });
    case 'second':
      return plural(count, { one: 'second', other: 'seconds' });
    default:
      return unit;
  }
}

/**
 * Formats a date as month and day in the order and words of the given
 * locale, e.g. "November 26" in English and "26 novembre" in Italian.
 * dayjs format strings like 'MMMM D' translate the month name but keep the
 * English word order.
 */
export function formatMonthDay(date: Dayjs, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    day: 'numeric',
  }).format(date.toDate());
}

export type LocaleWeekday = {
  // dayjs `day()` numbering: 0 is Sunday, whatever the locale.
  day: number;
  name: string;
};

/**
 * Weekday names in the order the date's locale starts the week: Sunday first
 * in US English, Monday first in Italian and most other locales, Saturday
 * first in Arabic. `day` keeps dayjs numbering, so values stored from it
 * don't depend on the UI language. The first letter is capitalized because
 * the names are used as standalone labels ("Lunedì", not "lunedì").
 */
export function localeWeekdays(
  date: Dayjs,
  style: 'short' | 'long' = 'short',
): LocaleWeekday[] {
  const data = date.localeData();
  const names = style === 'short' ? data.weekdaysShort() : data.weekdays();
  const first = data.firstDayOfWeek();
  return range(7).map((offset) => {
    const day = (first + offset) % 7;
    return { day, name: upperFirst(names[day]) };
  });
}

/**
 * Title for a span of up to a few weeks, such as "Dec 2026", "Nov - Dec 2026"
 * or "Dec 2026 - Jan 2027". Month names start with a capital letter, as in
 * `localeWeekdays`, because some locales write them in lowercase ("gen").
 */
export function formatMonthSpan(start: Dayjs, end: Dayjs): string {
  const month = (date: Dayjs, format: string) =>
    upperFirst(date.format(format));
  if (start.year() !== end.year()) {
    return `${month(start, 'MMM YYYY')} - ${month(end, 'MMM YYYY')}`;
  }
  if (start.month() !== end.month()) {
    return `${month(start, 'MMM')} - ${month(end, 'MMM')} ${start.format('YYYY')}`;
  }
  return month(start, 'MMM YYYY');
}

export function betterHumanize(
  dur: duration.Duration,
  options: Partial<Options> = {},
) {
  const mergedOpts = deepMerge(defaultOptions, options);
  const days = Math.floor(dur.asDays());
  const hrs = Math.floor(dur.asHours() % 24);
  const mins = Math.floor(dur.asMinutes() % 60);
  const seconds = Math.floor(dur.asSeconds() % 60);
  const builder = [];

  const {
    day: daysStr,
    hour: hoursStr,
    minutes: minStr,
    seconds: secStr,
  } = styleStrings[mergedOpts.style];

  if (+dur === 0) {
    return t`0 mins`;
  }

  if (days >= 1) {
    const d =
      mergedOpts.style === 'full'
        ? ' ' + pluralizeUnit(daysStr, days)
        : daysStr;
    builder.push(`${days}${d}`);
  }

  if (hrs >= 1) {
    const d =
      mergedOpts.style === 'full'
        ? ' ' + pluralizeUnit(hoursStr, hrs)
        : hoursStr;
    builder.push(`${hrs}${d}`);
  }

  if (mins >= 1) {
    const minsN = Math.round(mins);
    const d =
      mergedOpts.style === 'full' ? ' ' + pluralizeUnit(minStr, minsN) : minStr;
    if (hrs < 1 && days < 1) {
      const prefix = seconds > 0 && !mergedOpts.exact ? t`about ` : '';
      builder.push(`${prefix}${padStart(minsN.toString(), 2, '0')}${d}`);
    } else {
      builder.push(`${padStart(minsN.toString(), 2, '0')}${d}`);
    }
  }

  if (builder.length === 0) {
    if (seconds > 0) {
      const secN = Math.round(seconds);
      const d =
        mergedOpts.style === 'full'
          ? ' ' + pluralizeUnit(secStr, secN)
          : secStr;
      return `${padStart(secN.toString(), 2, '0')}${d}`;
    }

    return mergedOpts.style === 'short' ? '0s' : dur.humanize();
  } else {
    return builder.join(' ');
  }
}
