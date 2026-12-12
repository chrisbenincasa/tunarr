import { registerEffectiveDayjsLocale } from '@/helpers/localeLoader.ts';
import { useDayjs } from '@/hooks/useDayjs.ts';
import useStore from '@/store/index.ts';
import { DateField, TimeField } from '@mui/x-date-pickers';
import { render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, describe, expect, test } from 'vitest';
import { DayjsProvider } from './DayjsProvider.tsx';

const setLocale = (
  locale: 'en' | 'it' | 'es',
  timeFormat: '12h' | '24h' | 'auto' = 'auto',
) =>
  useStore.setState(({ settings }) => {
    settings.ui.i18n.locale = locale;
    settings.ui.i18n.timeFormat = timeFormat;
  });

const renderFields = () =>
  render(
    <DayjsProvider>
      <DateField
        label="Date"
        enableAccessibleFieldDOMStructure={false}
        defaultValue={dayjs('2026-11-26T13:30:00')}
      />
      <TimeField
        label="Time"
        enableAccessibleFieldDOMStructure={false}
        defaultValue={dayjs('2026-11-26T13:30:00')}
      />
    </DayjsProvider>,
  );

// Mirrors the hour labels in the Day and Week schedule views.
const HourLabel = () => {
  const djs = useDayjs();
  const fmt = Intl.DateTimeFormat(djs().locale(), { hour: 'numeric' });
  return (
    <span data-testid="hour">{fmt.format(new Date(2026, 10, 26, 13))}</span>
  );
};

describe('DayjsProvider', () => {
  afterEach(() => {
    setLocale('en');
    dayjs.locale('en');
  });

  test('date pickers use the Italian date and 24-hour time formats', async () => {
    setLocale('it');
    renderFields();

    await waitFor(() => {
      expect(screen.getByLabelText('Date')).toHaveValue('26/11/2026');
    });
    expect(screen.getByLabelText('Time')).toHaveValue('13:30');
  });

  test('date pickers keep the English formats for en', async () => {
    setLocale('en');
    renderFields();

    await waitFor(() => {
      expect(screen.getByLabelText('Date')).toHaveValue('11/26/2026');
    });
    expect(screen.getByLabelText('Time')).toHaveValue('01:30 PM');
  });

  test('the 24-hour setting switches English pickers to 24-hour time and keeps the date order', async () => {
    setLocale('en', '24h');
    renderFields();

    await waitFor(() => {
      expect(screen.getByLabelText('Time')).toHaveValue('13:30');
    });
    expect(screen.getByLabelText('Date')).toHaveValue('11/26/2026');
  });

  test('the 12-hour setting switches Italian pickers to 12-hour time and keeps the date order', async () => {
    setLocale('it', '12h');
    renderFields();

    await waitFor(() => {
      expect(screen.getByLabelText('Time')).toHaveValue('01:30 PM');
    });
    expect(screen.getByLabelText('Date')).toHaveValue('26/11/2026');
  });

  test.each([
    ['en', '24h', '13'],
    ['it', '12h', '1 PM'],
    ['es', '24h', '13'],
  ] as const)(
    '%s with %s gives Intl a locale it accepts, with that hour cycle',
    async (locale, timeFormat, hour) => {
      // The settings actions register the locale before they store it.
      await registerEffectiveDayjsLocale(locale, timeFormat);
      setLocale(locale, timeFormat);
      render(
        <DayjsProvider>
          <HourLabel />
        </DayjsProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('hour')).toHaveTextContent(hour);
      });
    },
  );
});
