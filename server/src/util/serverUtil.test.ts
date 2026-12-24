import { describe, expect, test } from 'vitest';
import { boundInterfaceHost, isLocalServerUrl } from './serverUtil.ts';

describe('boundInterfaceHost', () => {
  test('is unset when Tunarr listens on every interface', () => {
    for (const wildcard of ['0.0.0.0', '::', '[::]', '*', ' ', '']) {
      expect(boundInterfaceHost(wildcard)).toBeUndefined();
    }
  });

  test('follows a bind address naming one interface', () => {
    expect(boundInterfaceHost('192.168.1.10')).toBe('192.168.1.10');
  });

  test('brackets an IPv6 literal so it can sit in a URL', () => {
    expect(boundInterfaceHost('fd00::1')).toBe('[fd00::1]');
    expect(boundInterfaceHost('[fd00::1]')).toBe('[fd00::1]');
  });
});

describe('isLocalServerUrl', () => {
  test.each([
    'http://localhost:8000/images/uploads/a.png',
    'https://localhost/a',
  ])('accepts %s', (url) => {
    expect(isLocalServerUrl(new URL(url))).toBe(true);
  });

  // A match here skips the outbound guard, so near-miss hosts must not pass.
  test.each([
    'http://localhost.169.254.169.254.nip.io/latest/meta-data/',
    'http://metadata.google.internal/?localhost',
    'http://notlocalhost/a.png',
    'ftp://localhost/a.png',
  ])('rejects %s', (url) => {
    expect(isLocalServerUrl(new URL(url))).toBe(false);
  });
});
