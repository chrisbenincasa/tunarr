import { fileExists } from '@/util/fsUtil.js';
import { isNonEmptyString } from '@/util/index.js';
import { sanitizeForExec } from '@/util/strings.js';
import { injectable } from 'inversify';
import { isEmpty } from 'lodash-es';
import type {
  ChildProcessByStdio,
  ExecFileOptionsWithStringEncoding,
  SpawnOptions,
} from 'node:child_process';
import { execFile, spawn } from 'node:child_process';
import events from 'node:events';
import type { Readable } from 'node:stream';
import PQueue from 'p-queue';
import type { TypedEventEmitter } from '../types/eventEmitter.ts';

import { LastNBytesStream } from './LastNBytesStream.ts';
import { InjectLogger } from './inject.ts';
import type { Logger } from './logging/LoggerFactory.ts';

type SpawnOpts = {
  name: string;
  restartOnFailure: boolean;
  maxAttempts: number;
  additionalOpts?: SpawnOptions;
};

type ChildProcessEvents = {
  restart: () => void;
};

abstract class ITypedEventEmitter extends (events.EventEmitter as new () => TypedEventEmitter<ChildProcessEvents>) {}

const _internalStart = Symbol('ChildProcessWrapper#start');

export class ChildProcessWrapper extends ITypedEventEmitter {
  private underlying?: ChildProcessByStdio<null, Readable, Readable>;
  private attempts = 0;
  private wasAborted = false;

  constructor(
    private logger: Logger,
    private path: string,
    private args: readonly string[],
    private opts: SpawnOpts,
    private controller: AbortController,
    private env?: NodeJS.ProcessEnv,
  ) {
    super();
  }

  get process() {
    return this.underlying;
  }

  get abortController() {
    return this.controller;
  }

  // Signals on every call, so a caller can escalate from SIGTERM to SIGKILL.
  kill(signal: NodeJS.Signals = 'SIGTERM') {
    this.wasAborted = true;
    this.underlying?.kill(signal);
  }

  [_internalStart]() {
    this.attempts++;
    if (this.attempts > this.opts.maxAttempts) {
      this.logger.fatal(
        'Unable to start process %s after %d attempts. Giving up',
        this.opts.name,
        this.opts.maxAttempts,
      );
      throw new Error('Cannot start sub process');
    }

    this.logger.debug('Starting process: %s %O', this.path, this.args);
    const proc = spawn(this.path, this.args, {
      ...(this.opts.additionalOpts ?? {}),
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: this.controller.signal,
      env: this.env,
      detached: false,
    });

    const bufferedOut = new LastNBytesStream({ bufSizeBytes: 10 * 1024 });
    proc.stderr.pipe(bufferedOut);

    proc.on('error', (err) => {
      this.logger.error(err, 'Error!');

      if (!this.opts.restartOnFailure) {
        return; // Do not attempt to restart if we manually aborted.
      }

      this[_internalStart]();
    });

    proc.on('exit', (code, signal) => {
      this.logger.warn(
        'Process (name = %s, pid = %d) died with code = %d and signal %s',
        this.opts.name,
        proc.pid ?? -1,
        code ?? -1,
        signal ?? 'UNKNOWN',
      );

      if (!this.wasAborted && code !== 0) {
        const bufferedBytes = bufferedOut.getLastN().toString('utf-8');
        this.logger.error(bufferedBytes);
      }

      if (!this.wasAborted && this.opts.restartOnFailure) {
        this.logger.debug('Attempting to restart process');
        this[_internalStart]();
      }
    });

    this.underlying = proc;
    return proc;
  }
}

export type GetStdoutOptions = {
  swallowError?: boolean;
  env?: NodeJS.ProcessEnv;
  isPath?: boolean;
  timeout?: number;
};

export type ChildProcessFailureReason =
  | 'stall_timeout'
  | 'hard_timeout'
  | 'exit_error'
  | 'spawn_error';

export class ChildProcessExecutionError extends Error {
  constructor(
    message: string,
    public readonly reason: ChildProcessFailureReason,
    public readonly details: {
      timeoutMs?: number;
      exitCode?: number | null;
      signal?: NodeJS.Signals | null;
      stderr?: string;
    } = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ChildProcessExecutionError';
  }
}

export type ExecWithProgressOptions = {
  stallTimeoutMs: number;
  hardTimeoutMs: number;
  killGracePeriodMs?: number;
  maxStderrBytes?: number;
  env?: NodeJS.ProcessEnv;
  isPath?: boolean;
};

@injectable()
export class ChildProcessHelper {
  private execQueue = new PQueue({ concurrency: 3 });

  @InjectLogger() declare private readonly logger: Logger;

  getStdout(
    executable: string,
    args: string[],
    opts: GetStdoutOptions = { swallowError: false, isPath: true },
  ): Promise<string> {
    const { timeout, env, swallowError, isPath } = opts;
    return this.execQueue.add(
      async () => {
        const sanitizedPath = sanitizeForExec(executable);
        if (isPath && !(await fileExists(sanitizedPath))) {
          throw new Error(`Path at ${sanitizedPath} does not exist`);
        }

        const opts: ExecFileOptionsWithStringEncoding = {
          encoding: 'utf8',
          windowsHide: true,
          timeout,
        };

        if (!isEmpty(env)) {
          opts.env = env;
        }

        this.logger.debug(
          `Executing child process: "${sanitizedPath}" ${args.join(' ')}`,
        );

        return await new Promise((resolve, reject) => {
          execFile(sanitizedPath, args, opts, function (error, stdout, stderr) {
            if (error !== null && !swallowError) {
              // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
              reject(error);
            }
            resolve(isNonEmptyString(stdout) ? stdout : stderr);
          });
        });
      },
      { throwOnTimeout: true },
    );
  }

  execWithProgress(
    executable: string,
    args: readonly string[],
    opts: ExecWithProgressOptions,
  ): Promise<void> {
    const {
      stallTimeoutMs,
      hardTimeoutMs,
      killGracePeriodMs = 5_000,
      maxStderrBytes = 16 * 1024,
      env,
      isPath = true,
    } = opts;

    return this.execQueue.add(async () => {
      const sanitizedPath = sanitizeForExec(executable);
      if (isPath && !(await fileExists(sanitizedPath))) {
        throw new Error(`Path at ${sanitizedPath} does not exist`);
      }

      this.logger.debug(
        `Executing child process with progress timeout: "${sanitizedPath}" ${args.join(' ')}`,
      );

      await new Promise<void>((resolve, reject) => {
        const spawnOpts: SpawnOptions = {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        };
        if (!isEmpty(env)) {
          spawnOpts.env = env;
        }

        const proc = spawn(sanitizedPath, args, spawnOpts);

        const stderrChunks: Buffer[] = [];
        let stderrBytes = 0;
        const getStderr = () => {
          const combined = Buffer.concat(stderrChunks);
          const sliced =
            combined.length > maxStderrBytes
              ? combined.subarray(combined.length - maxStderrBytes)
              : combined;
          return sliced.toString('utf8').trim();
        };

        let settled = false;
        let timeoutReason: 'stall_timeout' | 'hard_timeout' | undefined;
        let stallTimer: NodeJS.Timeout | undefined;
        let hardTimer: NodeJS.Timeout | undefined;
        let killEscalationTimer: NodeJS.Timeout | undefined;

        const clearAllTimers = () => {
          if (stallTimer) {
            clearTimeout(stallTimer);
            stallTimer = undefined;
          }
          if (hardTimer) {
            clearTimeout(hardTimer);
            hardTimer = undefined;
          }
          if (killEscalationTimer) {
            clearTimeout(killEscalationTimer);
            killEscalationTimer = undefined;
          }
        };

        const terminate = (reason: 'stall_timeout' | 'hard_timeout') => {
          if (timeoutReason || settled) {
            return;
          }
          timeoutReason = reason;
          clearAllTimers();
          proc.kill('SIGTERM');
          killEscalationTimer = setTimeout(() => {
            if (!settled) {
              proc.kill('SIGKILL');
            }
          }, killGracePeriodMs);
          killEscalationTimer.unref();
        };

        const resetStallTimer = () => {
          if (timeoutReason || settled) {
            return;
          }
          if (stallTimer) {
            clearTimeout(stallTimer);
          }
          stallTimer = setTimeout(() => {
            terminate('stall_timeout');
          }, stallTimeoutMs);
        };

        hardTimer = setTimeout(() => {
          terminate('hard_timeout');
        }, hardTimeoutMs);
        resetStallTimer();

        proc.stdout?.on('data', () => {
          resetStallTimer();
        });

        proc.stderr?.on('data', (chunk: Buffer) => {
          stderrChunks.push(chunk);
          stderrBytes += chunk.length;
          while (stderrBytes > maxStderrBytes && stderrChunks.length > 1) {
            const removed = stderrChunks.shift();
            if (removed) {
              stderrBytes -= removed.length;
            }
          }
        });

        proc.on('error', (err) => {
          if (settled) {
            return;
          }
          settled = true;
          clearAllTimers();
          reject(
            new ChildProcessExecutionError(
              `Failed to spawn process: ${err.message}`,
              'spawn_error',
              { stderr: getStderr() },
              { cause: err },
            ),
          );
        });

        proc.on('close', (code, signal) => {
          if (settled) {
            return;
          }
          settled = true;
          clearAllTimers();

          const stderr = getStderr();
          if (timeoutReason === 'stall_timeout') {
            reject(
              new ChildProcessExecutionError(
                `Process stalled: no progress output for ${stallTimeoutMs}ms`,
                'stall_timeout',
                {
                  timeoutMs: stallTimeoutMs,
                  exitCode: code,
                  signal,
                  stderr,
                },
              ),
            );
            return;
          }

          if (timeoutReason === 'hard_timeout') {
            reject(
              new ChildProcessExecutionError(
                `Process exceeded hard timeout of ${hardTimeoutMs}ms`,
                'hard_timeout',
                {
                  timeoutMs: hardTimeoutMs,
                  exitCode: code,
                  signal,
                  stderr,
                },
              ),
            );
            return;
          }

          if (code !== 0) {
            reject(
              new ChildProcessExecutionError(
                `Process exited with code ${code ?? 'null'}${signal ? ` (signal ${signal})` : ''}`,
                'exit_error',
                {
                  exitCode: code,
                  signal,
                  stderr,
                },
              ),
            );
            return;
          }

          resolve();
        });
      });
    });
  }

  async spawn(
    executable: string,
    args: readonly string[],
    opts?: Partial<SpawnOpts>,
    env?: NodeJS.ProcessEnv,
    isPath: boolean = true,
  ) {
    const resolvedOpts = createDefaultSpawnOpts(opts);
    const sanitizedPath = sanitizeForExec(executable);
    if (isPath && !(await fileExists(sanitizedPath))) {
      throw new Error(`Path at ${sanitizedPath} does not exist`);
    }
    this.logger.debug(
      `Spawning child process: "${sanitizedPath}" ${args.join(' ')}`,
    );

    const controller = new AbortController();

    const wrapper = new ChildProcessWrapper(
      this.logger,
      sanitizedPath,
      args,
      resolvedOpts,
      controller,
      env,
    );
    wrapper[_internalStart]();

    return wrapper;
  }
}

export function createDefaultSpawnOpts(opts?: Partial<SpawnOpts>): SpawnOpts {
  return {
    restartOnFailure: opts?.restartOnFailure ?? true,
    maxAttempts: opts?.maxAttempts ?? 1,
    name: opts?.name ?? 'unknown',
    additionalOpts: opts?.additionalOpts,
  } satisfies SpawnOpts;
}
