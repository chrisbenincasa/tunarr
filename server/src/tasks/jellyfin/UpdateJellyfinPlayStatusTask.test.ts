import type { MediaSourceWithRelations } from '@/db/schema/derivedTypes.js';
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

function makeApiFactory() {
  const jellyfin = {
    recordPlaybackStart: vi.fn().mockResolvedValue(undefined),
    recordPlaybackProgress: vi.fn().mockResolvedValue(undefined),
    updateUserItemPlayback: vi.fn().mockResolvedValue(undefined),
  };
  const apiFactory = {
    getJellyfinApiClientForMediaSource: vi.fn().mockResolvedValue(jellyfin),
  } as unknown as MediaSourceApiFactory;
  return { jellyfin, apiFactory };
}

describe('UpdateJellyfinPlayStatusTask', () => {
  test('reports playback start when first is true', async () => {
    const { jellyfin, apiFactory } = makeApiFactory();
    const task = new UpdateJellyfinPlayStatusTask(
      { uuid: 'jf-1' } as MediaSourceWithRelations,
      apiFactory,
    );

    const result = await task.run({
      first: true,
      itemId: 'item-123',
      itemStartPositionMs: 0,
      itemDuration: 1_800_000,
      channelNumber: 103,
      playState: 'playing',
      sessionId: 'session-1',
      elapsedMs: 1_000,
    });

    expect(result.isSuccess()).toBe(true);
    expect(jellyfin.recordPlaybackStart).toHaveBeenCalledWith(
      'item-123',
      'tunarr-channel-103',
    );
    expect(jellyfin.recordPlaybackProgress).not.toHaveBeenCalled();
    expect(jellyfin.updateUserItemPlayback).toHaveBeenCalledWith(
      'item-123',
      1_000,
    );
  });

  test('reports playback progress when playState is playing', async () => {
    const { jellyfin, apiFactory } = makeApiFactory();
    const task = new UpdateJellyfinPlayStatusTask(
      { uuid: 'jf-1' } as MediaSourceWithRelations,
      apiFactory,
    );

    const result = await task.run({
      first: false,
      itemId: 'item-123',
      itemStartPositionMs: 30_000,
      itemDuration: 1_800_000,
      channelNumber: 103,
      playState: 'playing',
      sessionId: 'session-1',
      elapsedMs: 30_000,
    });

    expect(result.isSuccess()).toBe(true);
    expect(jellyfin.recordPlaybackStart).not.toHaveBeenCalled();
    expect(jellyfin.recordPlaybackProgress).toHaveBeenCalledWith(
      'item-123',
      30_000,
      'tunarr-channel-103',
    );
    expect(jellyfin.updateUserItemPlayback).toHaveBeenCalledWith(
      'item-123',
      30_000,
    );
  });

  test('reports playback stopped with isStopped=true when playState is stopped', async () => {
    const { jellyfin, apiFactory } = makeApiFactory();
    const task = new UpdateJellyfinPlayStatusTask(
      { uuid: 'jf-1' } as MediaSourceWithRelations,
      apiFactory,
    );

    const result = await task.run({
      first: false,
      itemId: 'item-123',
      itemStartPositionMs: 60_000,
      itemDuration: 1_800_000,
      channelNumber: 103,
      playState: 'stopped',
      sessionId: 'session-1',
      elapsedMs: 60_000,
    });

    expect(result.isSuccess()).toBe(true);
    expect(jellyfin.recordPlaybackStart).not.toHaveBeenCalled();
    expect(jellyfin.recordPlaybackProgress).toHaveBeenCalledWith(
      'item-123',
      60_000,
      'tunarr-channel-103',
      true,
    );
    expect(jellyfin.updateUserItemPlayback).toHaveBeenCalledWith(
      'item-123',
      60_000,
    );
  });
});
