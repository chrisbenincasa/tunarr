import { inject, injectable } from 'inversify';
import { filter, flatten, forEach, values } from 'lodash-es';
import { container } from '../../container.ts';
import type { ISettingsDB } from '../../db/interfaces/ISettingsDB.ts';
import { CleanupSessionsTask } from '../../tasks/CleanupSessionsTask.ts';
import { OnDemandChannelStateTask } from '../../tasks/OnDemandChannelStateTask.ts';
import { PruneFfmpegLogsTask } from '../../tasks/PruneFfmpegLogsTask.ts';
import { RefreshMediaSourceLibraryTask } from '../../tasks/RefreshMediaSourceLibraryTask.ts';
import { ScheduledTask } from '../../tasks/ScheduledTask.ts';
import { SlotCycleBoundaryTask } from '../../tasks/SlotCycleBoundaryTask.ts';
import { SubtitleExtractorTask } from '../../tasks/SubtitleExtractorTask.ts';
import { SyncSmartCollectionSnapshotsTask } from '../../tasks/SyncSmartCollectionSnapshotsTask.ts';
import { UpdateXmlTvTask } from '../../tasks/UpdateXmlTvTask.ts';
import { autoFactoryKey, KEYS } from '../../types/inject.ts';
import { InjectLogger } from '../../util/inject.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import {
  GlobalScheduler,
  hoursCrontab,
  minutesCrontab,
  scheduleBackupJobs,
} from '../Scheduler.ts';
import { CollectionSnapshotSyncService } from '../CollectionSnapshotSyncService.ts';
import { scheduleLibraryScanJobs } from '../libraryScanSchedule.ts';
import { ChannelLineupMigratorStartupTask } from './ChannelLineupMigratorStartupTask.ts';
import { SimpleStartupTask } from './IStartupTask.ts';

@injectable()
export class ScheduleJobsStartupTask extends SimpleStartupTask {
  id = ScheduleJobsStartupTask.name;
  dependencies = [ChannelLineupMigratorStartupTask.name];

  @InjectLogger() declare private readonly logger: Logger;

  constructor(@inject(KEYS.SettingsDB) private settingsDB: ISettingsDB) {
    super();
  }

  getPromise(): Promise<void> {
    const xmlTvSettings = this.settingsDB.xmlTvSettings();

    GlobalScheduler.scheduleTask(
      UpdateXmlTvTask.ID,
      new ScheduledTask(
        UpdateXmlTvTask,
        hoursCrontab(xmlTvSettings.refreshHours),
        container.get<() => UpdateXmlTvTask>(KEYS.UpdateXmlTvTaskFactory),
        {},
      ),
    );

    GlobalScheduler.scheduleTask(
      CleanupSessionsTask.ID,
      new ScheduledTask(
        CleanupSessionsTask,
        minutesCrontab(1),
        container.get<() => CleanupSessionsTask>(CleanupSessionsTask.KEY),
        undefined,
      ),
    );

    GlobalScheduler.scheduleTask(
      OnDemandChannelStateTask.ID,
      new ScheduledTask(
        OnDemandChannelStateTask,
        minutesCrontab(1),
        container.get<() => OnDemandChannelStateTask>(
          OnDemandChannelStateTask.KEY,
        ),
        undefined,
        { runAtStartup: true },
      ),
    );

    GlobalScheduler.scheduleTask(
      SlotCycleBoundaryTask.ID,
      new ScheduledTask(
        SlotCycleBoundaryTask,
        minutesCrontab(5),
        container.get<() => SlotCycleBoundaryTask>(SlotCycleBoundaryTask.KEY),
        undefined,
        // The startup run is the catch-up pass for channels whose cycles all
        // aired while the server was down.
        { runAtStartup: true },
      ),
    );

    GlobalScheduler.scheduleTask(
      SubtitleExtractorTask.ID,
      new ScheduledTask(
        SubtitleExtractorTask,
        hoursCrontab(1),
        container.get<() => SubtitleExtractorTask>(
          autoFactoryKey(SubtitleExtractorTask),
        ),
        {},
        {
          runAtStartup: true,
        },
      ),
    );

    GlobalScheduler.scheduleTask(
      RefreshMediaSourceLibraryTask.ID,
      new ScheduledTask(
        RefreshMediaSourceLibraryTask,
        hoursCrontab(1),
        () =>
          container.get<RefreshMediaSourceLibraryTask>(
            RefreshMediaSourceLibraryTask,
          ),
        undefined,
      ),
    );

    scheduleLibraryScanJobs(
      this.settingsDB.globalMediaSourceSettings().scanSchedule,
    );

    GlobalScheduler.scheduleTask(
      PruneFfmpegLogsTask.ID,
      new ScheduledTask(
        PruneFfmpegLogsTask,
        hoursCrontab(1),
        () => container.get<PruneFfmpegLogsTask>(PruneFfmpegLogsTask),
        undefined,
        { runAtStartup: true },
      ),
    );

    scheduleBackupJobs(this.settingsDB.backup);

    const collectionSnapshotSyncService =
      container.get<CollectionSnapshotSyncService>(
        CollectionSnapshotSyncService,
      );
    const snapshotTaskFactory = container.get<
      () => SyncSmartCollectionSnapshotsTask
    >(SyncSmartCollectionSnapshotsTask.KEY);
    collectionSnapshotSyncService.startScanListener(() => {
      GlobalScheduler.runTask(snapshotTaskFactory(), {});
    });
    // Wait for Meilisearch to start and finish initial index sync before
    // backfilling unsynced smart collections, since startup tasks run before
    // StartupService starts search.
    void collectionSnapshotSyncService.scheduleStartupBackfill(() => {
      GlobalScheduler.runTask(snapshotTaskFactory(), { onlyUnsynced: true });
    });

    forEach(
      filter(
        flatten(values(GlobalScheduler.scheduledJobsById)),
        (job) => job.runAtStartup,
      ),
      (job) => {
        this.logger.debug('Running startup task %s', job.name);
        job
          .runNow(true)
          .catch((e) =>
            LoggerFactory.root.error(
              e,
              'Error running job %s at startup',
              job.name,
            ),
          );
      },
    );

    return Promise.resolve();
  }
}
