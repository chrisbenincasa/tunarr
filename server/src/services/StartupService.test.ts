import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { IWorkerPool } from '../interfaces/IWorkerPool.ts';
import type { SyncSmartCollectionSnapshotsTask } from '../tasks/SyncSmartCollectionSnapshotsTask.ts';
import type { MeilisearchService } from './MeilisearchService.ts';
import type { IStartupTask } from './startup/IStartupTask.ts';
import { StartupService } from './StartupService.ts';

const { runTask } = vi.hoisted(() => ({ runTask: vi.fn() }));

vi.mock('./Scheduler.ts', () => ({ GlobalScheduler: { runTask } }));

describe('StartupService', () => {
  beforeEach(() => {
    runTask.mockReset();
  });

  test('queues the smart collection backfill only after search has started and synced', async () => {
    const events: string[] = [];
    const snapshotTask = {} as unknown as SyncSmartCollectionSnapshotsTask;
    const startupTask: IStartupTask = {
      id: 'startup-task',
      dependencies: [],
      start: () => {},
      wait: () => {
        events.push('startup task');
        return Promise.resolve();
      },
    };
    const searchService = {
      start: () => {
        events.push('search start');
        return Promise.resolve();
      },
      sync: () => {
        events.push('search sync');
        return Promise.resolve();
      },
    } as unknown as MeilisearchService;
    runTask.mockImplementation(() => events.push('backfill'));

    const service = new StartupService(
      { start: vi.fn() } as unknown as IWorkerPool,
      [startupTask],
      searchService,
      () => snapshotTask,
    );
    await service.runStartupServices();

    expect(events).toEqual([
      'startup task',
      'search start',
      'search sync',
      'backfill',
    ]);
    expect(runTask).toHaveBeenCalledExactlyOnceWith(snapshotTask, {
      onlyUnsynced: true,
    });
  });
});
