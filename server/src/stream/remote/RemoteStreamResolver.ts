import type { ContentBackedStreamLineupItem } from '@/db/derived_types/StreamLineup.js';
import { RemoteProgramSourceDB } from '@/db/RemoteProgramSourceDB.js';
import type { RemoteProgramSourceOrm } from '@/db/schema/RemoteProgramSource.js';
import {
  DEFAULT_YT_DLP_FORMAT,
  RemoteStreamToolService,
} from '@/services/RemoteStreamToolService.js';
import { isNonEmptyString } from '@/util/index.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { inject, injectable } from 'inversify';
import type { ProbeHint } from '../etv/generated/playout.ts';
import { ProbeHintSchema } from '../etv/generated/playout.ts';
import type { StreamSource } from '../types.ts';
import {
  HttpStreamSource,
  RtspStreamSource,
  ScriptStreamSource,
} from '../types.ts';
import { RemoteUrlCache } from './RemoteUrlCache.ts';

export const DEFAULT_STREAMLINK_QUALITY = 'best';

// The worker's `http` source only allows HTTP protocols in ffmpeg, so RTSP
// needs its own source type to reach the RTP transport.
const RTSP_URL_PATTERN = /^rtsp:\/\//i;

export type ResolvedRemoteStream = {
  source: StreamSource;
  audioSource?: StreamSource;
  isLive: boolean;
  probeHint?: ProbeHint;
};

/**
 * The ETV worker expands `{{NAME}}` template tokens in script `command` and
 * `args`. Reject any user-supplied value containing `{{` so it cannot inject
 * template expansions.
 */
export function containsEtvTemplate(value: string): boolean {
  return value.includes('{{');
}

/**
 * Builds a validated ETV `ProbeHint` from cached `lastProbeResult` JSON.
 * Returns `undefined` when any required field is absent or invalid — a wrong
 * hint causes an ffmpeg error at playback, whereas omitting it only costs an
 * extra probe launch.
 */
export function buildProbeHintFromJson(
  lastProbeResult: string | null | undefined,
): ProbeHint | undefined {
  if (!isNonEmptyString(lastProbeResult)) {
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(lastProbeResult);
  } catch {
    return;
  }

  if (!parsed || typeof parsed !== 'object') {
    return;
  }

  const candidate = parsed as Record<string, unknown>;
  const hintCandidate =
    'probeHint' in candidate && candidate.probeHint
      ? candidate.probeHint
      : candidate;

  const validated = ProbeHintSchema.safeParse(hintCandidate);
  if (!validated.success) {
    return;
  }

  const hasVideo = (validated.data.video?.length ?? 0) > 0;
  const hasAudio = (validated.data.audio?.length ?? 0) > 0;
  if (!hasVideo && !hasAudio) {
    return;
  }

  return validated.data;
}

export type ResolveRemoteShapeInput = {
  source: Pick<
    RemoteProgramSourceOrm,
    | 'provider'
    | 'durationBehavior'
    | 'streamUrl'
    | 'qualityPreference'
    | 'lastProbeResult'
  >;
  resolvedUrls?: readonly string[];
  streamlinkPath?: string;
};

/**
 * Pure decision function mapping a remote source row + resolved tool output
 * to the ETV next playout source shape (Plan §2.1 & §2.2).
 */
export function resolveRemoteStreamShape(
  input: ResolveRemoteShapeInput,
): ResolvedRemoteStream | undefined {
  const { source, resolvedUrls, streamlinkPath } = input;

  switch (source.provider) {
    case 'raw':
      if (containsEtvTemplate(source.streamUrl)) {
        return;
      }
      return {
        source: RTSP_URL_PATTERN.test(source.streamUrl)
          ? new RtspStreamSource(source.streamUrl)
          : new HttpStreamSource(source.streamUrl),
        isLive: source.durationBehavior === 'live',
      };

    case 'yt-dlp': {
      if (source.durationBehavior !== 'finite') {
        return;
      }
      const videoUrl = resolvedUrls?.[0];
      if (!isNonEmptyString(videoUrl) || containsEtvTemplate(videoUrl)) {
        return;
      }
      const audioUrl = resolvedUrls?.[1];
      if (isNonEmptyString(audioUrl) && containsEtvTemplate(audioUrl)) {
        return;
      }
      return {
        source: new HttpStreamSource(videoUrl),
        audioSource: isNonEmptyString(audioUrl)
          ? new HttpStreamSource(audioUrl)
          : undefined,
        isLive: false,
      };
    }

    case 'streamlink': {
      // Plan §2.1 & §2.2: v1 ships no finite scripts.
      if (source.durationBehavior !== 'live') {
        return;
      }
      if (!isNonEmptyString(streamlinkPath)) {
        return;
      }
      const quality = isNonEmptyString(source.qualityPreference)
        ? source.qualityPreference
        : DEFAULT_STREAMLINK_QUALITY;

      if (
        containsEtvTemplate(source.streamUrl) ||
        containsEtvTemplate(quality)
      ) {
        return;
      }

      const probeHint = buildProbeHintFromJson(source.lastProbeResult);
      return {
        source: new ScriptStreamSource(streamlinkPath, [
          '--stdout',
          '--',
          source.streamUrl,
          quality,
        ]),
        isLive: true,
        probeHint,
      };
    }
  }
}

@injectable()
export class RemoteStreamResolver {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(RemoteProgramSourceDB)
    private remoteProgramSourceDB: RemoteProgramSourceDB,
    @inject(RemoteStreamToolService)
    private toolService: RemoteStreamToolService,
    @inject(RemoteUrlCache)
    private urlCache: RemoteUrlCache,
  ) {}

  async resolve(
    lineupItem: ContentBackedStreamLineupItem,
  ): Promise<ResolvedRemoteStream | undefined> {
    const row = await this.remoteProgramSourceDB.getByProgramId(
      lineupItem.program.uuid,
    );
    if (!row) {
      this.logger?.warn(
        'Remote program %s has no remote_program_source row',
        lineupItem.program.uuid,
      );
      return;
    }

    const { source } = row;
    let resolvedUrls: string[] | undefined;
    let streamlinkPath: string | undefined;

    switch (source.provider) {
      case 'raw':
        break;

      case 'yt-dlp': {
        if (source.durationBehavior !== 'finite') {
          this.logger?.warn(
            'Rejecting unsupported yt-dlp + %s combination for program %s',
            source.durationBehavior,
            lineupItem.program.uuid,
          );
          return;
        }

        const format = isNonEmptyString(source.qualityPreference)
          ? source.qualityPreference
          : DEFAULT_YT_DLP_FORMAT;

        resolvedUrls = this.urlCache.get(
          lineupItem.program.uuid,
          format,
          source.streamUrl,
          lineupItem.streamDuration,
        );

        if (!resolvedUrls) {
          const result = await this.toolService.resolveUrls(
            source.streamUrl,
            format,
          );
          if (result.isFailure()) {
            this.logger?.warn(
              result.error,
              'yt-dlp failed to resolve URLs for remote program %s',
              lineupItem.program.uuid,
            );
            return;
          }
          resolvedUrls = result.get();
          this.urlCache.set(
            lineupItem.program.uuid,
            format,
            source.streamUrl,
            resolvedUrls,
          );
        }
        break;
      }

      case 'streamlink': {
        if (source.durationBehavior !== 'live') {
          this.logger?.warn(
            'Rejecting unsupported streamlink + %s combination for program %s',
            source.durationBehavior,
            lineupItem.program.uuid,
          );
          return;
        }

        if (!this.toolService.isAvailable('streamlink')) {
          this.logger?.warn(
            'streamlink is not available for remote program %s',
            lineupItem.program.uuid,
          );
          return;
        }
        streamlinkPath = this.toolService.getToolPath('streamlink');
        break;
      }
    }

    return resolveRemoteStreamShape({
      source,
      resolvedUrls,
      streamlinkPath,
    });
  }
}
