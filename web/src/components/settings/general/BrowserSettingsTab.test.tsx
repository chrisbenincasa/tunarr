import { renderWithProviders, screen, within } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import { BrowserSettingsTab } from './BrowserSettingsTab.tsx';

const renderTab = (showPseudoLocale = false) => {
  const onLocaleChange = vi.fn();
  const view = renderWithProviders(
    <BrowserSettingsTab
      locale="en"
      timeFormat="auto"
      density="comfortable"
      onLocaleChange={onLocaleChange}
      onTimeFormatChange={vi.fn()}
      onDensityChange={vi.fn()}
      showPseudoLocale={showPseudoLocale}
    />,
  );
  return { ...view, onLocaleChange };
};

const languageNames = async (user: ReturnType<typeof renderTab>['user']) => {
  await user.click(screen.getByRole('combobox', { name: 'Language' }));
  return within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent);
};

describe('BrowserSettingsTab', () => {
  test('offers every supported language, and picking one applies it', async () => {
    const { user, onLocaleChange } = renderTab();

    expect(await languageNames(user)).toEqual([
      'English',
      'Español',
      'Français',
      'Italiano',
      '简体中文',
    ]);

    await user.click(screen.getByRole('option', { name: 'Italiano' }));
    expect(onLocaleChange).toHaveBeenCalledWith('it');
  });

  test('adds the pseudo-locale only when asked', async () => {
    const { user } = renderTab(true);

    expect(await languageNames(user)).toContain('pseudo-LOCALE (dev)');
  });
});
