import { injectable } from 'inversify';

export const DEFAULT_REMOTE_URL_TTL_MS = 60 * 60 * 1000; // 1 hour
export const REMOTE_URL_EXPIRY_MARGIN_MS = 5 * 60 * 1000; // 5 minutes

type CacheEntry = {
  urls: string[];
  expiresAtMs: number;
};

/**
 * Extracts a Unix expiry timestamp (in ms) from a URL's `expire=` query parameter
 * (as carried on googlevideo URLs returned by `yt-dlp -g`).
 */
export function extractExpireMsFromUrl(url: string): number | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }

  const rawExpire = parsed.searchParams.get('expire');
  if (!rawExpire || !/^\d+$/.test(rawExpire)) {
    return;
  }

  const seconds = Number(rawExpire);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return;
  }

  return seconds * 1000;
}

export function computeUrlsExpiryMs(
  urls: readonly string[],
  nowMs: number = Date.now(),
): number {
  let earliest: number | undefined;
  for (const url of urls) {
    const expireMs = extractExpireMsFromUrl(url);
    if (expireMs !== undefined) {
      earliest =
        earliest === undefined ? expireMs : Math.min(earliest, expireMs);
    }
  }
  return earliest ?? nowMs + DEFAULT_REMOTE_URL_TTL_MS;
}

@injectable()
export class RemoteUrlCache {
  private readonly entries = new Map<string, CacheEntry>();

  private key(programId: string, format: string, streamUrl: string): string {
    return `${programId}::${format}::${streamUrl}`;
  }

  get(
    programId: string,
    format: string,
    streamUrl: string,
    remainingDurationMs: number,
    nowMs: number = Date.now(),
  ): string[] | undefined {
    const cacheKey = this.key(programId, format, streamUrl);
    const entry = this.entries.get(cacheKey);
    if (!entry) {
      return;
    }

    const requiredUntilMs =
      nowMs + Math.max(0, remainingDurationMs) + REMOTE_URL_EXPIRY_MARGIN_MS;
    if (entry.expiresAtMs < requiredUntilMs) {
      this.entries.delete(cacheKey);
      return;
    }

    return [...entry.urls];
  }

  set(
    programId: string,
    format: string,
    streamUrl: string,
    urls: readonly string[],
    nowMs: number = Date.now(),
  ): void {
    const cacheKey = this.key(programId, format, streamUrl);
    this.entries.set(cacheKey, {
      urls: [...urls],
      expiresAtMs: computeUrlsExpiryMs(urls, nowMs),
    });
  }

  invalidate(programId: string): void {
    const prefix = `${programId}::`;
    for (const k of this.entries.keys()) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
      }
    }
  }

  clear(): void {
    this.entries.clear();
  }
}
