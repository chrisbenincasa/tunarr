import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import type { RemoteProgramSourceOrm } from '@/db/schema/RemoteProgramSource.js';
import { secondsToWholeMs } from '@/stream/FfprobeStreamDetails.js';
import type { ProbeHint } from '@/stream/etv/generated/playout.js';
import {
  DEFAULT_STREAMLINK_QUALITY,
  containsEtvTemplate,
} from '@/stream/remote/RemoteStreamResolver.js';
import { KEYS } from '@/types/inject.js';
import { Result } from '@/types/result.js';
import { isNonEmptyString } from '@/util/index.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import type {
  RemoteProgramProbeResult,
  RemoteStreamProvider,
  ValidateRemoteUrlResponse,
} from '@tunarr/types';
import { inject, injectable } from 'inversify';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod/v4';
import {
  DEFAULT_YT_DLP_FORMAT,
  RemoteStreamToolService,
} from './RemoteStreamToolService.ts';

const execFileAsync = promisify(execFile);

export type ProbeExecFileFn = (
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number },
) => Promise<{ stdout: string; stderr: string }>;

export type ProbeSpawnFn = typeof spawn;

const PROBE_TIMEOUT_MS = 15_000;
const VALIDATE_TIMEOUT_MS = 10_000;
const MAX_STDERR_BYTES = 4096;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'rtsp:']);
const HEAD_FALLBACK_STATUSES = new Set([403, 405, 501]);

const RemoteFfprobeStreamSchema = z.object({
  index: z.number().optional(),
  codec_type: z.string().optional(),
  codec_name: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  pix_fmt: z.string().optional(),
  channels: z.number().optional(),
});

export function formatStreamlinkProbeError(opts: {
  probeCode?: number | null;
  probeStderr: string;
  streamlinkStderr: string;
  timedOut?: boolean;
}): string {
  const parts: string[] = [
    opts.timedOut
      ? 'Streamlink probe timed out'
      : `ffprobe exited with code ${opts.probeCode ?? 'unknown'}`,
  ];
  const probeMsg = opts.probeStderr.trim();
  const slMsg = opts.streamlinkStderr.trim();
  if (probeMsg) {
    parts.push(`ffprobe: ${probeMsg}`);
  }
  if (slMsg) {
    parts.push(`streamlink: ${slMsg}`);
  }
  return parts.join(' | ');
}

const RemoteFfprobeOutputSchema = z.object({
  streams: z.array(RemoteFfprobeStreamSchema).optional(),
  format: z
    .object({
      duration: z.string().optional(),
      format_name: z.string().optional(),
    })
    .optional(),
});

const YtDlpMetadataSchema = z.object({
  title: z.string().nullish(),
  description: z.string().nullish(),
  thumbnail: z.string().nullish(),
  duration: z.number().nullish(),
});

export type ParsedProbeOutput = {
  result: Omit<RemoteProgramProbeResult, 'probedAt'>;
  probeHint?: ProbeHint;
};

export function parseFfprobeJson(rawJson: string): ParsedProbeOutput {
  const parsed = RemoteFfprobeOutputSchema.parse(JSON.parse(rawJson));
  const streams = parsed.streams ?? [];

  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const durationSec = parsed.format?.duration
    ? Number(parsed.format.duration)
    : Number.NaN;
  const durationMs =
    Number.isFinite(durationSec) && durationSec > 0
      ? secondsToWholeMs(durationSec)
      : undefined;

  const videoHints: NonNullable<ProbeHint['video']> = [];
  if (
    videoStream &&
    typeof videoStream.index === 'number' &&
    isNonEmptyString(videoStream.codec_name) &&
    typeof videoStream.width === 'number' &&
    videoStream.width > 0 &&
    typeof videoStream.height === 'number' &&
    videoStream.height > 0 &&
    isNonEmptyString(videoStream.pix_fmt)
  ) {
    videoHints.push({
      stream_index: videoStream.index,
      codec: videoStream.codec_name,
      width: videoStream.width,
      height: videoStream.height,
      pix_fmt: videoStream.pix_fmt,
    });
  }

  const audioHints: NonNullable<ProbeHint['audio']> = [];
  if (
    audioStream &&
    typeof audioStream.index === 'number' &&
    isNonEmptyString(audioStream.codec_name) &&
    typeof audioStream.channels === 'number' &&
    audioStream.channels > 0
  ) {
    audioHints.push({
      stream_index: audioStream.index,
      codec: audioStream.codec_name,
      channels: audioStream.channels,
    });
  }

  const probeHint: ProbeHint | undefined =
    videoHints.length > 0 || audioHints.length > 0
      ? {
          ...(videoHints.length > 0 ? { video: videoHints } : {}),
          ...(audioHints.length > 0 ? { audio: audioHints } : {}),
          ...(isNonEmptyString(parsed.format?.format_name)
            ? { format_name: parsed.format.format_name }
            : {}),
          ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
        }
      : undefined;

  return {
    result: {
      durationMs,
      videoCodec: videoStream?.codec_name,
      audioCodec: audioStream?.codec_name,
      width:
        typeof videoStream?.width === 'number' && videoStream.width > 0
          ? videoStream.width
          : undefined,
      height:
        typeof videoStream?.height === 'number' && videoStream.height > 0
          ? videoStream.height
          : undefined,
      pixFmt: videoStream?.pix_fmt,
      audioChannels:
        typeof audioStream?.channels === 'number' && audioStream.channels > 0
          ? audioStream.channels
          : undefined,
    },
    probeHint,
  };
}

export function validateRemoteUrlSyntax(
  streamUrl: string,
): ValidateRemoteUrlResponse {
  let parsed: URL;
  try {
    parsed = new URL(streamUrl);
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }

  // The ErsatzTV next worker has no source type whose ffmpeg protocol
  // whitelist allows RTMP, so these streams could only play the fallback.
  if (parsed.protocol === 'rtmp:') {
    return {
      valid: false,
      error:
        'RTMP streams are not supported yet. Use an HTTP, HLS, or RTSP URL for this stream if the server offers one.',
    };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return {
      valid: false,
      error: `Unsupported protocol '${parsed.protocol}'. Allowed: http, https, rtsp`,
    };
  }

  if (containsEtvTemplate(streamUrl)) {
    return {
      valid: false,
      error: 'Stream URLs cannot contain "{{" template sequences',
    };
  }

  return { valid: true };
}

@injectable()
export class RemoteStreamProbeService {
  @InjectLogger() declare private readonly logger: Logger;

  private execFileRunner: ProbeExecFileFn = (file, args, options) =>
    execFileAsync(file, [...args], options);
  private spawnRunner: ProbeSpawnFn = spawn;

  constructor(
    @inject(KEYS.SettingsDB) private settingsDB: ISettingsDB,
    @inject(RemoteStreamToolService)
    private toolService: RemoteStreamToolService,
  ) {}

  setRunnersForTesting(runners: {
    execFile?: ProbeExecFileFn;
    spawn?: ProbeSpawnFn;
  }): void {
    if (runners.execFile) {
      this.execFileRunner = runners.execFile;
    }
    if (runners.spawn) {
      this.spawnRunner = runners.spawn;
    }
  }

  private get ffprobePath(): string {
    return this.settingsDB.ffmpegSettings().ffprobeExecutablePath;
  }

  async validateUrl(
    streamUrl: string,
    provider: RemoteStreamProvider,
  ): Promise<ValidateRemoteUrlResponse> {
    const syntax = validateRemoteUrlSyntax(streamUrl);
    if (!syntax.valid) {
      return syntax;
    }

    if (provider === 'yt-dlp' && !this.toolService.isAvailable('yt-dlp')) {
      return {
        valid: false,
        error: 'yt-dlp is not installed on this server',
      };
    }

    if (
      provider === 'streamlink' &&
      !this.toolService.isAvailable('streamlink')
    ) {
      return {
        valid: false,
        error: 'streamlink is not installed on this server',
      };
    }

    const parsed = new URL(streamUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VALIDATE_TIMEOUT_MS);
      try {
        let response = await fetch(streamUrl, {
          method: 'HEAD',
          signal: controller.signal,
          redirect: 'follow',
        });
        if (!response.ok && HEAD_FALLBACK_STATUSES.has(response.status)) {
          await response.body?.cancel();
          response = await fetch(streamUrl, {
            method: 'GET',
            headers: { Range: 'bytes=0-0' },
            signal: controller.signal,
            redirect: 'follow',
          });
        }
        await response.body?.cancel();
        if (!response.ok) {
          return {
            valid: false,
            error: `URL returned HTTP ${response.status}`,
          };
        }
      } catch (err) {
        return {
          valid: false,
          error:
            err instanceof Error ? err.message : 'Unable to reach stream URL',
        };
      } finally {
        clearTimeout(timer);
      }
    }

    return { valid: true };
  }

  async probe(
    source: Pick<
      RemoteProgramSourceOrm,
      'provider' | 'streamUrl' | 'qualityPreference'
    >,
  ): Promise<
    Result<{
      result: RemoteProgramProbeResult;
      cacheJson: string;
    }>
  > {
    const syntax = validateRemoteUrlSyntax(source.streamUrl);
    if (!syntax.valid) {
      return Result.failure(syntax.error ?? 'Invalid stream URL');
    }

    const probedAt = Date.now();

    switch (source.provider) {
      case 'raw':
        return Result.attemptAsync(async () => {
          const ffprobeOut = await this.runFfprobeUrl(source.streamUrl);
          const parsed = parseFfprobeJson(ffprobeOut);
          const result: RemoteProgramProbeResult = {
            ...parsed.result,
            probedAt,
          };
          return {
            result,
            cacheJson: JSON.stringify({
              ...result,
              probeHint: parsed.probeHint,
            }),
          };
        });

      case 'yt-dlp':
        return Result.attemptAsync(async () => {
          const ytDlpPath = this.toolService.getToolPath('yt-dlp');
          if (!this.toolService.isAvailable('yt-dlp') || !ytDlpPath) {
            throw new Error('yt-dlp is not available');
          }

          const { stdout: metaJson } = await this.execFileRunner(
            ytDlpPath,
            ['-J', '--no-playlist', '--', source.streamUrl],
            { timeout: PROBE_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
          );
          const meta = YtDlpMetadataSchema.parse(JSON.parse(metaJson));

          const format = isNonEmptyString(source.qualityPreference)
            ? source.qualityPreference
            : DEFAULT_YT_DLP_FORMAT;
          const urlsResult = await this.toolService.resolveUrls(
            source.streamUrl,
            format,
          );

          let ffprobeParsed: ParsedProbeOutput | undefined;
          if (urlsResult.isSuccess()) {
            const firstUrl = urlsResult.get()[0];
            if (isNonEmptyString(firstUrl)) {
              try {
                const ffprobeOut = await this.runFfprobeUrl(firstUrl);
                ffprobeParsed = parseFfprobeJson(ffprobeOut);
              } catch (err) {
                this.logger?.warn(
                  err,
                  'ffprobe failed on yt-dlp resolved URL; returning yt-dlp metadata only',
                );
              }
            }
          }

          const durationMs =
            typeof meta.duration === 'number' && meta.duration > 0
              ? secondsToWholeMs(meta.duration)
              : ffprobeParsed?.result.durationMs;

          const result: RemoteProgramProbeResult = {
            ...(ffprobeParsed?.result ?? {}),
            title: isNonEmptyString(meta.title) ? meta.title : undefined,
            description: isNonEmptyString(meta.description)
              ? meta.description
              : undefined,
            thumbnailUrl: isNonEmptyString(meta.thumbnail)
              ? meta.thumbnail
              : undefined,
            durationMs,
            probedAt,
          };

          return {
            result,
            cacheJson: JSON.stringify({
              ...result,
              probeHint: ffprobeParsed?.probeHint,
            }),
          };
        });

      case 'streamlink':
        return Result.attemptAsync(async () => {
          const streamlinkPath = this.toolService.getToolPath('streamlink');
          if (!this.toolService.isAvailable('streamlink') || !streamlinkPath) {
            throw new Error('streamlink is not available');
          }
          const quality = isNonEmptyString(source.qualityPreference)
            ? source.qualityPreference
            : DEFAULT_STREAMLINK_QUALITY;
          if (
            containsEtvTemplate(source.streamUrl) ||
            containsEtvTemplate(quality)
          ) {
            throw new Error(
              'Streamlink URL and quality cannot contain "{{" template sequences',
            );
          }

          const ffprobeOut = await this.runFfprobeFromStreamlink(
            streamlinkPath,
            source.streamUrl,
            quality,
          );
          const parsed = parseFfprobeJson(ffprobeOut);
          const result: RemoteProgramProbeResult = {
            ...parsed.result,
            probedAt,
          };
          return {
            result,
            cacheJson: JSON.stringify({
              ...result,
              probeHint: parsed.probeHint,
            }),
          };
        });
    }
  }

  private async runFfprobeUrl(url: string): Promise<string> {
    const { stdout } = await this.execFileRunner(
      this.ffprobePath,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        url,
      ],
      { timeout: PROBE_TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024 },
    );
    return stdout;
  }

  private runFfprobeFromStreamlink(
    streamlinkPath: string,
    url: string,
    quality: string,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const sl = this.spawnRunner(
        streamlinkPath,
        ['--stdout', '--', url, quality],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      const probe = this.spawnRunner(
        this.ffprobePath,
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          '-analyzeduration',
          '5000000',
          '-probesize',
          '5000000',
          '-i',
          'pipe:0',
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      );

      let stdout = '';
      let stderr = '';
      let slStderr = '';
      let settled = false;

      const appendCapped = (current: string, chunk: Buffer): string => {
        if (current.length >= MAX_STDERR_BYTES) {
          return current;
        }
        return (current + chunk.toString('utf8')).slice(0, MAX_STDERR_BYTES);
      };

      const cleanup = () => {
        clearTimeout(timer);
        if (!sl.killed) {
          sl.kill('SIGTERM');
        }
        if (!probe.killed) {
          probe.kill('SIGTERM');
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          const msg = formatStreamlinkProbeError({
            timedOut: true,
            probeStderr: stderr,
            streamlinkStderr: slStderr,
          });
          this.logger?.warn('Streamlink probe timed out for %s: %s', url, msg);
          reject(new Error(msg));
        }
      }, PROBE_TIMEOUT_MS);

      if (sl.stdout && probe.stdin) {
        sl.stdout.pipe(probe.stdin);
      }
      sl.stdout?.on('error', () => {
        // Ignore EPIPE when ffprobe finishes reading before streamlink closes.
      });
      sl.stderr?.on('data', (chunk: Buffer) => {
        slStderr = appendCapped(slStderr, chunk);
      });
      probe.stdin?.on('error', () => {
        // Ignore EPIPE when ffprobe closes stdin early.
      });

      probe.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      probe.stderr?.on('data', (chunk: Buffer) => {
        stderr = appendCapped(stderr, chunk);
      });

      sl.on('error', (err) => {
        if (!settled) {
          settled = true;
          cleanup();
          this.logger?.warn(
            err,
            'Streamlink spawn error while probing %s',
            url,
          );
          reject(err);
        }
      });

      probe.on('error', (err) => {
        if (!settled) {
          settled = true;
          cleanup();
          this.logger?.warn(err, 'ffprobe spawn error while probing %s', url);
          reject(err);
        }
      });

      probe.on('close', (code) => {
        if (!settled) {
          settled = true;
          cleanup();
          if (code === 0 && isNonEmptyString(stdout)) {
            resolve(stdout);
          } else {
            const msg = formatStreamlinkProbeError({
              probeCode: code,
              probeStderr: stderr,
              streamlinkStderr: slStderr,
            });
            this.logger?.warn('Streamlink probe failed for %s: %s', url, msg);
            reject(new Error(msg));
          }
        }
      });
    });
  }
}
