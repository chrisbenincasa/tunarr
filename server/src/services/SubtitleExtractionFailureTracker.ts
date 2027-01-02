import { injectable } from 'inversify';

export type SubtitleFailureRecord = {
  consecutiveFailures: number;
  retryAfter: number;
  backoffMs: number;
};

const HOUR_MS = 60 * 60 * 1000;
const MAX_BACKOFF_MS = 72 * HOUR_MS;

const BACKOFF_SCHEDULE_MS = [
  6 * HOUR_MS,
  24 * HOUR_MS,
  MAX_BACKOFF_MS,
] as const;

const DEFAULT_MAX_ENTRIES = 10_000;

@injectable()
export class SubtitleExtractionFailureTracker {
  private readonly entries = new Map<string, SubtitleFailureRecord>();
  private maxEntries = DEFAULT_MAX_ENTRIES;

  static create(opts?: {
    maxEntries?: number;
  }): SubtitleExtractionFailureTracker {
    const tracker = new SubtitleExtractionFailureTracker();
    if (opts?.maxEntries !== undefined) {
      tracker.maxEntries = Math.max(1, opts.maxEntries);
    }
    return tracker;
  }

  get size(): number {
    return this.entries.size;
  }

  shouldSkip(programId: string, now: number = Date.now()): boolean {
    const entry = this.entries.get(programId);
    if (!entry) {
      return false;
    }
    return now < entry.retryAfter;
  }

  getRecord(programId: string): SubtitleFailureRecord | undefined {
    return this.entries.get(programId);
  }

  recordFailure(
    programId: string,
    now: number = Date.now(),
  ): SubtitleFailureRecord {
    const existing = this.entries.get(programId);
    const consecutiveFailures = (existing?.consecutiveFailures ?? 0) + 1;
    const backoffIndex = Math.min(
      consecutiveFailures - 1,
      BACKOFF_SCHEDULE_MS.length - 1,
    );
    const backoffMs = BACKOFF_SCHEDULE_MS[backoffIndex] ?? MAX_BACKOFF_MS;
    const record: SubtitleFailureRecord = {
      consecutiveFailures,
      retryAfter: now + backoffMs,
      backoffMs,
    };

    if (existing) {
      // Refresh insertion order so recently-failed entries stay newest.
      this.entries.delete(programId);
    } else if (this.entries.size >= this.maxEntries) {
      this.evict(now);
    }

    this.entries.set(programId, record);
    return record;
  }

  recordSuccess(programId: string): void {
    this.entries.delete(programId);
  }

  private evict(now: number): void {
    for (const [id, entry] of this.entries) {
      if (now >= entry.retryAfter) {
        this.entries.delete(id);
      }
    }

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
  }
}
