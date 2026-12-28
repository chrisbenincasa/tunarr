import { FieldRow, useFormStatus } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import { renderWithProviders, screen, within } from '@/test/utils';
import { TextField } from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { defaultNewTranscodeConfig } from './defaultNewTranscodeConfig.ts';
import { transcodeConfigFormSections } from './transcodeConfigForm.ts';
import { TranscodeConfigFormView } from './TranscodeConfigFormView.tsx';

const Harness = ({
  isNew = false,
  onSave = vi.fn(),
  onCancel = vi.fn(),
}: {
  isNew?: boolean;
  onSave?: () => void;
  onCancel?: () => void;
}) => {
  const [defaultValues] = useState(defaultNewTranscodeConfig);
  const form = useAppForm({
    defaultValues,
    onSubmit: async () => {
      await Promise.resolve();
      onSave();
    },
  });
  const status = useFormStatus(
    form,
    defaultValues,
    transcodeConfigFormSections,
  );
  const saving = useStore(form.store, (s) => s.isSubmitting);

  return (
    <TranscodeConfigFormView
      status={status}
      saving={saving}
      isNew={isNew}
      title={isNew ? 'New Transcode Config' : 'Default Config'}
      etvNextNotice={<div role="alert">ETV next warning</div>}
      generalSection={
        <form.Field name="name">
          {(field) => (
            <FieldRow label="Name" changed={!isNew && status.isChanged('name')}>
              {(ids) => (
                <TextField
                  id={ids.controlId}
                  fullWidth
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              )}
            </FieldRow>
          )}
        </form.Field>
      }
      videoSection={<div>Video options</div>}
      audioSection={<div>Audio options</div>}
      errorSection={<div>Error options</div>}
      onSubmit={() => void form.handleSubmit()}
      onReset={() => form.reset()}
      onCancel={onCancel}
      layout="desktop"
    />
  );
};

describe('TranscodeConfigFormView', () => {
  test('shows ETV next notice on edit and hides it on new', () => {
    const { rerender } = renderWithProviders(<Harness />);
    expect(screen.getByRole('alert')).toHaveTextContent('ETV next warning');

    rerender(<Harness isNew />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('shows CreateBar on new configs and calls Create and Cancel', async () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const { user } = renderWithProviders(
      <Harness isNew onSave={onSave} onCancel={onCancel} />,
    );

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledOnce();
  });

  test('tracks unsaved changes across tabs with SaveBar', async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(<Harness onSave={onSave} />);

    expect(
      screen.queryByRole('region', { name: 'Unsaved changes' }),
    ).toBeNull();

    await user.type(screen.getByLabelText('Name'), ' HD');
    await user.click(screen.getByRole('tab', { name: 'Video' }));

    expect(
      within(
        screen.getByRole('tab', { name: 'General has changes' }),
      ).getByRole('img', { name: 'has changes' }),
    ).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledOnce();
  });
});
