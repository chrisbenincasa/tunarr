import type { MusicVideo } from '@tunarr/types';
import { isNonEmptyString } from '@tunarr/shared/util';
import { differenceWith, head, isEmpty, round, values } from 'lodash-es';
import type { ProgramDaoMinter } from '../../db/converters/ProgramMinter.ts';
import type {
  IProgramDB,
  ProgramCanonicalIdLookupResult,
} from '../../db/interfaces/IProgramDB.ts';
import type { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type { RemoteMediaSourceType } from '../../db/schema/MediaSource.ts';
import { ProgramType } from '../../db/schema/Program.ts';
import type { MediaSourceApiClient } from '../../external/MediaSourceApiClient.ts';
import type { ExternalSubtitleDownloader } from '../../stream/ExternalSubtitleDownloader.ts';
import type { HasMediaSourceInfo } from '../../types/Media.ts';
import { Result } from '../../types/result.ts';
import type { Maybe } from '../../types/util.ts';
import { devAssert } from '../../util/debug.ts';
import type { MeilisearchService } from '../MeilisearchService.ts';
import type { MediaSourceProgressService } from './MediaSourceProgressService.ts';
import type { ScanContext, ScanSingleRequest } from './MediaSourceScanner.ts';
import {
  canSkipUnchangedProgram,
  MediaSourceScanner,
} from './MediaSourceScanner.ts';

export type GenericMediaSourceMusicVideoLibraryScanner<
  VideoT extends MusicVideo = MusicVideo,
> = MediaSourceMusicVideoScanner<
  RemoteMediaSourceType,
  MediaSourceApiClient,
  VideoT
>;

export abstract class MediaSourceMusicVideoScanner<
  MediaSourceTypeT extends RemoteMediaSourceType,
  ApiClientTypeT extends MediaSourceApiClient,
  MusicVideoTypeT extends MusicVideo,
> extends MediaSourceScanner<'music_videos', MediaSourceTypeT, ApiClientTypeT> {
  constructor(
    mediaSourceDB: MediaSourceDB,
    protected programDB: IProgramDB,
    private searchService: MeilisearchService,
    private mediaSourceProgressService: MediaSourceProgressService,
    protected programMinter: ProgramDaoMinter,
    externalSubtitleDownloader: ExternalSubtitleDownloader,
  ) {
    super(mediaSourceDB, externalSubtitleDownloader);
  }

  async scanSingle({
    library,
    externalId,
    force,
  }: ScanSingleRequest): Promise<Result<void>> {
    const mediaSource = await this.mediaSourceDB.getById(library.mediaSourceId);

    if (!mediaSource) {
      throw new Error(`Media source ${library.mediaSourceId} not found.`);
    }

    devAssert(mediaSource.type === this.mediaSourceType);

    this.logger.info(
      'Scanning %s library for single item (ID = %s, name = %s, item = %s, force = %s)',
      mediaSource.type,
      library.uuid,
      library.name,
      externalId,
      force,
    );

    const client = await this.getApiClient(mediaSource);
    const ctx = {
      library,
      mediaSource,
      force: force ?? false,
      apiClient: client,
      scannedEntities: 0,
      totalEntities: 0,
    } satisfies ScanContext<ApiClientTypeT>;

    const apiVideo = await this.scanVideoById(ctx, externalId);

    if (apiVideo.isFailure()) {
      return apiVideo.recast();
    }

    const existingMovie = await this.programDB.lookupByExternalId({
      sourceType: this.mediaSourceType,
      externalSourceId: mediaSource.uuid,
      externalKey: externalId,
    });

    return Result.attemptAsync(() =>
      this.scanSingleInternal(ctx, apiVideo.get(), existingMovie),
    );
  }

  protected async scanInternal(
    context: ScanContext<ApiClientTypeT>,
  ): Promise<void> {
    this.mediaSourceProgressService.scanStarted(context.library.uuid);

    const { library, pathFilter } = context;

    const existingPrograms =
      await this.programDB.getProgramInfoForMediaSourceLibrary(
        library.uuid,
        ProgramType.MusicVideo,
      );

    const seenVideos = new Set<string>();

    try {
      const totalSize = await this.getLibrarySize(library.externalKey, context);

      for await (const video of this.getVideos(library.externalKey, context)) {
        if (this.state(library.uuid) === 'canceled') {
          return;
        }

        if (isNonEmptyString(pathFilter) && video.externalId !== pathFilter) {
          continue;
        }

        const externalKey = video.externalId;

        seenVideos.add(externalKey);

        await this.scanSingleInternal(
          context,
          video,
          existingPrograms[externalKey],
        );

        const processedAmount = round(seenVideos.size / totalSize, 2) * 100.0;

        this.mediaSourceProgressService.scanProgress(
          library.uuid,
          processedAmount,
        );
      }

      if (isEmpty(context.pathFilter)) {
        const missingVideos = differenceWith(
          values(existingPrograms),
          [...seenVideos.values()],
          (existing, seen) => existing.externalKey === seen,
        );

        await this.programDB.updateProgramsState(
          missingVideos.map((ep) => ep.uuid),
          'missing',
        );
        await this.searchService.updatePrograms(
          missingVideos.map((ep) => ({
            id: ep.uuid,
            state: 'missing',
          })),
        );
      }

      this.logger.debug('Completed scanning library %s', context.library.uuid);
    } finally {
      this.mediaSourceProgressService.scanEnded(context.library.uuid);
    }
  }

  protected async scanSingleInternal(
    context: ScanContext<ApiClientTypeT>,
    video: MusicVideoTypeT,
    existingVideo: Maybe<ProgramCanonicalIdLookupResult>,
  ) {
    const { force, library, mediaSource } = context;
    const logCtx = {
      mediaSourceId: mediaSource.uuid,
      libraryId: library.uuid,
      videoId: video.externalId,
      title: video.title,
    };
    const fullMetadataResult = await this.scanVideo(context, video);

    if (fullMetadataResult.isFailure()) {
      this.logger.warn(
        { err: fullMetadataResult.error, ...logCtx },
        'Failed to request full metadata for music video',
      );
      return;
    }

    const fullMetadata = fullMetadataResult.get();

    if (
      canSkipUnchangedProgram(existingVideo, fullMetadata.canonicalId, force)
    ) {
      this.logger.debug(
        'Found an unchanged program: rating key = %s, program ID = %s',
        video.externalId,
        existingVideo.uuid,
      );
      return;
    }

    const minted = this.programMinter.mintMusicVideo(
      mediaSource,
      library,
      fullMetadata,
    );

    await this.downloadExternalSubtitleStreams(
      minted,
      context.mediaSource.replacePaths,
      (req) =>
        this.getSubtitles(context, {
          ...req,
          externalMediaItemId: fullMetadata.mediaItem?.externalKey ?? undefined,
        }),
    );

    const upsertResult = await Result.attemptAsync(() =>
      this.programDB.upsertPrograms([minted]),
    );

    if (upsertResult.isFailure()) {
      this.logger.warn(
        { err: upsertResult.error, ...logCtx },
        'Failed to upsert music video',
      );

      return;
    }

    const dbVideo = head(upsertResult.get());
    if (dbVideo) {
      this.logger.debug(
        'Upserted video %s (ID = %s)',
        dbVideo?.title,
        dbVideo?.uuid,
      );

      await this.searchService.indexMusicVideo([
        {
          ...fullMetadata,
          uuid: dbVideo.uuid,
          mediaSourceId: mediaSource.uuid,
          libraryId: library.uuid,
        },
      ]);
    } else {
      this.logger.warn(logCtx, 'No upserted music video returned from DB');
    }
  }

  protected abstract getVideos(
    libraryId: string,
    context: ScanContext<ApiClientTypeT>,
  ): AsyncIterable<MusicVideoTypeT>;

  protected scanVideo(
    context: ScanContext<ApiClientTypeT>,
    incomingVideo: MusicVideoTypeT,
  ): Promise<Result<MusicVideoTypeT & HasMediaSourceInfo>> {
    return this.scanVideoById(context, incomingVideo.externalId);
  }

  protected abstract scanVideoById(
    context: ScanContext<ApiClientTypeT>,
    externalId: string,
  ): Promise<Result<MusicVideoTypeT & HasMediaSourceInfo>>;
}
