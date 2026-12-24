import { globalOptions, serverOptions } from '@/globals.js';
import {
  classifyChannelAssetInput,
  isOwnLocalImageUrl,
  isPathWithinTrustedRoots,
} from '@/util/channelAssetUtil.js';
import { isNonEmptyString } from '@/util/index.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { checkOutboundUrl } from '@/util/outboundRequests.js';
import { boundInterfaceHost } from '@/util/serverUtil.js';
import { inject, injectable } from 'inversify';
import path from 'node:path';
import { CacheImageService, MaxMediaBytes } from './cacheImageService.ts';

export type ChannelAssetFields = {
  icon?: { path?: string };
  watermark?: { enabled?: boolean; url?: string };
  offline?: { picture?: string; soundtrack?: string };
};

export type ChannelAssetKind = 'image' | 'media';

/**
 * How long a failed remote asset download is remembered before retrying, so an
 * unreachable offline image or soundtrack does not stall repeated stream
 * callbacks for the full HTTP timeout.
 */
const FailedDownloadTtlMs = 60_000;
const MaxFailedDownloadEntries = 256;

/**
 * Validates and resolves channel asset strings (`offline.picture`,
 * `offline.soundtrack`, `watermark.url`, and `icon.path`) before they reach
 * FFmpeg, `ffprobe`, or the ErsatzTV next worker.
 *
 * - Remote `http(s):` URLs are pre-downloaded through `CacheImageService`
 *   (which enforces `outboundRequestGuard` and a streaming byte cap), except
 *   URLs pointing at Tunarr's own `/images/...` origin.
 * - Bare local filesystem paths are allowed only when their realpath stays
 *   within Tunarr's own managed upload/asset directories:
 *   `<databaseDirectory>/images/` for images and
 *   `<databaseDirectory>/uploads/audio/` for soundtracks.
 * - All other URL schemes (`file:`, `concat:`, `subfile:`, etc.) are rejected.
 */
@injectable()
export class ChannelAssetResolver {
  @InjectLogger() declare private readonly logger: Logger;

  private readonly failedDownloads = new Map<string, number>();

  constructor(
    @inject(CacheImageService) private cacheImageService: CacheImageService,
  ) {}

  getTrustedLocalRoots(kind: ChannelAssetKind): string[] {
    const dbDir = globalOptions().databaseDirectory;
    switch (kind) {
      case 'image':
        return [path.join(dbDir, 'images')];
      case 'media':
        return [path.join(dbDir, 'uploads', 'audio')];
    }
  }

  /**
   * Validates a channel asset field on API write. Returns an error message
   * when the value is invalid, or undefined when it is empty or allowed.
   */
  async validateChannelAsset(
    raw: string | undefined,
    fieldName: string,
    kind: ChannelAssetKind = 'image',
  ): Promise<string | undefined> {
    if (!isNonEmptyString(raw)) {
      return;
    }

    const classified = classifyChannelAssetInput(raw);
    switch (classified.kind) {
      case 'invalid':
        return `Invalid ${fieldName}: only http(s) URLs and local paths within trusted directories are allowed`;
      case 'http': {
        if (
          kind === 'image' &&
          isOwnLocalImageUrl(classified.url, this.ownOrigin())
        ) {
          return;
        }

        const rejection = await checkOutboundUrl(classified.url.toString());
        if (rejection) {
          return `Invalid ${fieldName}: URL is not allowed (${rejection})`;
        }

        return;
      }
      case 'local': {
        const roots = this.getTrustedLocalRoots(kind);
        const check = await isPathWithinTrustedRoots(classified.path, roots);
        if (!check.ok) {
          return `Invalid ${fieldName}: local path must be inside a trusted directory`;
        }

        return;
      }
    }
  }

  async validateChannelAssets(
    channel: ChannelAssetFields,
  ): Promise<string | undefined> {
    const checks: Array<[string | undefined, string, ChannelAssetKind]> = [
      [channel.icon?.path, 'icon.path', 'image'],
      [
        channel.watermark?.enabled === true ? channel.watermark.url : undefined,
        'watermark.url',
        'image',
      ],
      [channel.offline?.picture, 'offline.picture', 'image'],
      [channel.offline?.soundtrack, 'offline.soundtrack', 'media'],
    ];

    for (const [value, fieldName, kind] of checks) {
      const error = await this.validateChannelAsset(value, fieldName, kind);
      if (error) {
        return error;
      }
    }

    return;
  }

  /**
   * Resolves a channel image asset (`offline.picture`, `watermark.url`, or
   * `icon.path` fallback) to a safe local file path or Tunarr's own local
   * `/images/...` URL. Returns undefined when unset, invalid, or unreachable.
   */
  async resolveImageAsset(
    raw: string | undefined,
  ): Promise<string | undefined> {
    return this.resolveAsset(raw, 'image');
  }

  /**
   * Resolves a channel's fallback soundtrack (`offline.soundtrack`) to a safe
   * local file path, downloading remote `http(s):` URLs through
   * `outboundRequestGuard` with a 50 MiB cap. Returns undefined when unset,
   * invalid, or unreachable.
   */
  async resolveSoundtrackAsset(
    raw: string | undefined,
  ): Promise<string | undefined> {
    return this.resolveAsset(raw, 'media');
  }

  private async resolveAsset(
    raw: string | undefined,
    kind: ChannelAssetKind,
  ): Promise<string | undefined> {
    if (!isNonEmptyString(raw)) {
      return;
    }

    const classified = classifyChannelAssetInput(raw);
    switch (classified.kind) {
      case 'invalid':
        this.logger.warn(
          'Ignoring channel %s asset with unsupported scheme: %s',
          kind,
          raw,
        );
        return;
      case 'http': {
        if (
          kind === 'image' &&
          isOwnLocalImageUrl(classified.url, this.ownOrigin())
        ) {
          return classified.url.toString();
        }

        const urlString = classified.url.toString();
        const failureKey = `${kind}:${urlString}`;
        const failedUntil = this.failedDownloads.get(failureKey);
        if (failedUntil !== undefined) {
          if (Date.now() < failedUntil) {
            return;
          }
          this.failedDownloads.delete(failureKey);
        }

        try {
          const cached =
            kind === 'image'
              ? await this.cacheImageService.getOrDownloadImageUrl(urlString)
              : await this.cacheImageService.getOrDownloadMediaUrl(
                  urlString,
                  MaxMediaBytes,
                );

          if (isNonEmptyString(cached?.path)) {
            return cached.path;
          }
        } catch (err) {
          this.recordFailedDownload(failureKey, Date.now());
          this.logger.warn(
            err,
            'Failed to cache channel %s asset %s',
            kind,
            urlString,
          );
        }

        return;
      }
      case 'local': {
        const roots = this.getTrustedLocalRoots(kind);
        // Allow paths already cached by CacheImageService during runtime
        // resolution (e.g. WatermarkResolver -> FfmpegStreamFactory).
        const cacheSubfolder = kind === 'image' ? 'images' : 'media';
        roots.push(
          path.join(globalOptions().databaseDirectory, 'cache', cacheSubfolder),
        );
        const check = await isPathWithinTrustedRoots(classified.path, roots);
        if (check.ok) {
          return check.resolvedPath;
        }

        this.logger.warn(
          'Ignoring channel %s asset outside trusted directories: %s',
          kind,
          classified.path,
        );
        return;
      }
    }
  }

  private recordFailedDownload(key: string, now: number) {
    for (const [entryKey, expiresAt] of this.failedDownloads) {
      if (now >= expiresAt) {
        this.failedDownloads.delete(entryKey);
      }
    }

    if (
      this.failedDownloads.size >= MaxFailedDownloadEntries &&
      !this.failedDownloads.has(key)
    ) {
      const oldestKey = this.failedDownloads.keys().next().value;
      if (oldestKey !== undefined) {
        this.failedDownloads.delete(oldestKey);
      }
    }

    this.failedDownloads.set(key, now + FailedDownloadTtlMs);
  }

  private ownOrigin() {
    return {
      port: serverOptions().port,
      boundHost: boundInterfaceHost(),
    };
  }
}
