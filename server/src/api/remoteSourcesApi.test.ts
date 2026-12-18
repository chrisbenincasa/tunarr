import { container } from '@/container.js';
import { RemoteProgramSourceDB } from '@/db/RemoteProgramSourceDB.js';
import { RemoteStreamProbeService } from '@/services/RemoteStreamProbeService.js';
import { RemoteStreamToolService } from '@/services/RemoteStreamToolService.js';
import { RemoteUrlCache } from '@/stream/remote/RemoteUrlCache.js';
import { Result } from '@/types/result.js';
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { remoteSourcesApi } from './remoteSourcesApi.ts';

function makeRow(id = 'prog-1') {
  return {
    program: {
      uuid: id,
      title: 'Test Remote',
      duration: 600_000,
      summary: 'A summary',
      icon: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    },
    source: {
      uuid: 'src-1',
      programUuid: id,
      provider: 'raw' as const,
      streamUrl: 'https://cdn.example/live.m3u8',
      durationBehavior: 'live' as const,
      qualityPreference: null,
      fallbackDurationMs: 600_000,
      lastProbeResult: null,
      lastProbeAt: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    },
  };
}

async function buildApp(mocks: {
  db?: Partial<RemoteProgramSourceDB>;
  toolService?: Partial<RemoteStreamToolService>;
  probeService?: Partial<RemoteStreamProbeService>;
  urlCache?: Partial<RemoteUrlCache>;
}) {
  const db = {
    listAll: vi.fn(() => Promise.resolve({ items: [makeRow()], total: 1 })),
    getByProgramId: vi.fn((id: string) =>
      Promise.resolve(id === 'prog-1' ? makeRow(id) : undefined),
    ),
    create: vi.fn(() => makeRow('prog-new')),
    update: vi.fn((id: string) => makeRow(id)),
    delete: vi.fn((id: string) => Promise.resolve(id === 'prog-1')),
    updateProbeResult: vi.fn(() => Promise.resolve()),
    ...mocks.db,
  };
  const toolService = {
    isAvailable: vi.fn(() => true),
    ...mocks.toolService,
  };
  const probeService = {
    probe: vi.fn(() =>
      Promise.resolve(
        Result.success({
          result: {
            videoCodec: 'h264',
            audioCodec: 'aac',
            probedAt: 1_700_000_000_000,
          },
          cacheJson: '{}',
        }),
      ),
    ),
    validateUrl: vi.fn(() => Promise.resolve({ valid: true })),
    ...mocks.probeService,
  };
  const urlCache = {
    invalidate: vi.fn(),
    ...mocks.urlCache,
  };

  vi.spyOn(container, 'get').mockImplementation(
    (serviceIdentifier: unknown) => {
      if (serviceIdentifier === RemoteProgramSourceDB) return db;
      if (serviceIdentifier === RemoteStreamToolService) return toolService;
      if (serviceIdentifier === RemoteStreamProbeService) return probeService;
      if (serviceIdentifier === RemoteUrlCache) return urlCache;
      throw new Error(`Unexpected container.get(${String(serviceIdentifier)})`);
    },
  );

  const app = Fastify()
    .setValidatorCompiler(validatorCompiler)
    .setSerializerCompiler(serializerCompiler)
    .withTypeProvider<ZodTypeProvider>();
  await app.register(remoteSourcesApi);
  await app.ready();

  return { app, db, toolService, probeService, urlCache };
}

describe('remoteSourcesApi', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('GET /remote-programs returns paginated remote programs', async () => {
    const { app, db } = await buildApp({});
    const res = await app.inject({
      method: 'GET',
      url: '/remote-programs?page=1&limit=10',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ total: 1, size: 1, offset: 0 });
    expect(db.listAll).toHaveBeenCalledWith({ page: 1, limit: 10 });
  });

  test('GET /remote-programs/:id returns 200 or 404', async () => {
    const { app } = await buildApp({});

    const found = await app.inject({
      method: 'GET',
      url: '/remote-programs/prog-1',
    });
    expect(found.statusCode).toBe(200);

    const missing = await app.inject({
      method: 'GET',
      url: '/remote-programs/missing',
    });
    expect(missing.statusCode).toBe(404);
  });

  test('POST /remote-programs rejects file:// URLs with 400', async () => {
    const { app, db } = await buildApp({});
    const res = await app.inject({
      method: 'POST',
      url: '/remote-programs',
      payload: {
        title: 'Secret',
        provider: 'raw',
        streamUrl: 'file:///etc/passwd',
        durationBehavior: 'live',
        durationMs: 600_000,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(db.create).not.toHaveBeenCalled();
  });

  test('POST /remote-programs rejects raw URLs containing ETV template tokens with 400', async () => {
    const { app, db } = await buildApp({});
    const res = await app.inject({
      method: 'POST',
      url: '/remote-programs',
      payload: {
        title: 'Template Injection',
        provider: 'raw',
        streamUrl: 'https://example.com/{{SECRET}}.m3u8',
        durationBehavior: 'live',
        durationMs: 600_000,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(db.create).not.toHaveBeenCalled();
  });

  test('POST /remote-programs rejects unavailable yt-dlp with 400', async () => {
    const { app, db } = await buildApp({
      toolService: { isAvailable: vi.fn(() => false) },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/remote-programs',
      payload: {
        title: 'Video',
        provider: 'yt-dlp',
        streamUrl: 'https://youtube.com/watch?v=123',
        durationBehavior: 'finite',
        durationMs: 600_000,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(db.create).not.toHaveBeenCalled();
  });

  test('POST /remote-programs creates valid remote program with 201', async () => {
    const { app, db } = await buildApp({});
    const res = await app.inject({
      method: 'POST',
      url: '/remote-programs',
      payload: {
        title: 'Live Cam',
        provider: 'raw',
        streamUrl: 'https://cdn.example/live.m3u8',
        durationBehavior: 'live',
        durationMs: 600_000,
      },
    });

    expect(res.statusCode).toBe(201);
    expect(db.create).toHaveBeenCalledOnce();
  });

  test('PUT /remote-programs/:id rejects disallowed URL scheme and invalidates cache on success', async () => {
    const { app, db, urlCache } = await buildApp({});

    const bad = await app.inject({
      method: 'PUT',
      url: '/remote-programs/prog-1',
      payload: { streamUrl: 'file:///secret.mkv' },
    });
    expect(bad.statusCode).toBe(400);
    expect(db.update).not.toHaveBeenCalled();

    const badTemplate = await app.inject({
      method: 'PUT',
      url: '/remote-programs/prog-1',
      payload: { streamUrl: 'https://example.com/{{SECRET}}.m3u8' },
    });
    expect(badTemplate.statusCode).toBe(400);
    expect(db.update).not.toHaveBeenCalled();

    const ok = await app.inject({
      method: 'PUT',
      url: '/remote-programs/prog-1',
      payload: { streamUrl: 'https://cdn.example/new.m3u8' },
    });
    expect(ok.statusCode).toBe(200);
    expect(urlCache.invalidate).toHaveBeenCalledWith('prog-1');

    const clearNullable = await app.inject({
      method: 'PUT',
      url: '/remote-programs/prog-1',
      payload: {
        description: null,
        thumbnailUrl: null,
        qualityPreference: null,
      },
    });
    expect(clearNullable.statusCode).toBe(200);
    expect(db.update).toHaveBeenLastCalledWith('prog-1', {
      description: null,
      thumbnailUrl: null,
      qualityPreference: null,
    });

    const missing = await app.inject({
      method: 'PUT',
      url: '/remote-programs/missing',
      payload: { title: 'Updated' },
    });
    expect(missing.statusCode).toBe(404);
  });

  test('DELETE /remote-programs/:id returns 204 and invalidates cache, or 404', async () => {
    const { app, urlCache } = await buildApp({});

    const ok = await app.inject({
      method: 'DELETE',
      url: '/remote-programs/prog-1',
    });
    expect(ok.statusCode).toBe(204);
    expect(urlCache.invalidate).toHaveBeenCalledWith('prog-1');

    const missing = await app.inject({
      method: 'DELETE',
      url: '/remote-programs/missing',
    });
    expect(missing.statusCode).toBe(404);
  });

  test('POST /remote-programs/:id/probe handles 200, 400, 404, and 502', async () => {
    const { app, db, probeService } = await buildApp({});

    const ok = await app.inject({
      method: 'POST',
      url: '/remote-programs/prog-1/probe',
    });
    expect(ok.statusCode).toBe(200);
    expect(db.updateProbeResult).toHaveBeenCalledOnce();

    const missing = await app.inject({
      method: 'POST',
      url: '/remote-programs/missing/probe',
    });
    expect(missing.statusCode).toBe(404);

    vi.mocked(db.getByProgramId).mockResolvedValueOnce({
      ...makeRow('prog-bad-url'),
      source: {
        ...makeRow('prog-bad-url').source,
        streamUrl: 'file:///etc/passwd',
      },
    } as unknown as Awaited<
      ReturnType<RemoteProgramSourceDB['getByProgramId']>
    >);
    const badUrl = await app.inject({
      method: 'POST',
      url: '/remote-programs/prog-bad-url/probe',
    });
    expect(badUrl.statusCode).toBe(400);
    expect(badUrl.json()).toMatchObject({
      message: expect.stringContaining("Unsupported protocol 'file:'"),
    });
    expect(probeService.probe).toHaveBeenCalledTimes(1);

    vi.mocked(db.getByProgramId).mockResolvedValueOnce({
      ...makeRow('prog-bad-quality'),
      source: {
        ...makeRow('prog-bad-quality').source,
        provider: 'streamlink' as const,
        streamUrl: 'https://twitch.tv/livechan',
        qualityPreference: '{{SECRET}}',
      },
    } as unknown as Awaited<
      ReturnType<RemoteProgramSourceDB['getByProgramId']>
    >);
    const badQuality = await app.inject({
      method: 'POST',
      url: '/remote-programs/prog-bad-quality/probe',
    });
    expect(badQuality.statusCode).toBe(400);
    expect(badQuality.json()).toMatchObject({
      message: expect.stringContaining('"{{"'),
    });
    expect(probeService.probe).toHaveBeenCalledTimes(1);

    vi.mocked(db.getByProgramId).mockResolvedValueOnce({
      ...makeRow('prog-missing-tool'),
      source: {
        ...makeRow('prog-missing-tool').source,
        provider: 'streamlink' as const,
        streamUrl: 'https://twitch.tv/livechan',
        qualityPreference: '720p',
      },
    } as unknown as Awaited<
      ReturnType<RemoteProgramSourceDB['getByProgramId']>
    >);
    vi.mocked(
      container.get(RemoteStreamToolService).isAvailable,
    ).mockReturnValueOnce(false);
    const missingTool = await app.inject({
      method: 'POST',
      url: '/remote-programs/prog-missing-tool/probe',
    });
    expect(missingTool.statusCode).toBe(400);
    expect(missingTool.json()).toMatchObject({
      message: 'streamlink is not available on this server',
    });
    expect(probeService.probe).toHaveBeenCalledTimes(1);

    vi.mocked(probeService.probe).mockResolvedValueOnce(
      Result.failure('stream offline'),
    );
    const failed = await app.inject({
      method: 'POST',
      url: '/remote-programs/prog-1/probe',
    });
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toEqual({ message: 'stream offline' });
  });

  test('POST /remote-programs/validate-url delegates to probeService', async () => {
    const { app, probeService } = await buildApp({});
    const res = await app.inject({
      method: 'POST',
      url: '/remote-programs/validate-url',
      payload: {
        streamUrl: 'https://cdn.example/live.m3u8',
        provider: 'raw',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ valid: true });
    expect(probeService.validateUrl).toHaveBeenCalledWith(
      'https://cdn.example/live.m3u8',
      'raw',
    );
  });
});
