import dayjs from 'dayjs';
import { afterEach, describe, expect, test } from 'vitest';
import { performance } from 'node:perf_hooks';
import z from 'zod';
import { workBetween } from '../util/activeWork.ts';
import { ScheduledTask } from './ScheduledTask.ts';
import { SimpleTask, Task2 } from './Task.ts';

const TestTaskRequest = z
  .object({
    channelId: z.string().optional(),
  })
  .optional();

type TestTaskRequest = z.infer<typeof TestTaskRequest>;

class RecordingTask extends Task2<typeof TestTaskRequest, void> {
  public readonly ID = 'RecordingTask';
  readonly schema = TestTaskRequest;

  constructor(public readonly received: TestTaskRequest[]) {
    super();
  }

  protected runInternal(request: TestTaskRequest): Promise<void> {
    this.received.push(request);
    return Promise.resolve();
  }
}

describe('ScheduledTask', () => {
  const scheduled: ScheduledTask<typeof TestTaskRequest, void>[] = [];

  // Schedule far enough out that the job never fires on its own; every run in
  // these tests is an explicit runNow.
  function makeTask(name: string, presetArgs: TestTaskRequest) {
    const received: TestTaskRequest[] = [];
    const task = new ScheduledTask<typeof TestTaskRequest, void>(
      name,
      dayjs().add(10, 'year').toDate(),
      () => new RecordingTask(received),
      presetArgs,
    );
    scheduled.push(task);
    return { task, received };
  }

  afterEach(() => {
    while (scheduled.length > 0) {
      scheduled.pop()?.removeFromSchedule();
    }
  });

  test('passes an explicit request through to the task', async () => {
    const { task, received } = makeTask('explicit-request', {});

    await task.runNow(false, { channelId: 'channel-1' });

    expect(received).toEqual([{ channelId: 'channel-1' }]);
  });

  test('falls back to presetArgs when no request is given', async () => {
    const { task, received } = makeTask('preset-fallback', {
      channelId: 'preset-channel',
    });

    await task.runNow(false);

    expect(received).toEqual([{ channelId: 'preset-channel' }]);
  });

  test('an explicit request overrides presetArgs', async () => {
    const { task, received } = makeTask('override', {
      channelId: 'preset-channel',
    });

    await task.runNow(false, { channelId: 'explicit-channel' });

    expect(received).toEqual([{ channelId: 'explicit-channel' }]);
  });

  test('resolves presetArgs lazily when they are a function', async () => {
    const received: TestTaskRequest[] = [];
    let calls = 0;
    const task = new ScheduledTask<typeof TestTaskRequest, void>(
      'lazy-preset',
      dayjs().add(10, 'year').toDate(),
      () => new RecordingTask(received),
      () => ({ channelId: `call-${++calls}` }),
    );
    scheduled.push(task);

    await task.runNow(false);
    await task.runNow(false);

    expect(received).toEqual([
      { channelId: 'call-1' },
      { channelId: 'call-2' },
    ]);
  });

  test('skips overlapping scheduled and manual runs when skipIfRunning is true', async () => {
    let runCount = 0;
    let releaseFirstRun: () => void = () => {};
    const firstRunStarted = new Promise<void>((resolve) => {
      releaseFirstRun = resolve;
    });
    let finishFirstRun: () => void = () => {};
    const firstRunGate = new Promise<void>((resolve) => {
      finishFirstRun = resolve;
    });

    class BlockingTask extends Task2<typeof TestTaskRequest, void> {
      public readonly ID = 'BlockingTask';
      readonly schema = TestTaskRequest;

      protected async runInternal(): Promise<void> {
        runCount += 1;
        releaseFirstRun();
        await firstRunGate;
      }
    }

    const task = new ScheduledTask<typeof TestTaskRequest, void>(
      'skip-if-running',
      dayjs().add(10, 'year').toDate(),
      () => new BlockingTask(),
      undefined,
      { skipIfRunning: true },
    );
    scheduled.push(task);

    const first = task.runNow(false);
    await firstRunStarted;
    expect(task.running).toBe(true);

    // Overlapping manual runNow should be skipped
    await task.runNow(false);
    // Overlapping scheduled firing should also be skipped
    await (task as unknown as { run(): Promise<unknown> }).run();

    expect(runCount).toBe(1);
    expect(task.running).toBe(true);

    finishFirstRun();
    await first;
    expect(task.running).toBe(false);
  });
});

class ActiveWorkTask extends SimpleTask<string[]> {
  protected runInternal(): Promise<string[]> {
    const now = performance.now();
    return Promise.resolve(workBetween(now, now));
  }
}

describe('Task2', () => {
  test('records itself as active work while it runs', async () => {
    const result = await new ActiveWorkTask().run(undefined);

    expect(result.get()).toContain('ActiveWorkTask');
  });
});
