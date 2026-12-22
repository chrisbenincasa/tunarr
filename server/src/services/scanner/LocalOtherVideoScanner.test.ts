import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { LocalMediaDB } from '../../db/LocalMediaDB.ts';
import type { IProgramDB } from '../../db/interfaces/IProgramDB.ts';
import type { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type { MediaSourceWithRelations } from '../../db/schema/derivedTypes.ts';
import type { MediaSourceLibrary } from '../../db/schema/MediaSourceLibrary.ts';
import { LocalFolderCanonicalizer } from '../LocalFolderCanonicalizer.ts';
import type { MeilisearchService } from '../MeilisearchService.ts';
import type { LocalScanContext } from './FileSystemScanner.ts';
import { LocalOtherVideoScanner } from './LocalOtherVideoScanner.ts';
import type { MediaSourceProgressService } from './MediaSourceProgressService.ts';

describe('LocalOtherVideoScanner', () => {
  let libraryDir: string;
  let context: LocalScanContext;

  beforeEach(async () => {
    libraryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-ovscan-'));
    context = {
      mediaSource: { uuid: 'ms-1' } as MediaSourceWithRelations,
      library: {
        uuid: 'lib-1',
        externalKey: libraryDir,
      } as MediaSourceLibrary,
      force: false,
      percentMin: 0,
      percentCompleteMultiplier: 1,
    };
  });

  afterEach(async () => {
    await fs.rm(libraryDir, { recursive: true, force: true });
  });

  function createScanner(
    localMediaDB = {
      findFolder: vi.fn().mockResolvedValue(undefined),
      upsertFolder: vi.fn().mockResolvedValue({
        isNew: true,
        folder: { uuid: 'folder-1' },
      }),
    } as unknown as LocalMediaDB,
  ) {
    const programDB = {
      getProgramInfoForMediaSourceLibrary: vi.fn().mockResolvedValue({}),
      updateProgramsState: vi.fn().mockResolvedValue(undefined),
    };
    const searchService = {
      getPrograms: vi.fn().mockResolvedValue([]),
      updatePrograms: vi.fn().mockResolvedValue(undefined),
    };
    const scanner = new LocalOtherVideoScanner(
      new LocalFolderCanonicalizer(),
      localMediaDB,
      {} as never,
      {} as never,
      {} as never,
      { scanProgress: vi.fn() } as unknown as MediaSourceProgressService,
      {} as unknown as MediaSourceDB,
      searchService as unknown as MeilisearchService,
      programDB as unknown as IProgramDB,
      {} as never,
      { findExternalSubtitles: vi.fn().mockResolvedValue([]) } as never,
      {} as never,
    );
    return { scanner, programDB, searchService };
  }

  test('only reindexes missing videos whose search state still needs repair', async () => {
    const program = (uuid: string, state: 'ok' | 'missing') => ({
      uuid,
      externalKey: path.join(libraryDir, `${uuid}.mp4`),
      state,
    });
    const { scanner, programDB, searchService } = createScanner();
    programDB.getProgramInfoForMediaSourceLibrary.mockResolvedValue({
      fresh: program('fresh', 'ok'),
      stale: program('stale', 'missing'),
      indexed: program('indexed', 'missing'),
    });
    searchService.getPrograms.mockResolvedValue([{ id: 'indexed' }]);

    (await scanner.scanPath(context)).getOrThrow();

    expect(programDB.updateProgramsState).toHaveBeenCalledWith(
      ['fresh'],
      'missing',
    );
    expect(searchService.getPrograms).toHaveBeenCalledExactlyOnceWith(
      ['stale', 'indexed'],
      {
        idsOnly: true,
        filter: {
          type: 'value',
          fieldSpec: {
            key: 'state',
            type: 'faceted_string',
            op: '=',
            value: ['missing'],
          },
        },
      },
    );
    expect(searchService.updatePrograms).toHaveBeenCalledExactlyOnceWith([
      { id: 'fresh', state: 'missing' },
      { id: 'stale', state: 'missing' },
    ]);
  });

  test('logs and returns a missing-video search failure', async () => {
    const { scanner, programDB, searchService } = createScanner();
    const logger = { debug: vi.fn(), error: vi.fn() };
    Object.defineProperty(scanner, 'logger', { value: logger });
    programDB.getProgramInfoForMediaSourceLibrary.mockResolvedValue({
      stale: {
        uuid: 'stale',
        externalKey: path.join(libraryDir, 'stale.mp4'),
        state: 'missing',
      },
    });
    const timeout = new Error('Search timed out');
    searchService.getPrograms.mockRejectedValue(timeout);

    const result = await scanner.scanPath(context);
    expect(result.isFailure()).toBe(true);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cause: timeout }),
      'Failed to reconcile missing local videos in library %s',
      context.library.uuid,
    );
    expect(searchService.updatePrograms).not.toHaveBeenCalled();
  });

  // A tool like Tdarr can rewrite a file in place. That changes the file's
  // mtime but not the folder's, so the folder hash must use per-file stats.
  test('rescans a folder when a file is overwritten in place', async () => {
    const videoPath = path.join(libraryDir, 'video.mkv');
    await fs.writeFile(videoPath, 'original');

    // Whole seconds, so restoring the folder mtime later is exact.
    const folderMtime = 1_700_000_000;
    await fs.utimes(libraryDir, folderMtime, folderMtime);

    let storedCanonicalId: string | undefined;
    const localMediaDB = {
      findFolder: vi.fn((_library: unknown, folderPath: string) =>
        Promise.resolve(
          folderPath === libraryDir && storedCanonicalId !== undefined
            ? { uuid: 'folder-1', canonicalId: storedCanonicalId }
            : undefined,
        ),
      ),
      upsertFolder: vi.fn(
        (
          _library: unknown,
          _parentId: unknown,
          _folderPath: string,
          canonicalId: string,
        ) => {
          storedCanonicalId = canonicalId;
          return Promise.resolve({ isNew: true, folder: { uuid: 'folder-1' } });
        },
      ),
      setCanonicalId: vi.fn((_folderId: string, canonicalId: string) => {
        storedCanonicalId = canonicalId;
        return Promise.resolve();
      }),
    };

    // The file is not a real video, so its scan fails and is logged.
    const { scanner } = createScanner(localMediaDB as unknown as LocalMediaDB);

    (await scanner.scanPath(context)).getOrThrow();
    expect(localMediaDB.upsertFolder).toHaveBeenCalledOnce();
    const firstCanonicalId = storedCanonicalId;

    // Overwrite the file without touching the folder's mtime.
    await fs.writeFile(videoPath, 'reordered streams');
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(videoPath, later, later);
    await fs.utimes(libraryDir, folderMtime, folderMtime);

    (await scanner.scanPath(context)).getOrThrow();

    expect(localMediaDB.setCanonicalId).toHaveBeenCalledOnce();
    expect(storedCanonicalId).not.toEqual(firstCanonicalId);
  });
});
