import type { TimeFormat } from '@/store/settings/store.ts';
import dayjs from 'dayjs';

/**
 * Maps Lingui locale codes to their corresponding dayjs locale codes.
 * 'pseudo-LOCALE' has no dayjs equivalent, so it falls back to 'en'.
 */
export const LINGUI_TO_DAYJS: Record<string, string> = {
  en: 'en',
  es: 'es',
  it: 'it',
  'zh-CN': 'zh-cn',
  'pseudo-LOCALE': 'en',
};

/**
 * Returns the dayjs locale code for a given Lingui locale.
 */
export function getLinguiToDayjsLocale(locale: string): string {
  return LINGUI_TO_DAYJS[locale] ?? 'en';
}

/**
 * Dynamically imports a dayjs locale module and registers it on the dayjs
 * instance the app and the MUI date pickers use. Importing the module for its
 * side effect is not enough: the locale module can resolve to a different copy
 * of dayjs (the Vite dev server serves it from dayjs/esm), which leaves the
 * shared instance without the locale. Does not change the global locale.
 * 'en' is always built into dayjs and requires no import.
 */
export async function registerDayjsLocale(dayjsLocale: string): Promise<void> {
  if (dayjsLocale === 'en') {
    return;
  }
  const localeModule = (await import(`dayjs/locale/${dayjsLocale}.js`)) as {
    default: ILocale;
  };
  dayjs.locale(localeModule.default, undefined, true);
}

// dayjs builds these into `en` instead of listing them on the locale.
const ENGLISH_FORMATS: ILocale['formats'] = {
  LT: 'h:mm A',
  LTS: 'h:mm:ss A',
  L: 'MM/DD/YYYY',
  LL: 'MMMM D, YYYY',
  LLL: 'MMMM D, YYYY h:mm A',
  LLLL: 'dddd, MMMM D, YYYY h:mm A',
};

const CLOCK_FORMATS = {
  '12h': { LT: 'h:mm A', LTS: 'h:mm:ss A' },
  '24h': { LT: 'HH:mm', LTS: 'HH:mm:ss' },
} as const;

/**
 * Returns the dayjs locale for a UI language and time format. 'auto' keeps the
 * language's own clock. '12h' and '24h' name a variant of the language's
 * locale that changes only the time formats, so dates keep the language's
 * day and month order.
 */
export function getEffectiveDayjsLocale(
  locale: string,
  timeFormat: TimeFormat,
): string {
  const base = getLinguiToDayjsLocale(locale);
  switch (timeFormat) {
    case 'auto':
      return base;
    case '12h':
    case '24h':
      return `${base}-${timeFormat}`;
  }
}

/**
 * Swaps the clock in the time formats and in every format that embeds them,
 * such as LLL. Formats that spell out the time differently keep their own.
 */
export function withClockFormat(
  formats: ILocale['formats'] | undefined,
  clock: '12h' | '24h',
): Record<string, string | undefined> {
  const source: Record<string, string | undefined> = formats?.LT
    ? formats
    : ENGLISH_FORMATS;
  const target = CLOCK_FORMATS[clock];

  // LTS goes first because a 24-hour LT is a prefix of its LTS.
  const swaps = (['LTS', 'LT'] as const).flatMap((key) => {
    const from = source[key];
    return from ? [{ from, to: target[key] }] : [];
  });

  return Object.fromEntries(
    Object.entries(source).map(([key, format]) => [
      key,
      format &&
        swaps.reduce((acc, { from, to }) => acc.replaceAll(from, to), format),
    ]),
  );
}

/**
 * Registers the dayjs locale that `getEffectiveDayjsLocale` names, loading the
 * language's locale first, and returns its name. Does not change the global
 * locale.
 */
export async function registerEffectiveDayjsLocale(
  locale: string,
  timeFormat: TimeFormat,
): Promise<string> {
  const base = getLinguiToDayjsLocale(locale);
  await registerDayjsLocale(base);
  const name = getEffectiveDayjsLocale(locale, timeFormat);
  if (timeFormat === 'auto') {
    return name;
  }

  const baseLocale: ILocale | undefined = dayjs.Ls[base];
  if (!baseLocale) {
    throw new Error(`dayjs locale "${base}" did not register.`);
  }
  dayjs.locale(
    {
      ...baseLocale,
      name,
      formats: withClockFormat(baseLocale.formats, timeFormat),
    },
    undefined,
    true,
  );
  return name;
}
