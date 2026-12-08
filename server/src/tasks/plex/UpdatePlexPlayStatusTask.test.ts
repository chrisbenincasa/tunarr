import type { MediaSourceWithRelations } from '@/db/schema/derivedTypes.js';
import type { MediaSourceApiFactory } from '@/external/MediaSourceApiFactory.js';
import { PlexApiClient } from '@/external/plex/PlexApiClient.js';
import { PlexClientIdentifier } from '@tunarr/shared/constants';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { describe, expect, test, vi } from 'vitest';
import { UpdatePlexPlayStatusTask } from './UpdatePlexPlayStatusTask.ts';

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

vi.mock('@/util/version.js', () => ({
  getTunarrVersion: () => '1.0.0-test',
}));

vi.mock('@/services/Scheduler.js', () => ({
  GlobalScheduler: { scheduleOneOffTask: vi.fn() },
}));

const installId = '6f1d3c2a-9b8e-4f7d-a1c2-3e4f5a6b7c8d';

function createPlexClientWithCapture() {
  const captured: InternalAxiosRequestConfig[] = [];
  const client = new PlexApiClient({} as never, {
    mediaSource: {
      uuid: 'ms-1',
      name: 'Test Plex' as never,
      type: 'plex',
      uri: 'http://localhost:32400',
      accessToken: 'test-token',
      sendPlayStatusUpdates: true,
      libraries: [],
    },
  });

  const axiosInstance = (client as unknown as { axiosInstance: AxiosInstance })
    .axiosInstance;
  axiosInstance.defaults.adapter = (config) => {
    captured.push(config);
    return Promise.resolve({
      data: '',
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
  };

  return { client, captured };
}

describe('UpdatePlexPlayStatusTask', () => {
  test('overrides PlexApiClient default client identifier header with the install ID', async () => {
    const { client, captured } = createPlexClientWithCapture();
    const apiFactory = {
      getPlexApiClientForMediaSource: vi.fn().mockResolvedValue(client),
    } as unknown as MediaSourceApiFactory;

    const task = new UpdatePlexPlayStatusTask(
      apiFactory,
      { uuid: 'ms-1' } as MediaSourceWithRelations,
      installId,
    );

    const result = await task.run({
      ratingKey: '32695',
      startTime: 60_000,
      duration: 7_000_000,
      playState: 'playing',
      sessionId: 'session-1',
    });

    expect(result.isSuccess()).toBe(true);
    expect(result.get()).toBe(true);
    expect(captured).toHaveLength(1);

    const req = captured[0];
    expect(req).toBeDefined();
    if (!req) {
      return;
    }
    expect(req.method).toBe('post');
    expect(req.url).toBe('/:/timeline');

    // Header must carry the install ID, overriding PlexApiClient's hardcoded default.
    expect(req.headers.get('X-Plex-Client-Identifier')).toBe(installId);
    expect(req.headers.get('X-Plex-Client-Identifier')).not.toBe(
      PlexClientIdentifier,
    );
    expect(req.headers.get('X-Plex-Session-Identifier')).toBe('session-1');
    expect(req.headers.get('X-Plex-Device-Name')).toBe('Tunarr');

    // Query params must agree with the headers.
    expect(req.params).toMatchObject({
      ratingKey: '32695',
      key: '/library/metadata/32695',
      state: 'playing',
      time: 60_000,
      duration: 7_000_000,
      'X-Plex-Client-Identifier': installId,
      'X-Plex-Session-Identifier': 'session-1',
    });
  });
});
