import { describe, expect, it } from 'vitest';
import { findProgramIndexAt } from './programCalendarUtil.ts';

describe('findProgramIndexAt', () => {
  const programs = [
    { startTimeOffset: 0, duration: 100 },
    { startTimeOffset: 100, duration: 200 },
    { startTimeOffset: 300, duration: 200 },
  ];

  it.each([
    [0, 0],
    [99, 0],
    [100, 1],
    [299, 1],
  ])('finds the program playing at %i', (progress, index) => {
    expect(findProgramIndexAt(programs, progress)).toBe(index);
  });

  it.each([300, 450])('finds the last program at %i', (progress) => {
    expect(findProgramIndexAt(programs, progress)).toBe(2);
  });

  it('returns null outside the lineup', () => {
    expect(findProgramIndexAt(programs, -1)).toBeNull();
    expect(findProgramIndexAt(programs, 501)).toBeNull();
    expect(findProgramIndexAt([], 0)).toBeNull();
  });

  it('always finds a single program', () => {
    expect(findProgramIndexAt([programs[0]], 5000)).toBe(0);
  });
});
