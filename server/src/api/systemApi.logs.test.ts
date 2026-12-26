import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { ServerContext } from '../ServerContext.ts';
import type { ZodTypeProvider } from '../util/zod.ts';
import { systemApiRouter } from './systemApi.ts';

async function buildApp(logsDirectory: string) {
  const app = Fastify()
    .setValidatorCompiler(validatorCompiler)
    .setSerializerCompiler(serializerCompiler)
    .withTypeProvider<ZodTypeProvider>();
  app.decorateRequest('serverCtx', {
    getter: () =>
      ({
        settings: { systemSettings: () => ({ logging: { logsDirectory } }) },
      }) as unknown as ServerContext,
  });
  await app.register(systemApiRouter);
  await app.ready();
  return app;
}

describe('GET /system/debug/logs download', () => {
  // The web UI's download button always sends pretty=true; pretty=false is the
  // plain pipeline. A missing log file used to hang the request (pretty) or
  // throw an uncaught error (plain).
  test.each([false, true])(
    'answers 500 when the log file is missing (pretty=%s)',
    async (pretty) => {
      const app = await buildApp(
        join(tmpdir(), `tunarr-no-logs-${randomUUID()}`),
      );

      const res = await app.inject({
        method: 'GET',
        url: `/system/debug/logs?download=true&pretty=${pretty}`,
      });

      expect(res.statusCode).toBe(500);
      await app.close();
    },
    10_000,
  );
});
