import type { Logger } from '@/util/logging/LoggerFactory.js';
import { describe, expect, it, vi } from 'vitest';
import Fixer from './fixer.ts';

function makeMockLogger() {
  return {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  } as unknown as Logger & {
    debug: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
}

class AsyncFailingFixer extends Fixer {
  protected logger: Logger;
  constructor(
    logger: Logger,
    private failure: Error,
  ) {
    super();
    this.logger = logger;
  }

  protected override async runInternal(): Promise<void> {
    await Promise.resolve();
    throw this.failure;
  }
}

class SyncFailingFixer extends Fixer {
  protected logger: Logger;
  constructor(
    logger: Logger,
    private failure: Error,
  ) {
    super();
    this.logger = logger;
  }

  protected override runInternal(): Promise<void> {
    throw this.failure;
  }
}

describe('Fixer.run', () => {
  it('logs structured error with fixer name and rethrows on async rejection', async () => {
    const logger = makeMockLogger();
    const err = new Error('async failure');
    const fixer = new AsyncFailingFixer(logger, err);

    await expect(fixer.run()).rejects.toThrow('async failure');

    expect(logger.error).toHaveBeenCalledWith(
      { err, fixer: 'AsyncFailingFixer' },
      'Error when running fixer',
    );
  });

  it('logs structured error with fixer name and rethrows on synchronous throw', async () => {
    const logger = makeMockLogger();
    const err = new Error('sync failure');
    const fixer = new SyncFailingFixer(logger, err);

    await expect(fixer.run()).rejects.toThrow('sync failure');

    expect(logger.error).toHaveBeenCalledWith(
      { err, fixer: 'SyncFailingFixer' },
      'Error when running fixer',
    );
  });
});
