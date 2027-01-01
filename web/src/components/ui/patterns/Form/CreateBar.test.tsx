import { renderWithProviders, screen } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import { CreateBar } from './CreateBar.tsx';

const renderBar = (props: Partial<Parameters<typeof CreateBar>[0]> = {}) => {
  const onCreate = vi.fn();
  const onCancel = vi.fn();
  const view = renderWithProviders(
    <CreateBar
      title="New channel"
      onCreate={onCreate}
      onCancel={onCancel}
      layout="desktop"
      {...props}
    />,
  );
  return { ...view, onCreate, onCancel };
};

describe('CreateBar', () => {
  test('renders title and calls Create and Cancel', async () => {
    const { user, onCreate, onCancel } = renderBar();

    expect(screen.getByRole('status')).toHaveTextContent('New channel');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCreate).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  test('an error blocks Create and says why', async () => {
    const { user, onCreate } = renderBar({ errors: 1 });

    expect(screen.getByText('Fix 1 error to create.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();

    await user.keyboard('{Control>}s{/Control}');
    expect(onCreate).not.toHaveBeenCalled();
  });

  test('Ctrl+S triggers Create when there are no errors', async () => {
    const { user, onCreate } = renderBar();

    await user.keyboard('{Control>}s{/Control}');

    expect(onCreate).toHaveBeenCalledOnce();
  });

  test('disables buttons while creating', () => {
    renderBar({ creating: true });

    expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});
