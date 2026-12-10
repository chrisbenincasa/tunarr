import dayjs from 'dayjs';
import { afterEach, describe, expect, test } from 'vitest';
import { registerDayjsLocale } from './localeLoader.ts';

type DayjsWithLocales = typeof dayjs & {
  Ls: Record<string, { formats?: Record<string, string> } | undefined>;
};

describe('registerDayjsLocale', () => {
  afterEach(() => {
    dayjs.locale('en');
  });

  test('registers the locale formats on the shared dayjs instance', async () => {
    await registerDayjsLocale('it');

    const formats = (dayjs as DayjsWithLocales).Ls.it?.formats;
    expect(formats?.L).toBe('DD/MM/YYYY');
    expect(formats?.LT).toBe('HH:mm');
  });

  test('does not change the global locale', async () => {
    await registerDayjsLocale('it');

    expect(dayjs.locale()).toBe('en');
  });
});
