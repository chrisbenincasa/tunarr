import { renderWithProviders, screen, within } from '@/test/utils';
import { MenuItem, Select } from '@mui/material';
import type { FillerList } from '@tunarr/types';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import {
  type FillerListFormTab,
  type FillerListFormValues,
  toFillerListFormValues,
  useFillerListForm,
} from './fillerListForm.ts';
import { FillerListFormView } from './FillerListFormView.tsx';

const sampleFiller: FillerList = {
  id: 'filler-1',
  name: '90s Commercials',
  contentCount: 5,
};

const Harness = ({
  isNew = false,
  initialTab = 'programs',
  programCount = 5,
  programsDirty = false,
  onSave = vi.fn(),
}: {
  isNew?: boolean;
  initialTab?: FillerListFormTab;
  programCount?: number;
  programsDirty?: boolean;
  onSave?: (values: FillerListFormValues) => void;
}) => {
  const [defaultValues] = useState(() => toFillerListFormValues(sampleFiller));
  const form = useFillerListForm(defaultValues, async (values) => {
    await Promise.resolve();
    onSave(values);
  });

  return (
    <FillerListFormView
      form={form}
      defaultValues={defaultValues}
      isNew={isNew}
      title={isNew ? 'New Filler List' : sampleFiller.name}
      programCount={programCount}
      programsDirty={programsDirty}
      programsList={<div>Filler programs</div>}
      renderStreamSelectionProfile={({ value, onChange }) => (
        <Select
          aria-label="Stream Selection Profile"
          value={value ?? '__default__'}
          onChange={(e) =>
            onChange(e.target.value === '__default__' ? null : e.target.value)
          }
        >
          <MenuItem value="__default__">Default</MenuItem>
        </Select>
      )}
      onAddMedia={vi.fn()}
      onClearAllPrograms={vi.fn()}
      onResetPrograms={vi.fn()}
      onCancel={vi.fn()}
      initialTab={initialTab}
      layout="desktop"
    />
  );
};

describe('FillerListFormView', () => {
  test('requires at least one program before Create', () => {
    renderWithProviders(<Harness isNew programCount={0} />);

    expect(
      screen.getByText('Add at least one program to this filler list.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
  });

  test('marks General tab on empty name and blocks Save', async () => {
    const { user } = renderWithProviders(<Harness initialTab="general" />);

    await user.clear(screen.getByLabelText('Name'));
    expect(screen.getByText('Filler list name is required.')).toBeVisible();
    expect(
      within(
        screen.getByRole('tab', { name: 'General has an error' }),
      ).getByRole('img', { name: 'has an error' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('saves when dirty and valid', async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(
      <Harness programsDirty onSave={onSave} />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledOnce();
  });
});
