import { renderWithProviders, screen, within } from '@/test/utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppShell } from './AppShell.tsx';
import { resolveActiveNav } from './navModel.ts';
import { StoryRouter } from './storyComponents.tsx';
import { storyNav } from './storyFixtures.tsx';

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function renderShell(path: string, layout: 'desktop' | 'phone' = 'desktop') {
  return renderWithProviders(
    <StoryRouter path={path}>
      <AppShell
        nav={storyNav}
        active={resolveActiveNav(storyNav, path)}
        layout={layout}
        isDark={false}
        onToggleColorScheme={() => {}}
        onOpenSearch={() => {}}
        searchShortcut="⌘K"
        renderHelpMenu={() => null}
      >
        <div>Page content</div>
      </AppShell>
    </StoryRouter>,
  );
}

describe('AppShell', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('renders section tabs inside the sticky header on desktop', async () => {
    renderShell('/settings/ffmpeg', 'desktop');

    const header = await screen.findByRole('banner');
    expect(getComputedStyle(header).position).toBe('sticky');
    expect(getComputedStyle(header).top).toBe('0px');

    const sectionNav = within(header).getByRole('navigation', {
      name: 'Settings',
    });
    expect(
      within(sectionNav).getByRole('link', { name: 'FFmpeg' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('renders section chips inside the sticky header on phone', async () => {
    renderShell('/library/fillers', 'phone');

    const header = await screen.findByRole('banner');
    expect(getComputedStyle(header).position).toBe('sticky');
    expect(getComputedStyle(header).top).toBe('0px');

    const sectionNav = within(header).getByRole('navigation', {
      name: 'Library',
    });
    expect(
      within(sectionNav).getByRole('link', { name: 'Filler Lists' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('omits secondary nav when the active section has no pages', async () => {
    renderShell('/guide', 'desktop');

    const header = await screen.findByRole('banner');
    expect(
      within(header).queryByRole('navigation', { name: 'Guide' }),
    ).not.toBeInTheDocument();
  });
});
