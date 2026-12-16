/**
 * Route test for `POST /channels/:id/schedule/reset` (#2576).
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

const resetSchedule = vi.fn();
const resetSlot = vi.fn();
const runNow = vi.fn();

vi.mock('../container.ts', () => ({
  container: {
    get: () => ({
      resetSchedule,
      resetSlot,
    }),
  },
}));

vi.mock('../services/Scheduler.ts', () => ({
  GlobalScheduler: {
    getScheduledJob: () => ({
      runNow,
    }),
  },
}));

import { channelsApi } from './channelsApi.js';

const channelId = '11111111-1111-4111-8111-111111111111';

describe('POST /channels/:id/schedule/reset (#2576)', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    resetSchedule.mockReset();
    resetSlot.mockReset();
    runNow.mockReset();
    runNow.mockResolvedValue(undefined);

    app = Fastify()
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();
    app.decorateRequest('serverCtx', null);
    await app.register(channelsApi);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('resets the whole schedule when no slotIndex is provided', async () => {
    resetSchedule.mockResolvedValue({ status: 'ok' });

    const res = await app.inject({
      method: 'POST',
      url: `/channels/${channelId}/schedule/reset`,
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({});
    expect(resetSchedule).toHaveBeenCalledExactlyOnceWith(channelId);
    expect(resetSlot).not.toHaveBeenCalled();
    expect(runNow).toHaveBeenCalledExactlyOnceWith(true, { channelId });
  });

  it('resets a single slot and returns resetSlotIndexes when slotIndex is provided', async () => {
    resetSlot.mockResolvedValue({ status: 'ok', resetSlotIndexes: [0, 2] });

    const res = await app.inject({
      method: 'POST',
      url: `/channels/${channelId}/schedule/reset`,
      payload: { slotIndex: 0 },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ resetSlotIndexes: [0, 2] });
    expect(resetSlot).toHaveBeenCalledExactlyOnceWith(channelId, 0);
    expect(resetSchedule).not.toHaveBeenCalled();
    expect(runNow).toHaveBeenCalledExactlyOnceWith(true, { channelId });
  });

  it('returns 404 when the channel does not exist', async () => {
    resetSchedule.mockResolvedValue({ status: 'not_found' });

    const res = await app.inject({
      method: 'POST',
      url: `/channels/${channelId}/schedule/reset`,
      payload: {},
    });

    expect(res.statusCode).toBe(404);
    expect(runNow).not.toHaveBeenCalled();
  });

  it('returns 400 when the channel is not rebuilding', async () => {
    resetSchedule.mockResolvedValue({ status: 'not_rebuilding' });

    const res = await app.inject({
      method: 'POST',
      url: `/channels/${channelId}/schedule/reset`,
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(runNow).not.toHaveBeenCalled();
  });

  it('returns 400 when slotIndex is out of range', async () => {
    resetSlot.mockResolvedValue({ status: 'invalid_slot' });

    const res = await app.inject({
      method: 'POST',
      url: `/channels/${channelId}/schedule/reset`,
      payload: { slotIndex: 99 },
    });

    expect(res.statusCode).toBe(400);
    expect(runNow).not.toHaveBeenCalled();
  });
});
