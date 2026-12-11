import { describe, expect, test } from 'vitest';
import {
  DEFAULT_REMOTE_URL_TTL_MS,
  REMOTE_URL_EXPIRY_MARGIN_MS,
  RemoteUrlCache,
  computeUrlsExpiryMs,
  extractExpireMsFromUrl,
} from './RemoteUrlCache.ts';

describe('RemoteUrlCache', () => {
  test('extractExpireMsFromUrl parses Unix seconds into milliseconds', () => {
    expect(
      extractExpireMsFromUrl(
        'https://rr1.googlevideo.com/videoplayback?expire=1796300000&ip=1.2.3.4',
      ),
    ).toBe(1_796_300_000_000);
    expect(
      extractExpireMsFromUrl('https://example.com/stream.m3u8'),
    ).toBeUndefined();
    expect(
      extractExpireMsFromUrl('https://example.com/stream?expire=abc'),
    ).toBeUndefined();
    expect(extractExpireMsFromUrl('not a url')).toBeUndefined();
  });

  test('computeUrlsExpiryMs uses earliest expire= or falls back to 1 h TTL', () => {
    const now = 1_700_000_000_000;
    expect(
      computeUrlsExpiryMs(['https://example.com/no-expire.m3u8'], now),
    ).toBe(now + DEFAULT_REMOTE_URL_TTL_MS);

    expect(
      computeUrlsExpiryMs(
        [
          'https://rr1.googlevideo.com/v?expire=1700010000',
          'https://rr1.googlevideo.com/a?expire=1700005000',
        ],
        now,
      ),
    ).toBe(1_700_005_000_000);
  });

  test('returns cached URLs when expiry covers remaining duration + 5 min margin, and evicts otherwise', () => {
    const cache = new RemoteUrlCache();
    const now = 1_700_000_000_000;
    const expireSec = Math.floor((now + 20 * 60 * 1000) / 1000); // +20 min
    const urls = [`https://rr1.googlevideo.com/v?expire=${expireSec}`];

    const streamUrl = 'https://www.youtube.com/watch?v=abc';
    cache.set('prog-1', '298+140', streamUrl, urls, now);

    // Remaining 10 min + 5 min margin = 15 min <= 20 min -> hit
    expect(
      cache.get('prog-1', '298+140', streamUrl, 10 * 60 * 1000, now),
    ).toEqual(urls);

    // Different streamUrl -> miss (stale URL after source edit)
    expect(
      cache.get(
        'prog-1',
        '298+140',
        'https://www.youtube.com/watch?v=def',
        10 * 60 * 1000,
        now,
      ),
    ).toBeUndefined();

    // Remaining 16 min + 5 min margin = 21 min > 20 min -> miss & evict
    expect(
      cache.get(
        'prog-1',
        '298+140',
        streamUrl,
        20 * 60 * 1000 - REMOTE_URL_EXPIRY_MARGIN_MS + 1000,
        now,
      ),
    ).toBeUndefined();

    // Evicted, so even a short duration now misses
    expect(
      cache.get('prog-1', '298+140', streamUrl, 1000, now),
    ).toBeUndefined();
  });

  test('invalidate removes all cached formats for a program', () => {
    const cache = new RemoteUrlCache();
    const now = 1_700_000_000_000;
    const urlA = 'https://example.com/a';
    const urlB = 'https://example.com/b';
    cache.set('prog-1', 'best', urlA, ['https://a.example/1'], now);
    cache.set('prog-1', '720p', urlA, ['https://a.example/2'], now);
    cache.set('prog-2', 'best', urlB, ['https://b.example/1'], now);

    cache.invalidate('prog-1');

    expect(cache.get('prog-1', 'best', urlA, 1000, now)).toBeUndefined();
    expect(cache.get('prog-1', '720p', urlA, 1000, now)).toBeUndefined();
    expect(cache.get('prog-2', 'best', urlB, 1000, now)).toEqual([
      'https://b.example/1',
    ]);
  });
});
