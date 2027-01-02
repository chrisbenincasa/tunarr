import { describe, expect, test } from 'vitest';
import {
  ChildProcessExecutionError,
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

describe('ChildProcessHelper.execWithProgress', () => {
  const helper = new ChildProcessHelper();

  test('succeeds when stdout progress keeps arriving past stallTimeoutMs', async () => {
    // Emits progress every 40ms for 280ms total, exceeding stallTimeoutMs=150ms.
    const script = `
      let count = 0;
      const timer = setInterval(() => {
        process.stdout.write('progress=continue\\n');
        count++;
        if (count >= 7) {
          clearInterval(timer);
          process.stdout.write('progress=end\\n');
          process.exit(0);
        }
      }, 40);
    `;

    await expect(
      helper.execWithProgress(process.execPath, ['-e', script], {
        stallTimeoutMs: 150,
        hardTimeoutMs: 5_000,
        isPath: true,
      }),
    ).resolves.toBeUndefined();
  });

  test('terminates and fails with stall_timeout when stdout stops emitting progress', async () => {
    // Prints one progress line, then stalls forever.
    const script = `
      process.stdout.write('progress=continue\\n');
      setInterval(() => {}, 10_000);
    `;

    await expect(
      helper.execWithProgress(process.execPath, ['-e', script], {
        stallTimeoutMs: 120,
        hardTimeoutMs: 5_000,
        killGracePeriodMs: 200,
        isPath: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ChildProcessExecutionError &&
        err.reason === 'stall_timeout' &&
        err.details.timeoutMs === 120
      );
    });
  });

  test('terminates and fails with hard_timeout even while stdout keeps emitting progress', async () => {
    const script = `
      setInterval(() => {
        process.stdout.write('progress=continue\\n');
      }, 30);
    `;

    await expect(
      helper.execWithProgress(process.execPath, ['-e', script], {
        stallTimeoutMs: 500,
        hardTimeoutMs: 180,
        killGracePeriodMs: 200,
        isPath: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ChildProcessExecutionError &&
        err.reason === 'hard_timeout' &&
        err.details.timeoutMs === 180
      );
    });
  });

  test('fails with exit_error and captures stderr on non-zero exit', async () => {
    const script = `
      process.stderr.write('Invalid data found when processing input\\n');
      process.exit(1);
    `;

    await expect(
      helper.execWithProgress(process.execPath, ['-e', script], {
        stallTimeoutMs: 1_000,
        hardTimeoutMs: 5_000,
        isPath: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ChildProcessExecutionError &&
        err.reason === 'exit_error' &&
        err.details.exitCode === 1 &&
        err.details.stderr === 'Invalid data found when processing input'
      );
    });
  });

  test('bounds captured stderr to the trailing maxStderrBytes', async () => {
    const script = `
      process.stderr.write('A'.repeat(200) + 'TAIL_MARKER');
      process.exit(2);
    `;

    await expect(
      helper.execWithProgress(process.execPath, ['-e', script], {
        stallTimeoutMs: 1_000,
        hardTimeoutMs: 5_000,
        maxStderrBytes: 32,
        isPath: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ChildProcessExecutionError &&
        err.reason === 'exit_error' &&
        err.details.exitCode === 2 &&
        (err.details.stderr?.endsWith('TAIL_MARKER') ?? false) &&
        (err.details.stderr?.length ?? 0) <= 32
      );
    });
  });
});
