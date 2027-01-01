import dayjs from 'dayjs';
import type { TvEpisodeNfo } from '@/nfo/NfoSchemas.js';
import { isNonEmptyString, seq } from '@tunarr/shared/util';
import type {
  EpisodeMetadata,
  EpisodeWithHierarchy,
  SeasonMetadata,
  Show,
  ShowMetadata,
} from '@tunarr/types';
import { isValidSingleExternalIdType } from '@tunarr/types/schemas';
import { inject, injectable, LazyServiceIdentifier } from 'inversify';
import { ApiProgramConverters } from '../../api/ApiProgramConverters.ts';
import type { LocalProgramGroupingMatch } from '../../db/interfaces/IProgramDB.ts';
import { chunk, compact, isNil, isNull, isUndefined, range } from 'lodash-es';
import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path, { basename, dirname, extname } from 'node:path';
import { v4 } from 'uuid';
import { ProgramGroupingMinter } from '../../db/converters/ProgramGroupingMinter.ts';
import { ProgramDaoMinter } from '../../db/converters/ProgramMinter.ts';
import type {
  IProgramDB,
  ProgramCanonicalIdLookupResult,
} from '../../db/interfaces/IProgramDB.ts';
import { LocalMediaDB } from '../../db/LocalMediaDB.ts';
import { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type { ArtworkType } from '../../db/schema/Artwork.ts';
import { ProgramType } from '../../db/schema/Program.ts';
import { TvEpisodeNfoParser } from '../../nfo/TvEpisodeNfoParser.ts';
import { TvShowNfoParser } from '../../nfo/TvShowNfoParser.ts';
import { FfprobeStreamDetails } from '../../stream/FfprobeStreamDetails.ts';
import { WrappedError } from '../../types/errors.ts';
import { KEYS } from '../../types/inject.ts';
import type { HasMediaSourceInfo, SeasonWithShow } from '../../types/Media.ts';
import { Result } from '../../types/result.ts';
import type { Maybe } from '../../types/util.ts';
import { fileExists } from '../../util/fsUtil.ts';
import { isDefined, wait } from '../../util/index.ts';
import { InjectLogger } from '../../util/inject.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import { parseReleaseDate, titleToSortTitle } from '../../util/programs.ts';
import type { Canonicalizer } from '../Canonicalizer.ts';
import { ImageCache } from '../ImageCache.ts';
import { FallbackMetadataService } from '../local/FallbackMetadataService.ts';
import {
  extractSeasonAndEpisodeNumber,
  extractSeasonNumberFromFolder,
  groupEpisodeFilesBySeason,
  mapNfoActors,
  mapNfoToNamedEntity,
  tvShowNfoToShowMetadata,
} from '../local/localMetadataUtil.ts';
import { LocalSubtitlesService } from '../local/LocalSubtitlesService.ts';
import type { FolderAndContents } from '../LocalFolderCanonicalizer.ts';
import type { LocalMediaCanonicalizer } from '../LocalMediaCanonicalizer.ts';
import { MeilisearchService } from '../MeilisearchService.ts';
import { KnownVideoFileExtensions } from './constants.ts';
import type { LocalScanContext } from './FileSystemScanner.ts';
import { FileSystemScanner } from './FileSystemScanner.ts';
import { MediaSourceProgressService } from './MediaSourceProgressService.ts';

@injectable()
export class LocalTvShowScanner extends FileSystemScanner {
  #pathsComplete: number = 0;
  #pathCount: number = 0;

  private tvShowNfoParser = new TvShowNfoParser();
  private tvEpisodeNfoParser = new TvEpisodeNfoParser();

  @InjectLogger() declare protected readonly logger: Logger;

  constructor(
    @inject(KEYS.LocalFolderCanonicalizer)
    canonicalizer: Canonicalizer<FolderAndContents>,
    @inject(LocalMediaDB) localMediaDB: LocalMediaDB,
    @inject(FfprobeStreamDetails)
    ffprobeStreamDetails: FfprobeStreamDetails,
    @inject(ImageCache) imageCache: ImageCache,
    @inject(ProgramGroupingMinter)
    private programGroupingMinter: ProgramGroupingMinter,
    @inject(ProgramDaoMinter) private programDaoMinter: ProgramDaoMinter,
    @inject(MediaSourceProgressService)
    mediaSourceProgressService: MediaSourceProgressService,
    @inject(MediaSourceDB) mediaSourceDB: MediaSourceDB,
    @inject(MeilisearchService) private searchService: MeilisearchService,
    @inject(KEYS.ProgramDB) private programDB: IProgramDB,
    @inject(new LazyServiceIdentifier(() => KEYS.LocalMediaCanonicalizer))
    private localMediaCanonicalizer: LocalMediaCanonicalizer,
    @inject(LocalSubtitlesService)
    private localSubtitlesService: LocalSubtitlesService,
    @inject(FallbackMetadataService)
    private fallbackMetadataService: FallbackMetadataService,
  ) {
    super(
      ffprobeStreamDetails,
      imageCache,
      localMediaDB,
      mediaSourceProgressService,
      mediaSourceDB,
      canonicalizer,
    );
  }

  async scanPath(context: LocalScanContext): Promise<Result<void>> {
    const scanResult = await Result.attemptAsync(async () => {
      const showFolders = await this.getAllScannableSubdirectories(
        context.library.externalKey,
      );

      this.#pathCount += showFolders.length;
      for (const showFolder of showFolders) {
        if (this.state === 'canceled') {
          this.logger.debug(
            'Aborting directory scan for %s because it was canceled',
            showFolder,
          );
          return;
        }

        const fullPath = path.join(showFolder.parentPath, showFolder.name);

        if (
          isNonEmptyString(context.pathFilter) &&
          !fullPath.toLowerCase().startsWith(context.pathFilter.toLowerCase())
        ) {
          continue;
        }
        const result = await Result.attemptAsync(() =>
          this.scanShowFolder(showFolder, context),
        );

        if (result.isFailure()) {
          this.logger.error(
            {
              err: result.error,
              mediaSourceId: context.mediaSource.uuid,
              libraryId: context.library.uuid,
              path: fullPath,
            },
            'Failed to scan show directory',
          );
        }

        this.#pathsComplete++;
        const pctComplete =
          this.#pathsComplete / (this.#pathsComplete + this.#pathCount);
        const progressPct =
          context.percentMin + pctComplete * context.percentCompleteMultiplier;
        this.mediaSourceProgressService.scanProgress(
          context.mediaSource.uuid,
          progressPct * 100.0,
        );
        this.#pathCount--;
      }
    });

    if (scanResult.isFailure() || this.state === 'canceled') {
      return scanResult;
    }

    const markMissingResult = await Result.attemptAsync(async () => {
      if (isNonEmptyString(context.pathFilter)) {
        return;
      }
      // Look for missing episodes.
      const existingEpisodes =
        await this.programDB.getProgramInfoForMediaSourceLibrary(
          context.library.uuid,
          ProgramType.Episode,
        );

      const missingEpisodes: ProgramCanonicalIdLookupResult[] = [];
      for (const episodeChunk of chunk(Object.values(existingEpisodes), 100)) {
        const results = episodeChunk.map(async (movie) => {
          const exists = await fileExists(movie.externalKey);
          if (!exists) {
            return movie;
          }
          return;
        });
        missingEpisodes.push(...compact(await Promise.all(results)));
      }

      await this.programDB.updateProgramsState(
        missingEpisodes.map((movie) => movie.uuid),
        'missing',
      );

      // Seasons and shows follow their episodes into and out of the trash.
      const groupings = await this.programDB.syncGroupingStatesForLibrary(
        context.library.uuid,
        ['season', 'show'],
      );

      await this.searchService.updatePrograms([
        ...missingEpisodes.map((movie) => ({
          id: movie.uuid,
          state: 'missing' as const,
        })),
        ...groupings.missingIds.map((id) => ({
          id,
          state: 'missing' as const,
        })),
        ...groupings.restoredIds.map((id) => ({ id, state: 'ok' as const })),
      ]);
    });

    return Result.all([scanResult, markMissingResult]).map(() => void 0);
  }

  private async scanShowFolder(showDirent: Dirent, context: LocalScanContext) {
    const { library } = context;

    if (!showDirent.isDirectory()) {
      this.logger.warn(
        'Unsupported path structure. %s is not a directory under %s',
        showDirent.name,
        showDirent.parentPath,
      );
      return;
    }

    const fullPath = path.join(showDirent.parentPath, showDirent.name);
    const {
      shouldScan,
      folderResult: showFolder,
      canonicalId,
      folderId,
      isNew,
    } = await this.upsertFolder(fullPath, context, library.externalKey);

    if (!shouldScan) {
      const stored = await this.findStoredShow(context, {
        externalKey: fullPath,
      });
      if (stored) {
        // Changes inside a season don't touch this folder, so still look there.
        this.logger.debug('Skipping unchanged folder %s', fullPath);
        await this.scanSeasons(context, stored, showDirent);
        return;
      }
    }

    // Locate the tvshow.nfo metadata and parse
    const showResult = await this.loadTvMetadataFromNfo(fullPath);
    if (showResult.isFailure()) {
      this.logger.error(
        {
          err: showResult.error,
          mediaSourceId: context.mediaSource.uuid,
          libraryId: context.library.uuid,
          path: fullPath,
        },
        'Failed to load TV show metadata from NFO',
      );
      return;
    }
    const showMetadata = showResult.get();

    // A renamed folder, or a second folder for the same show, is not stored
    // under this path, so match it the way the upsert does.
    if (!shouldScan) {
      const stored = await this.findStoredShow(context, {
        title: showMetadata.title,
        year:
          showMetadata.year ??
          (showMetadata.releaseDate
            ? dayjs(showMetadata.releaseDate).year()
            : null),
      });
      if (stored) {
        await this.scanSeasons(context, stored, showDirent);
        return;
      }
    }

    // Scan artwork
    const artworkResults = await Promise.all([
      this.scanShowArtwork(fullPath, 'poster'),
      this.scanShowArtwork(fullPath, 'fanart'),
      this.scanShowArtwork(fullPath, 'thumbnail'),
      this.scanShowArtwork(fullPath, 'banner'),
    ]);

    const show: Show = {
      ...showMetadata,
      canonicalId: '',
      externalId: fullPath,
      libraryId: library.uuid,
      mediaSourceId: context.mediaSource.uuid,
    };

    // Upsert the show and metadata
    show.canonicalId = this.localMediaCanonicalizer.getCanonicalId(show);
    const mintedShow = this.programGroupingMinter.mintForMediaSourceShow(
      context.mediaSource,
      context.library,
      show,
    );

    mintedShow.artwork.push(
      ...seq.collect(artworkResults, (result) => {
        if (result.isFailure()) {
          this.logger.error(
            {
              err: result.error,
              mediaSourceId: context.mediaSource.uuid,
              libraryId: context.library.uuid,
              showTitle: show.title,
              path: fullPath,
            },
            'Failed to scan show artwork',
          );
          return;
        }
        return result.get();
      }),
    );

    const upsertedShow = await this.programDB.upsertProgramGrouping(
      mintedShow,
      context.force,
    );

    show.uuid = upsertedShow.entity.uuid;

    await this.searchService.indexShow(show);

    // Check for season folders
    // An unchanged folder only gets here when its show is gone, so its
    // seasons have to be scanned again too.
    await this.scanSeasons(context, show, showDirent, !shouldScan);

    // Check for flat lists
    await this.scanFlatShowDirectory(
      context,
      show,
      showDirent,
      await fs.readdir(fullPath, { withFileTypes: true }),
      showFolder?.folder.uuid ?? folderId,
    );

    if (!isNew) {
      await this.localMediaDB.setCanonicalId(folderId, canonicalId);
    }
  }

  private async findStoredShow(
    context: LocalScanContext,
    match: LocalProgramGroupingMatch,
  ): Promise<Maybe<Show>> {
    const grouping = await this.programDB.getLocalProgramGrouping(
      context.mediaSource.uuid,
      context.library.uuid,
      'show',
      match,
    );
    if (!grouping) {
      return;
    }
    const show = ApiProgramConverters.convertProgramGrouping(
      grouping,
      undefined,
      undefined,
      context.mediaSource,
      context.library,
    );
    return show?.type === 'show' ? show : undefined;
  }

  private async scanSeasons(
    context: LocalScanContext,
    show: Show,
    showDirent: Dirent,
    rescanAll: boolean = false,
  ) {
    const fullShowDirPath = path.join(showDirent.parentPath, showDirent.name);
    const seasonDirs =
      await this.getAllScannableSubdirectories(fullShowDirPath);

    for (const seasonDir of seasonDirs) {
      const fullPath = path.join(seasonDir.parentPath, seasonDir.name);
      const seasonNumber = extractSeasonNumberFromFolder(fullPath);

      if (isNull(seasonNumber)) {
        this.logger.debug(
          `Skipping directory %s because couldn't parse season number`,
          fullPath,
        );
        continue;
      }

      const { shouldScan, canonicalId, folderId, isNew } =
        await this.upsertFolder(fullPath, context, seasonDir.parentPath, {
          recursive: true,
        });

      if (!shouldScan && !rescanAll) {
        this.logger.debug('Skipping unchanged season folder %s', fullPath);
        continue;
      }

      const seasonMetadata = this.seasonForNumber(seasonNumber);

      const season: SeasonWithShow = {
        ...seasonMetadata,
        canonicalId: '',
        externalId: fullPath,
        libraryId: context.library.uuid,
        mediaSourceId: context.mediaSource.uuid,
        show,
      };

      season.canonicalId = this.localMediaCanonicalizer.getCanonicalId(season);

      const seasonDao = this.programGroupingMinter.mintSeason(
        context.mediaSource,
        context.library,
        season,
      );
      seasonDao.programGrouping.showUuid = show.uuid;

      // Posters
      const seasonPosterResult = await this.scanSeasonArtwork(
        path.join(showDirent.parentPath, showDirent.name),
        seasonNumber,
        'poster',
        context.force,
      );

      seasonPosterResult.filter(isDefined).forEach((poster) => {
        seasonDao.artwork.push(poster);
      });

      const upsertedSeason = await this.programDB.upsertProgramGrouping(
        seasonDao,
        context.force,
      );

      season.uuid = upsertedSeason.entity.uuid;

      await this.searchService.indexSeason(season);

      const epScanResult = await Result.attemptAsync(() =>
        this.scanEpisodes(context, show, season, seasonDir, folderId),
      );

      if (epScanResult.isFailure()) {
        this.logger.warn(
          epScanResult.error,
          'Failed to scan episodes for season directory %s',
          fullPath,
        );
      }

      if (!isNew) {
        await this.localMediaDB.setCanonicalId(folderId, canonicalId);
      }
    }
  }

  private async scanFlatShowDirectory(
    context: LocalScanContext,
    show: Show,
    showDirent: Dirent,
    allFiles: Dirent[],
    folderId: string,
  ) {
    const videoFiles = allFiles.filter(
      (dirent) =>
        KnownVideoFileExtensions.has(extname(dirent.name)) &&
        !dirent.name.startsWith('._'),
    );

    for (const [seasonNumber, episodeFiles] of groupEpisodeFilesBySeason(
      videoFiles,
    )) {
      this.logger.debug(
        'Scanning pseudo-season (flat directory) %d',
        seasonNumber,
      );

      const seasonMetadata = this.seasonForNumber(
        seasonNumber,
        episodeFiles.length,
      );

      const season: SeasonWithShow = {
        ...seasonMetadata,
        canonicalId: '',
        externalId: `${show.externalId}/_S${seasonNumber}_flat`,
        libraryId: context.library.uuid,
        mediaSourceId: context.mediaSource.uuid,
        show,
      };
      season.canonicalId = this.localMediaCanonicalizer.getCanonicalId(season);

      const seasonDao = this.programGroupingMinter.mintSeason(
        context.mediaSource,
        context.library,
        season,
      );
      seasonDao.programGrouping.showUuid = show.uuid;

      // Posters
      const seasonPosterResult = await this.scanSeasonArtwork(
        path.join(showDirent.parentPath, showDirent.name),
        seasonNumber,
        'poster',
        context.force,
      );

      seasonPosterResult.filter(isDefined).forEach((poster) => {
        seasonDao.artwork.push(poster);
      });

      const upsertedSeason = await this.programDB.upsertProgramGrouping(
        seasonDao,
        context.force,
      );
      season.uuid = upsertedSeason.entity.uuid;

      await this.searchService.indexSeason(season);

      this.logger.debug(
        'Upserted season number %d (ID = %s) for show %s (insert = %s)',
        upsertedSeason.entity.index ?? -1,
        upsertedSeason.entity.uuid,
        show.title,
        upsertedSeason.wasInserted,
      );

      for (const [episodeFile, { episodes }] of episodeFiles) {
        for (const episode of episodes) {
          const episodeResult = await Result.attemptAsync(() =>
            this.handleEpisodeFile(
              context,
              show,
              season,
              episodeFile,
              folderId,
              episode,
            ),
          );
          if (episodeResult.isFailure()) {
            this.logger.error(
              episodeResult.error,
              'Error while scanning episode file: %s',
              episodeFile.name,
            );
          }
        }
      }
    }
  }

  private async scanEpisodes(
    context: LocalScanContext,
    show: Show,
    season: SeasonWithShow,
    seasonDirent: Dirent,
    folderId: string,
  ) {
    const fullSeasonPath = path.join(
      seasonDirent.parentPath,
      seasonDirent.name,
    );
    const allSubdirents = await fs.readdir(fullSeasonPath, {
      withFileTypes: true,
      recursive: true,
    });
    const allFiles = seq.collect(allSubdirents, (dirent) => {
      if (!dirent.isFile()) {
        return;
      }
      if (!KnownVideoFileExtensions.has(extname(dirent.name))) {
        return;
      }
      if (dirent.name.startsWith('._')) {
        return;
      }
      return dirent;
    });

    for (const epFile of allFiles) {
      await wait();
      const epResult = await Result.attemptAsync(() =>
        this.handleEpisodeFile(context, show, season, epFile, folderId),
      );

      if (epResult.isFailure()) {
        this.logger.error(
          {
            err: epResult.error,
            mediaSourceId: context.mediaSource.uuid,
            libraryId: context.library.uuid,
            showTitle: show.title,
            seasonNumber: season.index,
            path: path.join(epFile.parentPath, epFile.name),
          },
          'Failed to scan episode',
        );
      }
    }
  }

  private async handleEpisodeFile(
    context: LocalScanContext,
    show: Show,
    season: SeasonWithShow,
    episodeDirent: Dirent,
    folderId: string,
    episodeNumber?: number,
  ) {
    if (isUndefined(episodeNumber)) {
      const seasonAndEp = extractSeasonAndEpisodeNumber(episodeDirent.name);
      if (!seasonAndEp) {
        // Should this be a failure?
        throw new Error(
          `Could not extract episode number from filename ${episodeDirent.name}`,
        );
      }

      for (const num of seasonAndEp.episodes) {
        await this.handleEpisodeFile(
          context,
          show,
          season,
          episodeDirent,
          folderId,
          num,
        );
      }
      return;
    }

    const fullEpisodePath = path.join(
      episodeDirent.parentPath,
      episodeDirent.name,
    );

    const { mediaItem } = (
      await this.getMediaItem(fullEpisodePath)
    ).getOrThrow();

    if (isNil(mediaItem.duration)) {
      throw new Error(`Could not derive duration for item: ${fullEpisodePath}`);
    }

    const metadata = (
      await this.loadEpisodeMetadata(fullEpisodePath, episodeNumber)
    ).getOrThrow();

    // Artwork
    const artworkResult = await this.scanEpisodeArtwork(
      episodeDirent,
      'thumbnail',
      context.force,
    );

    // Subtitles
    const subtitles =
      await this.localSubtitlesService.findExternalSubtitles(fullEpisodePath);

    const episode = {
      mediaItem,
      ...metadata,
      duration: mediaItem.duration,
      mediaSourceId: context.mediaSource.uuid,
      libraryId: context.library.uuid,
      canonicalId: '',
      externalSubtitles: subtitles.filter(
        (sub) => sub.subtitleType === 'sidecar',
      ),
      season,
      externalId: fullEpisodePath,
    } satisfies EpisodeWithHierarchy & HasMediaSourceInfo;

    episode.canonicalId = this.localMediaCanonicalizer.getCanonicalId(episode);

    const episodeDao = this.programDaoMinter.mintEpisode(
      context.mediaSource,
      context.library,
      episode,
      folderId,
    );
    artworkResult.filter(isDefined).forEach((art) => {
      episodeDao.artwork ??= [];
      episodeDao.artwork?.push(art);
    });
    episodeDao.program.tvShowUuid = show.uuid;
    episodeDao.program.seasonUuid = season.uuid;

    const upsertResult = await this.programDB.upsertPrograms(episodeDao);
    this.logger.debug(
      'Upserted episode %s (ID = %s)',
      upsertResult.title,
      upsertResult.uuid,
    );

    episode.uuid = upsertResult.uuid;

    await this.searchService.indexEpisodes([episode]);

    return;
  }

  private async loadTvMetadataFromNfo(
    fullShowPath: string,
  ): Promise<Result<ShowMetadata>> {
    const nfoFile = path.join(fullShowPath, 'tvshow.nfo');
    if (!(await fileExists(nfoFile))) {
      this.logger.debug(
        'No NFO file found for show at %s, using fallback metadata',
        fullShowPath,
      );
      return Result.attemptAsync(() =>
        Promise.resolve(
          this.fallbackMetadataService.getShowFallbackMetadata(fullShowPath),
        ),
      );
    }

    const metadata = await this.tvShowNfoParser.parseFile(nfoFile);

    if (metadata.isFailure()) {
      this.logger.warn(
        metadata.error,
        'Unable to parse %s, using fallback metadata',
        nfoFile,
      );
      return Result.attemptAsync(() =>
        Promise.resolve(
          this.fallbackMetadataService.getShowFallbackMetadata(fullShowPath),
        ),
      );
    }

    const show = tvShowNfoToShowMetadata(metadata.get().tvshow);

    if (!show) {
      return Result.failure(
        WrappedError.forMessage('Could not convert show nfo.'),
      );
    }

    return Result.success(show);
  }

  private async loadEpisodeMetadata(
    fullEpisodePath: string,
    expectedEpisodeNumber: number,
  ): Promise<Result<EpisodeMetadata>> {
    const nfoPath = path.join(
      dirname(fullEpisodePath),
      basename(fullEpisodePath, extname(fullEpisodePath)) + '.nfo',
    );
    if (!(await fileExists(nfoPath))) {
      this.logger.debug(
        'No nfo file found for episode %s. Falling back to basic metadata',
        fullEpisodePath,
      );
      return Result.success(
        this.episodeFallbackMetadata(fullEpisodePath, expectedEpisodeNumber),
      );
    }

    const parseResult = await this.tvEpisodeNfoParser.parseFile(nfoPath);

    const nfoMetadata = parseResult
      .flatMapPure<TvEpisodeNfo>(({ episodedetails }) => {
        const matchingEpisode = episodedetails.find(
          (ep) => ep.episode === expectedEpisodeNumber,
        );
        if (!matchingEpisode) {
          return Result.failure(
            `Episode details from NFO did not match expected episode number: NFO = ${JSON.stringify(episodedetails)}, expected; ${expectedEpisodeNumber}`,
          );
        }
        return Result.success(matchingEpisode);
      })
      .mapPure((episode) => {
        const releaseDate = parseReleaseDate(episode.aired);
        return {
          episodeNumber: expectedEpisodeNumber,
          identifiers: seq.collect(
            episode.uniqueid,
            ({ '@_type': sourceType, '#text': value }) =>
              isValidSingleExternalIdType(sourceType)
                ? {
                    id: value,
                    type: sourceType,
                  }
                : null,
          ),
          originalTitle: episode.title,
          releaseDate: releaseDate?.valueOf() ?? null,
          releaseDateString: releaseDate?.format() ?? null,
          sortTitle: titleToSortTitle(episode.title),
          sourceType: 'local',
          summary: episode.plot ?? null,
          tags: [],
          title: episode.title,
          type: 'episode',
          uuid: v4(),
          year: releaseDate?.year() ?? null,
          actors: mapNfoActors(episode.actor),
          directors: mapNfoToNamedEntity(episode.director),
          writers: mapNfoToNamedEntity(episode.credits),
          artwork: [], // Added later
          state: 'ok',
        } satisfies EpisodeMetadata;
      });

    if (nfoMetadata.isFailure()) {
      this.logger.warn(
        nfoMetadata.error,
        'Unable to use %s, falling back to basic metadata',
        nfoPath,
      );
      return Result.success(
        this.episodeFallbackMetadata(fullEpisodePath, expectedEpisodeNumber),
      );
    }

    return nfoMetadata;
  }

  private episodeFallbackMetadata(
    fullEpisodePath: string,
    episodeNumber: number,
  ): EpisodeMetadata {
    const title = basename(fullEpisodePath, extname(fullEpisodePath));
    return {
      episodeNumber,
      identifiers: [],
      originalTitle: null,
      releaseDate: null,
      releaseDateString: null,
      sortTitle: title,
      sourceType: 'local',
      summary: null,
      title,
      tags: [],
      type: 'episode',
      uuid: v4(),
      year: null,
      artwork: [],
      state: 'ok',
    };
  }

  private async scanShowArtwork(
    showFullPath: string,
    artworkType: ArtworkType,
    force: boolean = false,
  ) {
    let artworkFileNames: string[];
    switch (artworkType) {
      case 'poster':
        artworkFileNames = ['poster', 'folder'];
        break;
      case 'fanart':
        artworkFileNames = ['fanart'];
        break;
      case 'thumbnail':
        artworkFileNames = ['thumb'];
        break;
      case 'banner':
        artworkFileNames = ['banner'];
        break;
      case 'logo':
      case 'watermark':
      case 'landscape':
        artworkFileNames = [];
        break;
    }

    if (artworkFileNames.length === 0) {
      this.logger.warn(
        'Tried to scan unsupported artwork type for show: %s',
        artworkType,
      );
      return Result.success(undefined);
    }

    const artPath = await FileSystemScanner.locateArtworkInDirectory(
      showFullPath,
      artworkFileNames,
    );

    if (!artPath) {
      this.logger.debug(
        'No artwork found for %s with types %O',
        showFullPath,
        artworkFileNames,
      );
      return Result.success(undefined);
    }

    const scanResult = await this.scanArtwork(
      artPath,
      artworkType,
      undefined,
      force,
    );

    scanResult.ifError((e) => {
      this.logger.error(
        e,
        'Failed to scan artwork of type %s for item %s',
        artworkType,
        showFullPath,
      );
    });

    return scanResult;
  }

  private async scanSeasonArtwork(
    showFolderPath: string,
    seasonNumber: number,
    artworkType: ArtworkType,
    force: boolean = false,
  ) {
    let artworkFileNames: string[];
    switch (artworkType) {
      case 'poster':
        artworkFileNames = ['poster'];
        break;
      case 'thumbnail':
      case 'logo':
      case 'fanart':
      case 'watermark':
      case 'banner':
      case 'landscape':
        artworkFileNames = [];
        break;
    }
    if (artworkFileNames.length === 0) {
      this.logger.warn(
        'Tried to scan unsupported artwork type for show: %s',
        artworkType,
      );
      return Result.success(undefined);
    }

    // Try 2, 3, and 4 digit seasons.
    const possibleNames = range(2, 5)
      .flatMap((i) => [
        `season${seasonNumber.toString().padStart(i, '0')}`,
        `${seasonNumber.toString().padStart(i, '0')}`,
      ])
      .flatMap((seasonName) =>
        artworkFileNames.map((artName) =>
          path.join(showFolderPath, `${seasonName}-${artName}`),
        ),
      );

    const foundPath =
      await FileSystemScanner.locateArtworkForPossibleNames(possibleNames);

    if (!foundPath) {
      this.logger.debug(
        'Could not find season artwork path at %s for season number %d and art type %s',
        showFolderPath,
        seasonNumber,
        artworkType,
      );
      return Result.success(undefined);
    }

    const scanResult = await this.scanArtwork(
      foundPath,
      artworkType,
      undefined,
      force,
    );

    scanResult.ifError((e) => {
      this.logger.error(
        e,
        'Failed to scan artwork of type %s for item %s',
        artworkType,
        showFolderPath,
      );
    });

    return scanResult;
  }

  private async scanEpisodeArtwork(
    episodeDirent: Dirent,
    artworkType: ArtworkType,
    force: boolean = false,
  ) {
    let artworkFileNames: string[];
    switch (artworkType) {
      case 'thumbnail':
        artworkFileNames = ['thumb'];
        break;
      case 'poster':
      case 'logo':
      case 'fanart':
      case 'watermark':
      case 'banner':
      case 'landscape':
        artworkFileNames = [];
        break;
    }
    if (artworkFileNames.length === 0) {
      this.logger.warn(
        'Tried to scan unsupported artwork type for show: %s',
        artworkType,
      );
      return Result.success(undefined);
    }

    // Try 2, 3, and 4 digit seasons.
    const pathPart = path.join(
      episodeDirent.parentPath,
      basename(episodeDirent.name, extname(episodeDirent.name)),
    );
    const possibleNames = artworkFileNames.map((artName) => {
      return `${pathPart}-${artName}`;
    });

    const foundPath =
      await FileSystemScanner.locateArtworkForPossibleNames(possibleNames);

    if (!foundPath) {
      this.logger.debug(
        'Could not find episode artwork path at %s for art type %s',
        pathPart,
        artworkType,
      );
      return Result.success(undefined);
    }

    const scanResult = await this.scanArtwork(
      foundPath,
      artworkType,
      undefined,
      force,
    );

    scanResult.ifError((e) => {
      this.logger.error(
        e,
        'Failed to scan artwork of type %s for item %s',
        artworkType,
        pathPart,
      );
    });

    return scanResult;
  }

  private seasonForNumber(
    seasonNumber: number,
    episodeFileCount?: number,
  ): SeasonMetadata {
    return {
      // canonicalId: '',
      // externalId: '', // what do here
      index: seasonNumber,
      // libraryId: '', //
      title: `Season ${seasonNumber}`,
      tags: [],
      identifiers: [],

      plot: null,
      sourceType: 'local',
      // Can we derive this from the first episode?
      releaseDate: null,
      releaseDateString: null,
      year: null,
      type: 'season',
      studios: [],
      summary: null,
      tagline: null,
      uuid: v4(),
      sortTitle: `season ${seasonNumber.toString().padStart(4)}`,
      // mediaSourceId: '',
      childCount: episodeFileCount,
      artwork: [], // Added later
    };
  }
}
