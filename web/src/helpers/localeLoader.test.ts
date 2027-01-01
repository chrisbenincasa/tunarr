import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { afterEach, describe, expect, test } from 'vitest';
import {
  getEffectiveDayjsLocale,
  getLinguiToDayjsLocale,
  registerDayjsLocale,
  registerEffectiveDayjsLocale,
  withClockFormat,
} from './localeLoader.ts';

dayjs.extend(localizedFormat);

type DayjsWithLocales = typeof dayjs & {
  Ls: Record<string, ILocale | undefined>;
};

const formatsOf = (name: string): Record<string, string | undefined> =>
  (dayjs as DayjsWithLocales).Ls[name]?.formats ?? {};

describe('registerDayjsLocale', () => {
  afterEach(() => {
    dayjs.locale('en');
  });

  test('registers the locale formats on the shared dayjs instance', async () => {
    await registerDayjsLocale('it');

    const formats = formatsOf('it');
    expect(formats.L).toBe('DD/MM/YYYY');
    expect(formats.LT).toBe('HH:mm');
  });

  test('does not change the global locale', async () => {
    await registerDayjsLocale('it');

    expect(dayjs.locale()).toBe('en');
  });
});

describe('getEffectiveDayjsLocale', () => {
  test('auto uses the language locale', () => {
    expect(getEffectiveDayjsLocale('en', 'auto')).toBe('en');
    expect(getEffectiveDayjsLocale('zh-CN', 'auto')).toBe('zh-cn');
  });

  test('12h and 24h name a variant of the language locale', () => {
    expect(getEffectiveDayjsLocale('en', '24h')).toBe('en-u-hc-h23');
    expect(getEffectiveDayjsLocale('it', '12h')).toBe('it-u-hc-h12');
  });

  test.each([
    ['en', '24h', '13'],
    ['it', '12h', '1 PM'],
    ['zh-CN', '12h', '下午1时'],
    ['es', '24h', '13'],
  ] as const)(
    '%s with %s names a valid Intl tag with that hour cycle',
    (locale, timeFormat, hour) => {
      const fmt = new Intl.DateTimeFormat(
        getEffectiveDayjsLocale(locale, timeFormat),
        { hour: 'numeric' },
      );

      expect(fmt.format(new Date(2026, 10, 26, 13, 30))).toBe(hour);
    },
  );

  test('French 12-hour time uses a valid Intl locale with the h12 cycle', () => {
    const locale = getEffectiveDayjsLocale('fr', '12h');

    expect(locale).toBe('fr-u-hc-h12');
    expect(
      new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions()
        .hourCycle,
    ).toBe('h12');
  });
});

describe('registerEffectiveDayjsLocale', () => {
  afterEach(() => {
    dayjs.locale('en');
  });

  test('English with 24-hour time keeps the month-first date', async () => {
    const name = await registerEffectiveDayjsLocale('en', '24h');

    expect(name).toBe('en-u-hc-h23');
    const formats = formatsOf(name);
    expect(formats.L).toBe('MM/DD/YYYY');
    expect(formats.LT).toBe('HH:mm');
    expect(formats.LTS).toBe('HH:mm:ss');
    expect(formats.LLL).toBe('MMMM D, YYYY HH:mm');
  });

  test('Italian with 12-hour time keeps the day-first date and month names', async () => {
    const name = await registerEffectiveDayjsLocale('it', '12h');

    const formats = formatsOf(name);
    expect(formats.L).toBe('DD/MM/YYYY');
    expect(formats.LT).toBe('h:mm A');
    expect(formats.LLL).toBe('D MMMM YYYY h:mm A');
    expect(dayjs('2026-11-26T13:30:00').locale(name).format('LLL')).toBe(
      '26 novembre 2026 1:30 PM',
    );
  });

  test('French with 24-hour time keeps the day-first date and French month names', async () => {
    const name = await registerEffectiveDayjsLocale('fr', '24h');

    const formats = formatsOf(name);
    expect(formats.L).toBe('DD/MM/YYYY');
    expect(formats.LT).toBe('HH:mm');
    expect(formats.LLL).toBe('D MMMM YYYY HH:mm');
    expect(dayjs('2026-11-26T13:30:00').locale(name).format('LLL')).toBe(
      '26 novembre 2026 13:30',
    );
  });

  test('Spanish with 24-hour time pads the hour without repeating it', async () => {
    const name = await registerEffectiveDayjsLocale('es', '24h');

    const formats = formatsOf(name);
    expect(formats.LT).toBe('HH:mm');
    expect(formats.LTS).toBe('HH:mm:ss');
    expect(formats.LLL).toBe('D [de] MMMM [de] YYYY HH:mm');
    expect(dayjs('2026-11-26T13:30:45').locale(name).format('L LTS')).toBe(
      '26/11/2026 13:30:45',
    );
  });

  test('auto registers the language locale unchanged', async () => {
    const name = await registerEffectiveDayjsLocale('it', 'auto');

    expect(name).toBe('it');
    expect(formatsOf(name).LT).toBe('HH:mm');
  });

  test('does not change the global locale', async () => {
    await registerEffectiveDayjsLocale('it', '12h');

    expect(dayjs.locale()).toBe('en');
  });
});

describe('withClockFormat', () => {
  test('swaps embedded times and leaves differently spelled ones alone', () => {
    const formats = withClockFormat(
      {
        LT: 'HH:mm',
        LTS: 'HH:mm:ss',
        LLL: 'YYYY年M月D日Ah点mm分',
        l: 'YYYY/M/D',
        lll: 'YYYY年M月D日 HH:mm',
      } as ILocale['formats'],
      '12h',
    );

    expect(formats).toEqual({
      LT: 'h:mm A',
      LTS: 'h:mm:ss A',
      LLL: 'YYYY年M月D日Ah点mm分',
      l: 'YYYY/M/D',
      lll: 'YYYY年M月D日 h:mm A',
    });
  });

  test('does not swap a clock it already swapped in', () => {
    const formats = withClockFormat(
      {
        LT: 'H:mm',
        LTS: 'H:mm:ss',
        LLL: 'D [de] MMMM [de] YYYY H:mm',
      } as ILocale['formats'],
      '24h',
    );

    expect(formats).toEqual({
      LT: 'HH:mm',
      LTS: 'HH:mm:ss',
      LLL: 'D [de] MMMM [de] YYYY HH:mm',
    });
  });
});

describe('getLinguiToDayjsLocale', () => {
  test('maps French to the French dayjs locale', () => {
    expect(getLinguiToDayjsLocale('fr')).toBe('fr');
  });
});
