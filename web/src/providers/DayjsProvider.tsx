import {
  getEffectiveDayjsLocale,
  registerEffectiveDayjsLocale,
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

  const effectiveDayjsLocale = useMemo(
    () => getEffectiveDayjsLocale(locale, timeFormat),
    [locale, timeFormat],
  );

  // The date pickers read their formats from the dayjs locale passed as
  // `adapterLocale`, so only hand it over once the module has loaded.
  const [loadedDayjsLocale, setLoadedDayjsLocale] = useState('en');

  // Load the language's locale module and register the time format variant,
  // which also covers the stored settings on startup.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const name = await registerEffectiveDayjsLocale(locale, timeFormat);
      if (!cancelled) {
        originalDayjs.locale(name);
        setLoadedDayjsLocale(name);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [locale, timeFormat]);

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
