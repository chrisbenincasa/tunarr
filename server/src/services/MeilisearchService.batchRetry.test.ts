import { MeilisearchApiError, MeilisearchRequestError } from 'meilisearch';
import { describe, expect, test, vi } from 'vitest';
import { MeilisearchService } from './MeilisearchService.ts';

type TestDoc = {
  id: string;
  title: string;
};

type TaskOutcome =
  | { status: 'succeeded' }
  | {
      status: 'failed';
      error: {
        code: string;
        message: string;
        type: string;
        link: string;
      };
    }
  | { status: 'canceled' };

function createHarness(options: {
  badIds?: Set<string>;
  errorMode?: 'task-failed' | 'api-400' | 'api-503' | 'request-error';
  taskStatusOverride?: 'canceled';
  errorMessageForId?: (id: string) => string;
}) {
  const badIds = options.badIds ?? new Set<string>();
  const errorMode = options.errorMode ?? 'task-failed';
  const indexed: TestDoc[] = [];
  const taskOutcomes = new Map<number, TaskOutcome>();
  let nextTaskUid = 1;

  const submit = (docs: TestDoc[]) => {
    const firstBad = docs.find((d) => badIds.has(d.id));

    if (errorMode === 'request-error') {
      return Promise.reject(
        new MeilisearchRequestError(
          'http://localhost:7700',
          new Error('ECONNREFUSED'),
        ),
      );
    }

    if (errorMode === 'api-503') {
      return Promise.reject(
        new MeilisearchApiError(new Response(null, { status: 503 }), {
          code: 'internal',
          message: 'Service unavailable',
          type: 'system',
          link: '',
        }),
      );
    }

    if (firstBad && errorMode === 'api-400') {
      return Promise.reject(
        new MeilisearchApiError(new Response(null, { status: 400 }), {
          code: 'bad_request',
          message:
            options.errorMessageForId?.(firstBad.id) ??
            `invalid document ${firstBad.id}`,
          type: 'invalid_request',
          link: '',
        }),
      );
    }

    const taskUid = nextTaskUid++;

    if (options.taskStatusOverride === 'canceled') {
      taskOutcomes.set(taskUid, { status: 'canceled' });
    } else if (firstBad) {
      taskOutcomes.set(taskUid, {
        status: 'failed',
        error: {
          code: 'internal',
          message:
            options.errorMessageForId?.(firstBad.id) ??
            `lone leading surrogate in ${firstBad.id}`,
          type: 'internal',
          link: '',
        },
      });
    } else {
      indexed.push(...docs);
      taskOutcomes.set(taskUid, { status: 'succeeded' });
    }

    return Promise.resolve({ taskUid });
  };

  const addDocuments = vi.fn((docs: TestDoc[]) => submit(docs));
  const updateDocuments = vi.fn((docs: TestDoc[]) => submit(docs));
  const waitForTask = vi.fn((taskUid: number) => {
    const outcome = taskOutcomes.get(taskUid);
    if (!outcome) {
      throw new Error(`Unknown taskUid ${taskUid}`);
    }
    return Promise.resolve({ uid: taskUid, ...outcome });
  });

  const logger = {
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
  };

  const service = Object.create(
    MeilisearchService.prototype,
  ) as MeilisearchService;
  Object.defineProperty(service, 'logger', { value: logger });
  vi.spyOn(service, 'client').mockReturnValue({
    index: () => ({ addDocuments, updateDocuments }),
    tasks: { waitForTask },
  } as unknown as ReturnType<MeilisearchService['client']>);

  return {
    service,
    indexed,
    addDocuments,
    updateDocuments,
    waitForTask,
    logger,
  };
}

function makeDocs(count: number): TestDoc[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `doc-${i}`,
    title: `Title ${i}`,
  }));
}

describe('MeilisearchService.writeDocumentsInBatches', () => {
  test('makes no extra requests for a fully valid batch of 100 documents', async () => {
    const { service, indexed, addDocuments, waitForTask, logger } =
      createHarness({});

    await service.writeDocumentsInBatches(
      'programs',
      makeDocs(100),
      'add',
      100,
    );

    expect(indexed).toHaveLength(100);
    expect(addDocuments).toHaveBeenCalledTimes(1);
    expect(waitForTask).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  test('splits a batch of 100 with 1 invalid document, indexes the 99 valid ones, and logs the bad document at error', async () => {
    const { service, indexed, addDocuments, logger } = createHarness({
      badIds: new Set(['doc-42']),
      errorMessageForId: () =>
        'Index `programs`: internal: lone leading surrogate in hex escape at line 1 column 7.',
    });

    await service.writeDocumentsInBatches(
      'programs',
      makeDocs(100),
      'add',
      100,
    );

    expect(indexed).toHaveLength(99);
    expect(indexed.map((d) => d.id)).not.toContain('doc-42');
    expect(addDocuments.mock.calls.length).toBeLessThan(20);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: 'doc-42',
        indexName: 'programs',
        operation: 'add',
        error: expect.objectContaining({
          code: 'internal',
          message: expect.stringContaining('lone leading surrogate'),
        }),
      }),
      expect.any(String),
      'add',
      'doc-42',
      'programs',
      expect.stringContaining('lone leading surrogate'),
    );
  });

  test('isolates multiple invalid documents across a batch', async () => {
    const badIds = new Set(['doc-0', 'doc-17', 'doc-99']);
    const { service, indexed, logger } = createHarness({ badIds });

    await service.writeDocumentsInBatches(
      'programs',
      makeDocs(100),
      'add',
      100,
    );

    expect(indexed).toHaveLength(97);
    for (const id of badIds) {
      expect(indexed.map((d) => d.id)).not.toContain(id);
    }
    expect(logger.error).toHaveBeenCalledTimes(3);
    const loggedIds = logger.error.mock.calls.map(
      (call) => (call[0] as { documentId: string }).documentId,
    );
    expect(loggedIds).toEqual(['doc-0', 'doc-17', 'doc-99']);
  });

  test('only splits the failing chunk when multiple batches are submitted', async () => {
    const { service, indexed, addDocuments, logger } = createHarness({
      badIds: new Set(['doc-150']),
    });

    await service.writeDocumentsInBatches(
      'programs',
      makeDocs(250),
      'add',
      100,
    );

    expect(indexed).toHaveLength(249);
    expect(indexed.map((d) => d.id)).not.toContain('doc-150');
    // Batch 1 (100) and batch 3 (50) each take 1 call; batch 2 (100) splits by halving.
    expect(addDocuments.mock.calls.length).toBeLessThan(22);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  test('supports update operations and splits failed update batches', async () => {
    const { service, indexed, addDocuments, updateDocuments, logger } =
      createHarness({
        badIds: new Set(['doc-5']),
      });

    await service.writeDocumentsInBatches(
      'programs',
      makeDocs(20),
      'update',
      20,
    );

    expect(addDocuments).not.toHaveBeenCalled();
    expect(updateDocuments).toHaveBeenCalled();
    expect(indexed).toHaveLength(19);
    expect(indexed.map((d) => d.id)).not.toContain('doc-5');
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: 'doc-5',
        operation: 'update',
      }),
      expect.any(String),
      'update',
      'doc-5',
      'programs',
      expect.any(String),
    );
  });

  test('splits and retries on HTTP 4xx MeilisearchApiError', async () => {
    const { service, indexed, logger } = createHarness({
      badIds: new Set(['doc-3']),
      errorMode: 'api-400',
    });

    await service.writeDocumentsInBatches('programs', makeDocs(10), 'add', 10);

    expect(indexed).toHaveLength(9);
    expect(indexed.map((d) => d.id)).not.toContain('doc-3');
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: 'doc-3',
        error: expect.objectContaining({
          code: 'bad_request',
          message: 'invalid document doc-3',
        }),
      }),
      expect.any(String),
      'add',
      'doc-3',
      'programs',
      'bad_request: invalid document doc-3',
    );
  });

  test('rethrows transport errors without splitting', async () => {
    const { service, addDocuments, logger } = createHarness({
      errorMode: 'request-error',
    });

    await expect(
      service.writeDocumentsInBatches('programs', makeDocs(10), 'add', 10),
    ).rejects.toThrow(MeilisearchRequestError);

    expect(addDocuments).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  test('rethrows HTTP 5xx MeilisearchApiError without splitting', async () => {
    const { service, addDocuments, logger } = createHarness({
      errorMode: 'api-503',
    });

    await expect(
      service.writeDocumentsInBatches('programs', makeDocs(10), 'add', 10),
    ).rejects.toThrow(MeilisearchApiError);

    expect(addDocuments).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  test('warns and does not split when a task is canceled', async () => {
    const { service, addDocuments, logger } = createHarness({
      taskStatusOverride: 'canceled',
    });

    await service.writeDocumentsInBatches('programs', makeDocs(10), 'add', 10);

    expect(addDocuments).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  test('does nothing for an empty document list', async () => {
    const { service, addDocuments, waitForTask } = createHarness({});

    await service.writeDocumentsInBatches('programs', [], 'add', 100);

    expect(addDocuments).not.toHaveBeenCalled();
    expect(waitForTask).not.toHaveBeenCalled();
  });
});
