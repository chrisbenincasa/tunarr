import { renderWithProviders, screen } from '@/test/utils';
import { describe, expect, test } from 'vitest';
import { FieldRow } from './FieldRow.tsx';

describe('FieldRow', () => {
  test('labels the control and links its help and error', () => {
    renderWithProviders(
      <FieldRow label="Port" help="Where the server listens." error="Too big.">
        {(ids) => (
          <input
            id={ids.controlId}
            aria-describedby={`${ids.helpId} ${ids.errorId}`}
          />
        )}
      </FieldRow>,
    );

    const input = screen.getByLabelText('Port');
    expect(input).toHaveAccessibleDescription(
      'Where the server listens. Too big.',
    );
  });

  test('shows the Changed tag only when asked', () => {
    const { rerender } = renderWithProviders(
      <FieldRow label="Port">
        <input />
      </FieldRow>,
    );
    expect(screen.queryByText('Changed')).not.toBeInTheDocument();

    rerender(
      <FieldRow label="Port" changed>
        <input />
      </FieldRow>,
    );
    expect(screen.getByText('Changed')).toBeVisible();
  });
});
