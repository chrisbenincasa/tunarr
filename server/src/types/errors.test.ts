import pino from 'pino';
import { describe, expect, test } from 'vitest';
import {
  findBadRequestError,
  ScheduleValidationError,
  TypedError,
  unwrapError,
  WrappedError,
} from './errors.ts';
import { Result } from './result.ts';

async function failWith(error: Error) {
  const result = await Result.attemptAsync(() => Promise.reject(error));
  if (!result.isFailure()) {
    throw new Error('expected a failure');
  }
  return result.error;
}

describe('WrappedError', () => {
  test('fromError preserves message, cause, stack, and named class', () => {
    const root = new Error('connection timed out');
    const wrapped = WrappedError.fromError(root);

    expect(wrapped).toBeInstanceOf(WrappedError);
    expect(wrapped).toBeInstanceOf(Error);
    expect(wrapped.name).toBe('WrappedError');
    expect(wrapped.constructor.name).toBe('WrappedError');
    expect(wrapped.message).toBe('connection timed out');
    expect(wrapped.cause).toBe(root);
    expect(wrapped.stack).toContain('WrappedError');
    expect(wrapped.nodeErrorCode()).toBeUndefined();
  });

  test('anonymous subclasses fall back to Error name instead of empty string', () => {
    const anon = new (class extends WrappedError {})('anon failure');

    expect(anon.name).toBe('Error');
    expect(anon.message).toBe('anon failure');
  });

  test('fromError exposes nodeErrorCode from underlying errno exception', () => {
    const root: NodeJS.ErrnoException = Object.assign(
      new Error('connect ECONNREFUSED'),
      { code: 'ECONNREFUSED' },
    );
    const wrapped = WrappedError.fromError(root);

    expect(wrapped.nodeErrorCode()).toBe('ECONNREFUSED');
  });

  test('fromError serializes with non-empty type and message in Pino', () => {
    const chunks: string[] = [];
    const logger = pino(
      { base: null },
      { write: (chunk: string) => chunks.push(chunk) },
    );
    const root = new Error('disk full');
    logger.error(WrappedError.fromError(root));

    const record = JSON.parse(chunks.join('')) as {
      msg: string;
      err: { type: string; message: string; stack: string };
    };
    expect(record.msg).toBe('disk full');
    expect(record.err.type).toBe('WrappedError');
    expect(record.err.message).toContain('disk full');
    expect(record.err.stack).toContain('WrappedError: disk full');
    expect(record.err.stack).toContain('caused by: Error: disk full');
    expect(record.err.stack.split('caused by:')).toHaveLength(2);
  });

  test('forMessage creates a named WrappedError without cause', () => {
    const err = WrappedError.forMessage('missing item');

    expect(err).toBeInstanceOf(WrappedError);
    expect(err.name).toBe('WrappedError');
    expect(err.constructor.name).toBe('WrappedError');
    expect(err.message).toBe('missing item');
    expect(err.cause).toBeUndefined();
    expect(err.nodeErrorCode()).toBeUndefined();
  });

  test('forMessage preserves cause and nodeErrorCode', () => {
    const cause: NodeJS.ErrnoException = Object.assign(
      new Error('no such file'),
      { code: 'ENOENT' },
    );
    const err = WrappedError.forMessage('failed to read config', cause);

    expect(err).toBeInstanceOf(WrappedError);
    expect(err.name).toBe('WrappedError');
    expect(err.message).toBe('failed to read config');
    expect(err.cause).toBe(cause);
    expect(err.nodeErrorCode()).toBe('ENOENT');
  });
});

describe('unwrapError', () => {
  test('recovers a typed error hidden by Result.attemptAsync', async () => {
    const wrapped = await failWith(
      new ScheduleValidationError('Slot 0 is invalid'),
    );

    expect(wrapped).not.toBeInstanceOf(TypedError);
    expect(wrapped.message).toBe('Slot 0 is invalid');

    const error = unwrapError(wrapped);
    expect(error).toBeInstanceOf(ScheduleValidationError);
    expect(error.message).toBe('Slot 0 is invalid');
    expect(error instanceof TypedError && error.httpCode).toBe(400);
  });

  test('recovers the message of a plain error', async () => {
    const wrapped = await failWith(new Error('database is locked'));

    expect(unwrapError(wrapped).message).toBe('database is locked');
  });

  test('returns a typed error unchanged', () => {
    const error = new ScheduleValidationError('bad');

    expect(unwrapError(error)).toBe(error);
    expect(findBadRequestError(error)).toBe(error);
  });
});
