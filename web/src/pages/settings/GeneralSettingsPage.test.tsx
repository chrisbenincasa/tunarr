import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import {
  getApiSystemSettingsQueryKey,
  getApiSystemStateQueryKey,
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
import type { SystemSettings } from '@tunarr/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import GeneralSettingsPage from './GeneralSettingsPage.tsx';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  dirty: vi.fn(),
}));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Gen>()),
  putApiSystemSettingsMutation: () => ({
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

// useVersion compares against this build-time constant, which only Vite defines.
vi.stubGlobal('__TUNARR_VERSION__', 'v1.0.0');

const settings: SystemSettings = {
  server: { port: 8000, searchSettings: { snapshotIntervalHours: 4 } },
  logging: {
    logLevel: 'info',
    useEnvVarLevel: false,
    logsDirectory: '/logs',
    logRollConfig: {
      enabled: true,
      maxFileSizeBytes: 1000,
      rolledFileLimit: 3,
      schedule: { type: 'every', increment: 1, unit: 'day', offsetMs: 0 },
    },
  },
  backup: { configurations: [] },
};

const renderPage = (isInContainer = false) =>
  renderWithProviders(
    <LocalizationProvider dateAdapter={AdapterDayjs}>
      <GeneralSettingsPage />
    </LocalizationProvider>,
    {
      queryClient: seededQueryClient([
        [getApiSystemSettingsQueryKey(), settings],
        [getApiSystemStateQueryKey(), { isInContainer }],
        [getApiVersionQueryKey(), { tunarr: 'v1.0.0' }],
      ]),
    },
  );

const lastDirty = () => mocks.dirty.mock.calls.at(-1)?.[0] as boolean;

describe('GeneralSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('hides the port when Tunarr runs in a container', () => {
    renderPage(true);
    expect(
      screen.queryByLabelText('Server Listen Port'),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Tunarr Backend URL')).toBeVisible();
  });

  test('edits on two tabs save together, then the page is clean', async () => {
    const { user } = renderPage();

    const port = screen.getByLabelText('Server Listen Port');
    await user.clear(port);
    await user.type(port, '8001');

    await user.click(screen.getByRole('tab', { name: 'Logging' }));
    await user.click(screen.getByLabelText('Roll based on size'));

    expect(screen.getByRole('status')).toHaveTextContent(
      '2 unsaved changes on 2 tabs',
    );
    expect(
      screen.getByRole('tab', { name: /Server has changes/ }),
    ).toBeVisible();
    expect(lastDirty()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const body = (
      mocks.save.mock.calls[0]?.[0] as {
        body: {
          server: { port: number };
          logging: { logRollConfig: { maxFileSizeBytes?: number } };
        };
      }
    ).body;
    expect(body.server.port).toBe(8001);
    expect(body.logging.logRollConfig.maxFileSizeBytes).toBeUndefined();

    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Unsaved changes' }),
      ).toBeNull(),
    );
    expect(lastDirty()).toBe(false);
  });

  test('a bad URL blocks Save and marks its tab', async () => {
    const { user } = renderPage();

    await user.type(screen.getByLabelText('Tunarr Backend URL'), 'not a url');

    expect(
      screen.getByRole('tab', { name: /Server has an error/ }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('browser settings apply right away and never count toward Save', async () => {
    const { user } = renderPage();

    await user.click(screen.getByRole('tab', { name: 'This browser' }));
    await user.click(screen.getByRole('button', { name: '24-hour' }));

    expect(
      await screen.findByRole('button', { name: '24-hour', pressed: true }),
    ).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'Unsaved changes' }),
    ).toBeNull();
  });

  test('a port change notes that Tunarr needs a restart', async () => {
    const { user } = renderPage();

    expect(
      screen.queryByText('Restart Tunarr to use the new port.'),
    ).not.toBeInTheDocument();

    const port = screen.getByLabelText('Server Listen Port');
    await user.clear(port);
    await user.type(port, '8001');

    expect(
      screen.getByText('Restart Tunarr to use the new port.'),
    ).toBeVisible();
  });

  test('turning backups on shows their fields and saves a configuration', async () => {
    const { user } = renderPage();

    await user.click(screen.getByRole('tab', { name: 'Backups' }));
    expect(screen.queryByLabelText('Max Backups')).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Enable Backups'));
    const maxBackups = screen.getByLabelText('Max Backups');
    await user.clear(maxBackups);
    await user.type(maxBackups, '5');
    await user.click(screen.getByRole('combobox', { name: 'Archive Format' }));
    await user.click(screen.getByRole('option', { name: '.zip' }));

    expect(
      screen.getByRole('tab', { name: /Backups has changes/ }),
    ).toBeVisible();
    expect(lastDirty()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const body = (
      mocks.save.mock.calls[0]?.[0] as {
        body: {
          backup: {
            configurations: {
              outputs: {
                maxBackups: number;
                archiveFormat: string;
                gzip: boolean;
              }[];
            }[];
          };
        };
      }
    ).body;
    expect(body.backup.configurations).toHaveLength(1);
    expect(body.backup.configurations[0]?.outputs[0]).toMatchObject({
      maxBackups: 5,
      archiveFormat: 'zip',
      gzip: false,
    });
  });

  test('every label with a for target points at a control on every tab', async () => {
    const { user } = renderPage();

    await user.click(screen.getByRole('tab', { name: 'Backups' }));
    await user.click(screen.getByLabelText('Enable Backups'));

    for (const tab of ['Server', 'Logging', 'Backups', 'This browser']) {
      await user.click(screen.getByRole('tab', { name: new RegExp(tab) }));
      for (const label of document.querySelectorAll('label[for]')) {
        const target = label.getAttribute('for') ?? '';
        expect(
          document.getElementById(target),
          `${tab}: "${label.textContent}"`,
        ).not.toBeNull();
      }
    }
  });

  test('Reset puts every tab back', async () => {
    const { user } = renderPage();

    await user.click(screen.getByRole('tab', { name: 'Logging' }));
    await user.click(screen.getByLabelText('Enable Log File Rolling'));
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    expect(screen.getByLabelText('Enable Log File Rolling')).toBeChecked();
    expect(lastDirty()).toBe(false);
  });
});
