import { renderWithProviders, screen } from '@/test/utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import useStore from '../../store/index.ts';
import { DefaultSearchRestrictKeys } from './searchFieldRestrict.ts';

const navigateMock = vi.fn();
let currentPathname = '/search';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...actual,
    useNavigate: () => navigateMock,
    useRouterState: ({
      select,
    }: {
      select: (state: { location: { pathname: string } }) => unknown;
    }) => select({ location: { pathname: currentPathname } }),
  };
});

vi.mock('./SearchFilterBuilder.tsx', () => ({
  SearchFilterBuilder: () => null,
}));

vi.mock('../smart_collections/CreateSmartCollectionDialog.tsx', () => ({
  CreateSmartCollectionDialog: () => null,
}));

import { SearchInput } from './SearchInput.tsx';

describe('SearchInput', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    currentPathname = '/search';
    useStore.setState((state) => {
      state.currentSearchRequest = null;
      state.searchRestrictFields = [...DefaultSearchRestrictKeys];
    });
  });

  test('navigates /search fields param and preserves active keyword when toggling restrictions', async () => {
    const { user } = renderWithProviders(<SearchInput />);

    const keywordsInput = screen.getByLabelText('Keywords');
    await user.type(keywordsInput, 'matrix{Enter}');

    expect(useStore.getState().currentSearchRequest).toEqual({
      query: 'matrix',
      filter: undefined,
      restrictSearchTo: [...DefaultSearchRestrictKeys],
    });

    await user.click(
      screen.getByRole('button', { name: 'Restrict search fields' }),
    );
    await user.click(screen.getByRole('checkbox', { name: 'Tagline' }));

    expect(useStore.getState().currentSearchRequest).toEqual({
      query: 'matrix',
      filter: undefined,
      restrictSearchTo: [
        'title',
        'show_title',
        'season_title',
        'actor',
        'director',
        'writer',
      ],
    });
    expect(navigateMock).toHaveBeenCalledTimes(1);
    const firstCall = navigateMock.mock.calls[0]?.[0] as {
      to: string;
      replace: boolean;
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(firstCall.to).toBe('/search');
    expect(firstCall.replace).toBe(true);
    expect(firstCall.search({ other: '1' })).toEqual({
      other: '1',
      fields: 'title,show_title,season_title,actor,director,writer',
    });

    await user.click(screen.getByRole('menuitem', { name: 'Select All' }));

    expect(useStore.getState().currentSearchRequest).toEqual({
      query: 'matrix',
      filter: undefined,
      restrictSearchTo: undefined,
    });
    const secondCall = navigateMock.mock.calls[1]?.[0] as {
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(secondCall.search({ fields: 'title' })).toEqual({
      fields: undefined,
    });
  });

  test('does not navigate when toggling restrictions outside /search', async () => {
    currentPathname = '/media_sources/123';
    const { user } = renderWithProviders(<SearchInput mediaType="movies" />);

    await user.click(
      screen.getByRole('button', { name: 'Restrict search fields' }),
    );
    await user.click(screen.getByRole('checkbox', { name: 'Summary' }));

    expect(navigateMock).not.toHaveBeenCalled();
    expect(useStore.getState().searchRestrictFields).toContain('summary');
  });
});
