import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as globals from '../globals.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import { getCachedPgsSubtitle } from './PgsSubtitleCache.ts';

let folder: string;
let movie: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-pgs-test-'));
  movie = path.join(folder, 'film.mkv');
  await fs.writeFile(movie, 'source');
  vi.spyOn(globals, 'globalOptions').mockReturnValue({
    databaseDirectory: folder,
  } as ReturnType<typeof globals.globalOptions>);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(folder, { recursive: true, force: true });
});

test('extracts the selected binary track once for concurrent tunes and rebuilds it on replacement', async () => {
  const bitmap = Buffer.from([0x50, 0x47, 0, 1]);
  const extract = vi
    .spyOn(ChildProcessHelper.prototype, 'getStdout')
    .mockImplementation(async (_executable, args) => {
      expect(args).toContain('-copyts');
      expect(args).toContain('0:3');
      expect(args).toContain('-y');
      expect(args.slice(-3, -1)).toEqual(['-f', 'sup']);
      await fs.writeFile(args.at(-1)!, bitmap);
      return '';
    });

  const [first, next] = await Promise.all([
    getCachedPgsSubtitle(movie, 3, 'ffmpeg'),
    getCachedPgsSubtitle(movie, 3, 'ffmpeg'),
  ]);
  expect(first).toBeDefined();
  expect(first).toBe(next);
  expect(await fs.readFile(first!)).toEqual(bitmap);
  expect(await getCachedPgsSubtitle(movie, 3, 'ffmpeg')).toBe(first);
  expect(extract).toHaveBeenCalledTimes(1);

  await fs.writeFile(movie, 'different source');
  expect(await getCachedPgsSubtitle(movie, 3, 'ffmpeg')).not.toBe(first);
  expect(extract).toHaveBeenCalledTimes(2);
});

test('cleans partial tracks and falls back when extraction fails', async () => {
  vi.spyOn(ChildProcessHelper.prototype, 'getStdout').mockImplementation(
    async (_executable, args) => {
      await fs.writeFile(args.at(-1)!, 'partial');
      throw Error('extraction failed');
    },
  );

  expect(await getCachedPgsSubtitle(movie, 3, 'ffmpeg')).toBeUndefined();
  expect(await fs.readdir(path.join(folder, 'cache', 'pgs'))).toEqual([]);
});
