import { injectable } from 'inversify';
import { pathToFileURL } from 'node:url';
import { Worker, type WorkerOptions } from 'node:worker_threads';
import { container } from '../container.ts';
import { globalOptions, serverOptions } from '../globals.ts';
import { isDev } from '../util/index.ts';
import { MeilisearchService } from './MeilisearchService.ts';

@injectable()
export class TunarrSubprocessService {
  constructor() {}

  createWorker(opts: WorkerOptions = {}) {
    return new TsWorker(process.argv[1]!, {
      ...opts,
      argv: workerArgv(),
    });
  }
}

/**
 * Builds the argv a worker is started with.
 *
 * The global options must be passed as real flags, not only through
 * `workerData`. A worker re-executes the CLI entry point, and its yargs
 * middleware calls `setGlobalOptions` — which is `once()`-guarded — before any
 * command handler runs. Whatever the middleware resolves is therefore final. If
 * the database directory is not on the worker's argv, yargs falls back to its
 * default (`TUNARR_DATABASE_PATH` or the platform default) and the worker
 * opens, migrates and writes to a completely different database than the server
 * that spawned it.
 */
function workerArgv(): string[] {
  const opts = globalOptions();
  const argv = [
    '--hide_banner',
    'start-worker',
    '--database',
    opts.databaseDirectory,
  ];

  // Omitted when unset. The worker then resolves the level the same way the
  // server did, from the environment or the logger default. Forwarding a
  // concrete level here would override that.
  if (opts.log_level !== undefined) {
    argv.push('--log_level', opts.log_level);
  }

  return argv;
}

const SNAPSHOT_PATH_RE = /^(?:[A-Za-z]:)?[/\\]snapshot(?:[/\\]|$)/;

/**
 * Returns true if `entryPath` points inside a `@yao-pkg/pkg` virtual snapshot
 * filesystem (POSIX `/snapshot/...` or Windows `C:\snapshot\...` /
 * `V:\snapshot\...`, with either slash).
 */
export function isSnapshotPath(entryPath: string): boolean {
  return SNAPSHOT_PATH_RE.test(entryPath);
}

/**
 * Converts the entry script path into a URL for ESM `import()` (dev mode) or
 * non-snapshot `Worker` invocations.
 *
 * Must not be `new URL(entryPath, import.meta.url)`. `process.argv[1]` is a
 * filesystem path, not a URL, and on Windows an absolute one begins with a
 * drive letter: `new URL('C:\\Tunarr\\bundle.cjs', base)` parses `C:` as the
 * scheme and yields a `c:` URL rather than resolving against the base at all.
 * Worker rejects that, so the packaged Windows build could never spawn a
 * worker. `pathToFileURL` does the platform-correct conversion.
 */
export function workerEntryUrl(entryPath: string): URL {
  return pathToFileURL(entryPath);
}

/**
 * Returns the entry script argument to pass to `new Worker(...)` in non-dev
 * mode.
 *
 * Inside a `@yao-pkg/pkg` snapshot, returns the raw string path so pkg's SEA
 * `Worker` patch (`sea-bootstrap-core.js`) intercepts it — that patch only
 * checks `typeof filename === 'string' && insideSnapshot(filename)` and falls
 * through to unpatched `Worker` for `URL` instances, which fails with
 * `Cannot find module '/snapshot/...'`. Standard `pkg` and Node's `Worker` also
 * accept snapshot string paths directly on both POSIX and Windows.
 *
 * Outside a snapshot, returns a `file:` URL via `workerEntryUrl`.
 */
export function workerEntry(entryPath: string): string | URL {
  if (isSnapshotPath(entryPath)) {
    return entryPath;
  }
  return workerEntryUrl(entryPath);
}

class TsWorker extends Worker {
  constructor(filename: string, options: WorkerOptions = {}) {
    options.workerData ??= {
      serverOptions: {
        ...serverOptions(),
        searchPort: container
          .get<MeilisearchService>(MeilisearchService)
          .getPort(),
      },
    };

    if (isDev) {
      super(
        `import('tsx/esm/api').then(({ register }) => { register(); import('${workerEntryUrl(filename).href}') })`,
        {
          ...options,
          eval: true,
        },
      );
    } else {
      super(workerEntry(filename), options);
    }
  }
}
