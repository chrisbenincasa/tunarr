import { describe, expect, test } from 'vitest';
import { isSameMediaSourceUri } from './mediaSourceUri.js';

describe('isSameMediaSourceUri', () => {
  test.each([
    ['http://jf.local:8096', 'http://jf.local:8096/'],
    ['http://jf.local:8096', '  http://jf.local:8096  '],
    ['http://JF.local:8096', 'http://jf.local:8096'],
    ['http://jf.local:80/', 'http://jf.local'],
    ['https://jf.example/jellyfin', 'https://jf.example/jellyfin/'],
  ])('treats %s and %s as the same server', (left, right) => {
    expect(isSameMediaSourceUri(left, right)).toBe(true);
  });

  test.each([
    ['http://jf.local:8096', 'http://attacker.example:8096'],
    ['http://jf.local:8096', 'http://jf.local:8097'],
    ['http://jf.local:8096', 'https://jf.local:8096'],
    ['https://jf.example/jellyfin', 'https://jf.example/other'],
    ['http://jf.local:8096', 'http://user:pass@jf.local:8096'],
  ])('treats %s and %s as different servers', (left, right) => {
    expect(isSameMediaSourceUri(left, right)).toBe(false);
  });

  test('compares unparseable values as trimmed strings', () => {
    expect(isSameMediaSourceUri('not a url/', 'not a url')).toBe(true);
    expect(isSameMediaSourceUri('not a url', 'also not')).toBe(false);
  });
});
