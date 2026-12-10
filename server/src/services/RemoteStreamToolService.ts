import { ChildProcessHelper } from '@/util/ChildProcessHelper.js';
import { isNonEmptyString } from '@/util/index.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import type { RemoteStreamToolsStatusResponse } from '@tunarr/types/api';
import { inject, injectable } from 'inversify';
import { Result } from '../types/result.ts';

export type RemoteStreamToolName = 'yt-dlp' | 'streamlink';

export const DEFAULT_YT_DLP_FORMAT = 'bv*[height<=1080]+ba/b';
// Stay comfortably under ETV next's 20 s DynamicTimeoutUs callback budget.
export const DEFAULT_YT_DLP_TIMEOUT_MS = 15_000;
const DETECT_TIMEOUT_MS = 5_000;
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

type DetectedToolInfo = {
  available: boolean;
  path?: string;
  version?: string;
};

export function firstNonEmptyLine(output: string): string | undefined {
  const firstLine = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return isNonEmptyString(firstLine) ? firstLine : undefined;
}

export function parseResolvedUrls(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => URL_SCHEME_PATTERN.test(line));
}

export function buildYtDlpResolveArgs(
  url: string,
  format: string = DEFAULT_YT_DLP_FORMAT,
): string[] {
  return [
    '-g',
    '-f',
    isNonEmptyString(format) ? format : DEFAULT_YT_DLP_FORMAT,
    '--no-playlist',
    '--',
    url,
  ];
}

@injectable()
export class RemoteStreamToolService {
  @InjectLogger() declare private logger: Logger;

  private tools: Record<RemoteStreamToolName, DetectedToolInfo> = {
    'yt-dlp': { available: false },
    streamlink: { available: false },
  };

  constructor(
    @inject(ChildProcessHelper)
    private childProcessHelper: ChildProcessHelper,
  ) {}

  async detectTools(): Promise<void> {
    await Promise.all([
      this.detectTool('yt-dlp'),
      this.detectTool('streamlink'),
    ]);
  }

  private async detectTool(tool: RemoteStreamToolName): Promise<void> {
    const lookupCommand = process.platform === 'win32' ? 'where' : 'which';

    let resolvedPath: string | undefined;
    try {
      const output = await this.childProcessHelper.getStdout(
        lookupCommand,
        [tool],
        {
          isPath: false,
          timeout: DETECT_TIMEOUT_MS,
        },
      );
      resolvedPath = firstNonEmptyLine(output);
    } catch {
      this.tools[tool] = { available: false };
      this.logger?.info('Remote stream tool %s not found on PATH', tool);
      return;
    }

    if (!isNonEmptyString(resolvedPath)) {
      this.tools[tool] = { available: false };
      return;
    }

    let version: string | undefined;
    try {
      const output = await this.childProcessHelper.getStdout(
        resolvedPath,
        ['--version'],
        {
          isPath: true,
          timeout: DETECT_TIMEOUT_MS,
        },
      );
      version = firstNonEmptyLine(output);
    } catch (err) {
      this.logger?.warn(
        err,
        'Found %s at %s but failed to read version',
        tool,
        resolvedPath,
      );
      this.tools[tool] = { available: false };
      return;
    }

    this.tools[tool] = {
      available: true,
      path: resolvedPath,
      version,
    };
    this.logger?.info(
      'Detected remote stream tool %s (%s) at %s',
      tool,
      version ?? 'unknown version',
      resolvedPath,
    );
  }

  isAvailable(tool: RemoteStreamToolName): boolean {
    return this.tools[tool].available;
  }

  getToolPath(tool: RemoteStreamToolName): string | undefined {
    return this.tools[tool].path;
  }

  getStatus(): RemoteStreamToolsStatusResponse {
    return {
      streamlink: {
        available: this.tools.streamlink.available,
        version: this.tools.streamlink.version,
      },
      ytDlp: {
        available: this.tools['yt-dlp'].available,
        version: this.tools['yt-dlp'].version,
      },
    };
  }

  async resolveUrls(
    url: string,
    format: string = DEFAULT_YT_DLP_FORMAT,
    timeoutMs: number = DEFAULT_YT_DLP_TIMEOUT_MS,
  ): Promise<Result<string[]>> {
    const ytDlpPath = this.getToolPath('yt-dlp');
    if (!this.isAvailable('yt-dlp') || !isNonEmptyString(ytDlpPath)) {
      return Result.forError(new Error('yt-dlp is not available'));
    }

    const args = buildYtDlpResolveArgs(url, format);
    return Result.attemptAsync(async () => {
      const output = await this.childProcessHelper.getStdout(ytDlpPath, args, {
        isPath: true,
        timeout: timeoutMs,
      });
      const urls = parseResolvedUrls(output);
      if (urls.length === 0) {
        const detail = firstNonEmptyLine(output);
        const message = isNonEmptyString(detail)
          ? `yt-dlp returned no stream URLs for ${url}: ${detail}`
          : `yt-dlp returned no stream URLs for ${url}`;
        throw new Error(message);
      }
      return urls;
    });
  }
}
