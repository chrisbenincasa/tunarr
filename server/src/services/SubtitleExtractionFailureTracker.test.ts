import { describe, expect, it } from 'vitest';
import { SubtitleExtractionFailureTracker } from './SubtitleExtractionFailureTracker.ts';

const HOUR_MS = 60 * 60 * 1000;

describe('SubtitleExtractionFailureTracker', () => {
  it('does not skip programs with no recorded failure', () => {
    const tracker = new SubtitleExtractionFailureTracker();
    expect(tracker.shouldSkip('prog-1', 1_000)).toBe(false);
  });

  it('escalates backoff 6h -> 24h -> 72h (cap) across consecutive failures', () => {
    const tracker = new SubtitleExtractionFailureTracker();
    let now = 1_000_000;

    // 1st failure: 6 hours
    const first = tracker.recordFailure('prog-1', now);
    expect(first.consecutiveFailures).toBe(1);
    expect(first.backoffMs).toBe(6 * HOUR_MS);
    expect(tracker.shouldSkip('prog-1', now + 6 * HOUR_MS - 1)).toBe(true);
    expect(tracker.shouldSkip('prog-1', now + 6 * HOUR_MS)).toBe(false);

    // 2nd failure after retry window opens: 24 hours
    now += 6 * HOUR_MS;
    const second = tracker.recordFailure('prog-1', now);
    expect(second.consecutiveFailures).toBe(2);
    expect(second.backoffMs).toBe(24 * HOUR_MS);
    expect(tracker.shouldSkip('prog-1', now + 24 * HOUR_MS - 1)).toBe(true);
    expect(tracker.shouldSkip('prog-1', now + 24 * HOUR_MS)).toBe(false);

    // 3rd failure: 72 hours
    now += 24 * HOUR_MS;
    const third = tracker.recordFailure('prog-1', now);
    expect(third.consecutiveFailures).toBe(3);
    expect(third.backoffMs).toBe(72 * HOUR_MS);
    expect(tracker.shouldSkip('prog-1', now + 72 * HOUR_MS - 1)).toBe(true);
    expect(tracker.shouldSkip('prog-1', now + 72 * HOUR_MS)).toBe(false);

    // 4th failure: capped at 72 hours
    now += 72 * HOUR_MS;
    const fourth = tracker.recordFailure('prog-1', now);
    expect(fourth.consecutiveFailures).toBe(4);
    expect(fourth.backoffMs).toBe(72 * HOUR_MS);
  });

  it('clears failure state on success so a later failure restarts at 6h', () => {
    const tracker = new SubtitleExtractionFailureTracker();
    const now = 1_000_000;

    tracker.recordFailure('prog-1', now);
    tracker.recordFailure('prog-1', now + 6 * HOUR_MS);
    expect(tracker.getRecord('prog-1')?.consecutiveFailures).toBe(2);

    tracker.recordSuccess('prog-1');
    expect(tracker.shouldSkip('prog-1', now + 6 * HOUR_MS)).toBe(false);
    expect(tracker.getRecord('prog-1')).toBeUndefined();

    const afterReset = tracker.recordFailure('prog-1', now + 7 * HOUR_MS);
    expect(afterReset.consecutiveFailures).toBe(1);
    expect(afterReset.backoffMs).toBe(6 * HOUR_MS);
  });

  it('evicts expired entries first when at max capacity', () => {
    const tracker = SubtitleExtractionFailureTracker.create({ maxEntries: 3 });
    const t0 = 1_000_000;

    tracker.recordFailure('expired-1', t0);
    tracker.recordFailure('active-1', t0 + 5 * HOUR_MS);
    tracker.recordFailure('active-2', t0 + 5 * HOUR_MS);
    expect(tracker.size).toBe(3);

    // At t0 + 6h, expired-1 is expired while active-1 and active-2 are still active.
    const t1 = t0 + 6 * HOUR_MS;
    tracker.recordFailure('new-1', t1);

    expect(tracker.size).toBe(3);
    expect(tracker.getRecord('expired-1')).toBeUndefined();
    expect(tracker.getRecord('active-1')).toBeDefined();
    expect(tracker.getRecord('active-2')).toBeDefined();
    expect(tracker.getRecord('new-1')).toBeDefined();
  });

  it('evicts the oldest entry when full and no entries are expired', () => {
    const tracker = SubtitleExtractionFailureTracker.create({ maxEntries: 2 });
    const t0 = 1_000_000;

    tracker.recordFailure('oldest', t0);
    tracker.recordFailure('second', t0 + 1_000);
    expect(tracker.size).toBe(2);

    tracker.recordFailure('newest', t0 + 2_000);

    expect(tracker.size).toBe(2);
    expect(tracker.getRecord('oldest')).toBeUndefined();
    expect(tracker.getRecord('second')).toBeDefined();
    expect(tracker.getRecord('newest')).toBeDefined();
  });
});
