import { shellHeaderHeightCss } from '@/components/ui/patterns/AppShell';
import useStore from '@/store/index.ts';
import { renderWithProviders, screen } from '@/test/utils';
import { sizes } from '@/themeTokens.ts';
import { afterEach, describe, expect, test, vi } from 'vitest';
import SelectedProgrammingList from './SelectedProgrammingList.tsx';

vi.mock('@/hooks/settingsHooks.ts', () => ({
  useMediaSources: () => ({ data: [] }),
}));

vi.mock('@/hooks/useCustomShows.ts', () => ({
  useCustomShows: () => ({ data: [] }),
}));

describe('SelectedProgrammingList', () => {
  afterEach(() => {
    useStore.setState({ selectedMedia: [] });
  });

  test('positions the drawer close handle using the shell header CSS variable', () => {
    useStore.setState({
      selectedMedia: [
        {
          type: 'custom-show',
          customShowId: 'show-1',
          totalDuration: 0,
          programs: [],
        },
      ],
    });

    renderWithProviders(
      <SelectedProgrammingList
        isOpen={true}
        toggleOrSetSelectedProgramsDrawer={() => {}}
      />,
    );

    const closeButton = screen.getByRole('button', { name: 'Close' });
    const handlePaper = closeButton.parentElement;
    if (!handlePaper) {
      throw new Error('Expected close button to be wrapped in Paper');
    }

    const style = getComputedStyle(handlePaper);
    expect(style.position).toBe('fixed');
    expect(style.top).toBe(
      shellHeaderHeightCss(sizes.comfortable.shellBarHeight),
    );
  });
});
