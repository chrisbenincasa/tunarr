import { FfprobeMediaInfoSchema } from '@/types/ffmpeg.js';
import { KEYS } from '@/types/inject.js';
import { Result } from '@/types/result.js';
import type { Nullable } from '@/types/util.js';
import type { GetStdoutOptions } from '@/util/ChildProcessHelper.js';
import { ChildProcessHelper } from '@/util/ChildProcessHelper.js';
import { cacheGetOrSet } from '@/util/cache.js';
import dayjs from '@/util/dayjs.js';
import { fileExists } from '@/util/fsUtil.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { seq } from '@tunarr/shared/util';
import type { FfmpegErrorReason } from '@tunarr/types/api';
import { inject, injectable } from 'inversify';
import {
  drop,
  filter,
  isEmpty,
  isError,
  map,
  nth,
  reject,
  split,
  trim,
} from 'lodash-es';
import NodeCache from 'node-cache';
import { format } from 'node:util';
import {
  attempt,
  isNodeError,
  isNonEmptyString,
  parseIntOrNull,
} from '../util/index.ts';
import { sanitizeForExec } from '../util/strings.ts';
import { FfmpegCapabilities } from './builder/capabilities/FfmpegCapabilities.ts';

const CacheKeys = {
  ENCODERS: 'encoders',
  DECODERS: 'decoders',
  HWACCELS: 'hwaccels',
  OPTIONS: 'options',
  NVIDIA: 'nvidia',
  VAINFO: 'vainfo_%s_%s',
  FILTERS: 'filters',
} as const;

export type FfmpegVersionResult = {
  versionString: string;
  majorVersion?: Nullable<number>;
  minorVersion?: Nullable<number>;
  patchVersion?: Nullable<number>;
  versionDetails?: Nullable<string>;
  isUnknown: boolean;
  error?: string;
  errorReason?: FfmpegErrorReason;
};

export type FfmpegEncoder = {
  ffmpegName: string;
  name: string;
};

const VersionExtractionPattern = /version\s+([^\s]+)\s+.*Copyright/;
const VersionNumberExtractionPattern = /n?(\d+)\.(\d+)(\.(\d+))?[_\-.]*(.*)/;
const CoderExtractionPattern = /[A-Z.]+\s([a-z0-9_-]+)\s*(.*)$/;
export const FFmpegOptionsExtractionPattern = /^-([a-z_]+)\s+.*/m;
const FfmpegFilterExtractionPattern = /^\s*?[A-Z.]+\s+(\w+).*/m;

export function parseVideoDecoderNames(decodersOutput: string): string[] {
  return seq.collect(
    filter(split(decodersOutput, '\n'), (line) => /^\s*?V/.test(line)),
    (line) => line.trim().match(CoderExtractionPattern)?.[1],
  );
}

@injectable()
export class FfmpegInfo {
  private static resultCache: NodeCache = new NodeCache({
    stdTTL: dayjs.duration({ hours: 1 }).asSeconds(),
  });

  private static makeCacheKey(
    path: string,
    command: keyof typeof CacheKeys,
    ...args: string[]
  ): string {
    return format(`${path}_${CacheKeys[command]}`, ...args);
  }

  private childProcessHelper = new ChildProcessHelper();

  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(KEYS.FFmpegPath) private ffmpegPath: string,
    @inject(KEYS.FFprobePath) private ffprobePath: string,
  ) {}

  async seed() {
    this.logger.debug('Seeding ffmpeg info');
    try {
      return await Promise.allSettled([
        this.getAvailableAudioEncoders(),
        this.getAvailableVideoEncoders(),
        this.getAvailableVideoDecoders(),
        this.getHwAccels(),
        this.getOptions(),
        this.getFilters(),
      ]);
    } catch (e) {
      this.logger.error(
        { err: e, ffmpegPath: this.ffmpegPath, ffprobePath: this.ffprobePath },
        'Unexpected error during ffmpeg info seed',
      );
      return;
    }
  }

  async getVersion(): Promise<FfmpegVersionResult> {
    try {
      const s = await this.getFfmpegStdout(['-version']);
      return this.parseFfmpegVersion(s, 'ffmpeg');
    } catch (err) {
      this.logger.error(
        { err, ffmpegPath: this.ffmpegPath, args: ['-version'] },
        'Failed to get ffmpeg version',
      );
      return this.versionFailure(err, this.ffmpegPath);
    }
  }

  async getFfprobeVersion(): Promise<FfmpegVersionResult> {
    try {
      const s = await this.getFfprobeStdout(['-version']);
      return this.parseFfmpegVersion(s, 'ffprobe');
    } catch (err) {
      this.logger.error(
        { err, ffprobePath: this.ffprobePath, args: ['-version'] },
        'Failed to get ffprobe version',
      );
      return this.versionFailure(err, this.ffprobePath);
    }
  }

  private async versionFailure(
    err: unknown,
    executablePath: string,
  ): Promise<FfmpegVersionResult> {
    return {
      versionString: 'unknown',
      isUnknown: true,
      error: isError(err) ? err.message : String(err),
      errorReason: (await this.isMissingExecutable(err, executablePath))
        ? 'not_found'
        : 'failed_to_run',
    };
  }

  // Linux also reports ENOENT when the file exists but its loader or script
  // interpreter does not, so the error code alone does not prove it is missing.
  private async isMissingExecutable(err: unknown, executablePath: string) {
    if (!isNodeError(err) || err.code !== 'ENOENT') {
      return false;
    }

    try {
      return !(await fileExists(sanitizeForExec(executablePath)));
    } catch {
      return false;
    }
  }

  parseFfmpegVersion(
    output: string,
    app: string = 'ffmpeg',
  ): FfmpegVersionResult {
    const m = output.match(VersionExtractionPattern);
    if (!m) {
      this.logger.warn(
        {
          app,
          executablePath:
            app === 'ffprobe' ? this.ffprobePath : this.ffmpegPath,
          output,
        },
        '%s -version command output not in the expected format',
        app,
      );
      return { versionString: 'unknown', isUnknown: true };
    }
    const versionString = m[1]!;

    const extractedNums = versionString.match(VersionNumberExtractionPattern);

    if (!extractedNums) {
      return { versionString, isUnknown: true };
    }

    const majorString = nth(extractedNums, 1);
    const minorString = nth(extractedNums, 2);
    const patchString = nth(extractedNums, 4);
    const rest = nth(extractedNums, 5);
    const majorNum = isNonEmptyString(majorString)
      ? parseIntOrNull(majorString)
      : null;
    const minorNum = isNonEmptyString(minorString)
      ? parseIntOrNull(minorString)
      : null;
    const patchNum = isNonEmptyString(patchString)
      ? parseIntOrNull(patchString)
      : null;

    return {
      versionString,
      majorVersion: majorNum,
      minorVersion: minorNum,
      patchVersion: patchNum,
      versionDetails: rest,
      isUnknown: false,
    };
  }

  async getAvailableAudioEncoders(): Promise<Result<FfmpegEncoder[]>> {
    return Result.attemptAsync(async () => {
      const out = await cacheGetOrSet(
        FfmpegInfo.resultCache,
        this.cacheKey('ENCODERS'),
        () => this.getFfmpegStdout(['-hide_banner', '-encoders']),
      );

      const matchingLines = seq.collect(
        filter(split(out, '\n'), (line) => /^\s*?A/.test(line)),
        (line) => line.trim().match(CoderExtractionPattern),
      );
      return map(
        reject(matchingLines, (arr) => arr.length < 3),
        (arr) => ({ ffmpegName: arr[1]!, name: arr[2]! }),
      );
    });
  }

  async getAvailableVideoEncoders(): Promise<Result<FfmpegEncoder[]>> {
    return Result.attemptAsync(async () => {
      const out = await cacheGetOrSet(
        FfmpegInfo.resultCache,
        this.cacheKey('ENCODERS'),
        () => this.getFfmpegStdout(['-hide_banner', '-encoders']),
      );

      const matchingLines = seq.collect(
        filter(split(out, '\n'), (line) => /^\s*?V/.test(line)),
        (line) => line.trim().match(CoderExtractionPattern),
      );

      return map(
        reject(matchingLines, (arr) => arr.length < 3),
        (arr) => ({ ffmpegName: arr[1]!, name: arr[2]! }),
      );
    });
  }

  async getAvailableVideoDecoders(): Promise<Result<string[]>> {
    return Result.attemptAsync(async () => {
      const out = await cacheGetOrSet(
        FfmpegInfo.resultCache,
        this.cacheKey('DECODERS'),
        () => this.getFfmpegStdout(['-hide_banner', '-decoders']),
      );
      return parseVideoDecoderNames(out);
    });
  }

  async getHwAccels() {
    const res = await attempt(async () => {
      const out = await cacheGetOrSet(
        FfmpegInfo.resultCache,
        this.cacheKey('HWACCELS'),
        () => this.getFfmpegStdout(['-hide_banner', '-hwaccels']),
      );

      return reject(map(drop(split(out, '\n'), 1), trim), (s) => isEmpty(s));
    });

    if (isError(res)) {
      this.logger.warn(
        {
          err: res,
          ffmpegPath: this.ffmpegPath,
          args: ['-hide_banner', '-hwaccels'],
        },
        'Failed to detect available ffmpeg hardware accelerators',
      );
      return [];
    }

    return res;
  }

  async getOptions() {
    return Result.attemptAsync(async () => {
      const out = await cacheGetOrSet(
        FfmpegInfo.resultCache,
        this.cacheKey('OPTIONS'),
        () => this.getFfmpegStdout(['-hide_banner', '-help', 'long']),
      );

      const nonEmptyLines = reject(map(drop(split(out, '\n'), 1), trim), (s) =>
        isEmpty(s),
      );

      return seq.collect(nonEmptyLines, (line) => {
        return line.match(FFmpegOptionsExtractionPattern)?.[1];
      });
    });
  }

  async getFilters() {
    return Result.attemptAsync(async () => {
      const out = await cacheGetOrSet(
        FfmpegInfo.resultCache,
        this.cacheKey('FILTERS'),
        () => this.getFfmpegStdout(['-hide_banner', '-filters']),
      );

      const nonEmptyLines = reject(map(drop(split(out, '\n'), 1), trim), (s) =>
        isEmpty(s),
      );

      return seq.collect(nonEmptyLines, (line) => {
        return line.match(FfmpegFilterExtractionPattern)?.[1];
      });
    });
  }

  async hasOption(
    option: string,
    defaultOnMissing: boolean = false,
    defaultOnError: boolean = false,
  ) {
    const opts = await this.getOptions();
    if (opts.isFailure()) {
      this.logger.warn(
        {
          err: opts.error,
          ffmpegPath: this.ffmpegPath,
          option,
          defaultOnError,
        },
        'Failed to inspect ffmpeg options when checking for %s',
        option,
      );
      return defaultOnError;
    }
    return opts.get().includes(option) ? true : defaultOnMissing;
  }

  async getCapabilities() {
    const [
      optionsResult,
      encodersResult,
      filtersResult,
      hwAccelResult,
      decodersResult,
    ] = await Promise.allSettled([
      this.getOptions(),
      this.getAvailableVideoEncoders(),
      this.getFilters(),
      this.getHwAccels(),
      this.getAvailableVideoDecoders(),
    ]);

    return new FfmpegCapabilities(
      optionsResult.status === 'rejected'
        ? new Set()
        : optionsResult.value
            .map((arr) => new Set(arr))
            .getOrElse(() => new Set()),
      encodersResult.status === 'rejected'
        ? new Map<string, FfmpegEncoder>()
        : encodersResult.value
            .map(
              (arr) =>
                new Map(
                  arr.map((encoder) => [encoder.ffmpegName, encoder] as const),
                ),
            )
            .getOrElse(() => new Map<string, FfmpegEncoder>()),
      filtersResult.status === 'rejected'
        ? new Set()
        : filtersResult.value
            .map((arr) => new Set(arr))
            .getOrElse(() => new Set()),
      hwAccelResult.status === 'rejected'
        ? new Set()
        : new Set(hwAccelResult.value),
      decodersResult.status === 'rejected'
        ? new Set<string>()
        : decodersResult.value
            .map((arr) => new Set(arr))
            .getOrElse(() => new Set<string>()),
    );
  }

  async probeFile(path: string, timeout?: number) {
    const output = await this.getFfprobeStdout(
      [
        '-hide_banner',
        '-print_format',
        'json',
        '-show_format',
        '-show_chapters',
        '-show_streams',
        `${path}`,
      ],
      { timeout, swallowError: false },
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(output);
    } catch (err) {
      this.logger.error(
        {
          err,
          path,
          ffprobePath: this.ffprobePath,
          output,
        },
        'Unable to parse ffprobe JSON output for file %s',
        path,
      );
      throw err;
    }

    const result = await FfprobeMediaInfoSchema.safeParseAsync(parsed, {
      reportInput: true,
    });

    if (!result.success) {
      this.logger.warn(
        {
          err: result.error,
          path,
          ffprobePath: this.ffprobePath,
          output,
        },
        'Unable to parse ffprobe output for file %s',
        path,
      );
      return;
    }

    return result.data;
  }

  private getFfmpegStdout(
    args: string[],
    opts: GetStdoutOptions = { swallowError: false },
  ): Promise<string> {
    return this.getStdout(this.ffmpegPath, args, opts);
  }

  private getFfprobeStdout(
    args: string[],
    opts: GetStdoutOptions = { swallowError: false },
  ): Promise<string> {
    return this.getStdout(this.ffprobePath, args, opts);
  }

  private getStdout(
    executable: string,
    args: string[],
    opts?: GetStdoutOptions,
  ): Promise<string> {
    return this.childProcessHelper.getStdout(executable, args, opts);
  }

  private cacheKey(key: keyof typeof CacheKeys): string {
    return FfmpegInfo.makeCacheKey(this.ffmpegPath, key);
  }
}
