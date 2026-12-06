import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import { KEYS } from '@/types/inject.js';
import { getEnvVar, TUNARR_ENV_VARS } from '@/util/env.js';
import { isNonEmptyString } from '@/util/index.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import type { RemoteStreamToolsStatusResponse } from '@tunarr/types/api';
import { inject, injectable, optional } from 'inversify';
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
  configuredPath?: string;
  envOverride: boolean;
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
    'yt-dlp': { available: false, envOverride: false },
    streamlink: { available: false, envOverride: false },
  };

  private runner: CommandRunner = defaultCommandRunner;

  constructor(
    @inject(KEYS.SettingsDB)
    @optional()
    private settingsDB?: ISettingsDB,
  ) {}

  setCommandRunnerForTesting(runner: CommandRunner): void {
    this.runner = runner;
  }

  private getConfiguredPath(tool: RemoteStreamToolName): {
    path?: string;
    envOverride: boolean;
  } {
    const envVar =
      tool === 'streamlink'
        ? TUNARR_ENV_VARS.STREAMLINK_PATH
        : TUNARR_ENV_VARS.YT_DLP_PATH;
    const envPath = getEnvVar(envVar);
    if (isNonEmptyString(envPath)) {
      return { path: envPath.trim(), envOverride: true };
    }

    const toolSettings = this.settingsDB?.systemSettings().remoteStreamTools;
    const settingPath =
      tool === 'streamlink'
        ? toolSettings?.streamlinkExecutablePath
        : toolSettings?.ytDlpExecutablePath;
    if (isNonEmptyString(settingPath)) {
      return { path: settingPath.trim(), envOverride: false };
    }

    return { envOverride: false };
  }

  async detectTools(): Promise<void> {
    await Promise.all([
      this.detectTool('yt-dlp'),
      this.detectTool('streamlink'),
    ]);
  }

  private async detectTool(tool: RemoteStreamToolName): Promise<void> {
    const configured = this.getConfiguredPath(tool);

    let resolvedPath: string | undefined;
    if (isNonEmptyString(configured.path)) {
      if (tool === 'streamlink' && configured.path.includes('{{')) {
        this.logger?.warn(
          'Ignoring streamlink executable path containing "{{" template sequence: %s',
          configured.path,
        );
        this.tools[tool] = {
          available: false,
          configuredPath: configured.path,
          envOverride: configured.envOverride,
        };
        return;
      }
      resolvedPath = configured.path;
    } else {
      const lookupCommand = process.platform === 'win32' ? 'where' : 'which';
      try {
        const { stdout } = await this.runner(lookupCommand, [tool], {
          timeoutMs: DETECT_TIMEOUT_MS,
        });
        resolvedPath = parseToolVersion(stdout);
      } catch {
        this.tools[tool] = { available: false, envOverride: false };
        this.logger?.info('Remote stream tool %s not found on PATH', tool);
        return;
      }
    }

    if (!isNonEmptyString(resolvedPath)) {
      this.tools[tool] = {
        available: false,
        configuredPath: configured.path,
        envOverride: configured.envOverride,
      };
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
      this.tools[tool] = {
        available: false,
        configuredPath: configured.path,
        envOverride: configured.envOverride,
      };
      return;
    }

    this.tools[tool] = {
      available: true,
      path: resolvedPath,
      version,
      configuredPath: configured.path,
      envOverride: configured.envOverride,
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
        executablePath: this.tools.streamlink.path,
        configuredPath: this.tools.streamlink.configuredPath,
        envOverride: this.tools.streamlink.envOverride,
      },
      ytDlp: {
        available: this.tools['yt-dlp'].available,
        version: this.tools['yt-dlp'].version,
        executablePath: this.tools['yt-dlp'].path,
        configuredPath: this.tools['yt-dlp'].configuredPath,
        envOverride: this.tools['yt-dlp'].envOverride,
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
