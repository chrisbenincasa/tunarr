import type {
  MidRollBreakRule,
  MidRollConfig,
  TimedMidRollBreakRule,
} from '@tunarr/types/api';
import { maxBy, minBy, uniq } from 'lodash-es';
import type { ProgramChapter } from '../../db/schema/ProgramChapter.ts';

export type BreakPoint = { offsetMs: number };

export type ChapterInfo = Pick<
  ProgramChapter,
  'startTime' | 'endTime' | 'chapterType'
>;

export type ResolveBreakPointsOptions = {
  chapters?: readonly ChapterInfo[];

  // Total break time the slot can hold.
  maxBreakMs?: number;

  // Where the program starts within its file. Chapter times are file-relative.
  baseOffsetMs?: number;
};

/**
 * The shortest break the config allows. A break cut down to fit a slot must
 * still be at least this long.
 */
export function minimumBreakDuration(config: MidRollConfig): number {
  return config.breakDurationMinMs ?? config.breakDurationMs ?? 0;
}

export function resolveBreakDuration(
  config: MidRollConfig,
  random?: { integer(min: number, max: number): number },
): number {
  if (
    config.breakDurationMinMs !== undefined &&
    config.breakDurationMaxMs !== undefined
  ) {
    if (!random) {
      return config.breakDurationMaxMs;
    }
    return random.integer(config.breakDurationMinMs, config.breakDurationMaxMs);
  }

  if (config.breakDurationMs === undefined) {
    throw new Error(
      'MidRollConfig must have either breakDurationMs or breakDurationMinMs/breakDurationMaxMs',
    );
  }

  return config.breakDurationMs;
}

function timedOffsets(
  programDurationMs: number,
  rule: TimedMidRollBreakRule,
): number[] {
  switch (rule.type) {
    case 'fixed_interval':
      return intervalOffsets(
        programDurationMs,
        rule.intervalMs,
        rule.intervalMs,
      );
    case 'percentage':
      return rule.points
        .map((p) => Math.round((programDurationMs * p) / 100))
        .sort((a, b) => a - b);
    case 'initial_then_interval':
      return intervalOffsets(
        programDurationMs,
        rule.initialDelayMs,
        rule.intervalMs,
      );
  }
}

function intervalOffsets(
  programDurationMs: number,
  firstMs: number,
  intervalMs: number,
): number[] {
  const offsets: number[] = [];
  for (let offset = firstMs; offset < programDurationMs; offset += intervalMs) {
    offsets.push(offset);
  }
  return offsets;
}

/**
 * The ends of the chapters that match the rule, in time order.
 *
 * Plex intro and credits markers overlap the regular chapters and number their
 * `index` separately, so only the times are comparable across types.
 */
function chapterOffsets(
  programDurationMs: number,
  chapterTypes: readonly ChapterInfo['chapterType'][],
  chapters: readonly ChapterInfo[],
  baseOffsetMs: number,
): number[] {
  // The final chapter ends with the program. Its end can miss the program's
  // duration by a few milliseconds, so the range check alone would keep it.
  const finalChapter = maxBy(
    chapters.filter((chapter) => chapter.chapterType === 'chapter'),
    (chapter) => chapter.endTime,
  );

  return uniq(
    chapters
      .filter(
        (chapter) =>
          chapter !== finalChapter &&
          chapterTypes.includes(chapter.chapterType),
      )
      .map((chapter) => chapter.endTime - baseOffsetMs)
      .filter((offset) => offset > 0 && offset < programDurationMs),
  ).sort((a, b) => a - b);
}

function enforceMinInterval(offsets: number[], minIntervalMs: number) {
  let previous = 0;
  return offsets.filter((offset) => {
    if (offset - previous < minIntervalMs) {
      return false;
    }
    previous = offset;
    return true;
  });
}

/**
 * Drops the offsets that fall too close to the end of the program or to the
 * previous break.
 */
function applyPlacementLimits(
  offsets: number[],
  programDurationMs: number,
  config: MidRollConfig,
): number[] {
  // Use max of range for conservative filtering
  const breakDuration = resolveBreakDuration(config);
  const tailBuffer = config.tailBufferMs ?? 0;

  return enforceMinInterval(
    offsets.filter(
      (offset) => programDurationMs - offset - breakDuration >= tailBuffer,
    ),
    config.minBreakIntervalMs ?? 0,
  );
}

/**
 * How many breaks to spread over a program. Assumes the longest breaks the
 * config allows, so the slot's break time does not run out partway through.
 */
function spreadCount(config: MidRollConfig, maxBreakMs: number): number {
  const byCount = config.maxBreaks > 0 ? config.maxBreaks : Infinity;
  let byBudget = Math.floor(maxBreakMs / resolveBreakDuration(config));

  // One shortened break can still fit.
  if (byBudget === 0 && maxBreakMs >= minimumBreakDuration(config)) {
    byBudget = 1;
  }

  return Math.min(byCount, byBudget);
}

/**
 * Picks `count` offsets, each the nearest one to an evenly spaced target.
 */
function spreadOffsets(
  offsets: number[],
  count: number,
  programDurationMs: number,
): number[] {
  if (offsets.length <= count) {
    return offsets;
  }

  const picked: number[] = [];
  let nextIndex = 0;
  for (let i = 1; i <= count; i++) {
    const target = (programDurationMs * i) / (count + 1);

    // Leave enough offsets for the remaining picks.
    const candidates = offsets.slice(nextIndex, offsets.length - (count - i));
    const nearest = minBy(candidates, (offset) => Math.abs(offset - target));
    if (nearest === undefined) {
      break;
    }
    picked.push(nearest);
    nextIndex = offsets.indexOf(nearest) + 1;
  }
  return picked;
}

export function resolveBreakPoints(
  programDurationMs: number,
  config: MidRollConfig,
  {
    chapters = [],
    maxBreakMs = Infinity,
    baseOffsetMs = 0,
  }: ResolveBreakPointsOptions = {},
): BreakPoint[] | null {
  if (programDurationMs < config.minProgramDurationMs) return null;

  let breakRule: MidRollBreakRule;
  if (config.breakRule) {
    breakRule = config.breakRule;
  } else if (config.intervalMs !== undefined) {
    breakRule = { type: 'fixed_interval', intervalMs: config.intervalMs };
  } else {
    throw new Error(
      'MidRollConfig must have either breakRule or intervalMs when enabled',
    );
  }

  let offsets: number[];
  let spread = false;
  if (breakRule.type === 'chapters') {
    offsets = applyPlacementLimits(
      chapterOffsets(
        programDurationMs,
        breakRule.chapterTypes,
        chapters,
        baseOffsetMs,
      ),
      programDurationMs,
      config,
    );
    if (offsets.length > 0) {
      spread = breakRule.selection === 'spread';
    } else if (breakRule.fallback) {
      offsets = applyPlacementLimits(
        timedOffsets(programDurationMs, breakRule.fallback),
        programDurationMs,
        config,
      );
    }
  } else {
    offsets = applyPlacementLimits(
      timedOffsets(programDurationMs, breakRule),
      programDurationMs,
      config,
    );
  }

  if (spread) {
    offsets = spreadOffsets(
      offsets,
      spreadCount(config, maxBreakMs),
      programDurationMs,
    );
  } else if (config.maxBreaks > 0) {
    offsets = offsets.slice(0, config.maxBreaks);
  }

  if (offsets.length === 0) return null;

  return offsets.map((offsetMs) => ({ offsetMs }));
}
