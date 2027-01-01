import type { ServerContext } from '@/ServerContext.js';
import Fastify, { type RouteOptions } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  startStream: vi.fn(),
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    trace: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@/container.js', () => ({
  container: {
    get: vi.fn(() => ({
      startStream: mocks.startStream,
    })),
  },
}));

vi.mock('@/stream/VideoStream.js', () => ({
  VideoStream: class {},
}));

vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: {
    child: () => mocks.logger,
  },
}));

import { videoApiRouter } from './videoApi.js';

const CHANNEL_UUID = 'e8f0f9e4-0000-4c4a-b000-000000000001';

async function buildApp(overrides?: {
  getChannel?: ReturnType<typeof vi.fn>;
  getLiveTimestamp?: ReturnType<typeof vi.fn>;
}) {
  const registeredRoutes: RouteOptions[] = [];
  const getChannel =
    overrides?.getChannel ??
    vi.fn(async () => ({
      uuid: CHANNEL_UUID,
    }));
  const getLiveTimestamp =
    overrides?.getLiveTimestamp ??
    vi.fn(async (_uuid: string, now: number) => now);

  const app = Fastify()
    .setValidatorCompiler(validatorCompiler)
    .setSerializerCompiler(serializerCompiler)
    .withTypeProvider<ZodTypeProvider>();

  app.addHook('onRoute', (routeOpts) => {
    registeredRoutes.push(routeOpts);
  });

  app.decorateRequest('serverCtx', null as unknown as ServerContext);
  app.addHook('onRequest', (req, _res, done) => {
    (req as unknown as { serverCtx: unknown }).serverCtx = {
      channelDB: { getChannel },
      onDemandChannelService: { getLiveTimestamp },
      settings: {
        ffmpegSettings: () => ({
          hlsDirectOutputFormat: 'mpegts',
        }),
      },
    };
    done();
  });

  await app.register(videoApiRouter);
  await app.ready();

  return { app, registeredRoutes, getChannel, getLiveTimestamp };
}

describe('videoApiRouter /stream routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.startStream.mockImplementation(async () => ({
      type: 'success',
      stream: Readable.from(['stream-bytes']),
      stop: vi.fn(),
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each(['/stream', '/stream.ts', '/stream.mkv', '/stream.mp4'])(
    'GET %s reaches the stream handler',
    async (path) => {
      const { app, getChannel } = await buildApp();
      try {
        const res = await app.inject({
          method: 'GET',
          url: `${path}?channel=${CHANNEL_UUID}&mode=mpegts&startTime=1700000000000`,
        });

        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toBe('video/mp2t');
        expect(res.body).toBe('stream-bytes');
        expect(getChannel).toHaveBeenCalledWith(CHANNEL_UUID);
        expect(mocks.startStream).toHaveBeenCalledWith(
          {
            channel: CHANNEL_UUID,
            audioOnly: false,
            streamMode: 'mpegts',
            sessionToken: undefined,
          },
          1700000000000,
          true,
        );
      } finally {
        await app.close();
      }
    },
  );

  test.each(['/stream.foo', '/stream.mt'])(
    'GET %s returns router 404 without invoking the handler',
    async (path) => {
      const { app, getChannel } = await buildApp();
      try {
        const res = await app.inject({
          method: 'GET',
          url: `${path}?channel=${CHANNEL_UUID}&mode=mpegts`,
        });

        expect(res.statusCode).toBe(404);
        expect(res.json()).toMatchObject({
          error: 'Not Found',
          statusCode: 404,
        });
        expect(getChannel).not.toHaveBeenCalled();
        expect(mocks.startStream).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );

  test('sets authRequired = false on both /stream routes', async () => {
    const { app, registeredRoutes } = await buildApp();
    try {
      const streamRoutes = registeredRoutes.filter((r) =>
        r.url.startsWith('/stream'),
      );
      const getStreamRoutes = streamRoutes.filter((r) => r.method === 'GET');
      expect(getStreamRoutes.map((r) => r.url)).toEqual([
        '/stream',
        '/stream:ext(^\\.(?:mkv|ts|mp4)$)',
      ]);
      for (const route of streamRoutes) {
        expect(
          (route.config as { authRequired?: boolean } | undefined)
            ?.authRequired,
        ).toBe(false);
      }
    } finally {
      await app.close();
    }
  });

  test.each(['/stream', '/stream.ts'])(
    'validates querystring on GET %s',
    async (path) => {
      const { app, getChannel } = await buildApp();
      try {
        const res = await app.inject({
          method: 'GET',
          url: `${path}?channel=${CHANNEL_UUID}`,
        });

        expect(res.statusCode).toBe(400);
        expect(getChannel).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );

  test.each(['/stream', '/stream.ts'])(
    'runs onRequest and onError hooks on GET %s',
    async (path) => {
      const boom = new Error('stream boom');
      const getChannel = vi.fn(async () => {
        throw boom;
      });
      const { app } = await buildApp({ getChannel });
      try {
        const url = `${path}?channel=${CHANNEL_UUID}&mode=mpegts`;
        const res = await app.inject({
          method: 'GET',
          url,
        });

        expect(res.statusCode).toBe(500);
        expect(mocks.logger.debug).toHaveBeenCalledWith(
          'Raw stream requested: %s',
          url,
        );
        expect(mocks.logger.error).toHaveBeenCalledWith(
          boom,
          'Error on /stream: %s',
          url,
        );
      } finally {
        await app.close();
      }
    },
  );
});
