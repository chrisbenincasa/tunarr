import type { MediaSourceWithRelations } from '@/db/schema/derivedTypes.js';
import type { JellyfinApiClient } from '@/external/jellyfin/JellyfinApiClient.js';
import type { MediaSourceApiFactory } from '@/external/MediaSourceApiFactory.js';
import { describe, expect, test, vi } from 'vitest';
import { UpdateJellyfinPlayStatusTask } from './UpdateJellyfinPlayStatusTask.ts';

const { fakeLogger } = vi.hoisted(() => {
  const fakeLogger = {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    http_out: vi.fn(),
    child: () => fakeLogger,
  };
  return { fakeLogger };
});

vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: { child: () => fakeLogger, root: fakeLogger },
}));

vi.mock('@/services/Scheduler.js', () => ({
  GlobalScheduler: { scheduleOneOffTask: vi.fn() },
}));

async function runTask(first: boolean, playState: 'playing' | 'stopped') {
  const client = {
    recordPlaybackStart: vi.fn().mockResolvedValue(undefined),
    recordPlaybackProgress: vi.fn().mockResolvedValue(undefined),
    updateUserItemPlayback: vi.fn().mockResolvedValue(undefined),
  };
  const apiFactory = {
    getJellyfinApiClientForMediaSource: vi
      .fn()
      .mockResolvedValue(client as unknown as JellyfinApiClient),
  } as unknown as MediaSourceApiFactory;

  const task = new UpdateJellyfinPlayStatusTask(
    { uuid: 'ms-1' } as MediaSourceWithRelations,
    apiFactory,
  );
  const result = await task.run({
    first,
    playState,
    itemId: 'item-1',
    itemStartPositionMs: 0,
    itemDuration: 1_800_000,
    channelNumber: 3,
    sessionId: 'session-1',
    elapsedMs: 60_000,
  });
  expect(result.get()).toBe(true);
  return client;
}

describe('UpdateJellyfinPlayStatusTask', () => {
  test('reports playback start on the first run', async () => {
    const client = await runTask(true, 'playing');

    expect(client.recordPlaybackStart).toHaveBeenCalledWith(
      'item-1',
      'tunarr-channel-3',
    );
    expect(client.recordPlaybackProgress).not.toHaveBeenCalled();
  });

  test('reports progress while playing', async () => {
    const client = await runTask(false, 'playing');

    expect(client.recordPlaybackProgress).toHaveBeenCalledWith(
      'item-1',
      60_000,
      'tunarr-channel-3',
    );
  });

  test('reports stopped when playback stops', async () => {
    const client = await runTask(false, 'stopped');

    expect(client.recordPlaybackProgress).toHaveBeenCalledWith(
      'item-1',
      60_000,
      'tunarr-channel-3',
      true,
    );
  });
});
