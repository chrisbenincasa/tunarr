import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { Container } from 'inversify';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { RemoteStreamToolService } from '../services/RemoteStreamToolService.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';

const testContainer = vi.hoisted(() => ({
  current: null as Container | null,
}));

vi.mock('../container.ts', () => ({
  container: {
    get: (id: Parameters<Container['get']>[0]) => {
      if (!testContainer.current) {
        throw new Error('testContainer not initialized');
      }
      return testContainer.current.get(id);
    },
  },
}));

import { systemApiRouter } from './systemApi.ts';

async function buildApp() {
  const app = Fastify()
    .setValidatorCompiler(validatorCompiler)
    .setSerializerCompiler(serializerCompiler)
    .withTypeProvider<ZodTypeProvider>();
  await app.register(systemApiRouter);
  await app.ready();
  return app;
}

describe('GET /system/remote-stream-tools', () => {
  let getStdout: ReturnType<typeof vi.spyOn<ChildProcessHelper, 'getStdout'>>;
  let container: Container;

  beforeEach(() => {
    container = new Container();
    container.bind(ChildProcessHelper).toSelf().inSingletonScope();
    container.bind(RemoteStreamToolService).toSelf().inSingletonScope();
    testContainer.current = container;
    getStdout = vi.spyOn(ChildProcessHelper.prototype, 'getStdout');
  });

  afterEach(() => {
    testContainer.current = null;
    vi.restoreAllMocks();
  });

  test('serializes unavailable tools cleanly when detection has not found them', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'GET',
      url: '/system/remote-stream-tools',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      streamlink: { available: false },
      ytDlp: { available: false },
    });
  });

  test('returns detected tool availability and versions', async () => {
    getStdout.mockImplementation(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        if (args[0] === 'yt-dlp') {
          return '/usr/local/bin/yt-dlp\n';
        }
        throw new Error('not found');
      }
      if (cmd === '/usr/local/bin/yt-dlp' && args[0] === '--version') {
        return '2026.11.23\n';
      }
      throw new Error(`Unexpected command: ${cmd}`);
    });

    const service = container.get(RemoteStreamToolService);
    await service.detectTools();

    const app = await buildApp();
    const res = await app.inject({
      method: 'GET',
      url: '/system/remote-stream-tools',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      streamlink: { available: false },
      ytDlp: { available: true, version: '2026.11.23' },
    });
  });
});
