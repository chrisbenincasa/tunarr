import { renderWithProviders, screen, within } from '@/test/utils';
import { sizes } from '@/themeTokens.ts';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppShell } from './AppShell.tsx';
import { resolveActiveNav } from './navModel.ts';
import {
  ShellHeaderHeightCssVar,
  readShellHeaderHeight,
  shellHeaderHeight,
  shellHeaderHeightCss,
} from './shellLayout.ts';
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

function shellHeaderHeightVar(header: HTMLElement): string {
  const shellRoot = header.parentElement;
  if (!shellRoot) {
    throw new Error('Expected header to have a parent shell element');
  }
  return getComputedStyle(shellRoot).getPropertyValue(ShellHeaderHeightCssVar);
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
    expect(getComputedStyle(header).borderBottomWidth).toBe('0px');
    expect(shellHeaderHeightVar(header)).toBe('107px');

    const sectionNav = within(header).getByRole('navigation', {
      name: 'Settings',
    });
    expect(getComputedStyle(sectionNav).borderBottomWidth).toBe('1px');
    expect(getComputedStyle(sectionNav).borderTopWidth).not.toBe('1px');
    expect(
      within(sectionNav).getByRole('link', { name: 'FFmpeg' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('renders section chips inside the sticky header on phone', async () => {
    renderShell('/library/fillers', 'phone');

    const header = await screen.findByRole('banner');
    expect(getComputedStyle(header).position).toBe('sticky');
    expect(getComputedStyle(header).top).toBe('0px');
    expect(getComputedStyle(header).borderBottomWidth).toBe('0px');
    expect(shellHeaderHeightVar(header)).toBe('114px');

    const sectionNav = within(header).getByRole('navigation', {
      name: 'Library',
    });
    expect(getComputedStyle(sectionNav).borderTopWidth).toBe('1px');
    expect(getComputedStyle(sectionNav).borderBottomWidth).toBe('1px');
    expect(
      within(sectionNav).getByRole('link', { name: 'Filler Lists' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('omits secondary nav and keeps header divider when the active section has no pages', async () => {
    renderShell('/guide', 'desktop');

    const header = await screen.findByRole('banner');
    expect(getComputedStyle(header).borderBottomWidth).toBe('1px');
    expect(shellHeaderHeightVar(header)).toBe('65px');
    expect(
      within(header).queryByRole('navigation', { name: 'Guide' }),
    ).not.toBeInTheDocument();
  });

  test('sets phone header height without section pages', async () => {
    renderShell('/guide', 'phone');

    const header = await screen.findByRole('banner');
    expect(getComputedStyle(header).borderBottomWidth).toBe('1px');
    expect(shellHeaderHeightVar(header)).toBe('57px');
  });
});

describe('readShellHeaderHeight', () => {
  // jsdom does not inherit custom properties, so the stories check
  // inheritance in a real browser.
  test('parses the variable set on an element', () => {
    const el = document.createElement('div');
    el.style.setProperty(ShellHeaderHeightCssVar, '107px');
    expect(readShellHeaderHeight(el, 0)).toBe(107);
  });

  test('falls back outside the shell', () => {
    expect(readShellHeaderHeight(document.createElement('div'), 64)).toBe(64);
  });
});

describe('shellHeaderHeight', () => {
  test('computes desktop and phone header heights across densities', () => {
    expect(
      shellHeaderHeight(sizes.comfortable, {
        phone: false,
        hasSectionPages: false,
      }),
    ).toBe(65);
    expect(
      shellHeaderHeight(sizes.comfortable, {
        phone: false,
        hasSectionPages: true,
      }),
    ).toBe(107);
    expect(
      shellHeaderHeight(sizes.dense, { phone: false, hasSectionPages: false }),
    ).toBe(49);
    expect(
      shellHeaderHeight(sizes.dense, { phone: false, hasSectionPages: true }),
    ).toBe(83);
    expect(
      shellHeaderHeight(sizes.comfortable, {
        phone: true,
        hasSectionPages: false,
      }),
    ).toBe(57);
    expect(
      shellHeaderHeight(sizes.comfortable, {
        phone: true,
        hasSectionPages: true,
      }),
    ).toBe(114);
    expect(shellHeaderHeightCss(64)).toBe(
      `var(${ShellHeaderHeightCssVar}, 64px)`,
    );
  });
});
