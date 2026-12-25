import { renderHook } from '@testing-library/react';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import { useGetProgramsForDayFunc } from './calendarHooks.ts';

const hour = 60 * 60 * 1000;
const channelStart = dayjs('2026-06-01T06:00:00');

const state = vi.hoisted(() => ({
  channel: { startTime: 0, duration: 0 },
  programs: [] as { startTimeOffset: number; duration: number }[],
}));

vi.mock('./useChannels.ts', () => ({
  useChannelSuspense: () => ({ data: state.channel }),
}));
vi.mock('./useSuspendedStore.ts', () => ({
  useSuspendedStore: () => state.programs,
}));

function programsOn(day: string, ...hours: number[]) {
  let offset = 0;
  state.programs = hours.map((h) => {
    const program = { startTimeOffset: offset, duration: h * hour };
    offset += program.duration;
    return program;
  });
  state.channel = { startTime: +channelStart, duration: offset };

  const { result } = renderHook(() => useGetProgramsForDayFunc('channel'));
  return result
    .current(dayjs(day))
    .map(({ program, duration }) => [
      state.programs.findIndex((p) => p === (program as unknown)),
      duration / hour,
    ]);
}

describe('useGetProgramsForDayFunc', () => {
  it('shows a day that starts in the last program', () => {
    expect(programsOn('2026-06-02', 8, 8, 8)).toEqual([
      [2, 6],
      [0, 8],
      [1, 8],
      [2, 2],
    ]);
  });

  it('fills the day with a program longer than a day', () => {
    expect(programsOn('2026-06-05', 24, 24, 120)).toEqual([[2, 24]]);
  });
});
