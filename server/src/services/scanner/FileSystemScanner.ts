import type { MediaSourceLibrary } from '@/db/schema/MediaSourceLibrary.js';
import { InjectLogger } from '@/util/inject.js';
import { seq } from '@tunarr/shared/util';
import type { MediaItem } from '@tunarr/types';
import dayjs from 'dayjs';
import glob from 'fast-glob';
import { head, orderBy } from 'lodash-es';
import fs from 'node:fs/promises';
import path, { basename } from 'node:path';
import { v4 } from 'uuid';
import type {
  LocalMediaDB,
  UpsertFolderResult,
} from '../../db/LocalMediaDB.ts';
import type { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type {
  Artwork,
  ArtworkType,
  NewArtwork,
} from '../../db/schema/Artwork.ts';
import type { MediaSourceWithRelations } from '../../db/schema/derivedTypes.ts';
import type { MediaLibraryType } from '../../db/schema/MediaSource.ts';
import type { ProgramOrm } from '../../db/schema/Program.ts';
import type { FfprobeStreamDetails } from '../../stream/FfprobeStreamDetails.ts';
import { Result } from '../../types/result.js';
import type { Maybe } from '../../types/util.ts';
import { fileExists } from '../../util/fsUtil.ts';
import { caughtErrorToError, isDefined } from '../../util/index.ts';
import { configuredLibraries } from '../../util/mediaSources.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import type { Canonicalizer } from '../Canonicalizer.ts';
import type { ImageCache } from '../ImageCache.ts';
import type { FolderAndContents } from '../LocalFolderCanonicalizer.ts';
import { KnownImageFileExtensions } from './constants.ts';
import {
  caseInsensitiveExtensionGlob,
  imageFileLookup,
  locateImageFile,
} from './imageFileLookup.ts';
import type { MediaSourceProgressService } from './MediaSourceProgressService.ts';
import { mediaStreamsFromProbe } from './mediaStreamsFromProbe.ts';
import type { RunState } from './MediaSourceScanner.ts';

export type ScannerUpsertFolderResult = {
  isNew: boolean;
  folderId: string;
  canonicalId: string;
} & (
  | {
      shouldScan: true;
      folderResult: UpsertFolderResult;
    }
  | {
      shouldScan: false;
      folderResult: undefined;
    }
);

export type LocalScanRequest = {
  mediaSource: MediaSourceWithRelations;
  force?: boolean;
  pathFilter?: string;
};

export type GenericLocalMediaSourceScanner = FileSystemScanner;

export type GenericLocalMediaSourceScannerFactory = (
  libraryType: MediaLibraryType,
) => GenericLocalMediaSourceScanner;

export abstract class FileSystemScanner {
  protected state: RunState = 'starting';
  private mediaSourceId: Maybe<string>;

  @InjectLogger() declare protected readonly logger: Logger;

  constructor(
    protected ffprobeStreamDetails: FfprobeStreamDetails,
    protected imageCache: ImageCache,
    protected localMediaDB: LocalMediaDB,
    protected mediaSourceProgressService: MediaSourceProgressService,
    protected mediaSourceDB: MediaSourceDB,
    protected localFolderCanonicalizer: Canonicalizer<FolderAndContents>,
  ) {}

  async scan(req: LocalScanRequest) {
    this.mediaSourceId = req.mediaSource.uuid;
    if (!req.mediaSource.mediaType || req.mediaSource.type !== 'local') {
      throw new Error(
        'Invalid media source for local scanning: ' +
          JSON.stringify(req.mediaSource),
      );
    }

    const libraries = configuredLibraries(req.mediaSource.libraries);

    if (libraries.length === 0) {
      this.logger.warn(
        {
          mediaSourceId: req.mediaSource.uuid,
          mediaSourceName: req.mediaSource.name,
        },
        'Media source has no paths to scan.',
      );
      return;
    }

    this.state = 'running';

    this.logger.info(
      'Scanning local media source: %s (force=%s)',
      req.mediaSource.uuid,
      req.force ?? false,
    );

    for (let i = 0; i < libraries.length; i++) {
      const localPath = libraries[i]!;
      this.mediaSourceProgressService.scanStarted(req.mediaSource.uuid);
      try {
        await this.scanPath({
          mediaSource: req.mediaSource,
          library: localPath,
          force: req.force ?? false,
          percentMin: i / libraries.length,
          percentCompleteMultiplier:
            (i + 1) / libraries.length - i / libraries.length,
          pathFilter: req.pathFilter,
        });
      } catch (e) {
        this.logger.error(
          {
            err: e,
            mediaSourceId: req.mediaSource.uuid,
            libraryId: localPath.uuid,
            path: localPath.externalKey,
          },
          'Error scanning local path',
        );
      } finally {
        this.mediaSourceProgressService.scanEnded(req.mediaSource.uuid);
        await this.mediaSourceDB.setLibraryLastScannedTime(
          localPath.uuid,
          dayjs(),
        );
      }
    }
  }

  cancel() {
    this.logger.info(
      'Canceling scan of local media source: %s',
      this.mediaSourceId ?? '???',
    );
    this.state = 'canceled';
  }

  abstract scanPath(context: LocalScanContext): Promise<Result<void>>;

  protected async shouldScanDirectory(dir: string): Promise<boolean> {
    return (
      !basename(dir).startsWith('.') &&
      !(await fileExists(path.join(dir, '.tunarrignore')))
    );
  }

  protected async getMediaItem(
    filePath: string,
  ): Promise<
    Result<{ mediaItem: MediaItem; formatTags?: Record<string, string> }>
  > {
    try {
      const streamDetailsResult = await this.ffprobeStreamDetails.getStream({
        path: filePath,
      });

      if (streamDetailsResult.isFailure()) {
        return streamDetailsResult.recast();
      }

      const streamDetails = streamDetailsResult.get();

      const streams = mediaStreamsFromProbe(streamDetails.streamDetails);

      // const statResult = await fs.stat(filePath);

      const firstVideoStream = head(
        orderBy(
          streamDetails.streamDetails.videoDetails,
          (v, i) => (v.streamIndex ?? 0) + i,
          'asc',
        ),
      );

      const chapters = streamDetails.streamDetails.chapters;

      const mediaItem: MediaItem = {
        // createdAt: statResult.ctime,
        // updatedAt: statResult.mtime,
        chapters,
        displayAspectRatio: firstVideoStream?.displayAspectRatio,
        sampleAspectRatio: firstVideoStream?.sampleAspectRatio,
        duration: +streamDetails.streamDetails.duration,
        frameRate: firstVideoStream?.framerate,
        resolution:
          isDefined(firstVideoStream?.height) &&
          isDefined(firstVideoStream?.width)
            ? {
                widthPx: firstVideoStream.width,
                heightPx: firstVideoStream.height,
              }
            : null,
        scanKind: firstVideoStream?.scanType,
        streams,
        locations: [
          {
            type: 'local',
            path: filePath,
          },
        ],
      };

      return Result.success({
        mediaItem,
        formatTags: streamDetails.streamDetails.formatTags,
      });
    } catch (e) {
      return Result.forError(caughtErrorToError(e));
    }
  }

  protected async scanArtwork(
    artworkFilePath: string,
    artworkType: ArtworkType,
    existingArtwork: Maybe<ProgramOrm & { artwork: Artwork[] }>,
    force: boolean = false,
  ): Promise<Result<Maybe<NewArtwork>>> {
    return Result.attemptAsync(async () => {
      const stat = await fs.stat(artworkFilePath);
      const existingOfType = existingArtwork?.artwork.find(
        (a) => a.artworkType === artworkType,
      );
      const needsRefresh =
        force ||
        !existingOfType?.updatedAt ||
        dayjs
          .duration(dayjs(stat.mtime).diff(existingOfType.updatedAt))
          .asSeconds() > 1;
      if (!needsRefresh) {
        return;
      }

      this.logger.trace('Refreshing artwork');

      const cacheResult = await this.imageCache.addArtworkToCache(
        artworkFilePath,
        artworkType,
      );
      if (cacheResult.isFailure()) {
        throw cacheResult.error;
      }

      const cachePath = cacheResult.get().cacheKey;

      let workingArtwork: NewArtwork;
      // const isUpdate = !!existingOfType;
      if (existingOfType) {
        workingArtwork = existingOfType;
        workingArtwork.cachePath = cachePath;
        workingArtwork.sourcePath = artworkFilePath;
        workingArtwork.updatedAt = stat.mtime;
      } else {
        workingArtwork = {
          uuid: v4(),
          artworkType,
          cachePath: cachePath,
          sourcePath: artworkFilePath,
          updatedAt: stat.mtime,
          createdAt: dayjs().toDate(),
        } satisfies NewArtwork;
      }

      /*
      THis is very slow. Do it async.
      const [hash43, hash64] = await Promise.all([
        this.imageCache.calculateBlurHash(cachePath, artworkType, 4, 3),
        this.imageCache.calculateBlurHash(cachePath, artworkType, 6, 4),
      ]);

      hash43.either(
        (h) => {
          workingArtwork.blurHash43 = h;
        },
        (err) => {
          this.logger.error(err, 'Failed to generate blurhash');
        },
      );

      hash64.either(
        (h) => {
          workingArtwork.blurHash64 = h;
        },
        (err) => {
          this.logger.error(err, 'Failed to generate blurhash');
        },
      );
      */

      return workingArtwork;
      // if (isUpdate) {
      //   return await this.localMediaDB.updateArtwork(
      //     workingArtwork.uuid,
      //     workingArtwork,
      //   );
      // } else {
      //   return await this.localMediaDB.insertArtwork(workingArtwork);
      // }
    });
  }

  protected async getAllScannableSubdirectories(dirPath: string) {
    const allEntries = await fs.readdir(dirPath, {
      withFileTypes: true,
    });

    return seq.asyncCollect(
      orderBy(allEntries, (dirent) => dirent.name),
      async (dir) => {
        if (!dir.isDirectory()) {
          return;
        }

        if (
          await this.shouldScanDirectory(path.join(dir.parentPath, dir.name))
        ) {
          return dir;
        }
        return;
      },
    );
  }

  private async listFolderContents(
    folderPath: string,
    recursive: boolean,
  ): Promise<FolderAndContents['contents']> {
    const entries = await fs.readdir(folderPath, { withFileTypes: true });
    const contents = await Promise.all(
      entries
        .filter((entry) => !entry.name.startsWith('.'))
        .map(async (entry) => {
          const fullPath = path.join(entry.parentPath, entry.name);
          const descend = recursive && entry.isDirectory();
          if (descend && !(await this.shouldScanDirectory(fullPath))) {
            return [];
          }
          // A broken link or a vanished file must not fail the whole folder.
          const stats = await fs
            .stat(fullPath)
            .catch(() => fs.lstat(fullPath))
            .catch(() => undefined);
          if (!stats) {
            return [];
          }
          const self = { dirent: entry, stats };
          return descend
            ? [
                self,
                // Nor must a subfolder that cannot be read.
                ...(await this.listFolderContents(fullPath, recursive).catch(
                  () => [],
                )),
              ]
            : [self];
        }),
    );
    return contents.flat();
  }

  protected async upsertFolder(
    folderPath: string,
    context: LocalScanContext,
    parentFolderPath: string,
    { recursive = false }: { recursive?: boolean } = {},
  ): Promise<ScannerUpsertFolderResult> {
    const { library } = context;
    const parentFolder = await this.localMediaDB.findFolder(
      library,
      parentFolderPath,
    );

    // const fullPath = path.join(showDirent.parentPath, showDirent.name);
    const thisFolder = await this.localMediaDB.findFolder(library, folderPath);

    // Calculate the folder's canonical ID from its contents and update
    // the DB with the paths and ID
    const contents = await this.listFolderContents(folderPath, recursive);

    const canonicalId = this.localFolderCanonicalizer.getCanonicalId({
      folderName: folderPath,
      folderStats: await fs.stat(folderPath),
      contents,
    });

    let shouldScan = false;
    let isNew = false;
    let folderId: string;
    let folderResult: Maybe<UpsertFolderResult>;
    if (!thisFolder) {
      shouldScan = true;
      folderResult = await this.localMediaDB.upsertFolder(
        context.library,
        parentFolder?.uuid,
        folderPath,
        canonicalId,
      );
      isNew = folderResult.isNew;
      folderId = folderResult.folder.uuid;
    } else if (thisFolder.canonicalId !== canonicalId) {
      shouldScan = true;
      folderId = thisFolder.uuid;
    } else {
      folderId = thisFolder.uuid;
    }

    shouldScan = shouldScan || context.force;

    if (shouldScan) {
      folderResult = await this.localMediaDB.upsertFolder(
        library,
        parentFolder?.uuid,
        folderPath,
        canonicalId,
      );
      return {
        shouldScan,
        isNew,
        folderId,
        folderResult,
        canonicalId,
      };
    }

    return {
      shouldScan,
      isNew,
      folderId,
      folderResult: undefined,
      canonicalId,
    };
  }

  protected async produceArtwork(
    fullPath: string,
    artworkType: ArtworkType,
    possibleArtworkNames: string[],
    force: boolean = false,
  ) {
    if (possibleArtworkNames.length === 0) {
      this.logger.warn(
        { artworkType, path: fullPath },
        'Tried to scan unsupported artwork type',
      );
      return Result.success(undefined);
    }

    const artPath = await FileSystemScanner.locateArtworkInDirectory(
      fullPath,
      possibleArtworkNames,
    );

    if (!artPath) {
      this.logger.debug(
        'No artwork found for %s with types %O',
        fullPath,
        possibleArtworkNames,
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
        { err: e, artworkType, path: fullPath, artPath },
        'Failed to scan artwork',
      );
    });

    return scanResult;
  }

  protected static async locateArtworkInDirectory(
    baseFolder: string,
    artworkNames: string[],
  ) {
    const lookup = imageFileLookup();
    for (const ext of KnownImageFileExtensions) {
      for (const name of artworkNames) {
        if (glob.isDynamicPattern(name)) {
          const pattern = `${glob.convertPathToPattern(baseFolder)}/${name}.${caseInsensitiveExtensionGlob(ext)}`;
          const expanded = await glob.async(pattern);
          if (expanded.length > 0) {
            return expanded[0];
          }
        } else {
          const found = await lookup(path.join(baseFolder, name), ext);
          if (found) {
            return found;
          }
        }
      }
    }
    return;
  }

  protected static async locateArtworkForPossibleNames(
    possibleNames: string[],
  ) {
    return locateImageFile(possibleNames);
  }
}

export type LocalScanContext = {
  mediaSource: MediaSourceWithRelations;
  library: MediaSourceLibrary;
  force: boolean;
  percentMin: number;
  percentCompleteMultiplier: number;
  pathFilter?: string;
};
