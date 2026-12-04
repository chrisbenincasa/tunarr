import { isNonEmptyString } from '@/util/index.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import type { RemoteStreamToolsStatusResponse } from '@tunarr/types/api';
import { injectable } from 'inversify';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Result } from '../types/result.ts';

const execFileAsync = promisify(execFile);

export type RemoteStreamToolName = 'yt-dlp' | 'streamlink';

export const DEFAULT_YT_DLP_FORMAT = 'bv*[height<=1080]+ba/b';
// Stay comfortably under ETV next's 20 s DynamicTimeoutUs callback budget.
export const DEFAULT_YT_DLP_TIMEOUT_MS = 15_000;
const DETECT_TIMEOUT_MS = 5_000;

export type CommandRunnerResult = {
  stdout: string;
  stderr: string;
};

export type CommandRunner = (
  command: string,
  args: readonly string[],
  opts: { timeoutMs: number },
) => Promise<CommandRunnerResult>;

type DetectedToolInfo = {
  available: boolean;
  path?: string;
  version?: string;
};

const defaultCommandRunner: CommandRunner = async (command, args, opts) => {
  const { stdout, stderr } = await execFileAsync(command, [...args], {
    timeout: opts.timeoutMs,
    maxBuffer: 1024 * 1024,
  });
  return { stdout, stderr };
};

export function parseToolVersion(stdout: string): string | undefined {
  const firstLine = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return isNonEmptyString(firstLine) ? firstLine : undefined;
}

export function parseResolvedUrls(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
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

  private runner: CommandRunner = defaultCommandRunner;

  setCommandRunnerForTesting(runner: CommandRunner): void {
    this.runner = runner;
  }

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
      const { stdout } = await this.runner(lookupCommand, [tool], {
        timeoutMs: DETECT_TIMEOUT_MS,
      });
      resolvedPath = parseToolVersion(stdout);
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
      const { stdout } = await this.runner(resolvedPath, ['--version'], {
        timeoutMs: DETECT_TIMEOUT_MS,
      });
      version = parseToolVersion(stdout);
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
      const { stdout } = await this.runner(ytDlpPath, args, { timeoutMs });
      const urls = parseResolvedUrls(stdout);
      if (urls.length === 0) {
        throw new Error(`yt-dlp returned no stream URLs for ${url}`);
      }
      return urls;
    });
  }
}
