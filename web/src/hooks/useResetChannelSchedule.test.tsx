import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import { renderWithProviders, screen, waitFor } from '@/test/utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useResetChannelSchedule } from './useResetChannelSchedule.ts';

const mocks = vi.hoisted(() => ({ reset: vi.fn() }));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Gen>()),
  resetChannelScheduleMutation: () => ({
    mutationFn: (vars: unknown) =>
      Promise.resolve().then(() => mocks.reset(vars)),
  }),
}));

function Probe({ slotIndex }: { slotIndex?: number }) {
  const resetSchedule = useResetChannelSchedule();
  return (
    <button
      onClick={() =>
        resetSchedule.mutate({
          path: { id: 'ch-1' },
          body: slotIndex !== undefined ? { slotIndex } : {},
        })
      }
    >
      reset
    </button>
  );
}

describe('useResetChannelSchedule', () => {
  beforeEach(() => {
    mocks.reset.mockReset();
    mocks.reset.mockResolvedValue({});
  });

  test('calls the reset endpoint for the whole channel', async () => {
    const { user } = renderWithProviders(<Probe />);

    await user.click(screen.getByRole('button', { name: 'reset' }));

    await waitFor(() => expect(mocks.reset).toHaveBeenCalled());
    expect(mocks.reset).toHaveBeenCalledWith(
      expect.objectContaining({ path: { id: 'ch-1' }, body: {} }),
    );
  });

  test('calls the reset endpoint with slotIndex for a single slot', async () => {
    const { user } = renderWithProviders(<Probe slotIndex={2} />);

    await user.click(screen.getByRole('button', { name: 'reset' }));

    await waitFor(() => expect(mocks.reset).toHaveBeenCalled());
    expect(mocks.reset).toHaveBeenCalledWith(
      expect.objectContaining({ path: { id: 'ch-1' }, body: { slotIndex: 2 } }),
    );
  });
});
