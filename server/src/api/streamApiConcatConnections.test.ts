/**
 * Route-level test for viewer bookkeeping on the MPEG-TS concat route.
 *
 * A concat viewer is removed only when its response stream closes, so every
 * request that registers one must also close it.
 */
import { Result } from '@/types/result.js';
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockLogger = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  trace: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('../container.js', () => ({ container: { get: vi.fn() } }));
vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: {
    child: () => mockLogger,
  },
}));
vi.mock('@/stream/VideoStream.js', () => ({ VideoStream: class {} }));

import { streamApi } from './streamApi.js';

const CHANNEL_ID = 'e8f0f9e4-0000-4c4a-b000-000000000001';

class FakeConcatSession extends EventEmitter {
  readonly sessionType = 'mpegts_concat';
  readonly rawStream = new Readable({ read() {} });
  readonly removeConnection = vi.fn();
  readonly #timer = setInterval(
    () => this.rawStream.push(Buffer.alloc(188)),
    5,
  );

  sessionListenerCount() {
    return (
      this.listenerCount('end') +
      this.listenerCount('cleanup') +
      this.listenerCount('error')
    );
  }

  dispose() {
    clearInterval(this.#timer);
    this.rawStream.destroy();
  }
}

async function buildApp(sessionManager: unknown) {
  const app: ReturnType<typeof Fastify> = Fastify()
    .setValidatorCompiler(validatorCompiler)
    .setSerializerCompiler(serializerCompiler)
    .withTypeProvider<ZodTypeProvider>();
  app.decorateRequest('serverCtx', null);
  app.addHook('onRequest', (req, _res, done) => {
    (req as unknown as { serverCtx: unknown }).serverCtx = {
      channelDB: {
        getChannel: async () => ({
          uuid: CHANNEL_ID,
          number: 5,
          name: 'Test Channel',
          streamMode: 'mpegts',
        }),
        loadLineup: async () => ({}),
      },
      sessionManager,
      featureFlagService: { get: () => false },
    };
    done();
  });
  await app.register(streamApi);
  await app.listen({ port: 0, host: '127.0.0.1' });
  return app;
}

describe('streamApi MPEG-TS concat viewers', () => {
  let session: FakeConcatSession;
  let app: ReturnType<typeof Fastify>;
  let sessionManager: { getOrCreateConcatSession: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    session = new FakeConcatSession();
    sessionManager = {
      getOrCreateConcatSession: vi.fn(async () => Result.success(session)),
    };
    app = await buildApp(sessionManager);
  });

  afterEach(async () => {
    session.dispose();
    await app.close();
  });

  it('answers HEAD without opening a session', async () => {
    const res = await app.inject({
      method: 'HEAD',
      url: `/stream/channels/${CHANNEL_ID}.ts`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('video/mp2t');
    expect(sessionManager.getOrCreateConcatSession).not.toHaveBeenCalled();
  });

  it('removes the viewer and its session listeners when the client hangs up', async () => {
    const { port } = app.server.address() as AddressInfo;

    await new Promise<void>((resolve, reject) => {
      const req = http.get(
        `http://127.0.0.1:${port}/stream/channels/${CHANNEL_ID}.ts`,
        (res) => {
          res.once('data', () => {
            expect(session.sessionListenerCount()).toBe(3);
            req.destroy();
            resolve();
          });
        },
      );
      req.on('error', (e) => {
        if (!req.destroyed) {
          reject(e);
        }
      });
    });

    await vi.waitFor(() => expect(session.removeConnection).toHaveBeenCalled());
    expect(session.sessionListenerCount()).toBe(0);
  });

  it('logs session errors under err with channel context', async () => {
    mockLogger.error.mockClear();
    const { port } = app.server.address() as AddressInfo;
    const sessionErr = new Error('ffmpeg crashed');

    await new Promise<void>((resolve, reject) => {
      const req = http.get(
        `http://127.0.0.1:${port}/stream/channels/${CHANNEL_ID}.ts`,
        (res) => {
          res.once('data', () => {
            session.emit('error', sessionErr);
          });
          res.on('end', () => resolve());
          res.resume();
        },
      );
      req.on('error', reject);
    });

    await vi.waitFor(() => expect(mockLogger.error).toHaveBeenCalled());
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        err: sessionErr,
        channelId: CHANNEL_ID,
        channelNumber: 5,
        channelName: 'Test Channel',
        sessionType: 'mpegts_concat',
      }),
      'Session error - closing response stream',
    );
  });
});
