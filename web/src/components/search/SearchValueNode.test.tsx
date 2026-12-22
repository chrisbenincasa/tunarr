import { renderWithProviders, screen, within } from '@/test/utils';
import type { UserEvent } from '@testing-library/user-event';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { describe, expect, test } from 'vitest';
import type { SearchForm } from './SearchInput.tsx';
import { SearchValueNode } from './SearchValueNode.tsx';

function FormValue() {
  const value = useWatch<SearchForm>({
    name: 'filter.filter.children.0.fieldSpec.value',
  });
  return <output data-testid="form-value">{JSON.stringify(value)}</output>;
}

function Harness() {
  const methods = useForm<SearchForm>({
    defaultValues: {
      keywords: '',
      queryBuilderType: 'click',
      filter: {
        type: 'structured',
        filter: {
          type: 'op',
          op: 'and',
          children: [
            {
              type: 'value',
              fieldSpec: { key: 'title', type: 'string', op: '=', value: [] },
            },
          ],
        },
      },
    },
  });
  return (
    <FormProvider {...methods}>
      <SearchValueNode
        formKey="filter.filter.children.0"
        index={0}
        depth={0}
        only
        remove={() => {}}
      />
      <FormValue />
    </FormProvider>
  );
}

function fieldSelect() {
  return screen.getAllByRole('combobox')[0];
}

function operatorSelect() {
  return screen.getAllByRole('combobox')[1];
}

async function choose(
  user: UserEvent,
  select: HTMLElement | undefined,
  option: string,
) {
  if (!select) {
    throw new Error('select not rendered');
  }
  await user.click(select);
  const listbox = await screen.findByRole('listbox');
  await user.click(within(listbox).getByRole('option', { name: option }));
}

describe('SearchValueNode operator dropdown', () => {
  test('shows the chosen operator before any Field change', async () => {
    const { user } = renderWithProviders(<Harness />);

    await choose(user, operatorSelect(), 'contains');

    expect(operatorSelect()).toHaveTextContent('contains');
  });

  test('shows the chosen operator after the Field changes', async () => {
    const { user } = renderWithProviders(<Harness />);

    await choose(user, fieldSelect(), 'Show Title');
    expect(fieldSelect()).toHaveTextContent('Show Title');

    await choose(user, operatorSelect(), 'contains');
    expect(operatorSelect()).toHaveTextContent('contains');

    await choose(user, operatorSelect(), 'starts with');
    expect(operatorSelect()).toHaveTextContent('starts with');
  });

  test('a Field change resets the shown operator to =', async () => {
    const { user } = renderWithProviders(<Harness />);

    await choose(user, operatorSelect(), 'contains');
    await choose(user, fieldSelect(), 'Show Title');

    expect(operatorSelect()).toHaveTextContent('=');
    expect(operatorSelect()).not.toHaveTextContent('contains');
  });

  test.each(['Summary', 'Tagline'])(
    'allows selecting %s as a string field with contains',
    async (fieldLabel) => {
      const { user } = renderWithProviders(<Harness />);

      await choose(user, fieldSelect(), fieldLabel);
      expect(fieldSelect()).toHaveTextContent(fieldLabel);

      await choose(user, operatorSelect(), 'contains');
      expect(operatorSelect()).toHaveTextContent('contains');
    },
  );
});

describe('SearchValueNode numeric values', () => {
  test.each(['Audience Rating', 'Critic Rating'])(
    'keeps a decimal typed into %s',
    async (fieldLabel) => {
      const { user } = renderWithProviders(<Harness />);
      await choose(user, fieldSelect(), fieldLabel);

      const input = screen.getByRole('textbox', { name: 'Value' });
      await user.clear(input);
      await user.type(input, '7.5');

      expect(input).toHaveValue('7.5');
      expect(screen.getByTestId('form-value')).toHaveTextContent('7.5');
    },
  );

  test('keeps whole numbers for Minutes', async () => {
    const { user } = renderWithProviders(<Harness />);
    await choose(user, fieldSelect(), 'Minutes');

    const input = screen.getByRole('textbox', { name: 'Value' });
    await user.clear(input);
    await user.type(input, '45');

    expect(input).toHaveValue('45');
    expect(screen.getByTestId('form-value')).toHaveTextContent('2700000');
  });

  test('shows the stored value again after a cleared field loses focus', async () => {
    const { user } = renderWithProviders(<Harness />);
    await choose(user, fieldSelect(), 'Audience Rating');

    const input = screen.getByRole('textbox', { name: 'Value' });
    await user.clear(input);
    await user.type(input, '8.25');
    await user.clear(input);
    expect(input).toHaveValue('');

    await user.tab();

    expect(input).toHaveValue('8.25');
    expect(screen.getByTestId('form-value')).toHaveTextContent('8.25');
  });
});
