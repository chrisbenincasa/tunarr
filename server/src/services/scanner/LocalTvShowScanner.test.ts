import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { LocalScanContext } from './FileSystemScanner.ts';
import { LocalTvShowScanner } from './LocalTvShowScanner.ts';

type HandleEpisodeFile = (
  context: LocalScanContext,
  show: unknown,
  season: unknown,
  episodeDirent: Dirent,
  folderId: string,
  episodeNumber?: number,
) => Promise<void>;

type ScannerInternals = {
  scanEpisodes(
    context: LocalScanContext,
    show: unknown,
    season: unknown,
    seasonDirent: Dirent,
    folderId: string,
  ): Promise<void>;
  handleEpisodeFile: HandleEpisodeFile;
};

describe('LocalTvShowScanner', () => {
  let libraryDir: string;

  beforeEach(async () => {
    libraryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-tvscan-'));
  });

  afterEach(async () => {
    await fs.rm(libraryDir, { recursive: true, force: true });
  });

  test('scan an episode-only file name inside a season folder', async () => {
    const seasonDir = path.join(libraryDir, 'Season 03');
    await fs.mkdir(seasonDir);
    await fs.writeFile(path.join(seasonDir, 'Show.E259.720p.mkv'), '');

    const seasonDirent = (
      await fs.readdir(libraryDir, { withFileTypes: true })
    ).find((dirent) => dirent.name === 'Season 03');
    if (!seasonDirent) {
      throw new Error('Season folder missing from the test library');
    }

    const scanner = new LocalTvShowScanner(
      ...(Array.from(
        { length: 13 },
        () => ({}),
      ) as unknown as ConstructorParameters<typeof LocalTvShowScanner>),
    );
    const internals = scanner as unknown as ScannerInternals;

    // Let the first call parse the file name, and record the per-episode call
    // it makes instead of probing the empty file.
    const parseFileName = internals.handleEpisodeFile.bind(scanner);
    const scanned: Array<{ name: string; season: unknown; episode: number }> =
      [];
    internals.handleEpisodeFile = vi.fn<HandleEpisodeFile>(
      (context, show, season, dirent, folderId, episodeNumber) => {
        if (episodeNumber === undefined) {
          return parseFileName(context, show, season, dirent, folderId);
        }
        scanned.push({ name: dirent.name, season, episode: episodeNumber });
        return Promise.resolve();
      },
    );

    const season = { uuid: 'season-3', index: 3 };
    await internals.scanEpisodes(
      {} as LocalScanContext,
      {},
      season,
      seasonDirent,
      'folder-1',
    );

    expect(scanned).toEqual([
      { name: 'Show.E259.720p.mkv', season, episode: 259 },
    ]);
  });
});
