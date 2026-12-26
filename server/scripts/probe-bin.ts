import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

const ANSI_RE = /\u001b\[[0-9;]*m/g;
const WORKER_READY_RE = /Worker (\d+) ready in (\d+) ms/;
const FATAL_PATTERNS = [
  /Cannot find module/i,
  /ERR_MODULE_NOT_FOUND/,
  /Worker \d+ exited with code/,
  /\bERROR\b.*(?:worker|migration|sqlite|better_sqlite3)/i,
];

function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate TCP port')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve(port);
        }
      });
    });
  });
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveMeilisearchPath(
  explicitPath: string | undefined,
  binaryPath: string,
): Promise<string> {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (!(await fileExists(resolved))) {
      throw new Error(`Meilisearch binary not found at ${resolved}`);
    }
    return resolved;
  }

  const binDir = path.dirname(binaryPath);
  const candidates = [
    path.join(binDir, `meilisearch-${os.platform()}-${os.arch()}`),
    path.join(binDir, `meilisearch-${os.platform()}-${os.arch()}.exe`),
    path.join(binDir, 'meilisearch.exe'),
    path.join(binDir, 'meilisearch'),
  ];

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate meilisearch binary. Checked: ${candidates.join(', ')}`,
  );
}

async function stageMeilisearch(
  sourcePath: string,
  probeDir: string,
): Promise<string> {
  const isWin = process.platform === 'win32';
  const stagedPath = path.join(
    probeDir,
    isWin ? 'meilisearch.exe' : 'meilisearch',
  );

  if (isWin) {
    // make-bin.ts downloads meilisearch-win-x64 without a .exe suffix; copying
    // to meilisearch.exe avoids Windows spawn/symlink issues.
    await fs.copyFile(sourcePath, stagedPath);
  } else {
    await fs.symlink(sourcePath, stagedPath);
  }

  return stagedPath;
}

async function terminateProcessTree(
  child: ReturnType<typeof spawn>,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  if (process.platform === 'win32') {
    if (child.pid !== undefined) {
      try {
        execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
          stdio: 'ignore',
        });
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

  child.kill('SIGTERM');
  const graceful = await Promise.race([
    exited.then(() => true),
    sleep(5_000).then(() => false),
  ]);

  if (!graceful) {
    child.kill('SIGKILL');
    await Promise.race([exited, sleep(2_000)]);
  }
}

async function main() {
  const args = await yargs(hideBin(process.argv))
    .scriptName('probe-bin')
    .option('binary', {
      type: 'string',
      demandOption: true,
      describe: 'Path to the built Tunarr binary',
    })
    .option('meilisearch', {
      type: 'string',
      describe: 'Path to the Meilisearch binary',
    })
    .option('workers', {
      type: 'number',
      default: 2,
      describe: 'Expected worker pool size',
    })
    .option('timeout', {
      type: 'number',
      default: 90_000,
      describe: 'Overall boot probe timeout in milliseconds',
    })
    .parseAsync();

  const binaryPath = path.resolve(args.binary);
  if (!(await fileExists(binaryPath))) {
    throw new Error(`Tunarr binary not found at ${binaryPath}`);
  }

  const stat = await fs.stat(binaryPath);
  const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
  console.log(`Probing binary: ${binaryPath} (${sizeMb} MB)`);

  const meilisearchSource = await resolveMeilisearchPath(
    args.meilisearch,
    binaryPath,
  );

  const probeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-probe-'));
  const dbDir = path.join(probeDir, 'db');
  await fs.mkdir(dbDir, { recursive: true });

  const stagedMeilisearch = await stageMeilisearch(meilisearchSource, probeDir);
  const serverPort = await getFreePort();
  const searchPort = await getFreePort();

  const logs: string[] = [];
  const fatalMatches: string[] = [];
  const readyWorkers = new Map<number, number>();
  let exitInfo: { code: number | null; signal: NodeJS.Signals | null } | null =
    null;

  const startedAt = performance.now();
  const deadline = startedAt + args.timeout;

  const child = spawn(
    binaryPath,
    [
      'server',
      '--port',
      String(serverPort),
      '--searchPort',
      String(searchPort),
      '--database',
      dbDir,
    ],
    {
      cwd: probeDir,
      env: {
        ...process.env,
        TUNARR_BIND_ADDR: '127.0.0.1',
        TUNARR_MEILISEARCH_PATH: stagedMeilisearch,
        TUNARR_USE_WORKER_POOL: 'true',
        TUNARR_WORKER_POOL_SIZE: String(args.workers),
        TUNARR_LOG_LEVEL: 'info',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  const handleChunk = (source: 'stdout' | 'stderr') => {
    let remainder = '';
    return (chunk: Buffer) => {
      remainder += chunk.toString('utf8');
      const lines = remainder.split(/\r?\n/);
      remainder = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = stripAnsi(rawLine);
        logs.push(`[${source}] ${line}`);

        const workerMatch = WORKER_READY_RE.exec(line);
        if (workerMatch) {
          const workerId = Number.parseInt(workerMatch[1]!, 10);
          const readyMs = Number.parseInt(workerMatch[2]!, 10);
          readyWorkers.set(workerId, readyMs);
        }

        for (const pattern of FATAL_PATTERNS) {
          if (pattern.test(line)) {
            fatalMatches.push(line);
            break;
          }
        }
      }
    };
  };

  child.stdout?.on('data', handleChunk('stdout'));
  child.stderr?.on('data', handleChunk('stderr'));
  child.on('exit', (code, signal) => {
    exitInfo = { code, signal };
  });

  const baseUrl = `http://127.0.0.1:${serverPort}`;

  const assertStillRunning = () => {
    if (exitInfo) {
      throw new Error(
        `Tunarr exited prematurely (code=${exitInfo.code}, signal=${exitInfo.signal})`,
      );
    }
    if (fatalMatches.length > 0) {
      throw new Error(`Fatal log detected: ${fatalMatches[0]}`);
    }
  };

  try {
    // 1. Wait for /api/version to respond 200.
    let versionPayload: Record<string, unknown> | null = null;
    while (performance.now() < deadline) {
      assertStillRunning();
      try {
        const res = await fetch(`${baseUrl}/api/version`);
        if (res.ok) {
          versionPayload = (await res.json()) as Record<string, unknown>;
          break;
        }
      } catch {
        // Server still starting up.
      }
      await sleep(250);
    }

    if (!versionPayload || typeof versionPayload.tunarr !== 'string') {
      throw new Error(
        `Timed out waiting for ${baseUrl}/api/version to return a valid JSON payload`,
      );
    }
    const httpReadyMs = Math.round(performance.now() - startedAt);
    console.log(
      `GET /api/version -> 200 (tunarr=${versionPayload.tunarr}, ${httpReadyMs} ms)`,
    );

    // 2. Verify /api/channels (exercises SQLite + better-sqlite3 + migrations).
    const channelsRes = await fetch(`${baseUrl}/api/channels`);
    if (channelsRes.status !== 200) {
      throw new Error(`GET /api/channels returned ${channelsRes.status}`);
    }
    const channelsBody: unknown = await channelsRes.json();
    if (!Array.isArray(channelsBody)) {
      throw new Error(
        `GET /api/channels did not return a JSON array: ${JSON.stringify(channelsBody)}`,
      );
    }
    console.log(`GET /api/channels -> 200 (${channelsBody.length} channels)`);

    // 3. Verify /web/ and SPA fallback /web/channels (exercises @fastify/static from snapshot).
    for (const webPath of ['/web/', '/web/channels']) {
      const res = await fetch(`${baseUrl}${webPath}`);
      const html = await res.text();
      if (res.status !== 200 || !/<!doctype html/i.test(html)) {
        throw new Error(
          `GET ${webPath} failed (status=${res.status}, length=${html.length})`,
        );
      }
      console.log(`GET ${webPath} -> 200 (${html.length} bytes HTML)`);
    }

    // 4. Wait for all configured workers to report ready.
    while (readyWorkers.size < args.workers && performance.now() < deadline) {
      assertStillRunning();
      await sleep(200);
    }

    assertStillRunning();
    if (readyWorkers.size < args.workers) {
      throw new Error(
        `Expected ${args.workers} workers ready, got ${readyWorkers.size}`,
      );
    }

    const workerSummary = [...readyWorkers.entries()]
      .sort(([a], [b]) => a - b)
      .map(([id, ms]) => `#${id}=${ms}ms`)
      .join(', ');
    console.log(
      `Workers ready: ${readyWorkers.size}/${args.workers} (${workerSummary})`,
    );
    console.log('Boot probe passed.');
  } catch (err) {
    console.error('Boot probe failed:', err);
    console.error('--- Captured Tunarr output ---');
    console.error(logs.join('\n'));
    console.error('--- End captured output ---');
    process.exitCode = 1;
  } finally {
    await terminateProcessTree(child);
    await fs.rm(probeDir, { recursive: true, force: true }).catch(() => {
      // Ignore cleanup races on Windows file locks.
    });
  }
}

await main();
