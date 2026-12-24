/**
 * Route tests for `GET /channels/:id/schedule` and `GET /channels/:id/now_playing`.
 */
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/util/logging/LoggerFactory.js', () => {
  const stubLogger: Record<string, unknown> = {};
  stubLogger.error = () => {};
  stubLogger.warn = () => {};
  stubLogger.info = () => {};
  stubLogger.debug = () => {};
  stubLogger.trace = () => {};
  stubLogger.fatal = () => {};
  stubLogger.child = () => stubLogger;
  return {
    LoggerFactory: {
      child: () => stubLogger,
      root: stubLogger,
      get: () => stubLogger,
    },
    Logger: stubLogger,
  };
});

const executeSchedule = vi.fn();
const getChannelGuide = vi.fn();

vi.mock('../container.ts', () => ({
  container: {
    get: () => ({
      execute: executeSchedule,
    }),
  },
}));

import { channelsApi } from './channelsApi.js';

const channelId = '11111111-1111-4111-8111-111111111111';

describe('channel schedule and now playing routes', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    executeSchedule.mockReset();
    getChannelGuide.mockReset();

    app = Fastify()
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();
    app.decorateRequest('serverCtx', null);
    app.addHook('onRequest', (req, _res, done) => {
      (req as unknown as { serverCtx: unknown }).serverCtx = {
        guideService: { getChannelGuide },
      };
      done();
    });
    await app.register(channelsApi);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /channels/:id/schedule', () => {
    it('returns an empty object when the channel has no schedule', async () => {
      executeSchedule.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'GET',
        url: `/channels/${channelId}/schedule`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({});
      expect(executeSchedule).toHaveBeenCalledExactlyOnceWith({ channelId });
    });

    it('returns the schedule result when one exists', async () => {
      executeSchedule.mockResolvedValue({ rebuildEachCycle: true });

      const res = await app.inject({
        method: 'GET',
        url: `/channels/${channelId}/schedule`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ rebuildEachCycle: true });
    });
  });

  describe('GET /channels/:id/now_playing', () => {
    it('returns 404 when the channel has no guide', async () => {
      getChannelGuide.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'GET',
        url: `/channels/${channelId}/now_playing`,
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'Guide data not found' });
    });

    it('returns 404 when the guide has no programs', async () => {
      getChannelGuide.mockResolvedValue({ programs: [] });

      const res = await app.inject({
        method: 'GET',
        url: `/channels/${channelId}/now_playing`,
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'Guide data not found' });
    });

    it('returns the first guide program', async () => {
      const current = {
        type: 'flex',
        duration: 60_000,
        start: 1_000,
        stop: 61_000,
        isPaused: false,
        title: 'Flex',
      };
      getChannelGuide.mockResolvedValue({
        programs: [current, { ...current, start: 61_000, stop: 121_000 }],
      });

      const res = await app.inject({
        method: 'GET',
        url: `/channels/${channelId}/now_playing`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(current);
      expect(getChannelGuide).toHaveBeenCalledOnce();
      expect(getChannelGuide.mock.calls[0]?.[0]).toBe(channelId);
    });
  });
});
