import { sum } from 'lodash-es';
import { describe, expect, test } from 'vitest';
import {
  addFillerWeight,
  adjustFillerWeights,
  normalizeFillerWeights,
  removeFillerWeight,
} from './fillerWeights.ts';

function expectValidPercentWeights(weights: number[]) {
  for (const w of weights) {
    expect(Number.isFinite(w)).toBe(true);
    expect(w).toBeGreaterThanOrEqual(0);
    expect(w).toBeLessThanOrEqual(100);
  }
  if (weights.length > 0) {
    expect(Math.abs(sum(weights) - 100)).toBeLessThanOrEqual(0.05);
  }
}

describe('normalizeFillerWeights', () => {
  test('returns empty array for empty input', () => {
    expect(normalizeFillerWeights([])).toEqual([]);
  });

  test('returns [100] for a single item regardless of raw weight', () => {
    expect(normalizeFillerWeights([42])).toEqual([100]);
    expect(normalizeFillerWeights([0])).toEqual([100]);
    expect(normalizeFillerWeights([250])).toEqual([100]);
  });

  test('preserves already-normalized weights', () => {
    expect(normalizeFillerWeights([50, 50])).toEqual([50, 50]);
    expect(normalizeFillerWeights([30, 45, 25])).toEqual([30, 45, 25]);
  });

  test('normalizes weights summing to > 100', () => {
    const result = normalizeFillerWeights([65, 90]);
    expect(result).toEqual([41.94, 58.06]);
    expectValidPercentWeights(result);

    const result2 = normalizeFillerWeights([100, 90]);
    expect(result2).toEqual([52.63, 47.37]);
    expectValidPercentWeights(result2);
  });

  test('normalizes weights summing to < 100', () => {
    const result = normalizeFillerWeights([10, 30]);
    expect(result).toEqual([25, 75]);
    expectValidPercentWeights(result);
  });

  test('distributes equally when all weights are zero', () => {
    expect(normalizeFillerWeights([0, 0])).toEqual([50, 50]);

    const three = normalizeFillerWeights([0, 0, 0]);
    expectValidPercentWeights(three);
    expect(three).toEqual([33.34, 33.33, 33.33]);
  });

  test('sanitizes negative and non-finite inputs', () => {
    const result = normalizeFillerWeights([-10, Number.NaN, 50, 50]);
    expect(result).toEqual([0, 0, 50, 50]);
    expectValidPercentWeights(result);
  });

  test('keeps sum within 0.05 of 100 even for many equal items', () => {
    const result = normalizeFillerWeights(Array.from({ length: 30 }, () => 1));
    expectValidPercentWeights(result);
  });
});

describe('adjustFillerWeights', () => {
  test('scales remaining weights proportionally', () => {
    const result = adjustFillerWeights([20, 60, 20], 0, 60);
    expect(result).toEqual([60, 30, 10]);
    expectValidPercentWeights(result);
  });

  test('handles unnormalized weights summing to > 100 without exceeding 100 or producing Infinity', () => {
    const case1 = adjustFillerWeights([65, 90], 0, 50);
    expect(case1).toEqual([50, 50]);
    expectValidPercentWeights(case1);

    const case2 = adjustFillerWeights([65, 90], 1, 50);
    expect(case2).toEqual([50, 50]);
    expectValidPercentWeights(case2);

    const case3 = adjustFillerWeights([100, 90], 0, 99);
    expect(case3).toEqual([99, 1]);
    expectValidPercentWeights(case3);
  });

  test('distributes evenly when lowering from 100 and all other weights are 0', () => {
    const result = adjustFillerWeights([100, 0, 0], 0, 40);
    expect(result).toEqual([40, 30, 30]);
    expectValidPercentWeights(result);
  });

  test('preserves 0% on an untouched slot when other slots have positive weight', () => {
    const result = adjustFillerWeights([50, 50, 0], 0, 40);
    expect(result).toEqual([40, 60, 0]);
    expectValidPercentWeights(result);
  });

  test('handles raising a weight from 0', () => {
    const result = adjustFillerWeights([0, 60, 40], 0, 50);
    expect(result).toEqual([50, 30, 20]);
    expectValidPercentWeights(result);
  });

  test('handles dragging to 100 and clamping out-of-range values', () => {
    expect(adjustFillerWeights([40, 30, 30], 0, 100)).toEqual([100, 0, 0]);
    expect(adjustFillerWeights([40, 60], 0, 150)).toEqual([100, 0]);
    expect(adjustFillerWeights([40, 60], 0, -20)).toEqual([0, 100]);
  });

  test('handles single-item list', () => {
    expect(adjustFillerWeights([100], 0, 50)).toEqual([100]);
  });

  test('does not mutate the input array', () => {
    const input = [40, 60];
    adjustFillerWeights(input, 0, 75);
    expect(input).toEqual([40, 60]);
  });
});

describe('addFillerWeight', () => {
  test('gives 100 to the first filler list', () => {
    expect(addFillerWeight([])).toEqual([100]);
  });

  test('splits evenly when adding a second filler list', () => {
    expect(addFillerWeight([100])).toEqual([50, 50]);
  });

  test('scales skewed existing weights proportionally without producing negatives', () => {
    const result = addFillerWeight([90, 10]);
    expect(result).toEqual([33.33, 60, 6.67]);
    expectValidPercentWeights(result);
  });

  test('handles unnormalized incoming weights > 100', () => {
    const result = addFillerWeight([65, 90]);
    expect(result).toEqual([33.33, 27.96, 38.71]);
    expectValidPercentWeights(result);
  });

  test('handles all-zero existing weights', () => {
    const result = addFillerWeight([0, 0]);
    expect(result).toEqual([33.33, 33.34, 33.33]);
    expectValidPercentWeights(result);
  });
});

describe('removeFillerWeight', () => {
  test('returns empty array when removing the only item', () => {
    expect(removeFillerWeight([100], 0)).toEqual([]);
  });

  test('returns [100] when one item remains', () => {
    expect(removeFillerWeight([40, 60], 0)).toEqual([100]);
  });

  test('redistributes remaining weights proportionally without mutating input', () => {
    const input = [33.33, 60, 6.67];
    const result = removeFillerWeight(input, 0);
    expect(input).toEqual([33.33, 60, 6.67]);
    expect(result).toEqual([90, 10]);
    expectValidPercentWeights(result);
  });

  test('handles removing the only non-zero weight', () => {
    const result = removeFillerWeight([100, 0, 0], 0);
    expect(result).toEqual([50, 50]);
    expectValidPercentWeights(result);
  });

  test('normalizes remaining unnormalized weights > 100', () => {
    const result = removeFillerWeight([65, 90, 45], 2);
    expect(result).toEqual([41.94, 58.06]);
    expectValidPercentWeights(result);
  });
});
