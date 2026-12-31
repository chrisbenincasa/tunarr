import { shellHeaderHeightCss } from '@/components/ui/patterns/AppShell';
import { renderWithProviders, screen } from '@/test/utils';
import { sizes } from '@/themeTokens.ts';
import { SnackbarProvider } from 'notistack';
import { describe, expect, test, vi } from 'vitest';
import SelectedProgrammingActions from './SelectedProgrammingActions.tsx';

vi.mock('@/hooks/programming_controls/useAddProgramming.ts', () => ({
  useAddSelectedItems: () => ({
    addSelectedItems: vi.fn(),
    isLoading: false,
  }),
}));

describe('SelectedProgrammingActions', () => {
  test('sticks below the shell header CSS variable rather than a fixed 64px offset', () => {
    const { container } = renderWithProviders(
      <SnackbarProvider>
        <SelectedProgrammingActions
          toggleOrSetSelectedProgramsDrawer={() => {}}
        />
      </SnackbarProvider>,
    );

    expect(screen.getByText(/Selected Items/i)).toBeInTheDocument();
    const toolbar = container.firstElementChild;
    expect(toolbar).not.toBeNull();
    if (!toolbar) {
      throw new Error('Expected toolbar root element');
    }
    const style = getComputedStyle(toolbar);
    expect(style.position).toBe('sticky');
    expect(style.top).toBe(
      shellHeaderHeightCss(sizes.comfortable.shellBarHeight),
    );
  });
});
