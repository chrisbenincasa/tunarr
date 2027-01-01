import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import type { FfmpegVersionResult } from '@/ffmpeg/ffmpegInfo.js';
import { FfmpegInfo } from '@/ffmpeg/ffmpegInfo.js';
import { KEYS } from '@/types/inject.js';
import { fileExists } from '@/util/fsUtil.js';
import { isNonEmptyString } from '@/util/index.js';
import { inject, injectable } from 'inversify';
import { isNil, some } from 'lodash-es';
import { match } from 'ts-pattern';
import {
  type HealthCheck,
  type HealthCheckResult,
  HealthyHealthCheckResult,
  healthCheckResult,
} from './HealthCheck.ts';

@injectable()
export class FfmpegVersionHealthCheck implements HealthCheck {
  readonly id: string = 'FfmpegVersion';

  private static readonly minMajor = 6;
  private static readonly minMinor = 1;
  private static readonly minVersion = '6.1';

  private static readonly recommendedMajor = 9;
  private static readonly recommendedMinor = 1;
  private static readonly recommendedVersion = '9.1';

  constructor(
    @inject(KEYS.SettingsDB) private settingsDB: ISettingsDB,
    @inject(FfmpegInfo) private ffmpegInfo: FfmpegInfo,
  ) {}

  async getStatus(): Promise<HealthCheckResult> {
    const settings = this.settingsDB.ffmpegSettings();

    const ffmpegExists = await fileExists(settings.ffmpegExecutablePath);
    const ffprobeExists = await fileExists(settings.ffprobeExecutablePath);

    const missingResult = match([ffmpegExists, ffprobeExists] as const)
      .with([false, true], () =>
        healthCheckResult({
          type: 'error',
          context: `ffmpeg doesn't exist at configured path ${settings.ffmpegExecutablePath}. Tunarr requires ffmpeg to function. The path can be configured in Settings > FFMPEG`,
        }),
      )
      .with([true, false], () =>
        healthCheckResult({
          type: 'error',
          context: `ffprobe doesn't exist at configured path ${settings.ffprobeExecutablePath}. Tunarr requires ffprobe to function. The path can be configured in Settings > FFMPEG`,
        }),
      )
      .with([false, false], () =>
        healthCheckResult({
          type: 'error',
          context: `Neither ffmpeg nor ffprobe exists at configured paths (ffmpeg=${settings.ffmpegExecutablePath}, ffprobe=${settings.ffprobeExecutablePath}). Tunarr requires both programs to function. The paths can be configured in Settings > FFMPEG`,
        }),
      )
      .otherwise(() => null);

    if (missingResult) {
      return missingResult;
    }

    const [ffmpegVersion, ffprobeVersion] = await Promise.all([
      this.ffmpegInfo.getVersion(),
      this.ffmpegInfo.getFfprobeVersion(),
    ]);

    const results = [
      this.checkBinaryVersion(
        ffmpegVersion,
        'ffmpeg',
        settings.ffmpegExecutablePath,
      ),
      this.checkBinaryVersion(
        ffprobeVersion,
        'ffprobe',
        settings.ffprobeExecutablePath,
      ),
    ];

    const firstError = results.find((r) => r?.type === 'error');
    if (firstError) {
      return firstError;
    }

    const firstInfo = results.find((r) => r?.type === 'info');
    if (firstInfo) {
      return firstInfo;
    }

    return HealthyHealthCheckResult;
  }

  private checkBinaryVersion(
    version: FfmpegVersionResult,
    app: string,
    executablePath: string,
  ): HealthCheckResult | null {
    if (isNonEmptyString(version.error)) {
      return healthCheckResult({
        type: 'error',
        context: `Found ${app} at ${executablePath}, but failed to execute it: ${version.error}`,
      });
    }

    const { versionString, majorVersion, minorVersion } = version;

    if (!isNil(majorVersion) && !isNil(minorVersion)) {
      const belowMin =
        majorVersion < FfmpegVersionHealthCheck.minMajor ||
        (majorVersion === FfmpegVersionHealthCheck.minMajor &&
          minorVersion < FfmpegVersionHealthCheck.minMinor);

      if (belowMin) {
        return healthCheckResult({
          type: 'error',
          context: `Found ${app} version ${versionString}, which is below the minimum supported version (${FfmpegVersionHealthCheck.minVersion}). Please install FFmpeg ${FfmpegVersionHealthCheck.recommendedVersion} (recommended, e.g. ErsatzTV-ffmpeg) or newer.`,
        });
      }

      const belowRecommended =
        majorVersion < FfmpegVersionHealthCheck.recommendedMajor ||
        (majorVersion === FfmpegVersionHealthCheck.recommendedMajor &&
          minorVersion < FfmpegVersionHealthCheck.recommendedMinor);

      if (belowRecommended) {
        return healthCheckResult({
          type: 'info',
          context: `Found ${app} version ${versionString}. Tunarr recommends FFmpeg ${FfmpegVersionHealthCheck.recommendedVersion} (such as the ErsatzTV-ffmpeg build); other versions may not work as expected.`,
        });
      }

      return null;
    }

    if (
      some(
        ['3.', '4.', '5.', '6.0'],
        (prefix) =>
          versionString.startsWith(prefix) ||
          versionString.startsWith(`n${prefix}`),
      )
    ) {
      return healthCheckResult({
        type: 'error',
        context: `Found ${app} version ${versionString}, which is below the minimum supported version (${FfmpegVersionHealthCheck.minVersion}). Please install FFmpeg ${FfmpegVersionHealthCheck.recommendedVersion} (recommended, e.g. ErsatzTV-ffmpeg) or newer.`,
      });
    }

    return healthCheckResult({
      type: 'info',
      context: `Found ${app} (version ${versionString}), but could not verify the version number. Tunarr recommends FFmpeg ${FfmpegVersionHealthCheck.recommendedVersion} (such as the ErsatzTV-ffmpeg build); other builds may not work as expected.`,
    });
  }
}
