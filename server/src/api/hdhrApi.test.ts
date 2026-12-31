import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
  trace: vi.fn(),
  child: () => mockLogger,
};

vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: {
    isInitialized: true,
    root: mockLogger,
    child: () => mockLogger,
  },
}));

const { HdhrApiRouter } = await import('./hdhrApi.ts');

describe('HdhrApiRouter error logging', () => {
  beforeEach(() => {
    mockLogger.error.mockClear();
  });

  it('logs unhandled route errors with Pino err key, method, and url', async () => {
    const app = Fastify();
    const boom = new Error('channel db failed');
    app.decorateRequest('serverCtx', {
      getter() {
        return {
          channelDB: {
            getAllChannels: vi.fn().mockRejectedValue(boom),
          },
        };
      },
    } as unknown as Record<string, unknown>);

    await app.register(new HdhrApiRouter().router);
    const res = await app.inject({ method: 'GET', url: '/lineup.json' });

    expect(res.statusCode).toBe(500);
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: boom, method: 'GET', url: '/lineup.json' },
      'Unhandled error in HDHR API route',
    );
    const firstArg = mockLogger.error.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(firstArg).not.toHaveProperty('error');
    await app.close();
  });
});
