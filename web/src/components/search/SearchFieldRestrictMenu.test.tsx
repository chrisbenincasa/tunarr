import { renderWithProviders, screen } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import {
  AllSearchRestrictKeys,
  SearchFieldRestrictMenu,
} from './SearchFieldRestrictMenu.tsx';

describe('SearchFieldRestrictMenu', () => {
  test('exposes summary, plot, and tagline as separate restrict keys', () => {
    expect(AllSearchRestrictKeys.has('summary')).toBe(true);
    expect(AllSearchRestrictKeys.has('plot')).toBe(true);
    expect(AllSearchRestrictKeys.has('tagline')).toBe(true);
  });

  test('renders Summary, Plot, and Tagline options and toggles each independently', async () => {
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    const onSearchFieldsChanged = vi.fn();

    const { user } = renderWithProviders(
      <SearchFieldRestrictMenu
        anchor={anchor}
        onClose={() => {}}
        searchFields={new Set(['title'])}
        onSearchFieldsChanged={onSearchFieldsChanged}
        mediaType="movies"
      />,
    );

    expect(screen.getByLabelText('Summary')).toBeInTheDocument();
    expect(screen.getByLabelText('Plot')).toBeInTheDocument();
    expect(screen.getByLabelText('Tagline')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Plot'));
    expect(onSearchFieldsChanged).toHaveBeenCalledWith(
      new Set(['title', 'plot']),
    );

    await user.click(screen.getByLabelText('Tagline'));
    expect(onSearchFieldsChanged).toHaveBeenCalledWith(
      new Set(['title', 'tagline']),
    );

    anchor.remove();
  });
});
