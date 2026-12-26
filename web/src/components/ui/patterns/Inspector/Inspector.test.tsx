import { renderWithProviders, screen } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import { Inspector } from './Inspector.tsx';

describe('Inspector', () => {
  test('renders nothing when closed', () => {
    renderWithProviders(
      <Inspector open={false} title="Test rules" onClose={vi.fn()}>
        <div>Body</div>
      </Inspector>,
    );
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  test('renders title, body, and invokes onClose', async () => {
    const onClose = vi.fn();
    const { user } = renderWithProviders(
      <Inspector open title="Test rules" onClose={onClose}>
        <div>Preview body</div>
      </Inspector>,
    );

    expect(
      screen.getByRole('complementary', { name: 'Test rules' }),
    ).toBeVisible();
    expect(screen.getByText('Preview body')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
