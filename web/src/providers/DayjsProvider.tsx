import {
  getLinguiToDayjsLocale,
  registerDayjsLocale,
} from '@/helpers/localeLoader.ts';
import useStore from '@/store';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import originalDayjs from 'dayjs';
import React, { useEffect, useMemo, useState } from 'react';
import type { ContextType } from './DayjsContext.tsx';
import { DayjsContext } from './DayjsContext.tsx';

type Props = {
  children: React.ReactNode | React.ReactNode[];
};

export const DayjsProvider = ({ children }: Props) => {
  const locale = useStore((store) => store.settings.ui.i18n.locale);
  const timeFormat = useStore((store) => store.settings.ui.i18n.timeFormat);

  const effectiveDayjsLocale = useMemo(() => {
    if (timeFormat === '12h') return 'en';
    if (timeFormat === '24h') return 'en-gb';
    return getLinguiToDayjsLocale(locale);
  }, [locale, timeFormat]);

  // The date pickers read their formats from the dayjs locale passed as
  // `adapterLocale`, so only hand it over once the module has loaded.
  const [loadedDayjsLocale, setLoadedDayjsLocale] = useState('en');

  // Async-load the dayjs locale module if needed (handles stored locale on startup
  // and the 'en-gb' module for 24h format)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      await registerDayjsLocale(effectiveDayjsLocale);
      originalDayjs.locale(effectiveDayjsLocale);
      if (!cancelled) {
        setLoadedDayjsLocale(effectiveDayjsLocale);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [effectiveDayjsLocale]);

  const value = useMemo(() => {
    originalDayjs.locale(effectiveDayjsLocale);
    return {
      dayjs: (date?: originalDayjs.ConfigType) => {
        return originalDayjs(date);
      },
    } satisfies ContextType;
  }, [effectiveDayjsLocale]);

  return (
    <DayjsContext.Provider value={value}>
      <LocalizationProvider
        dateAdapter={AdapterDayjs}
        adapterLocale={loadedDayjsLocale}
      >
        {children}
      </LocalizationProvider>
    </DayjsContext.Provider>
  );
};
