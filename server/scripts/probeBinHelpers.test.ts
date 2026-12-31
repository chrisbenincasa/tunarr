import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import type { TerminableProcess } from './probeBinHelpers.ts';
import {
  fetchWithDeadline,
  isFatalLogLine,
  meilisearchCandidates,
  parseWorkerReadyLine,
  resolveMeilisearchPath,
  stripAnsi,
  terminateProcessTree,
} from './probeBinHelpers.ts';

describe('stripAnsi', () => {
  test('removes ANSI color escape sequences', () => {
    expect(stripAnsi('\u001b[32mINFO\u001b[0m: Worker 0 ready in 120 ms')).toBe(
      'INFO: Worker 0 ready in 120 ms',
    );
  });
});

describe('parseWorkerReadyLine', () => {
  test('extracts worker id and startup duration', () => {
    expect(
      parseWorkerReadyLine('2026-12-24 INFO: Worker 1 ready in 342 ms'),
    ).toEqual({
      workerId: 1,
      readyMs: 342,
    });
  });

  test('returns undefined for unrelated log lines', () => {
    expect(parseWorkerReadyLine('Tunarr server listening on 8000')).toBe(
      undefined,
    );
  });
});

describe('isFatalLogLine', () => {
  test.each([
    'Error: Cannot find module "./worker.cjs"',
    'ERR_MODULE_NOT_FOUND: /snapshot/worker.js',
    'WARN: Worker 0 exited (code = 1). Restarting in 500 ms (attempt 1/5).',
    'ERROR: Worker 1 exited (code = 1) and failed to start 5 times in a row. Giving up on this worker.',
    'ERROR: Worker 0 errored out',
    'Error: Worker exited with code 1',
    'ERROR: Failed to run migration 0001',
    'ERROR: better_sqlite3 native binding not found',
  ])('flags fatal line: %s', (line) => {
    expect(isFatalLogLine(line)).toBe(true);
  });

  test.each([
    'INFO: Worker 0 ready in 150 ms',
    'DEBUG: Worker 0 exited during shutdown.',
    'INFO: Tunarr server ready',
  ])('ignores non-fatal line: %s', (line) => {
    expect(isFatalLogLine(line)).toBe(false);
  });
});

describe('meilisearchCandidates', () => {
  test('checks make-bin naming first on macOS and Windows', () => {
    expect(
      meilisearchCandidates('/repo/bin/tunarr-macos-arm64', 'darwin', 'arm64'),
    ).toEqual([
      '/repo/bin/meilisearch-macos-arm64',
      '/repo/bin/meilisearch-macos-arm64.exe',
      '/repo/bin/meilisearch-darwin-arm64',
      '/repo/bin/meilisearch-darwin-arm64.exe',
      '/repo/bin/meilisearch.exe',
      '/repo/bin/meilisearch',
    ]);

    expect(
      meilisearchCandidates('/repo/bin/tunarr-win-x64.exe', 'win32', 'x64'),
    ).toEqual([
      '/repo/bin/meilisearch-win-x64',
      '/repo/bin/meilisearch-win-x64.exe',
      '/repo/bin/meilisearch-win32-x64',
      '/repo/bin/meilisearch-win32-x64.exe',
      '/repo/bin/meilisearch.exe',
      '/repo/bin/meilisearch',
    ]);
  });

  test('does not duplicate candidates on Linux', () => {
    expect(
      meilisearchCandidates('/repo/bin/tunarr-linux-x64', 'linux', 'x64'),
    ).toEqual([
      '/repo/bin/meilisearch-linux-x64',
      '/repo/bin/meilisearch-linux-x64.exe',
      '/repo/bin/meilisearch.exe',
      '/repo/bin/meilisearch',
    ]);
  });
});

describe('resolveMeilisearchPath', () => {
  test('auto-discovers make-bin macos binary next to tunarr binary', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'probe-bin-test-'));
    try {
      const tunarrBin = path.join(tmpDir, 'tunarr-macos-arm64');
      const meiliBin = path.join(tmpDir, 'meilisearch-macos-arm64');
      await fs.writeFile(tunarrBin, '');
      await fs.writeFile(meiliBin, '');

      const resolved = await resolveMeilisearchPath(
        undefined,
        tunarrBin,
        'darwin',
        'arm64',
      );
      expect(resolved).toBe(meiliBin);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('throws when explicit path does not exist', async () => {
    await expect(
      resolveMeilisearchPath('/nonexistent/meilisearch', '/bin/tunarr'),
    ).rejects.toThrow(/Meilisearch binary not found/);
  });
});

describe('fetchWithDeadline', () => {
  test('passes an AbortSignal bounded by remaining deadline', async () => {
    let receivedSignal: AbortSignal | null | undefined;
    const mockFetch = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) => {
        receivedSignal = init?.signal;
        return Promise.resolve(new Response('ok', { status: 200 }));
      },
    ) as unknown as typeof fetch;

    const res = await fetchWithDeadline(
      'http://127.0.0.1:8000/api/version',
      1_500,
      mockFetch,
      () => 1_000,
    );

    expect(res.status).toBe(200);
    expect(receivedSignal).toBeInstanceOf(AbortSignal);
  });

  test('throws immediately when the deadline has already expired', async () => {
    const mockFetch = vi.fn() as unknown as typeof fetch;

    await expect(
      fetchWithDeadline(
        'http://127.0.0.1:8000/api/version',
        1_000,
        mockFetch,
        () => 1_000,
      ),
    ).rejects.toThrow(/Timed out before requesting/);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('terminateProcessTree', () => {
  function createMockChild(
    pid = 4242,
    exitCode: number | null = null,
  ): TerminableProcess & EventEmitter {
    const emitter = new EventEmitter();
    return Object.assign(emitter, {
      pid,
      exitCode,
      signalCode: null as NodeJS.Signals | null,
      kill: vi.fn(() => true),
    });
  }

  test('signals the POSIX process group with SIGTERM and stops when it exits', async () => {
    const child = createMockChild(4242);
    const signals: Array<[number, NodeJS.Signals | number | undefined]> = [];
    const killProcess = ((pid: number, sig?: NodeJS.Signals | number) => {
      signals.push([pid, sig]);
      if (sig === 'SIGTERM') {
        queueMicrotask(() => child.emit('exit', 0, 'SIGTERM'));
      }
      return true;
    }) as typeof process.kill;

    await terminateProcessTree(child, {
      platform: 'linux',
      gracefulTimeoutMs: 50,
      killTimeoutMs: 50,
      killProcess,
    });

    expect(signals).toEqual([[-4242, 'SIGTERM']]);
    expect(child.kill).not.toHaveBeenCalled();
  });

  test('escalates to SIGKILL on the POSIX process group if graceful shutdown times out', async () => {
    const child = createMockChild(5150);
    const signals: Array<[number, NodeJS.Signals | number | undefined]> = [];
    const killProcess = ((pid: number, sig?: NodeJS.Signals | number) => {
      signals.push([pid, sig]);
      if (sig === 'SIGKILL') {
        queueMicrotask(() => child.emit('exit', null, 'SIGKILL'));
      }
      return true;
    }) as typeof process.kill;

    await terminateProcessTree(child, {
      platform: 'linux',
      gracefulTimeoutMs: 10,
      killTimeoutMs: 50,
      killProcess,
    });

    expect(signals).toEqual([
      [-5150, 'SIGTERM'],
      [-5150, 'SIGKILL'],
    ]);
  });

  test('uses taskkill on Windows', async () => {
    const child = createMockChild(9999);
    const execTaskkill = vi.fn();

    await terminateProcessTree(child, {
      platform: 'win32',
      execTaskkill,
    });

    expect(execTaskkill).toHaveBeenCalledWith(9999);
    expect(child.kill).not.toHaveBeenCalled();
  });

  test('does nothing if child already exited', async () => {
    const child = createMockChild(1234, 0);
    const killProcess = vi.fn() as unknown as typeof process.kill;

    await terminateProcessTree(child, {
      platform: 'linux',
      killProcess,
    });

    expect(killProcess).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
  });
});
