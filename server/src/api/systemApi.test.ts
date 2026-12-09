import type { ServerContext } from '@/ServerContext.js';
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

type SettingsFile = {
  system: {
    remoteStreamTools?: {
      streamlinkExecutablePath?: string;
      ytDlpExecutablePath?: string;
    };
  };
};

async function buildApp(settings?: {
  directUpdate: ReturnType<typeof vi.fn>;
}) {
  const app = Fastify()
    .setValidatorCompiler(validatorCompiler)
    .setSerializerCompiler(serializerCompiler)
    .withTypeProvider<ZodTypeProvider>();
  if (settings) {
    app.decorateRequest('serverCtx', {
      getter: () => ({ settings }) as unknown as ServerContext,
    });
  }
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
      streamlink: { available: false, envOverride: false },
      ytDlp: { available: false, envOverride: false },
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
      streamlink: { available: false, envOverride: false },
      ytDlp: {
        available: true,
        version: '2026.11.23',
        executablePath: '/usr/local/bin/yt-dlp',
        envOverride: false,
      },
    });
  });
});

describe('PUT /system/remote-stream-tools', () => {
  let settingsFile: SettingsFile;
  let settings: { directUpdate: ReturnType<typeof vi.fn> };
  let toolService: {
    detectTools: ReturnType<typeof vi.fn>;
    getStatus: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    settingsFile = { system: {} };
    settings = {
      directUpdate: vi.fn((updater: (file: SettingsFile) => SettingsFile) => {
        settingsFile = updater(settingsFile);
        return Promise.resolve();
      }),
    };
    toolService = {
      detectTools: vi.fn(() => Promise.resolve()),
      getStatus: vi.fn(() => ({
        streamlink: {
          available: true,
          version: '8.6.3',
          executablePath: '/usr/local/bin/streamlink',
          configuredPath:
            settingsFile.system.remoteStreamTools?.streamlinkExecutablePath,
          envOverride: false,
        },
        ytDlp: {
          available: true,
          version: '2026.11.23',
          executablePath: '/usr/local/bin/yt-dlp',
          configuredPath:
            settingsFile.system.remoteStreamTools?.ytDlpExecutablePath,
          envOverride: false,
        },
      })),
    };
    const container = new Container();
    container
      .bind(RemoteStreamToolService)
      .toConstantValue(toolService as unknown as RemoteStreamToolService);
    testContainer.current = container;
  });

  afterEach(() => {
    testContainer.current = null;
    vi.restoreAllMocks();
  });

  test('rejects "{{" template sequences in streamlink path', async () => {
    const app = await buildApp(settings);
    const res = await app.inject({
      method: 'PUT',
      url: '/system/remote-stream-tools',
      payload: {
        streamlinkExecutablePath: '/usr/bin/{{injected}}',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(settings.directUpdate).not.toHaveBeenCalled();
    expect(toolService.detectTools).not.toHaveBeenCalled();
  });

  test('sanitizes paths, updates settings, and re-detects tools', async () => {
    const app = await buildApp(settings);
    const res = await app.inject({
      method: 'PUT',
      url: '/system/remote-stream-tools',
      payload: {
        streamlinkExecutablePath: '  /opt/bin/streamlink;rm -rf /  ',
        ytDlpExecutablePath: '/opt/bin/yt-dlp',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(settingsFile.system.remoteStreamTools).toEqual({
      streamlinkExecutablePath: '/opt/bin/streamlinkrm -rf /',
      ytDlpExecutablePath: '/opt/bin/yt-dlp',
    });
    expect(toolService.detectTools).toHaveBeenCalledOnce();
  });

  test('clears configured paths when set to empty string', async () => {
    const app = await buildApp(settings);

    await app.inject({
      method: 'PUT',
      url: '/system/remote-stream-tools',
      payload: {
        streamlinkExecutablePath: '/opt/bin/streamlink',
        ytDlpExecutablePath: '/opt/bin/yt-dlp',
      },
    });

    const cleared = await app.inject({
      method: 'PUT',
      url: '/system/remote-stream-tools',
      payload: {
        streamlinkExecutablePath: '',
        ytDlpExecutablePath: '',
      },
    });

    expect(cleared.statusCode).toBe(200);
    expect(settingsFile.system.remoteStreamTools).toEqual({});
  });
});
