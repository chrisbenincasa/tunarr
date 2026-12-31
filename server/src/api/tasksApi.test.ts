import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod/v4';
import { ReconcileProgramDurationsTask } from '../tasks/ReconcileProgramDurationsTask.ts';
import { ScanLibrariesTask } from '../tasks/ScanLibrariesTask.ts';
import { SubtitleExtractorTask } from '../tasks/SubtitleExtractorTask.ts';
import { UpdateXmlTvTask } from '../tasks/UpdateXmlTvTask.ts';
import { TaskRegistry } from '../tasks/TaskRegistry.ts';
import type { ZodTypeProvider } from '../util/zod.ts';

const runMock = vi.hoisted(() => vi.fn());
const getMock = vi.hoisted(() => vi.fn());

vi.mock('../container.ts', () => ({
  container: {
    get: getMock,
  },
}));

vi.mock('../services/Scheduler.js', () => ({
  GlobalScheduler: {
    scheduledJobsById: {},
  },
}));

const { tasksApiRouter } = await import('./tasksApi.ts');

let taskCounter = 0;

function registerTestTask(schema: z.ZodType): string {
  const id = `test-task-${++taskCounter}`;
  TaskRegistry.register({
    name: id,
    schema,
    injectKey: Symbol.for(id),
  } as never);
  return id;
}

function taskSchema(id: string): z.ZodType {
  const schema = TaskRegistry.getTask(id)?.schema;
  if (!schema) throw new Error(`Missing schema for task ${id}`);
  return schema;
}

async function makeApp() {
  const app = Fastify().withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(tasksApiRouter);
  return app;
}

describe('POST /tasks/:id/run', () => {
  beforeEach(() => {
    runMock.mockReset();
    getMock.mockReset();
    getMock.mockImplementation(() => ({
      run: runMock,
      logLevel: 'trace',
    }));
    runMock.mockResolvedValue({
      isFailure: () => false,
      get: () => undefined,
    });
  });

  test('accepts a bodyless request for a simple z.undefined() task and runs in background', async () => {
    const id = registerTestTask(z.undefined());
    const app = await makeApp();

    const res = await app.inject({
      method: 'POST',
      url: `/tasks/${id}/run`,
    });

    expect(res.statusCode, res.body).toBe(202);
    await vi.waitFor(() => expect(runMock).toHaveBeenCalledWith(undefined));
    await app.close();
  });

  test.each([
    ['ScanLibrariesTask', ScanLibrariesTask.ID, undefined],
    ['UpdateXmlTvTask', UpdateXmlTvTask.ID, undefined],
    [
      'ReconcileProgramDurationsTask',
      ReconcileProgramDurationsTask.ID,
      undefined,
    ],
    ['SubtitleExtractorTask', SubtitleExtractorTask.ID, {}],
  ])(
    'accepts a bodyless request for %s',
    async (_name, taskId, expectedArg) => {
      const id = registerTestTask(taskSchema(taskId));
      const app = await makeApp();

      const res = await app.inject({
        method: 'POST',
        url: `/tasks/${id}/run`,
      });

      expect(res.statusCode, res.body).toBe(202);
      await vi.waitFor(() => expect(runMock).toHaveBeenCalledWith(expectedArg));
      await app.close();
    },
  );

  test('forwards valid JSON arguments for parameterized tasks', async () => {
    const id = registerTestTask(taskSchema(UpdateXmlTvTask.ID));
    const app = await makeApp();

    const res = await app.inject({
      method: 'POST',
      url: `/tasks/${id}/run?background=false`,
      payload: { channelId: 'abc' },
      headers: { 'content-type': 'application/json' },
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(runMock).toHaveBeenCalledWith({ channelId: 'abc' });
    await app.close();
  });

  test('accepts {} and a valid filter for SubtitleExtractorTask', async () => {
    const id = registerTestTask(taskSchema(SubtitleExtractorTask.ID));
    const app = await makeApp();

    const emptyRes = await app.inject({
      method: 'POST',
      url: `/tasks/${id}/run?background=false`,
      payload: {},
      headers: { 'content-type': 'application/json' },
    });
    expect(emptyRes.statusCode, emptyRes.body).toBe(200);
    expect(runMock).toHaveBeenCalledWith({});

    runMock.mockClear();
    const filter = { type: 'time', durationMs: 60_000 };
    const filterRes = await app.inject({
      method: 'POST',
      url: `/tasks/${id}/run?background=false`,
      payload: { filter },
      headers: { 'content-type': 'application/json' },
    });
    expect(filterRes.statusCode, filterRes.body).toBe(200);
    expect(runMock).toHaveBeenCalledWith({ filter });
    await app.close();
  });

  test('returns 400 for an invalid body on a z.undefined() task', async () => {
    const id = registerTestTask(z.undefined());
    const app = await makeApp();

    const res = await app.inject({
      method: 'POST',
      url: `/tasks/${id}/run`,
      payload: { nope: true },
      headers: { 'content-type': 'application/json' },
    });

    expect(res.statusCode, res.body).toBe(400);
    expect(runMock).not.toHaveBeenCalled();
    await app.close();
  });

  test('returns 400 for an invalid parameter shape', async () => {
    const id = registerTestTask(taskSchema(UpdateXmlTvTask.ID));
    const app = await makeApp();

    const res = await app.inject({
      method: 'POST',
      url: `/tasks/${id}/run`,
      payload: { channelId: 123 },
      headers: { 'content-type': 'application/json' },
    });

    expect(res.statusCode, res.body).toBe(400);
    expect(runMock).not.toHaveBeenCalled();
    await app.close();
  });

  test('returns 404 for an unknown task', async () => {
    const app = await makeApp();

    const res = await app.inject({
      method: 'POST',
      url: '/tasks/does-not-exist/run',
    });

    expect(res.statusCode, res.body).toBe(404);
    expect(runMock).not.toHaveBeenCalled();
    await app.close();
  });
});
