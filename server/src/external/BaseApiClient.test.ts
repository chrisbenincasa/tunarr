import { tag } from '@tunarr/types';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { v4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { z } from 'zod/v4';
import type { MediaSourceName } from '../db/schema/base.ts';
import { BaseApiClient } from './BaseApiClient.ts';

class TestApiClient extends BaseApiClient {
  get testLogger() {
    return this.logger;
  }

  get testAxios() {
    return this.axiosInstance;
  }
}

const ResponseSchema = z.object({ ok: z.boolean() });

let server: http.Server;
let baseUri: string;
let client: TestApiClient;

function makeClient(uri: string) {
  return new TestApiClient({
    mediaSource: {
      uri,
      accessToken: 'token',
      name: tag<MediaSourceName>('test'),
      uuid: tag(v4()),
      userId: null,
      username: null,
      type: 'jellyfin',
      mediaType: null,
      libraries: [],
      paths: [],
      replacePaths: [],
      sendPlayStatusUpdates: false,
      consecutiveAuthFailures: 0,
    },
  });
}

// `/status/<code>` echoes that status; `/ok` and `/wrong-shape` return 200.
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    const status = url.startsWith('/status/')
      ? Number(url.slice('/status/'.length))
      : 200;

    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(url === '/wrong-shape' ? { ok: 'yes' } : { ok: true }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = server.address() as AddressInfo;
  baseUri = `http://127.0.0.1:${port}`;
  client = makeClient(baseUri);
});

afterAll(() => {
  server.close();
});

describe('doTypeCheckedGet', () => {
  test('returns a success result for a well formed response', async () => {
    const result = await client.doTypeCheckedGet('/ok', ResponseSchema);

    expect(result.isSuccess()).toBe(true);
    expect(result.get()).toEqual({ ok: true });
  });

  // These statuses used to escape as thrown AxiosErrors, so every isFailure()
  // branch downstream was unreachable.
  test.each([
    [401, 'auth_error'],
    [403, 'auth_error'],
    [404, 'not_found'],
    [500, 'generic_request_error'],
    [503, 'generic_request_error'],
  ])('maps status %i to a %s failure', async (status, expected) => {
    const result = await client.doTypeCheckedGet(
      `/status/${status}`,
      ResponseSchema,
    );

    expect(result.isFailure()).toBe(true);
    expect(result.error.type).toBe(expected);
  });

  test('reports a schema mismatch as a parse error', async () => {
    const result = await client.doTypeCheckedGet(
      '/wrong-shape',
      ResponseSchema,
    );

    expect(result.isFailure()).toBe(true);
    expect(result.error.type).toBe('parse_error');
    expect(result.error.message).toContain('expected boolean, received string');
    expect(result.error.message).toContain('at ok');
  });
});

describe('doRequest logging', () => {
  test('logs a single warning for 404 responses', async () => {
    const warnSpy = vi.spyOn(client.testLogger, 'warn');
    try {
      await expect(client.doGet({ url: '/status/404' })).rejects.toThrow();

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          url: `${baseUri}/status/404`,
          status: 404,
        }),
        'Not found: %s %s',
        'GET',
        `${baseUri}/status/404`,
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('includes method, url, baseURL, and error code on transport errors', async () => {
    // Bind and immediately close an ephemeral server to obtain a refused port.
    const closedServer = http.createServer();
    await new Promise<void>((resolve) =>
      closedServer.listen(0, '127.0.0.1', resolve),
    );
    const { port } = closedServer.address() as AddressInfo;
    await new Promise<void>((resolve) => closedServer.close(() => resolve()));

    const unreachableUri = `http://127.0.0.1:${port}`;
    const unreachableClient = makeClient(unreachableUri);
    const errorSpy = vi.spyOn(unreachableClient.testLogger, 'error');

    try {
      await expect(
        unreachableClient.doGet({ url: '/items/123' }),
      ).rejects.toThrow();

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          url: `${unreachableUri}/items/123`,
          baseURL: unreachableUri,
          code: 'ECONNREFUSED',
        }),
        'API client request error (%s %s): %s',
        'GET',
        `${unreachableUri}/items/123`,
        expect.any(String),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  test('includes request context when a non-Axios Error is thrown', async () => {
    const requestSpy = vi
      .spyOn(client.testAxios, 'request')
      .mockRejectedValueOnce(new Error('unexpected failure'));
    const errorSpy = vi.spyOn(client.testLogger, 'error');

    try {
      await expect(client.doPost({ url: '/submit' })).rejects.toThrow(
        'unexpected failure',
      );

      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          url: `${baseUri}/submit`,
        }),
        'API client error (%s %s): %s',
        'POST',
        `${baseUri}/submit`,
        'unexpected failure',
      );
    } finally {
      requestSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  test('includes request context and value when an unknown non-Error is thrown', async () => {
    const unknownVal = { weird: 42 };
    const requestSpy = vi
      .spyOn(client.testAxios, 'request')
      .mockRejectedValueOnce(unknownVal);
    const errorSpy = vi.spyOn(client.testLogger, 'error');

    try {
      await expect(client.doGet({ url: '/weird' })).rejects.toThrow(
        'Unknown error',
      );

      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          err: unknownVal,
          method: 'GET',
          url: `${baseUri}/weird`,
        }),
        'Unknown error type thrown (%s %s): %O',
        'GET',
        `${baseUri}/weird`,
        unknownVal,
      );
    } finally {
      requestSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  test('falls back to fallbackUrl and still logs when getUri throws on a malformed base URI', async () => {
    const malformedUri = 'http:192.168.1.10:8096';
    const malformedClient = makeClient(malformedUri);
    const errorSpy = vi.spyOn(malformedClient.testLogger, 'error');

    try {
      let caught: unknown;
      try {
        await malformedClient.doGet({ url: '/System/Info' });
      } catch (e) {
        caught = e;
      }

      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).stack).not.toContain('getUri');
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          url: `${malformedUri}/System/Info`,
        }),
        expect.stringContaining('(%s %s): %s'),
        'GET',
        `${malformedUri}/System/Info`,
        expect.any(String),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });
});
