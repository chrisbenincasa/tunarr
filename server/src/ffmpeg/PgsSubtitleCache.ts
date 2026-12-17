import { Mutex } from 'async-mutex';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { globalOptions } from '../globals.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import { CacheFolderName } from '../util/constants.ts';
import { timeoutPromise } from '../util/index.ts';

const TuneInWaitMs = 1000;
const ExtractionTimeoutMs = 30_000;
const MaxCachedTracks = 16;
const MaxTrackBytes = 64 * 1024 * 1024;
const OpenFileGraceMs = 60_000;
const cacheFilesLock = new Mutex();
let pending: { file: string; result: Promise<string | undefined> } | undefined;

export function getCachedPgsSubtitle(
  source: string,
  streamIndex: number,
  ffmpegPath: string,
): Promise<string | undefined> {
  // A slow disk should not turn a missing subtitle into a failed tune.
  return timeoutPromise(
    findOrExtract(source, streamIndex, ffmpegPath),
    TuneInWaitMs,
  ).catch(() => undefined);
}

async function findOrExtract(
  source: string,
  streamIndex: number,
  ffmpegPath: string,
) {
  const key = await sourceKey(source, streamIndex);
  if (!key) return;

  const file = path.join(
    globalOptions().databaseDirectory,
    CacheFolderName,
    'pgs',
    `${key}.sup`,
  );
  // Eviction and marking a file for playback share the same lock.
  const exists = await cacheFilesLock.runExclusive(() => {
    const now = new Date();
    return fs.utimes(file, now, now).then(
      () => file,
      () => undefined,
    );
  });
  if (exists) return exists;

  // Share the same track's extraction and skip other misses while it runs.
  if (pending) return pending.file === file ? pending.result : undefined;
  const result = extract(source, streamIndex, ffmpegPath, file);
  pending = { file, result };
  try {
    return await result;
  } finally {
    pending = undefined;
  }
}

async function sourceKey(source: string, streamIndex: number) {
  const stat = await fs.stat(source, { bigint: true });
  if (!stat.isFile()) return;
  const identity = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs];
  return createHash('sha256')
    .update(JSON.stringify([source, streamIndex, identity.join(':')]))
    .digest('hex');
}

async function extract(
  source: string,
  streamIndex: number,
  ffmpegPath: string,
  file: string,
) {
  const folder = path.dirname(file);
  await fs.mkdir(folder, { recursive: true });

  // One extraction at a time lets us reuse this scratch file after a restart.
  const output = path.join(folder, '.extracting');
  try {
    // SUP and the original media must keep the same source clock for -isync.
    await new ChildProcessHelper().getStdout(
      ffmpegPath,
      [
        '-nostdin',
        '-y',
        '-v',
        'error',
        '-copyts',
        '-i',
        source,
        '-map',
        `0:${streamIndex}`,
        '-c:s',
        'copy',
        '-fs',
        String(MaxTrackBytes),
        '-f',
        'sup',
        output,
      ],
      { isPath: true, swallowError: false, timeout: ExtractionTimeoutMs },
    );
    const { size } = await fs.stat(output);
    if (
      size === 0 ||
      size >= MaxTrackBytes ||
      (await sourceKey(source, streamIndex)) !== path.basename(file, '.sup')
    ) {
      return;
    }
    return await cacheFilesLock.runExclusive(async () => {
      if (!(await makeCacheRoom(folder))) return;
      await fs.rename(output, file);
      return file;
    });
  } finally {
    await fs.rm(output, { force: true });
  }
}

async function makeCacheRoom(folder: string) {
  const tracks = (await fs.readdir(folder, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && entry.name.endsWith('.sup'),
  );
  if (tracks.length < MaxCachedTracks) return true;
  const files = await Promise.all(
    tracks.map(async (entry) => {
      const file = path.join(folder, entry.name);
      return { file, mtimeMs: (await fs.stat(file)).mtimeMs };
    }),
  );

  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  const stale = files.slice(0, files.length - MaxCachedTracks + 1);
  if (stale.some(({ mtimeMs }) => Date.now() - mtimeMs < OpenFileGraceMs)) {
    return false;
  }
  await Promise.all(stale.map(({ file }) => fs.rm(file, { force: true })));
  return true;
}
