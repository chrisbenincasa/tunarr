import type { MediaSourceId } from '@tunarr/shared';
import { E_ALREADY_LOCKED, tryAcquire } from 'async-mutex';
import { inject, injectable } from 'inversify';
import PQueue from 'p-queue';
import { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type { MediaSourceType } from '../../db/schema/base.ts';
import { ReconcileProgramDurationsTask } from '../../tasks/ReconcileProgramDurationsTask.ts';
import { autoFactoryKey, KEYS } from '../../types/inject.ts';
import { Result } from '../../types/result.ts';
import type { Maybe } from '../../types/util.ts';
import { trackWork } from '../../util/activeWork.ts';
import { InjectLogger } from '../../util/inject.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import { EntityMutex } from '../EntityMutex.ts';
import { GlobalScheduler } from '../Scheduler.ts';
import type { GenericExternalCollectionScanner } from './ExternalCollectionScanner.ts';
import type { GenericLocalMediaSourceScannerFactory } from './FileSystemScanner.ts';
import { MediaSourceProgressService } from './MediaSourceProgressService.ts';
import type { GenericMediaSourceScannerFactory } from './MediaSourceScanner.ts';

@injectable()
export class MediaSourceScanCoordinator {
  private static queue: PQueue = new PQueue({ concurrency: 1 });
  private static signalById: Map<string, AbortController> = new Map();

  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(MediaSourceDB) private mediaSourceDB: MediaSourceDB,
    @inject(EntityMutex) private entityMutex: EntityMutex,
    @inject(KEYS.MediaSourceLibraryScanner)
    private scannerFactory: GenericMediaSourceScannerFactory,
    @inject(KEYS.LocalMediaSourceScanner)
    private localScannerFactory: GenericLocalMediaSourceScannerFactory,
    @inject(MediaSourceProgressService)
    private progressService: MediaSourceProgressService,
    @inject(KEYS.ExternalCollectionScannerFactory)
    private collectionScannerFactory: (
      sourceType: MediaSourceType,
    ) => Maybe<GenericExternalCollectionScanner>,
    @inject(autoFactoryKey(ReconcileProgramDurationsTask))
    private reconcileDurationsTaskFactory: () => ReconcileProgramDurationsTask,
  ) {}

  async addLocal({
    mediaSourceId,
    forceScan,
    pathFilter,
  }: LocalScanRequest): Promise<boolean> {
    const mediaSource = await this.mediaSourceDB.getById(mediaSourceId);
    if (!mediaSource) {
      this.logger.error({ mediaSourceId }, 'No media source found');
      return false;
    }

    const mediaSourceCtx = {
      mediaSourceId: mediaSource.uuid,
      mediaSourceName: mediaSource.name,
    };

    const mediaSourceType = mediaSource.type;
    if (mediaSourceType !== 'local') {
      this.logger.error(
        { ...mediaSourceCtx, mediaSourceType },
        'Scanning remote libraries is not supported by this scanner',
      );
      return false;
    }

    try {
      const lock = tryAcquire(
        await this.entityMutex.getLockForMediaSource(mediaSource),
      );
      const releaser = await lock.acquire();
      const scanner = Result.attempt(() =>
        this.localScannerFactory(mediaSource.mediaType!),
      ).orNull();

      if (!scanner) {
        this.logger.error(
          {
            ...mediaSourceCtx,
            mediaSourceType,
            mediaType: mediaSource.mediaType,
          },
          'Could not create scanner for media source',
        );
        return false;
      }

      this.progressService.scanQueued(mediaSource.uuid);
      const controller = new AbortController();
      MediaSourceScanCoordinator.signalById.set(mediaSource.uuid, controller);
      MediaSourceScanCoordinator.queue
        .add(() =>
          trackWork(`Media source scan: ${mediaSource.name}`, async () => {
            try {
              controller.signal.addEventListener('abort', () => {
                scanner.cancel();
              });
              await scanner.scan({ mediaSource, force: forceScan, pathFilter });
            } finally {
              releaser();
            }
          }),
        )
        .catch((e) =>
          this.logger.error(
            { err: e, ...mediaSourceCtx },
            'Error scanning media source',
          ),
        )
        .finally(() => {
          MediaSourceScanCoordinator.signalById.delete(mediaSource.uuid);
          this.reconcileProgramDurations();
        });

      return true;
    } catch (e) {
      if (e === E_ALREADY_LOCKED) {
        this.logger.error(
          mediaSourceCtx,
          'Could not acquire lock for media source',
        );
      } else {
        this.logger.error(
          { err: e, ...mediaSourceCtx },
          'Error while scheduling scan for media source',
        );
      }
      return false;
    }
  }

  async add({
    libraryId,
    forceScan,
    pathFilter,
  }: ScanRequest): Promise<boolean> {
    const library = await this.mediaSourceDB.getLibrary(libraryId);

    if (!library) {
      this.logger.error({ libraryId }, 'No library found');
      return false;
    }

    // Scanning a library the server no longer reports would mark all of its
    // programs missing.
    if (library.unavailableSince !== null) {
      this.logger.warn(
        "Skipping scan of library '%s' (ID = %s): unavailable since %s",
        library.name,
        library.uuid,
        library.unavailableSince.toISOString(),
      );
      return false;
    }

    const libraryCtx = {
      libraryId: library.uuid,
      libraryName: library.name,
      mediaSourceId: library.mediaSource.uuid,
    };

    const mediaSourceType = library.mediaSource.type;
    if (mediaSourceType === 'local') {
      this.logger.error(
        libraryCtx,
        'Scanning local libraries is not supported by scanner',
      );
      return false;
    }

    try {
      const lock = tryAcquire(
        await this.entityMutex.getLockForLibrary(library),
      );
      const releaser = await lock.acquire();
      const scanner = Result.attempt(() =>
        this.scannerFactory(mediaSourceType, library.mediaType),
      ).orNull();

      if (!scanner) {
        this.logger.error(
          { ...libraryCtx, mediaSourceType, mediaType: library.mediaType },
          'Could not create scanner for library',
        );
        return false;
      }

      const collectionScanner = this.collectionScannerFactory(
        library.mediaSource.type,
      );

      this.progressService.scanQueued(library.uuid);
      const controller = new AbortController();
      MediaSourceScanCoordinator.signalById.set(library.uuid, controller);
      MediaSourceScanCoordinator.queue
        .add(() =>
          trackWork(`Library scan: ${library.name}`, async () => {
            try {
              controller.signal.addEventListener('abort', () => {
                scanner.cancel(library.uuid);
              });
              await scanner.scan({ library, force: forceScan, pathFilter });
              if (collectionScanner) {
                try {
                  await collectionScanner.scanLibrary({
                    libraryId: library.uuid,
                    force: forceScan,
                  });
                } catch (e) {
                  this.logger.error(
                    { err: e, ...libraryCtx },
                    'Error syncing collections for library',
                  );
                }
              }
            } finally {
              releaser();
            }
          }),
        )
        .catch((e) =>
          this.logger.error(
            { err: e, ...libraryCtx },
            'Error scanning library',
          ),
        )
        .finally(() => {
          MediaSourceScanCoordinator.signalById.delete(library.uuid);
          this.reconcileProgramDurations();
        });

      return true;
    } catch (e) {
      if (e === E_ALREADY_LOCKED) {
        this.logger.error(libraryCtx, 'Could not acquire lock for library');
      } else {
        this.logger.error(
          { err: e, ...libraryCtx },
          'Error while scheduling scan for library',
        );
      }
      return false;
    }
  }

  // A scan can change program durations. Channel lineups keep their own copy,
  // which streaming schedules from, so it is brought back in line here.
  private reconcileProgramDurations() {
    GlobalScheduler.runTask(this.reconcileDurationsTaskFactory(), undefined);
  }

  cancelAll() {
    for (const controller of MediaSourceScanCoordinator.signalById.values()) {
      controller.abort();
    }
  }

  awaitAllFinished() {
    return MediaSourceScanCoordinator.queue.onEmpty();
  }
}

type ScanRequest = {
  libraryId: string;
  forceScan: boolean;
  pathFilter?: string;
};

type LocalScanRequest = {
  mediaSourceId: MediaSourceId;
  forceScan: boolean;
  pathFilter?: string;
};
