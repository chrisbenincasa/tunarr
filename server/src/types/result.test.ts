import { describe, expect, test, vi } from 'vitest';
import { WrappedError } from './errors.ts';
import { Result } from './result.ts';

describe('Result.mapAsync', () => {
  test('maps a successful value', async () => {
    const result = await Result.success(2).mapAsync((n) =>
      Promise.resolve(n * 3),
    );

    expect(result.isSuccess()).toBe(true);
    expect(result.get()).toBe(6);
  });

  test('short-circuits on an existing failure', async () => {
    const fn = vi.fn(() => Promise.resolve('unused'));
    const initial = Result.failure<number>('already failed');
    const result = await initial.mapAsync(fn);

    expect(fn).not.toHaveBeenCalled();
    expect(result.isFailure()).toBe(true);
    expect(result.error.message).toBe('already failed');
  });

  test('wraps rejected Error instances in WrappedError', async () => {
    const root = new Error('async boom');
    const result = await Result.success(1).mapAsync(() => Promise.reject(root));

    expect(result.isFailure()).toBe(true);
    expect(result.error).toBeInstanceOf(WrappedError);
    expect(result.error.name).toBe('WrappedError');
    expect(result.error.message).toBe('async boom');
    expect(result.error.cause).toBe(root);
  });

  test('wraps rejected non-Error values in WrappedError', async () => {
    const strResult = await Result.success(1).mapAsync(() =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject('string failure'),
    );
    expect(strResult.isFailure()).toBe(true);
    expect(strResult.error).toBeInstanceOf(WrappedError);
    expect(strResult.error.message).toBe('string failure');

    const objResult = await Result.success(1).mapAsync(() =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject({ reason: 'bad' }),
    );
    expect(objResult.isFailure()).toBe(true);
    expect(objResult.error).toBeInstanceOf(WrappedError);
    expect(objResult.error.message).toBe('{"reason":"bad"}');
  });

  test('wraps synchronous throws from the mapper in WrappedError', async () => {
    const root = new Error('sync boom');
    const result = await Result.success(1).mapAsync(() => {
      throw root;
    });

    expect(result.isFailure()).toBe(true);
    expect(result.error).toBeInstanceOf(WrappedError);
    expect(result.error.message).toBe('sync boom');
    expect(result.error.cause).toBe(root);
  });
});
