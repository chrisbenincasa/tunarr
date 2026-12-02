import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerReply } from '../types/worker_schemas.ts';

const { fakeLogger, postMessageSpy } = vi.hoisted(() => {
  const fakeLogger = {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    child: () => fakeLogger,
  };
  const postMessageSpy = vi.fn();
  return { fakeLogger, postMessageSpy };
});

vi.mock('worker_threads', () => ({
  parentPort: {
    postMessage: postMessageSpy,
    on: vi.fn(),
  },
}));

vi.mock('../util/logging/LoggerFactory.ts', () => ({
  LoggerFactory: { child: () => fakeLogger, root: fakeLogger },
}));

import { extractRequestId, TunarrWorker } from './TunarrWorker.ts';

describe('TunarrWorker request parse error handling', () => {
  beforeEach(() => {
    postMessageSpy.mockClear();
    fakeLogger.error.mockClear();
  });

  it('extracts non-empty string requestId from raw messages', () => {
    expect(extractRequestId({ requestId: 'req-123', type: 'status' })).toBe(
      'req-123',
    );
    expect(extractRequestId({ requestId: '' })).toBeUndefined();
    expect(extractRequestId({ requestId: 42 })).toBeUndefined();
    expect(extractRequestId(null)).toBeUndefined();
    expect(extractRequestId('not-an-object')).toBeUndefined();
  });

  it('replies immediately with a WorkerErrorReply when parsing fails on a message with requestId', () => {
    const worker = new TunarrWorker({} as never, {} as never);
    const requestId = 'b9eff576-4284-4f90-9750-de1e34b5c49c';

    // Non-integer endTime triggers WorkerRequest.safeParse failure (as in #2602).
    worker.handleMessage({
      requestId,
      type: 'schedule-slots',
      request: {
        type: 'channel',
        channelId: 'chan-1',
        schedule: {
          type: 'random',
          maxDays: 1,
          flexPreference: 'distribute',
          padMs: 1,
          padStyle: 'slot',
          randomDistribution: 'uniform',
          slots: [],
        },
        endTime: 1_700_000_000_000.733,
      },
    });

    expect(fakeLogger.error).toHaveBeenCalledOnce();
    expect(postMessageSpy).toHaveBeenCalledOnce();
    const reply = postMessageSpy.mock.calls[0]?.[0] as WorkerReply;
    expect(reply.type).toBe('error');
    if (reply.type === 'error') {
      expect(reply.requestId).toBe(requestId);
      expect(reply.message).toContain('endTime');
    }
  });

  it('does not post a reply when a malformed message has no requestId', () => {
    const worker = new TunarrWorker({} as never, {} as never);

    worker.handleMessage({ type: 'unknown' });

    expect(fakeLogger.error).toHaveBeenCalledOnce();
    expect(postMessageSpy).not.toHaveBeenCalled();
  });
});
