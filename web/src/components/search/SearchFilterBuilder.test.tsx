import { renderWithProviders, screen } from '@/test/utils';
import { fireEvent } from '@testing-library/react';
import type { FormEvent } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, test, vi } from 'vitest';
import { SearchFilterBuilder } from './SearchFilterBuilder';
import type { SearchForm } from './SearchInput';

const LONG_FILTER =
  '(type = "movie" AND genre in ["Sci-Fi", "Space"]) AND (studio !~ "Marvel Studios" AND title != "Promare")';

function Harness({
  expression,
  onSubmit,
  withForm = true,
}: {
  expression: string;
  onSubmit?: () => void;
  withForm?: boolean;
}) {
  const formMethods = useForm<SearchForm>({
    defaultValues: {
      keywords: '',
      filter: { type: 'text', expression },
      queryBuilderType: 'text',
    },
    mode: 'onChange',
  });
  const builder = (
    <FormProvider {...formMethods}>
      <SearchFilterBuilder />
    </FormProvider>
  );
  if (!withForm) {
    return builder;
  }
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      {builder}
    </form>
  );
}

function filterBox() {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Filter' });
}

// jsdom does not implement requestSubmit.
function stubRequestSubmit() {
  return vi
    .spyOn(HTMLFormElement.prototype, 'requestSubmit')
    .mockImplementation(function (this: HTMLFormElement) {
      fireEvent.submit(this);
    });
}

describe('SearchFilterBuilder', () => {
  test('renders the filter as a multi-line box', () => {
    renderWithProviders(<Harness expression="" />);
    expect(filterBox().tagName).toBe('TEXTAREA');
  });

  test('Shift+Enter inserts a newline without submitting', async () => {
    stubRequestSubmit();
    const onSubmit = vi.fn();
    const { user } = renderWithProviders(
      <Harness expression="" onSubmit={onSubmit} />,
    );

    await user.click(filterBox());
    await user.keyboard('type = "movie"{Shift>}{Enter}{/Shift}AND year > 1980');

    expect(filterBox().value).toBe('type = "movie"\nAND year > 1980');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('Enter submits the form without inserting a newline', async () => {
    stubRequestSubmit();
    const onSubmit = vi.fn();
    const { user } = renderWithProviders(
      <Harness expression="" onSubmit={onSubmit} />,
    );

    await user.click(filterBox());
    await user.keyboard('type = "movie"{Enter}');

    expect(filterBox().value).toBe('type = "movie"');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('Enter outside a form inserts no newline', async () => {
    const { user } = renderWithProviders(
      <Harness expression="" withForm={false} />,
    );

    await user.click(filterBox());
    await user.keyboard('type = "movie"{Enter}');

    expect(filterBox().value).toBe('type = "movie"');
  });

  test('hides the format button for short filters', () => {
    renderWithProviders(<Harness expression='type = "movie"' />);
    expect(
      screen.queryByRole('button', { name: 'Format filter' }),
    ).not.toBeInTheDocument();
  });

  test('disables the format button when a long filter does not parse', () => {
    renderWithProviders(<Harness expression={`${LONG_FILTER} AND (`} />);
    expect(
      screen.getByRole('button', { name: 'Format filter' }),
    ).toBeDisabled();
  });

  test('format button switches a long filter between indented and one-line forms', async () => {
    const { user } = renderWithProviders(<Harness expression={LONG_FILTER} />);
    const button = screen.getByRole('button', { name: 'Format filter' });
    expect(button).toHaveAttribute('aria-pressed', 'false');

    await user.click(button);
    expect(filterBox().value).toBe(
      [
        '(',
        '  type = "movie"',
        '  AND genre in ["Sci-Fi", "Space"]',
        ')',
        'AND (',
        '  studio !~ "Marvel Studios"',
        '  AND title != "Promare"',
        ')',
      ].join('\n'),
    );
    expect(button).toHaveAttribute('aria-pressed', 'true');

    await user.click(button);
    expect(filterBox().value).toBe(LONG_FILTER);
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });
});
