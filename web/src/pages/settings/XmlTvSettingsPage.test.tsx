import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import { getApiXmltvSettingsQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import type { XmlTvSettings } from '@tunarr/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import XmlTvSettingsPage from './XmlTvSettingsPage.tsx';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  dirty: vi.fn(),
}));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Gen>()),
  putApiXmltvSettingsMutation: () => ({
    mutationFn: (vars: { body: XmlTvSettings }) => {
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

const baseSettings: XmlTvSettings = {
  programmingHours: 24,
  refreshHours: 4,
  outputPath: '/config/tunarr/xmltv.xml',
  enableImageCache: false,
  useShowPoster: false,
};

const renderPage = (settings: XmlTvSettings = baseSettings) =>
  renderWithProviders(<XmlTvSettingsPage />, {
    queryClient: seededQueryClient([[getApiXmltvSettingsQueryKey(), settings]]),
  });

const lastDirty = () => mocks.dirty.mock.calls.at(-1)?.[0] as boolean;

describe('XmlTvSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('edits save and return the page to clean state', async () => {
    const { user } = renderPage();

    await user.click(screen.getByLabelText('Use Show Posters'));
    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
    expect(lastDirty()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const body = (mocks.save.mock.calls[0]?.[0] as { body: XmlTvSettings })
      .body;
    expect(body).toMatchObject({
      programmingHours: 24,
      refreshHours: 4,
      outputPath: '/config/tunarr/xmltv.xml',
      useShowPoster: true,
    });

    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Unsaved changes' }),
      ).toBeNull(),
    );
    expect(lastDirty()).toBe(false);
  });

  test('Restore defaults stages default values without saving and Reset undoes it', async () => {
    const { user } = renderPage();

    await user.click(screen.getByRole('button', { name: 'Restore defaults' }));

    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Guide Length (hours)')).toHaveValue(12);
    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
    expect(
      screen.queryByRole('button', { name: 'Restore defaults' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText('Guide Length (hours)')).toHaveValue(24);
    expect(lastDirty()).toBe(false);
  });

  test('invalid hour values block Save', async () => {
    const { user } = renderPage();

    const hours = screen.getByLabelText('Guide Length (hours)');
    await user.clear(hours);
    await user.type(hours, '0');

    expect(screen.getByText('Enter at least 1 hour.')).toBeVisible();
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
