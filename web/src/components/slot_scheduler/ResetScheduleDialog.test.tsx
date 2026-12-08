import { renderWithProviders, screen } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import { ResetScheduleDialog } from './ResetScheduleDialog.tsx';

describe('ResetScheduleDialog', () => {
  test('renders whole-channel reset copy and invokes onConfirm and onClose', async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    const { user } = renderWithProviders(
      <ResetScheduleDialog
        open
        mode="channel"
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('Reset schedule?')).toBeInTheDocument();
    expect(
      screen.getByText(/resets every slot back to the beginning/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reset schedule' }));

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('renders single-slot reset copy when not linked', () => {
    renderWithProviders(
      <ResetScheduleDialog
        open
        mode="slot"
        linkedSlotCount={1}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Start slot over?')).toBeInTheDocument();
    expect(
      screen.getByText(/This slot will start over from the beginning/i),
    ).toBeInTheDocument();
  });

  test('warns that linked slots reset together when linkedSlotCount > 1', () => {
    renderWithProviders(
      <ResetScheduleDialog
        open
        mode="slot"
        linkedSlotCount={3}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/shares its place with 2 other linked slots/i),
    ).toBeInTheDocument();
  });
});
