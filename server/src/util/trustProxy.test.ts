import { describe, expect, test } from 'vitest';
import { parseTrustProxyArg, toFastifyTrustProxy } from './trustProxy.ts';

describe('toFastifyTrustProxy', () => {
  test('turns a hop count into no trust', () => {
    expect(toFastifyTrustProxy(1)).toBe(false);
    expect(toFastifyTrustProxy(0)).toBe(false);
  });

  test('passes through values Fastify accepts', () => {
    expect(toFastifyTrustProxy(true)).toBe(true);
    expect(toFastifyTrustProxy(false)).toBe(false);
    expect(toFastifyTrustProxy('127.0.0.1,10.0.0.0/8')).toBe(
      '127.0.0.1,10.0.0.0/8',
    );
    expect(toFastifyTrustProxy(['loopback'])).toEqual(['loopback']);
    expect(toFastifyTrustProxy(undefined)).toBeUndefined();
  });
});

describe('parseTrustProxyArg', () => {
  test('treats an unset value as unset, not as hop count 0', () => {
    expect(parseTrustProxyArg(null)).toBeUndefined();
    expect(parseTrustProxyArg(undefined)).toBeUndefined();
    expect(parseTrustProxyArg('')).toBeUndefined();
  });

  test('reads boolean strings, including 1 and 0', () => {
    expect(parseTrustProxyArg('true')).toBe(true);
    expect(parseTrustProxyArg('1')).toBe(true);
    expect(parseTrustProxyArg('false')).toBe(false);
    expect(parseTrustProxyArg('0')).toBe(false);
  });

  test('reads other numbers as hop counts', () => {
    expect(parseTrustProxyArg('2')).toBe(2);
  });

  test('keeps addresses as strings', () => {
    expect(parseTrustProxyArg('127.0.0.1')).toBe('127.0.0.1');
    expect(parseTrustProxyArg('loopback,10.0.0.0/8')).toBe(
      'loopback,10.0.0.0/8',
    );
  });
});
