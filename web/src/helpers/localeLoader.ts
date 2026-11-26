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

/**
 * Dynamically imports and registers the dayjs locale for a given Lingui locale.
 */
export async function loadDayjsLocale(locale: string): Promise<void> {
  await registerDayjsLocale(getLinguiToDayjsLocale(locale));
}
