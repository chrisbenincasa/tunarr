import dayjs from 'dayjs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { MediaSourceDB } from '../db/mediaSourceDB.ts';
import type { MediaSourceId } from '../db/schema/base.ts';
import type { GenericExternalCollectionScanner } from '../services/scanner/ExternalCollectionScanner.ts';
import { ScheduledTask } from './ScheduledTask.ts';
import { SyncCollectionsTask } from './SyncCollectionsTask.ts';

describe('SyncCollectionsTask', () => {
  const scheduled: ScheduledTask<SyncCollectionsTask['schema'], void>[] = [];

  afterEach(() => {
    while (scheduled.length > 0) {
      scheduled.pop()?.removeFromSchedule();
    }
  });

  test('does not start a second run on a scheduled firing or manual run while a run is in progress', async () => {
    let releaseScan: () => void = () => {};
    const scanGate = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });
    let notifyStarted: () => void = () => {};
    const scanStarted = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });

    const scanMock = vi.fn(async () => {
      notifyStarted();
      await scanGate;
    });

    const mediaSourceDB = {
      getAll: vi.fn().mockResolvedValue([
        {
          uuid: 'ms-1' as MediaSourceId,
          name: 'Jellyfin',
          type: 'jellyfin',
        },
      ]),
    } as unknown as MediaSourceDB;

    const scannerFactory = () =>
      ({ scan: scanMock }) as unknown as GenericExternalCollectionScanner;

    const makeTask = () =>
      new SyncCollectionsTask(mediaSourceDB, scannerFactory);

    const scheduledTask = new ScheduledTask(
      SyncCollectionsTask,
      dayjs().add(10, 'year').toDate(),
      makeTask,
      undefined,
      { skipIfRunning: true },
    );
    scheduled.push(scheduledTask);

    // Start first run via scheduled firing
    const firstRun = (
      scheduledTask as unknown as { run(): Promise<unknown> }
    ).run();
    await scanStarted;
    expect(scanMock).toHaveBeenCalledTimes(1);

    // Second scheduled firing while in progress -> skipped
    await (scheduledTask as unknown as { run(): Promise<unknown> }).run();

    // Manual run via ScheduledTask.runNow -> skipped
    await scheduledTask.runNow(false);

    // Manual run via direct task.run() (the POST /tasks/:id/run path) -> skipped
    await makeTask().run(undefined);

    expect(scanMock).toHaveBeenCalledTimes(1);

    // Finish first run; a subsequent run should now execute normally
    releaseScan();
    await firstRun;

    scanMock.mockImplementation(() => Promise.resolve());
    await makeTask().run(undefined);
    expect(scanMock).toHaveBeenCalledTimes(2);
  });
});
