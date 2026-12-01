import { renderWithProviders, screen } from '@/test/utils';
import { search } from '@tunarr/shared/util';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, test, vi } from 'vitest';
import { parseSearchQuery } from '../../hooks/useSearchQueryParser.ts';
import { SearchFilterBuilder } from './SearchFilterBuilder.tsx';
import type { SearchForm } from './SearchInput.tsx';

const LONG_QUERY =
  '(type = "movie" AND genre in ["Sci-Fi", "Space"]) AND (studio !~ "Marvel Studios" AND title != "Promare")';

const PRETTY_LONG_QUERY = [
  '(',
  '  type = "movie"',
  '  AND genre in ["Sci-Fi", "Space"]',
  ')',
  'AND (',
  '  studio !~ "Marvel Studios"',
  '  AND title != "Promare"',
  ')',
].join('\n');

function Harness({
  onSubmit,
  expression = '',
}: {
  onSubmit: (form: SearchForm) => void;
  expression?: string;
}) {
  const methods = useForm<SearchForm>({
    defaultValues: {
      keywords: '',
      filter: { type: 'text', expression },
      queryBuilderType: 'text',
    },
  });
  return (
    <form onSubmit={methods.handleSubmit(onSubmit)}>
      <FormProvider {...methods}>
        <SearchFilterBuilder />
      </FormProvider>
    </form>
  );
}

function getFilterBox() {
  return screen.getByRole('textbox', { name: 'Filter' });
}

function queryFormatButton() {
  return screen.queryByRole('button', { name: 'Format filter' });
}

describe('SearchFilterBuilder', () => {
  test('the filter box is a multi-line text area', () => {
    renderWithProviders(<Harness onSubmit={vi.fn()} />);

    expect(getFilterBox().tagName).toBe('TEXTAREA');
  });

  test('Shift+Enter adds a line and the multi-line query still parses', async () => {
    const onSubmit = vi.fn();
    const { user } = renderWithProviders(<Harness onSubmit={onSubmit} />);

    await user.type(
      getFilterBox(),
      'type = "movie"{Shift>}{Enter}{/Shift}\tAND title !~ "Scooby"',
    );

    const expression = 'type = "movie"\n\tAND title !~ "Scooby"';
    expect(getFilterBox()).toHaveValue(expression);
    expect(onSubmit).not.toHaveBeenCalled();

    const multiLine = parseSearchQuery(expression);
    const singleLine = parseSearchQuery('type = "movie" AND title !~ "Scooby"');
    if (multiLine?.type !== 'success' || singleLine?.type !== 'success') {
      throw new Error('expected both expressions to parse');
    }
    expect(search.parsedSearchToRequest(multiLine.query)).toEqual(
      search.parsedSearchToRequest(singleLine.query),
    );
  });

  test('Enter submits the search without adding a line', async () => {
    const onSubmit = vi.fn();
    const { user } = renderWithProviders(<Harness onSubmit={onSubmit} />);

    await user.type(getFilterBox(), 'type = "movie"{Enter}');

    expect(getFilterBox()).toHaveValue('type = "movie"');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      filter: { type: 'text', expression: 'type = "movie"' },
    });
  });

  test('the filter box uses the monospace font', () => {
    renderWithProviders(<Harness onSubmit={vi.fn()} />);

    // The textarea inherits its font from the input root.
    const inputRoot = getFilterBox().closest('.MuiInputBase-root');
    if (!inputRoot) {
      throw new Error('expected an input root');
    }
    expect(getComputedStyle(inputRoot).fontFamily).toContain('IBM Plex Mono');
  });

  test('short expressions have no format button', () => {
    renderWithProviders(
      <Harness onSubmit={vi.fn()} expression='type = "movie"' />,
    );

    expect(queryFormatButton()).not.toBeInTheDocument();
  });

  test('the format button is disabled when a long expression does not parse', () => {
    renderWithProviders(
      <Harness onSubmit={vi.fn()} expression={`${LONG_QUERY} AND (`} />,
    );

    expect(queryFormatButton()).toBeDisabled();
  });

  test('the format button switches between the one-line and pretty forms', async () => {
    const { user } = renderWithProviders(
      <Harness onSubmit={vi.fn()} expression={LONG_QUERY} />,
    );

    const button = queryFormatButton();
    if (!button) {
      throw new Error('expected a format button');
    }
    expect(button).toHaveAttribute('aria-pressed', 'false');

    await user.click(button);
    expect(getFilterBox()).toHaveValue(PRETTY_LONG_QUERY);
    expect(button).toHaveAttribute('aria-pressed', 'true');

    await user.click(button);
    expect(getFilterBox()).toHaveValue(LONG_QUERY);
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });
});
