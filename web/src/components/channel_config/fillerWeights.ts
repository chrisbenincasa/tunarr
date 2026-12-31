import { round, sum } from 'lodash-es';

function distributeTotal(
  proportions: readonly number[],
  targetTotal: number,
): number[] {
  if (proportions.length === 0) {
    return [];
  }

  const targetCents = Math.round(targetTotal * 100);
  if (targetCents <= 0) {
    return proportions.map(() => 0);
  }

  const sanitized = proportions.map((p) =>
    Number.isFinite(p) && p > 0 ? p : 0,
  );
  const totalProp = sum(sanitized);

  const exactCents =
    totalProp > 0
      ? sanitized.map((p) => (p / totalProp) * targetCents)
      : proportions.map(() => targetCents / proportions.length);

  const floors = exactCents.map((v) => Math.floor(v));
  const remainder = targetCents - sum(floors);

  if (remainder > 0) {
    const order = exactCents
      .map((v, index) => ({ index, frac: v - floors[index] }))
      .sort((a, b) => b.frac - a.frac || a.index - b.index);

    for (let i = 0; i < remainder; i++) {
      floors[order[i].index] += 1;
    }
  }

  return floors.map((c) => c / 100);
}

/**
 * Normalizes arbitrary filler weights (including sums > 100, < 100, or all-zero)
 * into non-negative percentages rounded to 2 decimal places that sum to 100.
 */
export function normalizeFillerWeights(weights: readonly number[]): number[] {
  if (weights.length === 0) {
    return [];
  }
  if (weights.length === 1) {
    return [100];
  }
  return distributeTotal(weights, 100);
}

/**
 * Adjusts the weight at `index` to `newWeight` (clamped to [0, 100]) and
 * proportionally redistributes the remaining `100 - newWeight` across all other
 * entries without mutating `weights`.
 */
export function adjustFillerWeights(
  weights: readonly number[],
  index: number,
  newWeight: number,
): number[] {
  if (weights.length === 0) {
    return [];
  }
  if (index < 0 || index >= weights.length || !Number.isFinite(newWeight)) {
    return normalizeFillerWeights(weights);
  }
  if (weights.length === 1) {
    return [100];
  }

  const clamped = round(Math.min(100, Math.max(0, newWeight)), 2);
  const remainingTotal = round(100 - clamped, 2);

  const otherWeights: number[] = [];
  for (let i = 0; i < weights.length; i++) {
    if (i !== index) {
      otherWeights.push(weights[i]);
    }
  }

  const distributedOthers = distributeTotal(otherWeights, remainingTotal);
  const result: number[] = [];
  let otherIdx = 0;
  for (let i = 0; i < weights.length; i++) {
    if (i === index) {
      result.push(clamped);
    } else {
      result.push(distributedOthers[otherIdx++]);
    }
  }

  return result;
}

/**
 * Computes weights when prepending a new filler list at index 0.
 * The new list receives an equal share `round(100 / (n + 1), 2)` and existing
 * weights are scaled proportionally to fill the remainder.
 */
export function addFillerWeight(existingWeights: readonly number[]): number[] {
  const newCount = existingWeights.length + 1;
  if (newCount === 1) {
    return [100];
  }

  const newWeight = round(100 / newCount, 2);
  const remainingTotal = round(100 - newWeight, 2);
  const scaledExisting = distributeTotal(existingWeights, remainingTotal);

  return [newWeight, ...scaledExisting];
}

/**
 * Computes weights after removing the entry at `indexToRemove` without mutating
 * `weights`, proportionally redistributing the remaining entries to sum to 100.
 */
export function removeFillerWeight(
  weights: readonly number[],
  indexToRemove: number,
): number[] {
  const remaining = weights.filter((_, i) => i !== indexToRemove);
  return normalizeFillerWeights(remaining);
}
