import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LocalFolderCanonicalizer } from '../LocalFolderCanonicalizer.ts';
import { Result } from '../../types/result.ts';
import type { LocalScanContext } from './FileSystemScanner.ts';
import { LocalTvShowScanner } from './LocalTvShowScanner.ts';

type Internals = {
  scanShowFolder(dir: Dirent, context: LocalScanContext): Promise<void>;
  loadTvMetadataFromNfo: unknown;
  scanShowArtwork: unknown;
  scanEpisodes: unknown;
};

describe('LocalTvShowScanner unchanged show folders', () => {
  let libraryDir: string;
  let childDir: string;
  let file: string;

  beforeEach(async () => {
    libraryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-show-'));
    childDir = path.join(libraryDir, 'Name', 'Season 01');
    await fs.mkdir(path.join(childDir, 'Extra'), { recursive: true });
    file = path.join(childDir, 'Extra', 'S01E01.mkv');
    await fs.writeFile(file, 'a');
  });

  afterEach(async () => {
    await fs.rm(libraryDir, { recursive: true, force: true });
  });

  function setup() {
    const folders = new Map<string, { uuid: string; canonicalId: string }>();
    const groupings = new Map<string, { title: string; externalKey: string }>();
    const localMediaDB = {
      findFolder: vi.fn(async (_: unknown, p: string) => folders.get(p)),
      upsertFolder: vi.fn(
        async (_l: unknown, _p: unknown, p: string, canonicalId: string) => {
          const isNew = !folders.has(p);
          if (isNew) {
            folders.set(p, { uuid: p, canonicalId });
          }
          return { isNew, folder: folders.get(p) };
        },
      ),
      setCanonicalId: vi.fn(async (uuid: string, canonicalId: string) => {
        folders.set(uuid, { uuid, canonicalId });
      }),
    };
    // Like the real upsert: an existing row is matched by title, and keeps the
    // path it was first stored under.
    const programDB = {
      getLocalProgramGrouping: vi.fn(
        async (
          _ms: unknown,
          _lib: unknown,
          _type: unknown,
          match: { externalKey?: string; title?: string },
        ) =>
          [...groupings.values()].find((g) =>
            match.externalKey
              ? g.externalKey === match.externalKey
              : g.title === match.title,
          ),
      ),
      upsertProgramGrouping: vi.fn(
        async (dao: { programGrouping: { type: string; path: string } }) => {
          const { type, path: p } = dao.programGrouping;
          if (type === 'show' && groupings.size === 0) {
            groupings.set(p, {
              uuid: 'g-1',
              type,
              title: 'Name',
              canonicalId: 'c',
              externalKey: p,
              externalIds: [],
              genres: [{ genre: { name: 'Old' } }],
            });
          }
          return { entity: { uuid: 'g-1' } };
        },
      ),
      upsertProgramGroupingGenres: vi.fn(),
    };
    const minter =
      (type: string) =>
      (_s: unknown, _l: unknown, item: { externalId: string }) => ({
        programGrouping: { type, path: item.externalId },
        artwork: [],
      });
    const groupingMinter = {
      mintForMediaSourceArtist: minter('artist'),
      mintForMediaSourceShow: minter('show'),
      mintSeason: minter('season'),
    };
    const searchService = {
      indexShow: vi.fn(),
      indexSeason: vi.fn(),
      updatePrograms: vi.fn(),
    };
    const args = [
      new LocalFolderCanonicalizer(),
      localMediaDB,
      {},
      {},
      groupingMinter,
      {},
      {},
      {},
      searchService,
      programDB,
      { getCanonicalId: () => 'c' },
      {},
      {},
    ] as unknown as ConstructorParameters<typeof LocalTvShowScanner>;
    const scanner = new LocalTvShowScanner(...args);
    const internals = scanner as unknown as Internals;
    internals.loadTvMetadataFromNfo = vi.fn(async () =>
      Result.success({ title: 'Name' }),
    );
    internals.scanShowArtwork = vi.fn(async () => Result.success(undefined));
    const scanChild = vi.fn(async () => Result.success({ genres: [] }));
    internals.scanEpisodes = scanChild;
    (scanner as unknown as { scanSeasonArtwork: unknown }).scanSeasonArtwork =
      vi.fn(async () => Result.success(undefined));

    const context = {
      mediaSource: { uuid: 'ms-1', type: 'local' },
      library: { uuid: 'lib-1', externalKey: libraryDir },
      force: false,
    } as unknown as LocalScanContext;
    const scan = async () => {
      for (const entry of await fs.readdir(libraryDir, {
        withFileTypes: true,
      })) {
        await internals.scanShowFolder(entry, context);
      }
    };
    return { scan, scanChild, programDB, groupings, searchService };
  }

  const parentUpserts = (programDB: ReturnType<typeof setup>['programDB']) =>
    programDB.upsertProgramGrouping.mock.calls.filter(
      ([dao]) => dao.programGrouping.type === 'show',
    ).length;

  test('a second scan with no changes skips parent and child', async () => {
    const { scan, scanChild, programDB } = setup();
    await scan();
    await scan();
    expect(scanChild).toHaveBeenCalledTimes(1);
    expect(parentUpserts(programDB)).toBe(1);
  });

  test('an in-place edit rescans the child but not the parent', async () => {
    const { scan, scanChild, programDB } = setup();
    await scan();
    await fs.utimes(file, new Date(), new Date(Date.now() + 60_000));
    await scan();
    expect(scanChild).toHaveBeenCalledTimes(2);
    expect(parentUpserts(programDB)).toBe(1);
  });

  test('a file added deeper down rescans the child', async () => {
    const { scan, scanChild } = setup();
    await fs.mkdir(path.join(childDir, 'Extra', 'Sub'));
    await scan();
    await fs.writeFile(path.join(childDir, 'Extra', 'Sub', 'S01E01.mkv'), 'b');
    await scan();
    expect(scanChild).toHaveBeenCalledTimes(2);
  });

  test('hidden entries and ignored folders do not count', async () => {
    const { scan, scanChild } = setup();
    const ignored = path.join(childDir, 'Ignored');
    await fs.mkdir(ignored);
    await fs.writeFile(path.join(ignored, '.tunarrignore'), '');
    await fs.writeFile(path.join(ignored, 'S01E01.mkv'), 'a');
    await fs.writeFile(path.join(childDir, '.hidden'), 'a');
    await scan();
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(path.join(ignored, 'S01E01.mkv'), later, later);
    await fs.utimes(path.join(childDir, '.hidden'), later, later);
    await scan();
    expect(scanChild).toHaveBeenCalledTimes(1);
  });

  test('scans the parent again when its grouping is missing', async () => {
    const { scan, scanChild, programDB, groupings } = setup();
    await scan();
    groupings.clear();
    await scan();
    expect(parentUpserts(programDB)).toBe(2);
    expect(scanChild).toHaveBeenCalledTimes(2);
  });

  test('a renamed parent folder is skipped again once rescanned', async () => {
    const { scan, scanChild, programDB } = setup();
    await scan();
    await fs.rename(
      path.join(libraryDir, 'Name'),
      path.join(libraryDir, 'Renamed'),
    );
    await scan();
    const upserts = parentUpserts(programDB);
    const scans = scanChild.mock.calls.length;
    await scan();
    expect(parentUpserts(programDB)).toBe(upserts);
    expect(scanChild).toHaveBeenCalledTimes(scans);
  });

  test('two folders with the same title are both skipped', async () => {
    const { scan, scanChild, programDB } = setup();
    await fs.cp(
      path.join(libraryDir, 'Name'),
      path.join(libraryDir, 'Name (copy)'),
      { recursive: true },
    );
    await scan();
    const upserts = parentUpserts(programDB);
    const scans = scanChild.mock.calls.length;
    await scan();
    expect(parentUpserts(programDB)).toBe(upserts);
    expect(scanChild).toHaveBeenCalledTimes(scans);
  });

  test('a subfolder that cannot be read does not stop the scan', async () => {
    const { scan, scanChild } = setup();
    const readdir = fs.readdir.bind(fs);
    const spy = vi
      .spyOn(fs, 'readdir')
      .mockImplementation(((p: string, options: never) =>
        p.endsWith('Extra')
          ? Promise.reject(new Error('EACCES'))
          : readdir(p, options)) as never);
    await scan();
    spy.mockRestore();
    expect(scanChild).toHaveBeenCalledTimes(1);
  });
});
