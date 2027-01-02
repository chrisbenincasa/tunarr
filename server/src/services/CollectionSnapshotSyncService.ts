import { inject, injectable } from 'inversify';
import type { ICollectionDB } from '../db/interfaces/ICollectionDB.ts';
import { KEYS } from '../types/inject.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import { MeilisearchService } from './MeilisearchService.ts';
import { MediaSourceProgressService } from './scanner/MediaSourceProgressService.ts';
import { SmartCollectionMaterializer } from './SmartCollectionMaterializer.ts';

export const DefaultScanSyncDebounceMs = 30_000;

@injectable()
export class CollectionSnapshotSyncService {
  @InjectLogger() declare private readonly logger: Logger;

  private scanEndHandler: ((libraryId: string) => void) | undefined;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    @inject(KEYS.CollectionDB) private collectionDB: ICollectionDB,
    @inject(SmartCollectionMaterializer)
    private materializer: SmartCollectionMaterializer,
    @inject(MeilisearchService) private searchService: MeilisearchService,
    @inject(MediaSourceProgressService)
    private mediaSourceProgressService: MediaSourceProgressService,
  ) {}

  async syncCollection(
    collectionId: string,
    skipWaitForIndex: boolean = false,
  ): Promise<boolean> {
    const collection = await this.collectionDB.getCollection(collectionId);
    if (!collection || collection.kind !== 'smart') {
      return false;
    }

    try {
      if (!skipWaitForIndex) {
        await this.searchService.waitForPendingIndexTasks();
      }

      const materialized = await this.materializer.materialize([collectionId], {
        excludeMissing: true,
        throwOnParseError: true,
      });

      const programs = materialized[collectionId] ?? [];
      const programIds = programs.map((p) => p.uuid);

      this.collectionDB.replaceCollectionContent(
        collectionId,
        programIds,
        new Date(),
      );

      this.logger.debug(
        'Synced smart collection %s (%s): %d programs',
        collection.uuid,
        collection.name,
        programIds.length,
      );

      return true;
    } catch (error) {
      this.logger.error(
        error,
        'Failed to sync smart collection %s (%s); keeping existing snapshot',
        collection.uuid,
        collection.name,
      );
      return false;
    }
  }

  async syncAllSmartCollections(options?: {
    onlyUnsynced?: boolean;
  }): Promise<void> {
    const smartCollections = await this.collectionDB.getSmartCollections(
      options?.onlyUnsynced ?? false,
    );

    if (smartCollections.length === 0) {
      return;
    }

    try {
      await this.searchService.waitForPendingIndexTasks();
    } catch (error) {
      this.logger.error(
        error,
        'Search index unavailable while syncing smart collections; keeping existing snapshots',
      );
      return;
    }

    for (const collection of smartCollections) {
      await this.syncCollection(collection.uuid, true);
    }
  }

  scheduleStartupBackfill(onReady: () => void): Promise<void> {
    return this.searchService
      .waitUntilReady()
      .then(() => {
        onReady();
      })
      .catch((error) => {
        this.logger.warn(
          error,
          'Skipping startup smart collection snapshot backfill because search service failed to start',
        );
      });
  }

  startScanListener(
    onTrigger: () => void,
    debounceMs: number = DefaultScanSyncDebounceMs,
  ): void {
    this.stopScanListener();

    this.scanEndHandler = () => {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = undefined;
        onTrigger();
      }, debounceMs);
      this.debounceTimer.unref?.();
    };

    this.mediaSourceProgressService.on('scanEnd', this.scanEndHandler);
  }

  stopScanListener(): void {
    if (this.scanEndHandler) {
      this.mediaSourceProgressService.off('scanEnd', this.scanEndHandler);
      this.scanEndHandler = undefined;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
  }
}
