import type { MediaSourceDB } from '@/db/mediaSourceDB.ts';
import type { MediaSourceWithRelations } from '@/db/schema/derivedTypes.ts';
import type {
  UpdatePlexPlayStatusScheduledTask,
  UpdatePlexPlayStatusScheduledTaskFactory,
} from '@/tasks/plex/UpdatePlexPlayStatusTask.ts';
import { describe, expect, test, vi } from 'vitest';
import { PlexPlayStatusUpdaterPlugin } from './PlexPlayStatusUpdaterPlugin.ts';
import type { PluginContext } from './ProgramStreamPlugin.ts';

vi.mock('@/services/Scheduler.js', () => ({
  GlobalScheduler: { scheduleOneOffTask: vi.fn() },
}));

function makeContext(ratingKey: string, startOffset = 15_000): PluginContext {
  return {
    playerContext: {
      lineupItem: {
        type: 'program',
        duration: 1_800_000,
        streamDuration: 1_800_000,
        startOffset,
        program: {
          sourceType: 'plex',
          mediaSourceId: 'plex-server-1',
          externalKey: ratingKey,
        },
      },
    },
  } as unknown as PluginContext;
}

function makeMediaSourceDB(sendPlayStatusUpdates = true): MediaSourceDB {
  const server = {
    uuid: 'plex-server-1',
    sendPlayStatusUpdates,
  } as MediaSourceWithRelations;
  return {
    getById: vi.fn().mockResolvedValue(server),
  } as unknown as MediaSourceDB;
}

describe('PlexPlayStatusUpdaterPlugin', () => {
  test('starts a scheduled task with a distinct session ID per playback', async () => {
    const task1 = {
      stop: vi.fn(),
    } as unknown as UpdatePlexPlayStatusScheduledTask;
    const task2 = {
      stop: vi.fn(),
    } as unknown as UpdatePlexPlayStatusScheduledTask;
    const factory = vi
      .fn<UpdatePlexPlayStatusScheduledTaskFactory>()
      .mockReturnValueOnce(task1)
      .mockReturnValueOnce(task2);
    const db = makeMediaSourceDB();

    const pluginA = new PlexPlayStatusUpdaterPlugin(factory, db);
    const pluginB = new PlexPlayStatusUpdaterPlugin(factory, db);

    await pluginA.run(makeContext('100', 5_000));
    await pluginB.run(makeContext('200', 10_000));

    expect(factory).toHaveBeenCalledTimes(2);
    const firstCall = factory.mock.calls[0];
    const secondCall = factory.mock.calls[1];
    expect(firstCall).toBeDefined();
    expect(secondCall).toBeDefined();
    if (!firstCall || !secondCall) {
      return;
    }
    const [, reqA, sessionA] = firstCall;
    const [, reqB, sessionB] = secondCall;

    expect(reqA).toEqual({
      ratingKey: '100',
      duration: 1_800_000,
      startTime: 5_000,
    });
    expect(reqB).toEqual({
      ratingKey: '200',
      duration: 1_800_000,
      startTime: 10_000,
    });
    expect(sessionA).toBeTruthy();
    expect(sessionB).toBeTruthy();
    expect(sessionA).not.toBe(sessionB);
  });

  test('stops the previous task when run() is called again', async () => {
    const stopFirst = vi.fn();
    const stopSecond = vi.fn();
    const factory = vi
      .fn<UpdatePlexPlayStatusScheduledTaskFactory>()
      .mockReturnValueOnce({
        stop: stopFirst,
      } as unknown as UpdatePlexPlayStatusScheduledTask)
      .mockReturnValueOnce({
        stop: stopSecond,
      } as unknown as UpdatePlexPlayStatusScheduledTask);
    const plugin = new PlexPlayStatusUpdaterPlugin(
      factory,
      makeMediaSourceDB(),
    );

    await plugin.run(makeContext('100'));
    expect(stopFirst).not.toHaveBeenCalled();

    await plugin.run(makeContext('200'));
    expect(stopFirst).toHaveBeenCalledTimes(1);
    expect(stopSecond).not.toHaveBeenCalled();
  });

  test('shutdown() stops the active task once', async () => {
    const stop = vi.fn();
    const factory = vi
      .fn<UpdatePlexPlayStatusScheduledTaskFactory>()
      .mockReturnValue({
        stop,
      } as unknown as UpdatePlexPlayStatusScheduledTask);
    const plugin = new PlexPlayStatusUpdaterPlugin(
      factory,
      makeMediaSourceDB(),
    );

    await plugin.run(makeContext('100'));
    await plugin.shutdown();
    await plugin.shutdown();

    expect(stop).toHaveBeenCalledTimes(1);
  });
});
