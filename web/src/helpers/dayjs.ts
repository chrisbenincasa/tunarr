import { t, plural } from '@lingui/core/macro';
import dayjs, { type Dayjs } from 'dayjs';
import duration from 'dayjs/plugin/duration';
import relativeTime from 'dayjs/plugin/relativeTime';
import { merge, padStart, range, upperFirst } from 'lodash-es';

dayjs.extend(duration);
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

/**
 * Weekday names in the given locale, starting from Sunday so the index
 * matches dayjs `day()`. The first letter is capitalized because the names
 * are used as standalone menu items ("Lunedì", not "lunedì").
 */
export function weekdayNames(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  // January 4, 2026 is a Sunday.
  return range(7).map((day) =>
    upperFirst(fmt.format(new Date(2026, 0, 4 + day, 12))),
  );
}

export function betterHumanize(
  dur: duration.Duration,
  options: Partial<Options> = {},
) {
  const mergedOpts = merge({}, defaultOptions, options);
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
