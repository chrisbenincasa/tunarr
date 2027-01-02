import { isError, isString } from 'lodash-es';
import { isNodeError, isNonEmptyString } from '../util/index.ts';

const WrappedErrorTag = Symbol('wrappedError');

// Extend Error but allow different hierarchies of typed errors
export class WrappedError extends Error {
  [WrappedErrorTag] = true;
  declare cause?: Error;

  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = isNonEmptyString(this.constructor.name)
      ? this.constructor.name
      : 'Error';
  }

  static fromError(e: Error): WrappedError {
    // Keep e.message for top-level msg / callers and attach e as cause so
    // unwrapError, nodeErrorCode, and Pino's `caused by:` serializer have the
    // original error without duplicating the root stack on the wrapper itself.
    return new WrappedError(e.message, { cause: e });
  }

  static forMessage(msg: string, cause?: Error): WrappedError {
    return new WrappedError(msg, cause ? { cause } : undefined);
  }

  nodeErrorCode(): NodeJS.ErrnoException['code'] {
    return isNodeError(this.cause) ? this.cause?.code : undefined;
  }
}

export abstract class TypedError extends WrappedError {
  readonly type?: KnownErrorTypes = undefined;
  readonly httpCode: number = 500;

  static fromError(e: Error): TypedError {
    if (e instanceof TypedError) {
      return e;
    }

    const err = new GenericError(e.message, { cause: e.cause });
    if (e.stack) {
      err.stack = e.stack;
    }
    return err;
  }

  static fromAny(e: unknown): TypedError {
    if (isError(e)) {
      return this.fromError(e);
    }

    if (isString(e)) {
      return new GenericError(e);
    }

    return new GenericError(JSON.stringify(e));
  }
}

abstract class TypedHttpError<
  StatusT extends number = number,
> extends TypedError {
  readonly _!: StatusT;
  readonly httpCode: StatusT;

  constructor(httpCode: StatusT, message?: string, options?: ErrorOptions) {
    super(message, options);
    this.httpCode = httpCode;
  }
}

export abstract class BadRequestError extends TypedHttpError<400> {
  constructor(...params: ConstructorParameters<ErrorConstructor>) {
    super(400, ...params);
  }
}

abstract class NotFoundError extends TypedHttpError<404> {
  constructor(message?: string, options?: ErrorOptions) {
    super(404, message, options);
  }
}

export class ChannelNotFoundError extends NotFoundError {
  readonly type = 'channel_not_found';
  constructor(channelId: string | number) {
    super(`Channel ${channelId} not found`);
  }
}

export class TranscodeConfigNotFoundError extends NotFoundError {
  readonly type = 'transcode_config_not_found';
  constructor(id: string) {
    super(`Transcode config id = ${id} not found`);
  }
}

export type KnownErrorTypes =
  | 'channel_not_found'
  | 'generic_error'
  | 'transcode_config_not_found';

export class GenericError extends TypedError {
  readonly type = 'generic_error';
}

export class GenericBadRequestError extends BadRequestError {}

// A scheduling request that would change stored state is invalid as written.
export class ScheduleValidationError extends BadRequestError {}

// Result.attempt* wraps thrown errors, so the original may sit in the cause chain.
export function findBadRequestError(e: unknown): BadRequestError | undefined {
  let current: unknown = e;
  for (let depth = 0; depth < 5 && isError(current); depth++) {
    if (current instanceof BadRequestError) {
      return current;
    }
    current = current.cause;
  }
  return;
}

// Result.attempt* wraps the thrown error inside a WrappedError.
// Returns the error that was actually thrown.
export function unwrapError(e: Error): Error {
  let current = e;
  while (
    current instanceof WrappedError &&
    !(current instanceof TypedError) &&
    isError(current.cause)
  ) {
    current = current.cause;
  }
  return current;
}

export class GenericNotFoundError extends NotFoundError {
  constructor(id: string, entity: string) {
    super(`${entity} entity with id = ${id} not found`);
  }
}
