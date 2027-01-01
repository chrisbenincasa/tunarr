import type { ReadableFfmpegSettings } from '@/db/interfaces/ISettingsDB.js';
import type { Maybe, Nullable } from '@/types/util.js';
import { isDefined, isWindows } from '@/util/index.js';
import { FfmpegErrorLogFilePrefix } from '@/util/constants.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { FfmpegNumericLogLevels } from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import { isNull, isUndefined } from 'lodash-es';
import type { ChildProcessByStdio } from 'node:child_process';
import { exec, spawn } from 'node:child_process';
import events from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import type stream from 'node:stream';
import { LastNBytesStream } from '../util/LastNBytesStream.ts';
import {
  activeFfmpegReportFiles,
  makeFfmpegReportFileName,
} from './ffmpegReportFiles.ts';

export type FfmpegEvents = {
  // Emitted when the process ended with a code === 0, i.e. it exited
  // normally and cleanly and finished work.
  end: [obj?: { code: number; cmd: string }];
  // Emitted when the process exited in an error state
  error: [obj?: { code: Nullable<number>; cmd: string }];
  // Fired when the process exited, for any reason.
  // expected = true when Tunarr itself issued the end of the process
  exit: [
    code: Nullable<number>,
    signal: Nullable<NodeJS.Signals>,
    expected: boolean,
  ];
};

/**
 * Wrapper for an ffmpeg process with the given arguments
 */
export class FfmpegProcess extends events.EventEmitter<FfmpegEvents> {
  #logger: ReturnType<typeof LoggerFactory.child>;
  #processHandle?: ChildProcessByStdio<null, stream.Readable, stream.Readable>;
  #processKilled = false;
  #running = false;
  #sentData = false;
  #exited: Promise<void> = Promise.resolve();

  constructor(
    private ffmpegSettings: ReadableFfmpegSettings,
    private ffmpegName: string,
    private ffmpegArgs: string[],
    private logDirectory: string,
    public readonly environmentVariables: NodeJS.ProcessEnv = {},
  ) {
    super();
    this.#logger = LoggerFactory.child({
      className: FfmpegProcess.name,
      ffmpegName: this.ffmpegName,
    });
  }

  get initialized() {
    return isDefined(this.#processHandle);
  }

  /** Resolves once the spawned process has exited, or at once if none was spawned. */
  get exited(): Promise<void> {
    return this.#exited;
  }

  get running() {
    return this.#running;
  }

  get stdout() {
    if (!this.initialized) {
      return;
    }
    return this.#processHandle!.stdout;
  }

  start(): Maybe<stream.Readable> {
    if (this.initialized) {
      this.#logger.debug(
        'Tried to initialize ffmpeg process twice! Returning original stream.',
      );
      return this.#processHandle!.stdout;
    }

    const argsWithTokenRedacted = this.ffmpegArgs
      .join(' ')
      .replaceAll(/(X-Plex-Token=)([A-z0-9_\\-]+)/g, '$1REDACTED')
      .replaceAll(/(X-Emby-Token[:=]\s*)([A-z0-9_\\-]+)/g, '$1REDACTED');

    this.#logger.debug(
      `Starting ffmpeg with args: "%s"`,
      argsWithTokenRedacted,
    );

    const env = {
      ...process.env,
      ...this.environmentVariables,
    };

    const reportFileName = this.ffmpegSettings.enableFileLogging
      ? makeFfmpegReportFileName(this.ffmpegName)
      : undefined;

    if (reportFileName) {
      let logPath = path.join(this.logDirectory, reportFileName);
      if (isWindows()) {
        logPath = logPath.replaceAll('\\', '/').replaceAll(':/', '\\:/');
      }
      env['FFREPORT'] = `file=${logPath}:level=${
        FfmpegNumericLogLevels[this.ffmpegSettings.logLevel]
      }`;
    }

    this.#processHandle = spawn(this.ffmpegPath, this.ffmpegArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });

    // A failed spawn (e.g. ENOENT) emits 'close' but never 'exit'.
    const handle = this.#processHandle;
    this.#exited = new Promise((resolve) => {
      handle.once('exit', () => resolve());
      handle.once('close', () => resolve());
    });

    if (reportFileName) {
      activeFfmpegReportFiles.add(reportFileName);
      void this.#exited.then(() =>
        activeFfmpegReportFiles.delete(reportFileName),
      );
    }

    this.#running = true;

    // Pipe to our own stderr if enabled
    if (this.ffmpegSettings.enableLogging) {
      this.#processHandle.stderr.pipe(process.stderr, { end: false });
    }

    const bufferedOut = new LastNBytesStream({ bufSizeBytes: 25 * 1024 });
    this.#processHandle.stderr.pipe(bufferedOut);

    if (this.#processKilled) {
      this.#logger.debug('Sending SIGKILL to ffmpeg');
      this.#processHandle.kill('SIGKILL');
      return;
    }

    this.#processHandle.on('error', (error) => {
      this.#logger.error(
        {
          err: error,
          ffmpegPath: this.ffmpegPath,
          args: argsWithTokenRedacted,
        },
        `${this.ffmpegName} received error event`,
      );
    });

    this.#processHandle.on('close', () => {
      this.#running = false;
    });

    this.#processHandle.on('exit', (code, signal) => {
      this.#running = false;

      const expected =
        code === 0 ||
        (this.#processKilled &&
          (code === null ||
            code === 255 ||
            signal === 'SIGTERM' ||
            signal === 'SIGKILL')) ||
        (this.#processKilled && isWindows() && code === 1);

      this.#logger.info(
        {
          args: argsWithTokenRedacted,
          signal: signal ?? 'none',
          code,
          expected,
        },
        `${this.ffmpegName} exited. (signal=%s, code=%d, expected?=%s)`,
        signal ?? 'none',
        code ?? -1,
        expected,
      );

      this.emit('exit', code, signal, expected);

      if (expected) {
        this.emit('end');
      } else {
        const normalizedName = this.ffmpegName
          .toLowerCase()
          .replaceAll(' ', '-');
        const outPath = path.join(
          this.logDirectory,
          `${FfmpegErrorLogFilePrefix}${normalizedName}-${+dayjs()}.log`,
        );

        this.#logger.info(
          'Dumping last %d bytes from ffmpeg logging to console and file: %s. Please report this bug with the contents of this file attached!',
          bufferedOut.bufSizeBytes,
          outPath,
        );

        const bufferedBytes = bufferedOut.getLastN().toString('utf-8');
        this.#logger.error(
          {
            ffmpegPath: this.ffmpegPath,
            code,
            signal: signal ?? 'none',
            outPath,
            args: argsWithTokenRedacted,
            stderr: bufferedBytes,
          },
          '%s exited unexpectedly (code=%d, signal=%s). Last %d bytes of stderr captured.',
          this.ffmpegName,
          code ?? -1,
          signal ?? 'none',
          bufferedOut.bufSizeBytes,
        );
        fs.writeFile(
          outPath,
          bufferedBytes + `\n\nOriginal command: ${argsWithTokenRedacted}`,
        ).catch((e) => {
          this.#logger.error(
            { err: e, outPath, bufSizeBytes: bufferedOut.bufSizeBytes },
            'Failed to write last %d bytes to out path: %s',
            bufferedOut.bufSizeBytes,
            outPath,
          );
        });

        if (code === 255 && !this.#processKilled) {
          // ffmpeg exits 255 on SIGTERM or SIGINT, so something outside
          // Tunarr stopped it. Output already sent ends cleanly; a stream
          // that never started falls back to the error screen.

          if (this.#sentData) {
            this.emit('end');
          } else {
            this.emit('error', {
              code: code,
              cmd: `${this.ffmpegPath} ${argsWithTokenRedacted}`,
            });
          }
        } else {
          process.stderr.write(
            bufferedBytes + `\n\nOriginal command: ${argsWithTokenRedacted}`,
          );
          this.emit('error', {
            code: code,
            cmd: `${this.ffmpegPath} ${argsWithTokenRedacted}`,
          });
        }
      }
    });

    this.#processHandle.stdout.once('data', (d) => {
      if (d) {
        this.#sentData = true;
      }
    });

    return this.#processHandle.stdout;
  }

  kill() {
    this.#processKilled = true;

    if (this.#processHandle?.killed || !this.#running) {
      this.#logger.debug(
        `${this.ffmpegName} received kill command but process already ended.`,
      );
      return;
    } else {
      this.#logger.debug(`${this.ffmpegName} received kill command`);
    }

    if (isDefined(this.#processHandle)) {
      this.#logger.debug(`${this.ffmpegName} sending SIGTERM`);
      if (isWindows()) {
        if (isUndefined(this.#processHandle.pid)) {
          this.#logger.warn(
            { ffmpegPath: this.ffmpegPath },
            'Underlying process had no PID. This implies it was never properly started...',
          );
          return;
        }
        exec(`taskkill /pid ${this.#processHandle.pid} /t /f`, (err) => {
          if (!isNull(err)) {
            this.#processKilled = false;
            this.#logger.warn(
              { err, pid: this.#processHandle?.pid },
              'Unable to kill process on Windows',
            );
          }
        });
      } else {
        this.#processHandle.kill();
        setTimeout(() => {
          if (this.#running) {
            this.#logger.info(
              `${this.ffmpegName} still running after SIGTERM. Sending SIGKILL`,
            );
            this.#processHandle?.kill('SIGKILL');
          }
        }, 15_000);
      }
    }
  }

  get ffmpegPath() {
    return this.ffmpegSettings.ffmpegExecutablePath;
  }

  get args() {
    return this.ffmpegArgs;
  }
}
