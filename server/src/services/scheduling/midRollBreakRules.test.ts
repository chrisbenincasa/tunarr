import type { MidRollBreakRule, MidRollConfig } from '@tunarr/types/api';
import { range } from 'lodash-es';
import { describe, expect, test } from 'vitest';
import type { ChapterInfo } from './midRollBreakRules.ts';
import { resolveBreakPoints } from './midRollBreakRules.ts';

const oneMin = 60 * 1000;

type ChaptersRule = Extract<MidRollBreakRule, { type: 'chapters' }>;

function config(
  rule: Partial<ChaptersRule> = {},
  overrides: Partial<MidRollConfig> = {},
): MidRollConfig {
  return {
    breakRule: {
      type: 'chapters',
      chapterTypes: ['chapter'],
      selection: 'spread',
      ...rule,
    },
    breakDurationMs: oneMin,
    maxBreaks: 0,
    minProgramDurationMs: 0,
    tailBufferMs: 0,
    strategy: 'eager',
    ...overrides,
  };
}

// Back-to-back chapters that end at the given minutes.
function chaptersEndingAt(...endMins: number[]): ChapterInfo[] {
  return endMins.map((end, i) => ({
    chapterType: 'chapter',
    startTime: (endMins[i - 1] ?? 0) * oneMin,
    endTime: end * oneMin,
  }));
}

function marker(
  chapterType: 'intro' | 'outro',
  startMin: number,
  endMin: number,
): ChapterInfo {
  return {
    chapterType,
    startTime: startMin * oneMin,
    endTime: endMin * oneMin,
  };
}

function breakMinutes(
  durationMin: number,
  midRoll: MidRollConfig,
  options?: Parameters<typeof resolveBreakPoints>[2],
) {
  return (
    resolveBreakPoints(durationMin * oneMin, midRoll, options)?.map(
      ({ offsetMs }) => offsetMs / oneMin,
    ) ?? null
  );
}

describe('chapters rule', () => {
  test('breaks at the end of every chapter but the last', () => {
    expect(
      breakMinutes(40, config(), { chapters: chaptersEndingAt(10, 22, 40) }),
    ).toEqual([10, 22]);
  });

  test('skips the last chapter when it ends before the program does', () => {
    expect(
      breakMinutes(40, config(), { chapters: chaptersEndingAt(10, 22, 38) }),
    ).toEqual([10, 22]);
  });

  test('ignores overlapping Plex markers unless their type is selected', () => {
    const chapters = [
      ...chaptersEndingAt(10, 22, 40),
      marker('intro', 1, 2),
      marker('outro', 36, 38),
    ];

    expect(breakMinutes(40, config(), { chapters })).toEqual([10, 22]);
    expect(
      breakMinutes(40, config({ chapterTypes: ['chapter', 'intro'] }), {
        chapters,
      }),
    ).toEqual([2, 10, 22]);
  });

  test('breaks after the intro when it is the only marker', () => {
    expect(
      breakMinutes(40, config({ chapterTypes: ['intro'] }), {
        chapters: [marker('intro', 1, 2)],
      }),
    ).toEqual([2]);
  });

  test('merges chapters that end at the same time', () => {
    expect(
      breakMinutes(40, config({ chapterTypes: ['chapter', 'intro'] }), {
        chapters: [...chaptersEndingAt(10, 40), marker('intro', 9, 10)],
      }),
    ).toEqual([10]);
  });

  test('measures chapters from the start of the program', () => {
    expect(
      breakMinutes(30, config(), {
        chapters: chaptersEndingAt(5, 20, 40),
        baseOffsetMs: 10 * oneMin,
      }),
    ).toEqual([10]);
  });
});

describe('chapters rule fallback', () => {
  const fallback = {
    type: 'fixed_interval',
    intervalMs: 15 * oneMin,
  } as const;

  test.each([
    ['no chapters', []],
    ['a single chapter', chaptersEndingAt(40)],
    ['no chapter of a selected type', [marker('intro', 1, 2)]],
  ])('applies to a program with %s', (_, chapters) => {
    expect(breakMinutes(40, config({ fallback }), { chapters })).toEqual([
      15, 30,
    ]);
    expect(breakMinutes(40, config(), { chapters })).toBeNull();
  });

  test('applies when the tail buffer removes every chapter', () => {
    expect(
      breakMinutes(40, config({ fallback }, { tailBufferMs: 20 * oneMin }), {
        chapters: chaptersEndingAt(30, 40),
      }),
    ).toEqual([15]);
  });

  test('applies when the minimum interval removes every chapter', () => {
    expect(
      breakMinutes(
        40,
        config(
          { chapterTypes: ['intro'], fallback },
          { minBreakIntervalMs: 10 * oneMin },
        ),
        { chapters: [marker('intro', 1, 2)] },
      ),
    ).toEqual([15, 30]);
  });

  test('applies when the credits end just before the program does', () => {
    expect(
      breakMinutes(40, config({ chapterTypes: ['outro'], fallback }), {
        chapters: [marker('outro', 38, 39.9)],
      }),
    ).toEqual([15, 30]);
  });

  test('does not apply when at least one chapter is left', () => {
    expect(
      breakMinutes(40, config({ fallback }, { tailBufferMs: 20 * oneMin }), {
        chapters: chaptersEndingAt(10, 30, 40),
      }),
    ).toEqual([10]);
  });
});

describe('chapters rule selection', () => {
  // A 2-hour movie with a chapter every 5 minutes.
  const chapters = chaptersEndingAt(...range(5, 121, 5));

  test('spread picks the chapters nearest to even spacing', () => {
    expect(
      breakMinutes(120, config({}, { maxBreaks: 3 }), { chapters }),
    ).toEqual([30, 60, 90]);
  });

  test('earliest picks the first chapters', () => {
    expect(
      breakMinutes(120, config({ selection: 'earliest' }, { maxBreaks: 3 }), {
        chapters,
      }),
    ).toEqual([5, 10, 15]);
  });

  test('spread fits the break time the slot has left', () => {
    expect(
      breakMinutes(120, config(), { chapters, maxBreakMs: 2.5 * oneMin }),
    ).toEqual([40, 80]);
  });

  test('spread keeps one break when only a shortened one fits', () => {
    const range = config(
      {},
      {
        breakDurationMs: undefined,
        breakDurationMinMs: 2 * oneMin,
        breakDurationMaxMs: 5 * oneMin,
      },
    );
    expect(
      breakMinutes(120, range, { chapters, maxBreakMs: 3 * oneMin }),
    ).toEqual([60]);
    expect(
      breakMinutes(120, range, { chapters, maxBreakMs: oneMin }),
    ).toBeNull();
  });

  test('spread still uses every break it is allowed when chapters bunch up', () => {
    expect(
      breakMinutes(120, config({}, { maxBreaks: 3 }), {
        chapters: chaptersEndingAt(5, 10, 15, 100, 120),
      }),
    ).toEqual([10, 15, 100]);
  });
});

describe('minBreakIntervalMs', () => {
  test('skips chapters too close to the start or the previous break', () => {
    expect(
      breakMinutes(60, config({}, { minBreakIntervalMs: 10 * oneMin }), {
        chapters: chaptersEndingAt(2, 12, 15, 30, 60),
      }),
    ).toEqual([12, 30]);
  });

  test('applies to the timed rules', () => {
    expect(
      breakMinutes(60, {
        ...config({}, { minBreakIntervalMs: 10 * oneMin }),
        breakRule: { type: 'percentage', points: [10, 25, 30, 50] },
      }),
    ).toEqual([15, 30]);
  });
});
