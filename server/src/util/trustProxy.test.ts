import { describe, expect, test } from 'vitest';
import { toFastifyTrustProxy } from './trustProxy.ts';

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
