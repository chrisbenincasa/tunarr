import type { ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const ANSI_RE = /\u001b\[[0-9;]*m/g;
const WORKER_READY_RE = /Worker (\d+) ready in (\d+) ms/;
const FATAL_PATTERNS = [
  /Cannot find module/i,
  /ERR_MODULE_NOT_FOUND/,
  /Worker \d+ exited \(code = \d+\)/,
  /Worker \d+ errored out/,
  /Worker exited with code \d+/,
  /\bERROR\b.*(?:worker|migration|sqlite|better_sqlite3)/i,
];

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function parseWorkerReadyLine(
  line: string,
): { workerId: number; readyMs: number } | undefined {
  const match = WORKER_READY_RE.exec(line);
  if (!match) {
    return;
  }

  const [, idStr, msStr] = match;
  if (!idStr || !msStr) {
    return;
  }

  const workerId = Number.parseInt(idStr, 10);
  const readyMs = Number.parseInt(msStr, 10);
  if (Number.isNaN(workerId) || Number.isNaN(readyMs)) {
    return;
  }

  return { workerId, readyMs };
}

export function isFatalLogLine(line: string): boolean {
  return FATAL_PATTERNS.some((pattern) => pattern.test(line));
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function makeBinOsName(platform: NodeJS.Platform): string {
  if (platform === 'darwin') {
    return 'macos';
  }
  if (platform === 'win32') {
    return 'win';
  }
  return platform;
}

export function meilisearchCandidates(
  binaryPath: string,
  platform: NodeJS.Platform = os.platform(),
  arch: string = os.arch(),
): string[] {
  const binDir = path.dirname(binaryPath);
  const makeBinOs = makeBinOsName(platform);
  const names = [
    `meilisearch-${makeBinOs}-${arch}`,
    `meilisearch-${makeBinOs}-${arch}.exe`,
  ];

  if (makeBinOs !== platform) {
    names.push(
      `meilisearch-${platform}-${arch}`,
      `meilisearch-${platform}-${arch}.exe`,
    );
  }

  names.push('meilisearch.exe', 'meilisearch');

  return [...new Set(names)].map((name) => path.join(binDir, name));
}

export async function resolveMeilisearchPath(
  explicitPath: string | undefined,
  binaryPath: string,
  platform: NodeJS.Platform = os.platform(),
  arch: string = os.arch(),
): Promise<string> {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (!(await fileExists(resolved))) {
      throw new Error(`Meilisearch binary not found at ${resolved}`);
    }
    return resolved;
  }

  const candidates = meilisearchCandidates(binaryPath, platform, arch);

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate meilisearch binary. Checked: ${candidates.join(', ')}`,
  );
}

export async function fetchWithDeadline(
  url: string,
  deadline: number,
  fetchFn: typeof fetch = fetch,
  nowFn: () => number = () => performance.now(),
): Promise<Response> {
  const remainingMs = Math.ceil(deadline - nowFn());
  if (remainingMs <= 0) {
    throw new Error(`Timed out before requesting ${url}`);
  }

  return await fetchFn(url, {
    signal: AbortSignal.timeout(remainingMs),
  });
}

export type TerminableProcess = Pick<
  ChildProcess,
  'pid' | 'exitCode' | 'signalCode' | 'kill'
> & {
  once(event: 'exit', listener: () => void): unknown;
};

export function signalProcessGroup(
  child: Pick<TerminableProcess, 'pid' | 'kill'>,
  signal: NodeJS.Signals,
  killProcess: typeof process.kill = process.kill,
): void {
  try {
    if (child.pid !== undefined) {
      killProcess(-child.pid, signal);
      return;
    }
  } catch {
    // Fall back to signaling the child directly if the process group is gone.
  }

  try {
    child.kill(signal);
  } catch {
    // Process already exited.
  }
}

export type TerminateProcessTreeOptions = {
  platform?: NodeJS.Platform;
  gracefulTimeoutMs?: number;
  killTimeoutMs?: number;
  killProcess?: typeof process.kill;
  execTaskkill?: (pid: number) => void;
};

export async function terminateProcessTree(
  child: TerminableProcess,
  options: TerminateProcessTreeOptions = {},
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  const platform = options.platform ?? process.platform;
  const gracefulTimeoutMs = options.gracefulTimeoutMs ?? 5_000;
  const killTimeoutMs = options.killTimeoutMs ?? 2_000;
  const killProcess = options.killProcess ?? process.kill;
  const execTaskkill =
    options.execTaskkill ??
    ((pid: number) => {
      execFileSync('taskkill', ['/pid', String(pid), '/t', '/f'], {
        stdio: 'ignore',
      });
    });

  if (platform === 'win32') {
    if (child.pid !== undefined) {
      try {
        execTaskkill(child.pid);
      } catch {
        child.kill();
      }
    } else {
      child.kill();
    }
    return;
  }

  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
  });

  signalProcessGroup(child, 'SIGTERM', killProcess);
  const graceful = await Promise.race([
    exited.then(() => true),
    sleep(gracefulTimeoutMs).then(() => false),
  ]);

  if (!graceful) {
    signalProcessGroup(child, 'SIGKILL', killProcess);
    await Promise.race([exited, sleep(killTimeoutMs)]);
  }
}
