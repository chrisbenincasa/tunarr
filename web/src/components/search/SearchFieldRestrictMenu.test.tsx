import { renderWithProviders, screen } from '@/test/utils';
import type { MediaSourceContentType } from '@tunarr/types';
import type { KeywordSearchField } from '@tunarr/types/schemas';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadCatalog } from '@/i18n.ts';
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

  test('Reset and Select All in a movie library preserve hidden show/season fields', async () => {
    const onChanged = vi.fn();
    const { user } = renderWithProviders(
      <MenuHarness
        initial={new Set<KeywordSearchField>(['title'])}
        mediaType="movies"
        onChanged={onChanged}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Open' }));

    await user.click(screen.getByRole('menuitem', { name: 'Reset' }));
    expect(onChanged).toHaveBeenLastCalledWith(
      new Set(DefaultSearchRestrictKeys),
    );
    const resetFields = onChanged.mock.calls.at(
      -1,
    )?.[0] as ReadonlySet<KeywordSearchField>;
    expect(resetFields.has('show_title')).toBe(true);
    expect(resetFields.has('season_title')).toBe(true);

    await user.click(screen.getByRole('menuitem', { name: 'Select All' }));
    expect(onChanged).toHaveBeenLastCalledWith(new Set(AllSearchRestrictKeys));
    const allFields = onChanged.mock.calls.at(
      -1,
    )?.[0] as ReadonlySet<KeywordSearchField>;
    expect(allFields.has('show_title')).toBe(true);
    expect(allFields.has('season_title')).toBe(true);
    expect(allFields.has('summary')).toBe(true);
    expect(allFields.has('plot')).toBe(true);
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

describe('SearchFieldRestrictMenu in Italian', () => {
  beforeEach(async () => {
    await loadCatalog('it');
  });

  afterEach(async () => {
    await loadCatalog('en');
  });

  test('shows the field names in the UI language', async () => {
    const { user } = renderWithProviders(<MenuHarness />);
    await user.click(screen.getByRole('button', { name: 'Open' }));

    for (const name of [
      'Titolo',
      'Serie / Artista',
      'Stagione / Album',
      'Cast e troupe',
      'Tagline',
      'Trama',
    ]) {
      expect(screen.getByRole('checkbox', { name })).toBeInTheDocument();
    }
  });
});
