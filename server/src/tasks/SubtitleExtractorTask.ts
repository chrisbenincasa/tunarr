import { seq } from '@tunarr/shared/util';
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
import type { ContentBackedStreamLineupItem } from '../db/derived_types/StreamLineup.ts';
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
import {
  buildCelContext,
  evaluateSubtitleSelectionChain,
} from '../ffmpeg/StreamSelectionEvaluator.ts';
import type { GlobalOptions } from '../globals.ts';
import { CelEvaluationService } from '../services/CelEvaluationService.ts';
import { StreamSelectionProfileResolver } from '../services/StreamSelectionProfileResolver.ts';
import { StreamSelectionProgramContextLoader } from '../services/StreamSelectionProgramContextLoader.ts';
import { TVGuideService } from '../services/TvGuideService.ts';
import { ExternalSubtitleDownloader } from '../stream/ExternalSubtitleDownloader.ts';
import { PathCalculator } from '../stream/PathCalculator.ts';
import { ProgramStreamDetailsFetcher } from '../stream/ProgramStreamDetailsFetcher.ts';
import type {
  StreamDetails,
  StreamSource,
  SubtitleStreamDetails,
} from '../stream/types.ts';
import { isImageBasedSubtitle } from '../stream/util.ts';
import { KEYS } from '../types/inject.ts';
import { OpenDateTimeRange } from '../types/OpenDateTimeRange.ts';
import { Result } from '../types/result.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import {
  CacheFolderName,
  SubtitlesCacheFolderName,
} from '../util/constants.ts';
import { fileExists } from '../util/fsUtil.ts';
import { isDefined, isNonEmptyString } from '../util/index.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import {
  getSubtitleCacheFilePath,
  subtitleCodecToExt,
} from '../util/subtitles.ts';
import throttle from '../util/throttle.ts';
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

type AiringContext = {
  channelId: string;
  channelName: string;
  channelNumber: number;
  customShowId?: string;
};

type ScheduledProgramEntry = {
  programId: string;
  mediaSource: MediaSourceWithRelations;
  earliestStart: number;
  airings: Map<string, AiringContext>;
};

type UncachedSubtitle = {
  subtitle: SubtitleStreamDetails;
  streamIndex: number;
  outPath: string;
};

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
    @inject(CelEvaluationService) private celService: CelEvaluationService,
    @inject(StreamSelectionProgramContextLoader)
    private programContextLoader: StreamSelectionProgramContextLoader,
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
    const programsById = new Map<string, ScheduledProgramEntry>();

    for (const {
      id: channelId,
      name: channelName,
      number: channelNumber,
      programs,
    } of nextHourGuide) {
      // Program and custom show profiles can select subtitles on a channel
      // whose own profile never does, so each program resolves its own chain.
      // The guide drops custom show IDs, so they come from the lineup.
      let lineup: Lineup | undefined;
      for (const program of programs) {
        if (program.type !== 'content') {
          continue;
        }

        // A program can air both in and out of a custom show on the same
        // channel, or across multiple channels with different profiles. Retain
        // every airing context whose chain may pick subtitles so profile
        // evaluation sees the full union.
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

        const existingEntry = programsById.get(program.id);
        const matchingAirings: AiringContext[] = [];
        for (const customShowId of customShowIds) {
          const airingKey = `${channelId}:${customShowId ?? ''}`;
          const existingAiring = existingEntry?.airings.get(airingKey);
          if (existingAiring) {
            matchingAirings.push(existingAiring);
            continue;
          }

          if (
            await this.profileResolver.mayPickSubtitles({
              channelId,
              programId: program.id,
              customShowId,
            })
          ) {
            matchingAirings.push({
              channelId,
              channelName: channelName ?? '',
              channelNumber: channelNumber ?? 0,
              customShowId,
            });
          }
        }
        if (matchingAirings.length === 0) {
          continue;
        }

        const mediaSource = mediaSources.find(
          (ms) => ms.uuid === program.program.mediaSourceId,
        );
        if (!mediaSource) {
          continue;
        }

        const startTime = program.start ?? Number.MAX_SAFE_INTEGER;
        if (existingEntry) {
          existingEntry.earliestStart = Math.min(
            existingEntry.earliestStart,
            startTime,
          );
          for (const airing of matchingAirings) {
            existingEntry.airings.set(
              `${airing.channelId}:${airing.customShowId ?? ''}`,
              airing,
            );
          }
        } else {
          const airings = new Map<string, AiringContext>();
          for (const airing of matchingAirings) {
            airings.set(
              `${airing.channelId}:${airing.customShowId ?? ''}`,
              airing,
            );
          }
          programsById.set(program.id, {
            programId: program.id,
            mediaSource,
            earliestStart: startTime,
            airings,
          });
        }
      }
    }

    const sortedPrograms = [...programsById.values()].sort(
      (a, b) => a.earliestStart - b.earliestStart,
    );

    for (const entry of sortedPrograms) {
      await this.tryHandleProgram(entry.programId, entry.mediaSource, {
        skipWhenCached: true,
        airings: [...entry.airings.values()],
      });
    }

    await this.handleFillerLists(
      mediaSources,
      nextHourGuide.map(({ id }) => id),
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
  ) {
    const seen = new Set<string>();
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
    opts: { skipWhenCached?: boolean; airings?: AiringContext[] } = {},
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
          },
          {
            streamIndex: subtitle.streamIndex ?? undefined,
            codec: subtitle.codec,
            // External subtitles have no stream index, so the source-relative
            // location is what keeps their cache entries distinct.
            key: subtitleKey,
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
    opts: { skipWhenCached?: boolean; airings?: AiringContext[] } = {},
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

    const { streamDetails, streamSource } = stream.get();

    const textBasedSubs =
      streamDetails.subtitleDetails?.filter((subtitle) => {
        return (
          subtitle.type === 'embedded' && !isImageBasedSubtitle(subtitle.codec)
        );
      }) ?? [];

    if (textBasedSubs.length === 0) {
      this.logger.debug('No text-based subtitles for ID: %s', dbProgram.uuid);
      return;
    }

    let selectedEmbeddedIndices: Set<number> | undefined;
    if (opts.airings) {
      selectedEmbeddedIndices = await this.selectEmbeddedTextSubtitleIndices(
        dbProgram,
        mediaSource,
        streamDetails,
        opts.airings,
      );
      if (selectedEmbeddedIndices.size === 0) {
        this.logger.debug(
          'Skipping embedded subtitle extraction for program %s: no upcoming airing selects an embedded text subtitle',
          dbProgram.uuid,
        );
        return;
      }
    }

    const cacheFolder = this.subtitleCacheFolder();

    // This should've been created on startup but double-check
    if (!(await fileExists(cacheFolder))) {
      await fs.mkdir(cacheFolder, { recursive: true });
    }

    const seenOutPaths = new Set<string>();
    const uncachedSubtitles = (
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
          if (!fullPath || seenOutPaths.has(fullPath)) {
            return;
          }
          seenOutPaths.add(fullPath);

          if (!(await fileExists(fullPath))) {
            return {
              subtitle,
              streamIndex: subtitle.index,
              outPath: fullPath,
            } satisfies UncachedSubtitle;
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

    if (uncachedSubtitles.length === 0) {
      this.logger.trace(
        'No subtitles to extract for program ID = %s',
        dbProgram.uuid,
      );
      return;
    }

    const selectedUncached = selectedEmbeddedIndices
      ? uncachedSubtitles.filter((sub) =>
          selectedEmbeddedIndices.has(sub.streamIndex),
        )
      : uncachedSubtitles;

    if (selectedUncached.length === 0) {
      this.logger.trace(
        'All selected embedded subtitles are already cached for program ID = %s',
        dbProgram.uuid,
      );
      return;
    }

    let remainingForFfmpeg = uncachedSubtitles;

    if (
      streamSource.type === 'http' &&
      (mediaSource.type === 'jellyfin' || mediaSource.type === 'emby')
    ) {
      const apiResult = await this.tryFetchEmbeddedSubtitlesViaApi(
        dbProgram,
        mediaSource,
        mediaSource.type,
        selectedUncached,
      );
      if (apiResult.allSucceeded) {
        return;
      }
      remainingForFfmpeg = uncachedSubtitles.filter(
        (sub) => !apiResult.writtenPaths.has(sub.outPath),
      );
      if (remainingForFfmpeg.length === 0) {
        return;
      }
      this.logger.debug(
        'Falling back to ffmpeg subtitle extraction for program %s after %s API failure',
        dbProgram.uuid,
        mediaSource.type,
      );
    }

    await this.extractSubtitlesWithFfmpeg(streamSource, remainingForFfmpeg);
  }

  private async selectEmbeddedTextSubtitleIndices(
    dbProgram: ProgramWithRelationsOrm,
    mediaSource: MediaSourceWithRelations,
    streamDetails: StreamDetails,
    airings: AiringContext[],
  ): Promise<Set<number>> {
    const selectedIndices = new Set<number>();
    const audioStreams = streamDetails.audioDetails ?? [];
    const subtitleStreams = streamDetails.subtitleDetails;
    const programContext = await this.programContextLoader.load(dbProgram);
    const lineupItem: ContentBackedStreamLineupItem = {
      type: 'program',
      program: {
        ...dbProgram,
        externalIds: dbProgram.externalIds ?? [],
        mediaSourceId: mediaSource.uuid,
      },
      duration: dbProgram.duration,
      infiniteLoop: false,
      programBeginMs: Date.now(),
      streamDuration: dbProgram.duration,
    };

    for (const airing of airings) {
      const chain = await this.profileResolver.resolveChain({
        channelId: airing.channelId,
        programId: dbProgram.uuid,
        customShowId: airing.customShowId,
      });

      const celContext = buildCelContext(
        audioStreams,
        subtitleStreams,
        { name: airing.channelName, number: airing.channelNumber },
        programContext,
      );

      const selected = await evaluateSubtitleSelectionChain(
        chain,
        subtitleStreams,
        this.celService,
        celContext,
        lineupItem,
        { allowUnextracted: true },
      );

      if (
        selected &&
        selected.type === 'embedded' &&
        !isImageBasedSubtitle(selected.codec) &&
        !isUndefined(selected.index)
      ) {
        selectedIndices.add(selected.index);
      }
    }

    return selectedIndices;
  }

  private async tryFetchEmbeddedSubtitlesViaApi(
    dbProgram: ProgramWithRelationsOrm,
    mediaSource: MediaSourceWithRelations,
    sourceType: 'jellyfin' | 'emby',
    subtitles: UncachedSubtitle[],
  ): Promise<{ allSucceeded: boolean; writtenPaths: Set<string> }> {
    const writtenPaths = new Set<string>();
    const clientResult = await Result.attemptAsync(async () =>
      sourceType === 'jellyfin'
        ? this.mediaSourceApiFactory.getJellyfinApiClientForMediaSource(
            mediaSource,
          )
        : this.mediaSourceApiFactory.getEmbyApiClientForMediaSource(
            mediaSource,
          ),
    );

    if (clientResult.isFailure()) {
      this.logger.warn(
        clientResult.error,
        'Failed to get %s API client for embedded subtitle fetch (program %s)',
        sourceType,
        dbProgram.uuid,
      );
      return { allSucceeded: false, writtenPaths };
    }

    const client = clientResult.get();
    const externalFilePath = dbProgram.externalIds?.find(
      (eid) => eid.sourceType === sourceType,
    )?.externalFilePath;
    const mediaItemId = isNonEmptyString(externalFilePath)
      ? externalFilePath
      : dbProgram.externalKey;

    let allSucceeded = true;

    for (const { subtitle, streamIndex, outPath } of subtitles) {
      const ext = subtitleCodecToExt(subtitle.codec.toLowerCase());
      if (!ext) {
        allSucceeded = false;
        continue;
      }

      const fetchResult = await Result.attemptAsync(() =>
        client.getSubtitles(
          dbProgram.externalKey,
          mediaItemId,
          streamIndex,
          ext,
        ),
      );

      if (fetchResult.isFailure()) {
        this.logger.warn(
          fetchResult.error,
          'Error fetching embedded subtitle stream %d via %s API for program %s',
          streamIndex,
          sourceType,
          dbProgram.uuid,
        );
        allSucceeded = false;
        continue;
      }

      const queryResult = fetchResult.get();
      if (queryResult.isFailure()) {
        this.logger.warn(
          queryResult.error,
          'Failed to fetch embedded subtitle stream %d via %s API for program %s',
          streamIndex,
          sourceType,
          dbProgram.uuid,
        );
        allSucceeded = false;
        continue;
      }

      const writeResult = await Result.attemptAsync(async () => {
        const outDir = dirname(outPath);
        if (!(await fileExists(outDir))) {
          await fs.mkdir(outDir, { recursive: true });
        }
        // Strip stray NUL bytes so libass can parse the cached subtitle file,
        // matching the ffmpeg extraction path.
        const cleaned = queryResult.get().replaceAll('\0', '');
        await fs.writeFile(outPath, cleaned, 'utf-8');
      });

      if (writeResult.isFailure()) {
        this.logger.warn(
          writeResult.error,
          'Failed to write embedded subtitle stream %d fetched via %s API to %s',
          streamIndex,
          sourceType,
          outPath,
        );
        allSucceeded = false;
        continue;
      }

      writtenPaths.add(outPath);
    }

    return { allSucceeded, writtenPaths };
  }

  private async extractSubtitlesWithFfmpeg(
    streamSource: StreamSource,
    uncachedSubtitles: UncachedSubtitle[],
  ) {
    const ffmpegSetting = this.settingsDB.ffmpegSettings();

    const subtitlesToSave = await Promise.all(
      uncachedSubtitles.map(async ({ subtitle, streamIndex, outPath }) => ({
        subtitle,
        streamIndex,
        outPath,
        tmpPath: await tmpName({ postfix: extname(outPath) }),
      })),
    );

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
        `0:${curr.streamIndex}`,
        '-c:s',
        codec,
        `${curr.tmpPath}`,
      );
      return prev;
    }, [] as string[]);

    const outputResult = await Result.attemptAsync(async () => {
      return await new ChildProcessHelper().getStdout(
        ffmpegSetting.ffmpegExecutablePath,
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'warning',
          ...(streamSource.type === 'http'
            ? new HttpReconnectOptions().options()
            : []),
          '-i',
          `${streamSource.path}`,
          ...subtitleOutputArgs,
        ],
        {
          swallowError: false,
          isPath: true,
          timeout: 500_000,
        },
      );
    });

    if (outputResult.isFailure()) {
      this.logger.warn(outputResult.error, 'Failed to extract subtitles');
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

    for (const result of copyResults) {
      if (result.status === 'rejected') {
        this.logger.warn(result.reason, 'Failed to copy tmp subtitles');
      }
    }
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
