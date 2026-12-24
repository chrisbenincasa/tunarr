import type { Tag } from '@tunarr/types';
import { inject, injectable } from 'inversify';
import { z } from 'zod/v4';
import { CollectionSnapshotSyncService } from '../services/CollectionSnapshotSyncService.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import type { TaskMetadata } from './Task.ts';
import { Task2 } from './Task.ts';
import { taskDef } from './TaskRegistry.ts';

export const SyncSmartCollectionSnapshotsRequestSchema = z
  .object({
    onlyUnsynced: z.boolean().optional(),
  })
  .optional();

export type SyncSmartCollectionSnapshotsRequest = z.infer<
  typeof SyncSmartCollectionSnapshotsRequestSchema
>;

@injectable()
@taskDef({
  schema: SyncSmartCollectionSnapshotsRequestSchema,
  description: 'Syncs materialized snapshots for smart collections',
})
export class SyncSmartCollectionSnapshotsTask extends Task2<
  typeof SyncSmartCollectionSnapshotsRequestSchema,
  void
> {
  static KEY = Symbol.for(SyncSmartCollectionSnapshotsTask.name);
  static ID = SyncSmartCollectionSnapshotsTask.name;
  public ID = SyncSmartCollectionSnapshotsTask.ID as Tag<
    typeof SyncSmartCollectionSnapshotsTask.name,
    TaskMetadata
  >;
  public schema = SyncSmartCollectionSnapshotsRequestSchema;

  @InjectLogger() declare protected readonly logger: Logger;

  constructor(
    @inject(CollectionSnapshotSyncService)
    private syncService: CollectionSnapshotSyncService,
  ) {
    super();
  }

  protected async runInternal(
    request?: SyncSmartCollectionSnapshotsRequest,
  ): Promise<void> {
    await this.syncService.syncAllSmartCollections({
      onlyUnsynced: request?.onlyUnsynced,
    });
  }
}
