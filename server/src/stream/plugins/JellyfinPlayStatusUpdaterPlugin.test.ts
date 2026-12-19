import type { MediaSourceDB } from '@/db/mediaSourceDB.ts';
import type { MediaSourceWithRelations } from '@/db/schema/derivedTypes.ts';
import type {
  UpdateJellyfinPlayStatusScheduledTask,
  UpdateJellyfinPlayStatusScheduledTaskFactory,
} from '@/tasks/jellyfin/UpdateJellyfinPlayStatusTask.ts';
import { describe, expect, test, vi } from 'vitest';
import { JellyfinPlayStatusUpdaterPlugin } from './JellyfinPlayStatusUpdaterPlugin.ts';
import type { PluginContext } from './ProgramStreamPlugin.ts';

vi.mock('@/services/Scheduler.js', () => ({
  GlobalScheduler: { scheduleOneOffTask: vi.fn() },
}));

function makeContext(
  sourceType: 'plex' | 'jellyfin' | 'emby',
  itemId = 'item-1',
  startOffset = 15_000,
): PluginContext {
  return {
    playerContext: {
      sourceChannel: {
        number: 103,
      },
      lineupItem: {
        type: 'program',
        duration: 1_800_000,
        streamDuration: 1_800_000,
        startOffset,
        program: {
          sourceType,
          mediaSourceId: `${sourceType}-server-1`,
          externalKey: itemId,
        },
      },
    },
  } as unknown as PluginContext;
}

function makeMediaSourceDB(sendPlayStatusUpdates = true): MediaSourceDB {
  const server = {
    uuid: 'jellyfin-server-1',
    sendPlayStatusUpdates,
  } as MediaSourceWithRelations;
  return {
    getById: vi.fn().mockResolvedValue(server),
  } as unknown as MediaSourceDB;
}

describe('JellyfinPlayStatusUpdaterPlugin', () => {
  test('ignores non-jellyfin programs without querying DB or scheduling a task', async () => {
    const factory = vi.fn<UpdateJellyfinPlayStatusScheduledTaskFactory>();
    const db = makeMediaSourceDB();
    const plugin = new JellyfinPlayStatusUpdaterPlugin(factory, db);

    const plexResult = await plugin.run(makeContext('plex', '23934'));
    const embyResult = await plugin.run(makeContext('emby', '99999'));

    expect(plexResult.isSuccess()).toBe(true);
    expect(embyResult.isSuccess()).toBe(true);
    expect(db.getById).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  test('schedules an update task for jellyfin programs when sendPlayStatusUpdates is enabled', async () => {
    const task = {
      stop: vi.fn(),
    } as unknown as UpdateJellyfinPlayStatusScheduledTask;
    const factory = vi
      .fn<UpdateJellyfinPlayStatusScheduledTaskFactory>()
      .mockReturnValue(task);
    const db = makeMediaSourceDB(true);
    const plugin = new JellyfinPlayStatusUpdaterPlugin(factory, db);

    const result = await plugin.run(makeContext('jellyfin', 'jf-100', 5_000));

    expect(result.isSuccess()).toBe(true);
    expect(db.getById).toHaveBeenCalledWith('jellyfin-server-1');
    expect(factory).toHaveBeenCalledTimes(1);

    const call = factory.mock.calls[0];
    expect(call).toBeDefined();
    if (!call) {
      return;
    }
    const [, req, sessionId] = call;
    expect(req).toEqual({
      channelNumber: 103,
      first: true,
      itemDuration: 1_800_000,
      itemId: 'jf-100',
      itemStartPositionMs: 5_000,
    });
    expect(sessionId).toBeTruthy();
  });

  test('does not schedule a task when sendPlayStatusUpdates is disabled', async () => {
    const factory = vi.fn<UpdateJellyfinPlayStatusScheduledTaskFactory>();
    const db = makeMediaSourceDB(false);
    const plugin = new JellyfinPlayStatusUpdaterPlugin(factory, db);

    const result = await plugin.run(makeContext('jellyfin', 'jf-100'));

    expect(result.isSuccess()).toBe(true);
    expect(db.getById).toHaveBeenCalledWith('jellyfin-server-1');
    expect(factory).not.toHaveBeenCalled();
  });
});
