import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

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

import { channelsApi } from './channelsApi.js';

const channelId = '11111111-1111-4111-8111-111111111111';
const transcodeConfigId = '22222222-2222-4222-8222-222222222222';

function makeChannelPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: channelId,
    name: 'Test Channel',
    number: 1,
    duration: 0,
    startTime: Date.now(),
    groupTitle: 'tunarr',
    guideMinimumDuration: 30000,
    disableFillerOverlay: false,
    stealth: false,
    subtitlesEnabled: false,
    streamMode: 'hls',
    transcodeConfigId,
    streamSelectionProfileId: null,
    icon: {
      path: '',
      width: 0,
      duration: 0,
      position: 'bottom-right',
    },
    offline: {
      mode: 'pic',
    },
    ...overrides,
  };
}

describe('channelsApi channel asset validation', () => {
  let app: ReturnType<typeof Fastify>;
  const saveChannel = vi.fn();
  const validateChannelAssets = vi.fn();

  beforeEach(async () => {
    saveChannel.mockReset();
    validateChannelAssets.mockReset();

    app = Fastify()
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();
    app.decorateRequest('serverCtx', null);
    app.addHook('onRequest', (req, _res, done) => {
      (req as unknown as { serverCtx: unknown }).serverCtx = {
        channelDB: {
          saveChannel,
          getChannelOrm: vi.fn().mockResolvedValue({
            uuid: channelId,
            icon: { path: '' },
          }),
          loadLineupConfig: vi.fn().mockResolvedValue({}),
        },
        transcodeConfigDB: {
          getById: vi.fn().mockResolvedValue({ uuid: transcodeConfigId }),
        },
        drizzleFactory: () => ({}),
        channelAssetResolver: {
          validateChannelAssets,
        },
      };
      done();
    });
    await app.register(channelsApi);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  test('POST /channels returns 400 when channelAssetResolver rejects an asset', async () => {
    validateChannelAssets.mockResolvedValueOnce(
      'Invalid offline.picture: only http(s) URLs and local paths within trusted directories are allowed',
    );

    const res = await app.inject({
      method: 'POST',
      url: '/channels',
      payload: {
        type: 'new',
        channel: makeChannelPayload({
          offline: { mode: 'pic', picture: 'file:///etc/passwd' },
        }),
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error:
        'Invalid offline.picture: only http(s) URLs and local paths within trusted directories are allowed',
    });
    expect(saveChannel).not.toHaveBeenCalled();
  });

  test('PUT /channels/:id returns 400 when channelAssetResolver rejects an asset', async () => {
    validateChannelAssets.mockResolvedValueOnce(
      'Invalid watermark.url: URL is not allowed (blocked-address)',
    );

    const res = await app.inject({
      method: 'PUT',
      url: `/channels/${channelId}`,
      payload: makeChannelPayload({
        watermark: {
          enabled: true,
          url: 'http://169.254.169.254/latest/meta-data/',
          position: 'bottom-right',
          width: 10,
          verticalMargin: 5,
          horizontalMargin: 5,
          duration: 0,
        },
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'Invalid watermark.url: URL is not allowed (blocked-address)',
    });
  });
});
