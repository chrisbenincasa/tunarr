import { fireEvent, renderWithProviders, screen } from '@/test/utils';
import type * as Mui from '@mui/material';
import type { PropsWithChildren } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { ProgramCalendarView } from './ProgramCalendarView.tsx';

// jsdom cannot parse the CSS variables in the calendar grid's borders
vi.mock('@mui/material', async (importOriginal) => ({
  ...(await importOriginal<typeof Mui>()),
  Grid: ({ children }: PropsWithChildren) => <div>{children}</div>,
}));

vi.mock('../../hooks/useSuspendedStore.ts', () => ({
  useSuspendedStore: (selector: (state: unknown) => unknown) =>
    selector({
      channelEditor: {
        currentEntity: { startTime: 0, duration: 0 },
        programList: [],
      },
      programLookup: {},
    }),
}));

describe('ProgramCalendarView', () => {
  test.each([
    ['next', 'December 2026', { month: 11, year: 2026 }, 'January 2027'],
    ['previous', 'January 2027', { month: 0, year: 2027 }, 'December 2026'],
    ['next', 'June 2026', { month: 5, year: 2026 }, 'July 2026'],
  ])('%s month from %s', (direction, _from, calendarState, expected) => {
    const onChange = vi.fn();
    const { rerender } = renderWithProviders(
      <ProgramCalendarView calendarState={calendarState} onChange={onChange} />,
    );

    const [previous, next] = screen.getAllByRole('button');
    fireEvent.click(direction === 'next' ? next : previous);

    rerender(
      <ProgramCalendarView
        calendarState={onChange.mock.calls[0][0]}
        onChange={onChange}
      />,
    );
    expect(screen.getByText(expected)).toBeInTheDocument();
  });
});
