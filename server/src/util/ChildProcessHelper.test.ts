import { describe, expect, test, vi } from 'vitest';
import type { Logger } from './logging/LoggerFactory.ts';
import {
  ChildProcessHelper,
  createDefaultSpawnOpts,
} from './ChildProcessHelper.ts';

describe('createDefaultSpawnOpts', () => {
  test('keeps additional spawn options such as cwd', () => {
    const opts = createDefaultSpawnOpts({
      name: 'meilisearch',
      additionalOpts: { cwd: '/config/tunarr' },
    });

    expect(opts.additionalOpts).toEqual({ cwd: '/config/tunarr' });
  });

  test('fills defaults when no options are given', () => {
    expect(createDefaultSpawnOpts()).toEqual({
      restartOnFailure: true,
      maxAttempts: 1,
      name: 'unknown',
      additionalOpts: undefined,
    });
  });
});

describe('ChildProcessHelper.spawn logging', () => {
  test('logs structured exit context and stderr on non-zero exit', async () => {
    const mockLogger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      fatal: vi.fn(),
    };

    const helper = new ChildProcessHelper();
    Object.defineProperty(helper, 'logger', {
      value: mockLogger as unknown as Logger,
      writable: true,
    });

    const wrapper = await helper.spawn(
      process.execPath,
      ['-e', 'process.stderr.write("boom stderr"); process.exit(2);'],
      { name: 'test-proc', restartOnFailure: false, maxAttempts: 1 },
    );

    await new Promise<void>((resolve) => {
      wrapper.process?.once('exit', () => {
        // Give stderr pipe a tick to flush into LastNBytesStream
        setImmediate(resolve);
      });
    });

    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        processName: 'test-proc',
        executable: process.execPath,
        code: 2,
      }),
      'Child process exited',
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        processName: 'test-proc',
        executable: process.execPath,
        code: 2,
        stderr: 'boom stderr',
      }),
      'Child process exited with non-zero status',
    );
  });
});
