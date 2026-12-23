import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import {
  getApiSettingsMediaSourceQueryKey,
  getApiTasksQueryKey,
  getApiVersionQueryKey,
} from '@/generated/@tanstack/react-query.gen.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import type { Task } from '@tunarr/types';
import type { LibraryScanSchedule } from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import localeData from 'dayjs/plugin/localeData';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import { ScannerSettingsPage } from './ScannerSettingsPage.tsx';

const mocks = vi.hoisted(() => ({ save: vi.fn(), dirty: vi.fn() }));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Gen>()),
  putApiSettingsMediaSourceMutation: () => ({
    mutationFn: (vars: { body: unknown }) => {
      mocks.save(vars);
      return Promise.resolve(vars.body);
    },
  }),
}));

vi.mock('@/components/settings/UnsavedNavigationAlert.tsx', () => ({
  default: ({ isDirty }: { isDirty: boolean }) => {
    mocks.dirty(isDirty);
    return null;
  },
}));

const nextEpoch = 1_800_000_000;

const tasks: Task[] = [
  {
    id: 'ScanLibrariesTask',
    name: 'ScanLibrariesTask',
    scheduledTasks: [
      { running: false, nextExecutionEpoch: nextEpoch, args: {} },
    ],
  },
];

const renderPage = (
  scanSchedule: LibraryScanSchedule,
  serverTimeZone = 'UTC',
) =>
  renderWithProviders(
    <LocalizationProvider dateAdapter={AdapterDayjs}>
      <ScannerSettingsPage />
    </LocalizationProvider>,
    {
      queryClient: seededQueryClient([
        [getApiSettingsMediaSourceQueryKey(), { scanSchedule }],
        [getApiTasksQueryKey(), tasks],
        [
          getApiVersionQueryKey(),
          {
            tunarr: '1.0.0',
            ffmpeg: '7.1',
            timeZone: serverTimeZone,
          },
        ],
      ]),
    },
  );

const savedSchedule = () =>
  (mocks.save.mock.calls[0]?.[0] as { body: { scanSchedule: unknown } }).body
    .scanSchedule;

const lastDirty = () => mocks.dirty.mock.calls.at(-1)?.[0] as boolean;

describe('ScannerSettingsPage', () => {
  beforeAll(() => {
    dayjs.extend(localeData);
    dayjs.extend(localizedFormat);
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('shows when the next scheduled scan runs', () => {
    renderPage({ type: 'interval', hours: 6, minute: 30 });

    const next = dayjs(nextEpoch * 1000).format('llll');
    expect(screen.getByText(next)).toBeInTheDocument();
    expect(
      screen.getByText(/Scan times use the server's time zone/),
    ).toBeInTheDocument();
  });

  test('says scans are off when the saved schedule is off', () => {
    renderPage({ type: 'off' });

    expect(
      screen.getByText(/Off\. You can still scan a library by hand/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Scan times use the server's time zone/),
    ).not.toBeInTheDocument();
  });

  test('previews an unsaved schedule on the server clock, shown in local time', async () => {
    // 10:00 UTC is 05:00 in New York.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    const { user } = renderPage(
      { type: 'interval', hours: 6, minute: 30, startHour: 0 },
      'America/New_York',
    );

    await user.click(screen.getByRole('combobox', { name: 'Frequency' }));
    await user.click(screen.getByRole('option', { name: 'Every 8 hours' }));

    // Slots at 0:30, 8:30, and 16:30 New York time. The next is 8:30 AM EST.
    const preview = dayjs('2026-12-17T13:30:00Z').format('llll');
    expect(screen.getByText(preview)).toBeInTheDocument();
    expect(
      screen.getByText(/A preview of the schedule above/),
    ).toBeInTheDocument();
  });

  test.each(['Off', 'Cron'])(
    'does not call the %s state a preview',
    async (mode) => {
      const { user } = renderPage({ type: 'interval', hours: 6, minute: 30 });

      await user.click(screen.getByRole('button', { name: mode }));

      expect(
        screen.queryByText(/A preview of the schedule above/),
      ).not.toBeInTheDocument();
    },
  );

  test('saves scans as off', async () => {
    const { user } = renderPage({ type: 'interval', hours: 6, minute: 30 });

    await user.click(screen.getByRole('button', { name: 'Off' }));
    expect(lastDirty()).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(savedSchedule()).toEqual({ type: 'off' });
    await waitFor(() => expect(lastDirty()).toBe(false));
  });

  test('saves a new interval and keeps the first scan time', async () => {
    const { user } = renderPage({
      type: 'interval',
      hours: 6,
      minute: 45,
      startHour: 3,
    });

    await user.click(screen.getByRole('combobox', { name: 'Frequency' }));
    await user.click(screen.getByRole('option', { name: 'Every 8 hours' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(savedSchedule()).toEqual({
      type: 'interval',
      hours: 8,
      minute: 45,
      startHour: 3,
    });
  });

  test('saves the selected days with FilterChips', async () => {
    const { user } = renderPage({
      type: 'days',
      daysOfWeek: [1, 3],
      hour: 4,
      minute: 0,
    });

    await user.click(screen.getByRole('button', { name: 'Fri' }));
    await user.click(screen.getByRole('button', { name: 'Mon' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(savedSchedule()).toEqual({
      type: 'days',
      daysOfWeek: [3, 5],
      hour: 4,
      minute: 0,
    });
  });

  test('requires at least one day and blocks Save', async () => {
    const { user } = renderPage({
      type: 'days',
      daysOfWeek: [1],
      hour: 4,
      minute: 0,
    });

    await user.click(screen.getByRole('button', { name: 'Mon' }));

    expect(screen.getByText('Pick at least one day.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  test('validates cron expressions and blocks Save when empty or wrong field count', async () => {
    const { user } = renderPage({ type: 'interval', hours: 6, minute: 30 });

    await user.click(screen.getByRole('button', { name: 'Cron' }));

    expect(screen.getByText('Enter a cron expression.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    const cronInput = screen.getByLabelText('Cron Expression');
    await user.type(cronInput, '0 4 *');
    expect(
      screen.getByText(
        'Use five fields, or six with seconds first. This one has 3.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.clear(cronInput);
    await user.type(cronInput, '0 4 * * 0');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('every label with a for target points at a control', async () => {
    const { user } = renderPage({ type: 'interval', hours: 6, minute: 30 });
    for (const mode of ['Every few hours', 'On days', 'Cron', 'Off']) {
      await user.click(screen.getByRole('button', { name: mode }));
      for (const label of document.querySelectorAll('label[for]')) {
        const target = label.getAttribute('for') ?? '';
        expect(
          document.getElementById(target),
          `${mode}: "${label.textContent}"`,
        ).not.toBeNull();
      }
    }
  });
});
