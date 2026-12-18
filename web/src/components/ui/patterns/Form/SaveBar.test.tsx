import { renderWithProviders, screen } from '@/test/utils';
import { loadCatalog } from '@/i18n.ts';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SaveBar } from './SaveBar.tsx';

const renderBar = (props: Partial<Parameters<typeof SaveBar>[0]> = {}) => {
  const onSave = vi.fn();
  const onReset = vi.fn();
  const view = renderWithProviders(
    <SaveBar
      changes={1}
      onSave={onSave}
      onReset={onReset}
      layout="desktop"
      {...props}
    />,
  );
  return { ...view, onSave, onReset };
};

describe('SaveBar', () => {
  test('stays hidden until something changes', () => {
    renderBar({ changes: 0 });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  test('counts changes, and names the tabs only when there are several', () => {
    const { rerender } = renderBar({ changes: 1, changedSections: 1 });
    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');

    rerender(
      <SaveBar
        changes={3}
        changedSections={2}
        onSave={() => {}}
        onReset={() => {}}
        layout="desktop"
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      '3 unsaved changes on 2 tabs',
    );
  });

  test('Save and Reset call back', async () => {
    const { user, onSave, onReset } = renderBar();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    expect(onSave).toHaveBeenCalledOnce();
    expect(onReset).toHaveBeenCalledOnce();
  });

  test('an error blocks Save and says why', async () => {
    const { user, onSave } = renderBar({ changes: 2, errors: 1 });

    expect(screen.getByText('Fix 1 error to save.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.keyboard('{Control>}s{/Control}');
    expect(onSave).not.toHaveBeenCalled();
  });

  test('Ctrl+S saves while the bar shows', async () => {
    const { user, onSave } = renderBar();

    await user.keyboard('{Control>}s{/Control}');

    expect(onSave).toHaveBeenCalledOnce();
  });

  test('Ctrl+S does nothing once the changes are gone', async () => {
    const { user, onSave } = renderBar({ changes: 0 });

    await user.keyboard('{Control>}s{/Control}');

    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('SaveBar in Italian', () => {
  beforeEach(async () => {
    await loadCatalog('it');
  });

  afterEach(async () => {
    await loadCatalog('en');
  });

  test('names its region in the UI language for screen readers', () => {
    renderBar();
    expect(
      screen.getByRole('region', { name: 'Modifiche non salvate' }),
    ).toBeInTheDocument();
  });
});
