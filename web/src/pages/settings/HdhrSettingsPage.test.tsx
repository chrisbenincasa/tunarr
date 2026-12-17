import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import { getApiHdhrSettingsQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import type { HdhrSettings } from '@tunarr/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import HdhrSettingsPage from './HdhrSettingsPage.tsx';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  dirty: vi.fn(),
}));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Gen>()),
  putApiHdhrSettingsMutation: () => ({
    mutationFn: (vars: { body: HdhrSettings }) => {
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

const baseSettings: HdhrSettings = {
  autoDiscoveryEnabled: true,
  tunerCount: 4,
};

const renderPage = (settings: HdhrSettings = baseSettings) =>
  renderWithProviders(<HdhrSettingsPage />, {
    queryClient: seededQueryClient([[getApiHdhrSettingsQueryKey(), settings]]),
  });

const lastDirty = () => mocks.dirty.mock.calls.at(-1)?.[0] as boolean;

describe('HdhrSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('changing SSDP shows restart notice and saves cleanly', async () => {
    const { user } = renderPage();

    expect(
      screen.queryByText('Restart Tunarr to apply the discovery change.'),
    ).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Network Discovery (SSDP)'));
    expect(
      screen.getByText('Restart Tunarr to apply the discovery change.'),
    ).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
    expect(lastDirty()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]?.[0]).toEqual({
      body: { autoDiscoveryEnabled: false, tunerCount: 4 },
    });

    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Unsaved changes' }),
      ).toBeNull(),
    );
    expect(lastDirty()).toBe(false);
  });

  test('Restore defaults stages default values and Reset restores saved values', async () => {
    const { user } = renderPage();

    await user.click(screen.getByRole('button', { name: 'Restore defaults' }));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Tuner Count')).toHaveValue(2);
    expect(
      screen.queryByRole('button', { name: 'Restore defaults' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText('Tuner Count')).toHaveValue(4);
    expect(lastDirty()).toBe(false);
  });

  test('tuner count below 1 blocks Save', async () => {
    const { user } = renderPage();

    const tuners = screen.getByLabelText('Tuner Count');
    await user.clear(tuners);
    await user.type(tuners, '0');

    expect(screen.getByText('Enter at least 1 tuner.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('every label with a for target points at a control', () => {
    renderPage();
    for (const label of document.querySelectorAll('label[for]')) {
      const target = label.getAttribute('for') ?? '';
      expect(
        document.getElementById(target),
        `"${label.textContent}"`,
      ).not.toBeNull();
    }
  });
});
