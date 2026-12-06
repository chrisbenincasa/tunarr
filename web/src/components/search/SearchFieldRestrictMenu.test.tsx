import { renderWithProviders, screen } from '@/test/utils';
import type { MediaSourceContentType } from '@tunarr/types';
import type { KeywordSearchField } from '@tunarr/types/schemas';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { SearchFieldRestrictMenu } from './SearchFieldRestrictMenu';
import {
  AllSearchRestrictKeys,
  DefaultSearchRestrictKeys,
  toRestrictSearchRequestParam,
} from './searchFieldRestrict';

function MenuHarness({
  initial = DefaultSearchRestrictKeys,
  mediaType,
  onChanged,
}: {
  initial?: ReadonlySet<KeywordSearchField>;
  mediaType?: MediaSourceContentType;
  onChanged?: (fields: ReadonlySet<KeywordSearchField>) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [fields, setFields] =
    useState<ReadonlySet<KeywordSearchField>>(initial);

  return (
    <>
      <button type="button" onClick={(e) => setAnchor(e.currentTarget)}>
        Open
      </button>
      <SearchFieldRestrictMenu
        anchor={anchor}
        onClose={() => setAnchor(null)}
        searchFields={fields}
        mediaType={mediaType}
        onSearchFieldsChanged={(next) => {
          setFields(next);
          onChanged?.(next);
        }}
      />
    </>
  );
}

describe('SearchFieldRestrictMenu', () => {
  test('opens with defaults (Summary unchecked) and no React console errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user } = renderWithProviders(<MenuHarness />);

    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(screen.getByRole('checkbox', { name: 'Title' })).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: 'Show / Artist' }),
    ).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: 'Season / Album' }),
    ).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Cast & Crew' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Tagline' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Summary' })).not.toBeChecked();

    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('disables the last remaining checked checkbox so selection cannot empty', async () => {
    const onChanged = vi.fn();
    const { user } = renderWithProviders(
      <MenuHarness
        initial={new Set<KeywordSearchField>(['title'])}
        onChanged={onChanged}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Open' }));

    const titleCheckbox = screen.getByRole('checkbox', { name: 'Title' });
    expect(titleCheckbox).toBeChecked();
    expect(titleCheckbox).toBeDisabled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  test('Reset restores defaults and Select All checks all visible groups', async () => {
    const onChanged = vi.fn();
    const { user } = renderWithProviders(<MenuHarness onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Open' }));

    await user.click(screen.getByRole('menuitem', { name: 'Select All' }));
    expect(screen.getByRole('checkbox', { name: 'Summary' })).toBeChecked();

    await user.click(screen.getByRole('menuitem', { name: 'Reset' }));
    expect(screen.getByRole('checkbox', { name: 'Summary' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Title' })).toBeChecked();
  });

  test('hides Show / Artist and Season / Album in movie libraries', async () => {
    const { user } = renderWithProviders(<MenuHarness mediaType="movies" />);

    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(screen.getByRole('checkbox', { name: 'Title' })).toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', { name: 'Show / Artist' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', { name: 'Season / Album' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'Summary' }),
    ).toBeInTheDocument();
  });

  test('toRestrictSearchRequestParam returns undefined only when all visible groups are checked', () => {
    expect(toRestrictSearchRequestParam(AllSearchRestrictKeys)).toBeUndefined();
    expect(toRestrictSearchRequestParam(DefaultSearchRestrictKeys)).toEqual([
      'title',
      'show_title',
      'season_title',
      'actor',
      'director',
      'writer',
      'tagline',
    ]);
    expect(
      toRestrictSearchRequestParam(
        new Set<KeywordSearchField>([
          'title',
          'actor',
          'director',
          'writer',
          'tagline',
          'summary',
          'plot',
        ]),
        'movies',
      ),
    ).toBeUndefined();
    expect(
      toRestrictSearchRequestParam(new Set<KeywordSearchField>(), 'movies'),
    ).toEqual(['title', 'actor', 'director', 'writer', 'tagline']);
  });
});
