import {
  ShellHeaderHeightCssVar,
  shellHeaderHeightCss,
} from '@/components/ui/patterns/AppShell';
import { renderWithProviders, screen } from '@/test/utils';
import { sizes } from '@/themeTokens.ts';
import type {
  InfiniteData,
  UseInfiniteQueryResult,
} from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MediaItemGrid } from './MediaItemGrid.tsx';

type TestItem = {
  id: string;
  label: string;
};

type TestPage = {
  items: TestItem[];
  total: number;
};

class MockObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function createInfiniteQuery(
  items: TestItem[],
  overrides: Partial<UseInfiniteQueryResult<InfiniteData<TestPage>>> = {},
): UseInfiniteQueryResult<InfiniteData<TestPage>> {
  return {
    data: {
      pages: [{ items, total: items.length }],
      pageParams: [0],
    },
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    ...overrides,
  } as unknown as UseInfiniteQueryResult<InfiniteData<TestPage>>;
}

describe('MediaItemGrid', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', MockObserver);
    vi.stubGlobal('IntersectionObserver', MockObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('positions the loading progress bar below the shell header CSS variable', () => {
    const items: TestItem[] = [{ id: '1', label: 'Item 1' }];

    renderWithProviders(
      <MediaItemGrid<TestPage, TestItem>
        infiniteQuery={createInfiniteQuery(items, { isLoading: true })}
        getPageDataSize={(page) => ({
          total: page.total,
          size: page.items.length,
        })}
        extractItems={(page) => page.items}
        getItemKey={(item) => item.id}
        renderNestedGrid={() => null}
        renderGridItem={({ item, ref }) => (
          <div ref={ref} key={item.id}>
            {item.label}
          </div>
        )}
      />,
    );

    const progressBar = screen.getByRole('progressbar');
    const style = getComputedStyle(progressBar);
    expect(style.position).toBe('sticky');
    expect(style.top).toBe(
      `calc(${shellHeaderHeightCss(sizes.comfortable.shellBarHeight)} + 60.5px)`,
    );
  });

  test('scrolls opened grid items below the inherited shell header height', async () => {
    const scrollToSpy = vi
      .spyOn(window, 'scrollTo')
      .mockImplementation(() => {});

    const items: TestItem[] = [
      { id: '0', label: 'Item 0' },
      { id: '1', label: 'Item 1' },
    ];

    const headerHeight = 107;
    const itemTop = 500;

    const { user } = renderWithProviders(
      <MediaItemGrid<TestPage, TestItem>
        infiniteQuery={createInfiniteQuery(items)}
        getPageDataSize={(page) => ({
          total: page.total,
          size: page.items.length,
        })}
        extractItems={(page) => page.items}
        getItemKey={(item) => item.id}
        renderNestedGrid={() => null}
        renderGridItem={({ item, index, moveModal, ref }) => (
          <div ref={ref}>
            <button type="button" onClick={() => moveModal(index, item)}>
              {item.label}
            </button>
          </div>
        )}
      />,
    );

    const secondItemButton = screen.getByRole('button', { name: 'Item 1' });
    const secondItemWrapper = secondItemButton.parentElement;
    if (!secondItemWrapper) {
      throw new Error('Expected grid item wrapper element');
    }

    // jsdom does not inherit CSS custom properties from ancestors, so set it
    // directly on the grid item element to simulate being inside AppShell.
    secondItemWrapper.style.setProperty(
      ShellHeaderHeightCssVar,
      `${headerHeight}px`,
    );

    vi.spyOn(secondItemWrapper, 'getBoundingClientRect').mockReturnValue({
      top: itemTop,
      bottom: itemTop + 100,
      left: 0,
      right: 160,
      width: 160,
      height: 100,
      x: 0,
      y: itemTop,
      toJSON: () => ({}),
    });

    await user.click(secondItemButton);

    expect(scrollToSpy).toHaveBeenCalledWith({
      top: itemTop - headerHeight - 60.5,
      behavior: 'smooth',
    });
  });
});
