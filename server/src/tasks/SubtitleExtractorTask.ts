import { seq } from '@tunarr/shared/util';
import { StreamSelectionProfileResolver } from '../services/StreamSelectionProfileResolver.ts';
import { SubtitleExtractionFailureTracker } from '../services/SubtitleExtractionFailureTracker.ts';
import dayjs from 'dayjs';
import { inject, injectable } from 'inversify';
import { isUndefined } from 'lodash-es';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path, { dirname, extname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { tmpName } from 'tmp-promise';
import z from 'zod';
import type { Lineup } from '../db/derived_types/Lineup.ts';
import type { IChannelDB } from '../db/interfaces/IChannelDB.ts';
import type { IFillerListDB } from '../db/interfaces/IFillerListDB.ts';
import type { IProgramDB } from '../db/interfaces/IProgramDB.ts';
import type { ISettingsDB } from '../db/interfaces/ISettingsDB.ts';
import { MediaSourceDB } from '../db/mediaSourceDB.ts';
import type {
  MediaSourceWithRelations,
  ProgramWithRelationsOrm,
} from '../db/schema/derivedTypes.js';
import type { ProgramSubtitles } from '../db/schema/ProgramSubtitles.ts';
import { QueryError, type QueryResult } from '../external/BaseApiClient.ts';
import { MediaSourceApiFactory } from '../external/MediaSourceApiFactory.ts';
import { HttpReconnectOptions } from '../ffmpeg/builder/options/input/HttpReconnectOptions.ts';
import type { GlobalOptions } from '../globals.ts';
import { TVGuideService } from '../services/TvGuideService.ts';
import { ExternalSubtitleDownloader } from '../stream/ExternalSubtitleDownloader.ts';
import { PathCalculator } from '../stream/PathCalculator.ts';
import { ProgramStreamDetailsFetcher } from '../stream/ProgramStreamDetailsFetcher.ts';
import { isImageBasedSubtitle } from '../stream/util.ts';
import { KEYS } from '../types/inject.ts';
import { OpenDateTimeRange } from '../types/OpenDateTimeRange.ts';
import { Result } from '../types/result.ts';
import {
  ChildProcessExecutionError,
  ChildProcessHelper,
} from '../util/ChildProcessHelper.ts';
import {
  CacheFolderName,
  SubtitlesCacheFolderName,
} from '../util/constants.ts';
import { fileExists } from '../util/fsUtil.ts';
import { isDefined, isNonEmptyString } from '../util/index.ts';
import throttle from '../util/throttle.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import { getSubtitleCacheFilePath } from '../util/subtitles.ts';
import { Task2 } from './Task.ts';
import { taskDef } from './TaskRegistry.ts';

const ChannelExtractionFilter = z.object({
  type: z.literal('channel'),
  channelId: z.string(),
});

const ProgramExtractionFilter = z.object({
  type: z.literal('program'),
  programId: z.string(),
});

const DurationExtractionFilter = z.object({
  type: z.literal('time'),
  durationMs: z.number(),
});

type DurationExtractionFilter = z.infer<typeof DurationExtractionFilter>;

const ExtractionFilter = z.discriminatedUnion('type', [
  ChannelExtractionFilter,
  ProgramExtractionFilter,
  DurationExtractionFilter,
]);

const SubtitleExtractorTaskRequest = z
  .object({
    filter: ExtractionFilter.optional(),
  })
  .default({});

type SubtitleExtractorTaskRequest = z.infer<
  typeof SubtitleExtractorTaskRequest
>;

const defaultFilter = {
  type: 'time',
  durationMs: dayjs.duration({ hours: 1 }).asMilliseconds(),
} satisfies DurationExtractionFilter;

export const SUBTITLE_EXTRACTION_STALL_TIMEOUT_MS = 120_000;
export const SUBTITLE_EXTRACTION_HARD_TIMEOUT_MS = 30 * 60 * 1000;

@injectable()
@taskDef({
  name: SubtitleExtractorTask.name,
  description:
    'Extracts embedded, text-based subtitles from scheduled programs and downloads any external subtitles that are still missing',
  schema: SubtitleExtractorTaskRequest,
})
export class SubtitleExtractorTask extends Task2<
  typeof SubtitleExtractorTaskRequest
> {
  static KEY = SubtitleExtractorTask.name;
  static ID = SubtitleExtractorTask.name;
  public ID = SubtitleExtractorTask.ID;

  schema = SubtitleExtractorTaskRequest;

  @InjectLogger() declare protected readonly logger: Logger;

  constructor(
    @inject(TVGuideService) private guideService: TVGuideService,
    @inject(KEYS.ChannelDB) private channelDB: IChannelDB,
    @inject(ProgramStreamDetailsFetcher)
    private streamDetailsFetcher: ProgramStreamDetailsFetcher,
    @inject(MediaSourceDB) private mediaSourceDB: MediaSourceDB,
    @inject(KEYS.SettingsDB) private settingsDB: ISettingsDB,
    @inject(KEYS.GlobalOptions) private globalOptions: GlobalOptions,
    @inject(KEYS.ProgramDB) private programDB: IProgramDB,
    @inject(ExternalSubtitleDownloader)
    private externalSubtitleDownloader: ExternalSubtitleDownloader,
    @inject(MediaSourceApiFactory)
    private mediaSourceApiFactory: MediaSourceApiFactory,
    @inject(StreamSelectionProfileResolver)
    private profileResolver: StreamSelectionProfileResolver,
    @inject(KEYS.FillerListDB) private fillerListDB: IFillerListDB,
    @inject(ChildProcessHelper) private childProcessHelper: ChildProcessHelper,
    @inject(SubtitleExtractionFailureTracker)
    private failureTracker: SubtitleExtractionFailureTracker,
  ) {
    super();
  }

  protected async runInternal(
    request: SubtitleExtractorTaskRequest,
  ): Promise<void> {
    const filter = request.filter ?? defaultFilter;
    switch (filter.type) {
      case 'time':
        await this.handleTimeFilter(filter);
        break;
      case 'channel':
      case 'program':
        this.logger.debug(
          'Subtitle extraction filter type %s not yet implemented',
          filter.type,
        );
        break;
    }
  }

  private async handleTimeFilter(filter: DurationExtractionFilter) {
    const now = dayjs();

    // On the first run we may have to block if the guide is updating.
    await this.guideService.get();

    if (!(await this.profileResolver.anyProfileMayPickSubtitles())) {
      this.logger.trace(
        'Skipping subtitle extraction because no stream selection profile selects subtitles',
      );
      return;
    }

    const nextHourGuide = await this.guideService.getChannelGuides(
      OpenDateTimeRange.create(now, now.add(filter.durationMs))!,
    );
    const mediaSources = await this.mediaSourceDB.getAll();
    const seenPrograms = new Set<string>();

    for (const { id: channelId, programs } of nextHourGuide) {
      // Program and custom show profiles can select subtitles on a channel
      // whose own profile never does, so each program resolves its own chain.
      // The guide drops custom show IDs, so they come from the lineup.
      let lineup: Lineup | undefined;
      for (const program of programs) {
        if (program.type !== 'content' || seenPrograms.has(program.id)) {
          continue;
        }

        // Extraction is per program, so one airing whose chain selects
        // subtitles is enough. A program can air both in and out of a custom
        // show on the same channel.
        lineup ??= await this.channelDB.loadLineup(channelId);
        const customShowIds = new Set<string | undefined>();
        for (const item of lineup.items) {
          if (item.type === 'content' && item.id === program.id) {
            customShowIds.add(item.customShowId);
          }
        }
        if (customShowIds.size === 0) {
          customShowIds.add(undefined);
        }

        let mayPickSubtitles = false;
        for (const customShowId of customShowIds) {
          if (
            await this.profileResolver.mayPickSubtitles({
              channelId,
              programId: program.id,
              customShowId,
            })
          ) {
            mayPickSubtitles = true;
            break;
          }
        }
        if (!mayPickSubtitles) {
          continue;
        }

        const mediaSource = mediaSources.find(
          (ms) => ms.uuid === program.program.mediaSourceId,
        );
        if (!mediaSource) {
          // log
          continue;
        }

        seenPrograms.add(program.id);
        await this.tryHandleProgram(program.id, mediaSource);
      }
    }

    await this.handleFillerLists(
      mediaSources,
      nextHourGuide.map(({ id }) => id),
      seenPrograms,
    );
  }

  /**
   * Filler plays when a slot needs it, so the guide can't say which filler
   * program comes next. Every program in a list that may get a subtitle on
   * some channel is prepared instead. Programs with every embedded text subtitle
   * already cached are skipped without fetching stream details.
   */
  private async handleFillerLists(
    mediaSources: MediaSourceWithRelations[],
    channelIds: string[],
    alreadySeen: Set<string> = new Set(),
  ) {
    const seen = new Set<string>(alreadySeen);
    for (const fillerListId of await this.fillerListDB.getAllFillerIds()) {
      if (
        !(await this.profileResolver.fillerListMayPickSubtitles(
          fillerListId,
          channelIds,
        ))
      ) {
        continue;
      }

      for (const program of await this.fillerListDB.getFillerPrograms(
        fillerListId,
      )) {
        if (seen.has(program.uuid)) {
          continue;
        }
        seen.add(program.uuid);

        const mediaSource = mediaSources.find(
          (ms) => ms.uuid === program.mediaSourceId,
        );
        if (!mediaSource) {
          continue;
        }

        await this.tryHandleProgram(program.uuid, mediaSource, {
          skipWhenCached: true,
        });
      }
    }
  }

  private async tryHandleProgram(
    programId: string,
    mediaSource: MediaSourceWithRelations,
    opts: { skipWhenCached?: boolean } = {},
  ) {
    // A program with nothing to extract only runs synchronous database reads,
    // so its awaits never leave the microtask queue. Yield to the event loop
    // first, or a long filler list stalls every stream until the run ends.
    await throttle();

    const result = await Result.attemptAsync(() =>
      this.handleProgram(programId, mediaSource, opts),
    );
    if (result.isFailure()) {
      this.logger.warn(
        result.error,
        'Failed to extract subtitles for program %s',
        programId,
      );
    }
  }

  /**
   * Resolves sidecar subtitles that currently have no file Tunarr can open --
   * because the media source was unreachable when the library was scanned, or
   * because the cached copy has since been deleted. Without this, such a
   * subtitle stays missing until the library happens to be rescanned.
   */
  private async topUpExternalSubtitles(
    dbProgram: ProgramWithRelationsOrm,
    mediaSource: MediaSourceWithRelations,
  ) {
    for (const subtitle of dbProgram.subtitles ?? []) {
      if (subtitle.subtitleType !== 'sidecar') {
        continue;
      }

      if (
        isNonEmptyString(subtitle.path) &&
        (await fileExists(subtitle.path))
      ) {
        continue;
      }

      // Storage shared with the media source is preferred: no download, and no
      // second copy of a file we can already read.
      const sharedPath = await PathCalculator.findLocalPath(
        subtitle.sourcePath,
        mediaSource.replacePaths,
      );
      if (sharedPath) {
        this.logger.debug(
          'Found external subtitle %s for program %s on shared storage: %s',
          subtitle.uuid,
          dbProgram.uuid,
          sharedPath,
        );
        await this.saveResolvedSubtitlePath(subtitle, sharedPath);
        continue;
      }

      const subtitleKey = subtitle.sourceKey;
      if (!isNonEmptyString(subtitleKey)) {
        continue;
      }

      const downloadResult = await Result.attemptAsync(() =>
        this.externalSubtitleDownloader.downloadSubtitlesIfNecessary(
          {
            externalKey: dbProgram.externalKey,
            externalSourceId: mediaSource.uuid,
            sourceType: dbProgram.sourceType,
            uuid: dbProgram.uuid,
            title: dbProgram.title,
            mediaSourceName: mediaSource.name,
          },
          {
            streamIndex: subtitle.streamIndex ?? undefined,
            codec: subtitle.codec,
            // External subtitles have no stream index, so the source-relative
            // location is what keeps their cache entries distinct.
            key: subtitleKey,
            subtitleId: subtitle.uuid,
            sourcePath: subtitle.sourcePath ?? undefined,
            language: subtitle.language,
          },
          () => this.fetchExternalSubtitle(mediaSource, subtitleKey),
        ),
      );

      if (downloadResult.isFailure()) {
        this.logger.warn(
          downloadResult.error,
          'Error downloading external subtitle %s for program %s',
          subtitle.uuid,
          dbProgram.uuid,
        );
        continue;
      }

      const fullPath = downloadResult.get();
      if (!isNonEmptyString(fullPath)) {
        continue;
      }

      this.logger.debug(
        'Downloaded external subtitle %s for program %s to local cache: %s',
        subtitle.uuid,
        dbProgram.uuid,
        fullPath,
      );
      await this.saveResolvedSubtitlePath(subtitle, fullPath);
    }
  }

  private async saveResolvedSubtitlePath(
    subtitle: ProgramSubtitles,
    path: string,
  ) {
    await this.programDB.setSubtitlePath(subtitle.uuid, path);
    // Keep the in-memory row in step so anything downstream in this run sees
    // the same location that was just persisted.
    subtitle.path = path;
  }

  private async fetchExternalSubtitle(
    mediaSource: MediaSourceWithRelations,
    key: string,
  ): Promise<QueryResult<string>> {
    switch (mediaSource.type) {
      case 'plex': {
        const client =
          await this.mediaSourceApiFactory.getPlexApiClientForMediaSource(
            mediaSource,
          );
        return client.getSubtitles(key);
      }
      case 'jellyfin': {
        const client =
          await this.mediaSourceApiFactory.getJellyfinApiClientForMediaSource(
            mediaSource,
          );
        return client.getSubtitlesByPath(key);
      }
      case 'emby': {
        const client =
          await this.mediaSourceApiFactory.getEmbyApiClientForMediaSource(
            mediaSource,
          );
        return client.getSubtitlesByPath(key);
      }
      case 'local':
        // Local libraries are scanned off storage Tunarr already has open, so
        // their sidecars are never fetched over the network.
        return Result.failure(
          QueryError.create(
            'generic_request_error',
            'Local media sources have no subtitle endpoint',
          ),
        );
    }
  }

  private async handleProgram(
    programId: string,
    mediaSource: MediaSourceWithRelations,
    opts: { skipWhenCached?: boolean } = {},
  ) {
    const dbProgram = await this.programDB.getProgramById(programId);
    if (!dbProgram) {
      return;
    }

    // External subtitles are files we fetch, not streams we extract, so they
    // are topped up regardless of the extraction setting below.
    await this.topUpExternalSubtitles(dbProgram, mediaSource);

    if (!this.settingsDB.ffmpegSettings().enableSubtitleExtraction) {
      this.logger.trace(
        'Subtitle extraction is not enabled, skipping extraction for program %s',
        dbProgram.uuid,
      );
      return;
    }

    if (this.failureTracker.shouldSkip(dbProgram.uuid)) {
      this.logger.debug(
        'Skipping subtitle extraction for program %s due to recent failure backoff',
        dbProgram.uuid,
      );
      return;
    }

    if (
      opts.skipWhenCached &&
      (await this.embeddedTextSubtitlesCached(dbProgram, mediaSource))
    ) {
      return;
    }

    const stream = await this.streamDetailsFetcher.getStream({
      server: mediaSource,
      lineupItem: { ...dbProgram, mediaSourceId: mediaSource.uuid },
    });

    if (stream.isFailure()) {
      this.logger.error(stream.error);
      return;
    }

    const textBasedSubs =
      stream.get().streamDetails.subtitleDetails?.filter((subtitle) => {
        return (
          subtitle.type === 'embedded' && !isImageBasedSubtitle(subtitle.codec)
        );
      }) ?? [];

    const ffmpegSetting = this.settingsDB.ffmpegSettings();

    if (textBasedSubs.length === 0) {
      this.logger.debug('No text-based subtitles for ID: %s', dbProgram.uuid);
      return;
    }

    const cacheFolder = this.subtitleCacheFolder();

    // This should've been created on startup but double-check
    if (!(await fileExists(cacheFolder))) {
      await fs.mkdir(cacheFolder, { recursive: true });
    }

    const subtitlesToSave = (
      await Promise.all(
        seq.collect(textBasedSubs, async (subtitle) => {
          if (isUndefined(subtitle.index)) {
            return;
          }

          const fullPath = this.subtitleCachePath(
            dbProgram,
            mediaSource,
            subtitle.index,
            subtitle.codec,
          );
          if (!fullPath) {
            return;
          }

          if (!(await fileExists(fullPath))) {
            return {
              subtitle,
              outPath: fullPath,
              tmpPath: await tmpName({ postfix: extname(fullPath) }),
            };
          }
          this.logger.trace(
            'Skipping existing subtitle extraction (stream index = %d) path for program %s (%s). File already exists: %s',
            subtitle.index,
            dbProgram.uuid,
            dbProgram.title,
            fullPath,
          );
          return;
        }),
      )
    ).filter(isDefined);

    for (const { outPath } of subtitlesToSave) {
      const outDir = dirname(outPath);
      if (!(await fileExists(outDir))) {
        await fs.mkdir(outDir, { recursive: true });
      }
    }

    const subtitleOutputArgs = subtitlesToSave.reduce((prev, curr) => {
      const codec = curr.subtitle.codec === 'mov_text' ? 'text' : 'copy';
      prev.push(
        '-map',
        `0:${curr.subtitle.index}`,
        '-c:s',
        codec,
        `${curr.tmpPath}`,
      );
      return prev;
    }, [] as string[]);

    if (subtitlesToSave.length === 0) {
      this.logger.trace(
        'No subtitles to extract for program ID = %s',
        dbProgram.uuid,
      );
      return;
    }

    try {
      try {
        await this.childProcessHelper.execWithProgress(
          ffmpegSetting.ffmpegExecutablePath,
          [
            '-nostdin',
            '-hide_banner',
            '-loglevel',
            'warning',
            '-progress',
            'pipe:1',
            ...(stream.get().streamSource.type === 'http'
              ? new HttpReconnectOptions().options()
              : []),
            '-i',
            `${stream.get().streamSource.path}`,
            ...subtitleOutputArgs,
          ],
          {
            isPath: true,
            stallTimeoutMs: SUBTITLE_EXTRACTION_STALL_TIMEOUT_MS,
            hardTimeoutMs: SUBTITLE_EXTRACTION_HARD_TIMEOUT_MS,
          },
        );
      } catch (err) {
        const record = this.failureTracker.recordFailure(dbProgram.uuid);
        this.logExtractionFailure(dbProgram.uuid, err, record);
        return;
      }

      const copyResults = await Promise.allSettled(
        subtitlesToSave.map(async ({ outPath, tmpPath }) => {
          // Stream through a Transform that drops stray NUL bytes that some
          // sources (notably mov_text -> ass and certain Plex muxers) embed
          // inside the extracted text. libass refuses to parse a file that
          // contains a NUL, which manifests as missing burn-in subtitles
          // with no obvious ffmpeg-level error.
          await pipeline(
            createReadStream(tmpPath),
            new Transform({
              transform(chunk: Buffer, _encoding, cb) {
                cb(
                  null,
                  chunk.filter((byte) => byte !== 0x00),
                );
              },
            }),
            createWriteStream(outPath),
          );
        }),
      );

      let copyFailed = false;
      for (const result of copyResults) {
        if (result.status === 'rejected') {
          copyFailed = true;
          this.logger.warn(result.reason, 'Failed to copy tmp subtitles');
        }
      }

      if (copyFailed) {
        this.failureTracker.recordFailure(dbProgram.uuid);
      } else {
        this.failureTracker.recordSuccess(dbProgram.uuid);
      }
    } finally {
      await Promise.allSettled(
        subtitlesToSave.map(({ tmpPath }) => fs.rm(tmpPath, { force: true })),
      );
    }
  }

  private logExtractionFailure(
    programId: string,
    error: unknown,
    record: { consecutiveFailures: number; retryAfter: number },
  ) {
    const retryAfter = new Date(record.retryAfter).toISOString();
    if (error instanceof ChildProcessExecutionError) {
      switch (error.reason) {
        case 'stall_timeout':
          this.logger.warn(
            {
              programId,
              timeoutMs: error.details.timeoutMs,
              stderr: error.details.stderr,
              consecutiveFailures: record.consecutiveFailures,
              retryAfter,
            },
            'Subtitle extraction stalled for program %s (no ffmpeg progress for %dms)',
            programId,
            error.details.timeoutMs ?? SUBTITLE_EXTRACTION_STALL_TIMEOUT_MS,
          );
          break;
        case 'hard_timeout':
          this.logger.warn(
            {
              programId,
              timeoutMs: error.details.timeoutMs,
              stderr: error.details.stderr,
              consecutiveFailures: record.consecutiveFailures,
              retryAfter,
            },
            'Subtitle extraction exceeded hard timeout for program %s (%dms)',
            programId,
            error.details.timeoutMs ?? SUBTITLE_EXTRACTION_HARD_TIMEOUT_MS,
          );
          break;
        case 'exit_error':
          this.logger.warn(
            {
              programId,
              exitCode: error.details.exitCode,
              signal: error.details.signal,
              stderr: error.details.stderr,
              consecutiveFailures: record.consecutiveFailures,
              retryAfter,
            },
            'Subtitle extraction failed for program %s (ffmpeg exited with code %s): %s',
            programId,
            error.details.exitCode ?? 'unknown',
            isNonEmptyString(error.details.stderr)
              ? error.details.stderr
              : error.message,
          );
          break;
        case 'spawn_error':
          this.logger.warn(
            {
              err: error,
              programId,
              consecutiveFailures: record.consecutiveFailures,
              retryAfter,
            },
            'Failed to spawn ffmpeg for subtitle extraction on program %s',
            programId,
          );
          break;
      }
      return;
    }

    this.logger.warn(
      {
        err: error,
        programId,
        consecutiveFailures: record.consecutiveFailures,
        retryAfter,
      },
      'Failed to extract subtitles for program %s',
      programId,
    );
  }
  private subtitleCacheFolder() {
    return path.join(
      this.globalOptions.databaseDirectory,
      CacheFolderName,
      SubtitlesCacheFolderName,
    );
  }

  private subtitleCachePath(
    dbProgram: ProgramWithRelationsOrm,
    mediaSource: MediaSourceWithRelations,
    streamIndex: number,
    codec: string,
  ): string | undefined {
    const filePath = getSubtitleCacheFilePath(
      {
        externalKey: dbProgram.externalKey,
        externalSourceId: mediaSource.uuid,
        externalSourceType: dbProgram.sourceType,
        id: dbProgram.uuid,
      },
      { streamIndex, codec },
    );
    return filePath
      ? path.join(this.subtitleCacheFolder(), filePath)
      : undefined;
  }

  // Relies on the subtitle rows saved at scan time. A program with no rows may
  // predate subtitle scanning, so its stream details are fetched to be sure.
  private async embeddedTextSubtitlesCached(
    dbProgram: ProgramWithRelationsOrm,
    mediaSource: MediaSourceWithRelations,
  ) {
    if (!dbProgram.subtitles?.length) {
      return false;
    }
    for (const subtitle of dbProgram.subtitles ?? []) {
      if (
        subtitle.subtitleType !== 'embedded' ||
        subtitle.streamIndex === null ||
        isImageBasedSubtitle(subtitle.codec)
      ) {
        continue;
      }
      const cachePath = this.subtitleCachePath(
        dbProgram,
        mediaSource,
        subtitle.streamIndex,
        subtitle.codec,
      );
      if (cachePath && !(await fileExists(cachePath))) {
        return false;
      }
    }
    return true;
  }
}
