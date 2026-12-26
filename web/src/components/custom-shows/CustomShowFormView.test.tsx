import { renderWithProviders, screen, within } from '@/test/utils';
import { MenuItem, Select } from '@mui/material';
import type { CustomShow } from '@tunarr/types';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import {
  type CustomShowFormTab,
  type CustomShowFormValues,
  toCustomShowFormValues,
  useCustomShowForm,
} from './customShowForm.ts';
import { CustomShowFormView } from './CustomShowFormView.tsx';

const sampleShow: CustomShow = {
  id: 'show-1',
  name: 'Friday Night Sci-Fi',
  contentCount: 3,
  schedulableContentCount: 3,
  totalDuration: 3_600_000,
  isSyncing: false,
};

const Harness = ({
  isNew = false,
  initialTab = 'programs',
  programCount = 3,
  programsDirty = false,
  onSave = vi.fn(),
  onCancel = vi.fn(),
}: {
  isNew?: boolean;
  initialTab?: CustomShowFormTab;
  programCount?: number;
  programsDirty?: boolean;
  onSave?: (values: CustomShowFormValues) => void;
  onCancel?: () => void;
}) => {
  const [defaultValues] = useState(() => toCustomShowFormValues(sampleShow));
  const form = useCustomShowForm(defaultValues, async (values) => {
    await Promise.resolve();
    onSave(values);
  });

  return (
    <CustomShowFormView
      form={form}
      defaultValues={defaultValues}
      isNew={isNew}
      title={isNew ? 'New Playlist' : sampleShow.name}
      isSynced={false}
      programCount={programCount}
      programsDirty={programsDirty}
      mediaSources={[]}
      externalPlaylists={[]}
      programsList={<div>Programs list</div>}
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
      onResetPrograms={vi.fn()}
      onCancel={onCancel}
      initialTab={initialTab}
      layout="desktop"
    />
  );
};

describe('CustomShowFormView', () => {
  test('blocks Create when playlist has no programs and sync is off', async () => {
    const onSave = vi.fn();
    renderWithProviders(<Harness isNew programCount={0} onSave={onSave} />);

    expect(
      screen.getByText(
        'Add at least one program or enable external playlist sync.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
  });

  test('marks General tab on invalid name and blocks Save', async () => {
    const { user } = renderWithProviders(<Harness initialTab="general" />);

    await user.clear(screen.getByLabelText('Name'));
    expect(screen.getByText('Playlist name is required.')).toBeVisible();
    expect(
      within(
        screen.getByRole('tab', { name: 'General has an error' }),
      ).getByRole('img', { name: 'has an error' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('shows SaveBar when programs are dirty and submits valid changes', async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(
      <Harness programsDirty onSave={onSave} />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledOnce();
  });
});
