import { parseBuffer } from 'music-metadata';
import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Result } from '../../types/result.ts';
import dayjs from '../../util/dayjs.ts';
import type { NewArtwork } from '../../db/schema/Artwork.ts';
import type { GlobalOptions } from '../../globals.ts';
import { ImageCache } from '../ImageCache.ts';
import { LocalFolderCanonicalizer } from '../LocalFolderCanonicalizer.ts';
import type { LocalScanContext } from './FileSystemScanner.ts';
import { LocalMusicScanner, releaseInfoFromTags } from './LocalMusicScanner.ts';

/** Builds a FLAC file without audio frames, holding only the given tags. */
function flacWithTags(tags: string[], cover?: Buffer): Uint8Array {
  const uint32le = (value: number) => {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value);
    return buffer;
  };
  const vorbisString = (value: string) => {
    const bytes = Buffer.from(value, 'utf-8');
    return Buffer.concat([uint32le(bytes.length), bytes]);
  };
  const metadataBlock = (type: number, isLast: boolean, data: Buffer) => {
    const header = Buffer.alloc(4);
    header.writeUInt8(type | (isLast ? 0x80 : 0));
    header.writeUIntBE(data.length, 1, 3);
    return Buffer.concat([header, data]);
  };

  const uint32be = (value: number) => {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32BE(value);
    return buffer;
  };
  const pictureBlock = (data: Buffer) => {
    const mimeType = Buffer.from('image/png');
    return Buffer.concat([
      uint32be(3), // Front cover
      uint32be(mimeType.length),
      mimeType,
      uint32be(0), // No description
      Buffer.alloc(16), // Dimensions and colors, unknown
      uint32be(data.length),
      data,
    ]);
  };

  const streamInfo = Buffer.alloc(34);
  streamInfo.writeUInt16BE(4096, 0);
  streamInfo.writeUInt16BE(4096, 2);
  // 44.1 kHz, 2 channels, 16 bits per sample
  streamInfo.writeUInt32BE(((44100 << 12) | (1 << 9) | (15 << 4)) >>> 0, 10);

  return Buffer.concat([
    Buffer.from('fLaC'),
    metadataBlock(0, false, streamInfo),
    ...(cover ? [metadataBlock(6, false, pictureBlock(cover))] : []),
    metadataBlock(
      4,
      true,
      Buffer.concat([
        vorbisString('tunarr test'),
        uint32le(tags.length),
        ...tags.map(vorbisString),
      ]),
    ),
  ]);
}

async function parseTags(tags: string[]) {
  const { common } = await parseBuffer(flacWithTags(tags), 'audio/flac', {
    skipCovers: true,
  });
  return common;
}

describe('music file tags', () => {
  test('reads the title and track number the scanner requires', async () => {
    const common = await parseTags(['TITLE=Sinnerman', 'TRACKNUMBER=10/12']);

    expect(common.title).toBe('Sinnerman');
    expect(common.trackNumber).toBe(10);
  });

  test('leaves the track number unset when the file has none', async () => {
    const common = await parseTags(['TITLE=Sinnerman']);

    expect(common.trackNumber ?? null).toBeNull();
  });
});

describe('releaseInfoFromTags', () => {
  test('prefers the original date over the release date and year', async () => {
    const info = releaseInfoFromTags(
      await parseTags([
        'ORIGINALDATE=1965-10-01',
        'RELEASEDATE=2003-05-06',
        'DATE=2003',
      ]),
    );

    expect(info.releaseDateString).toBe('1965-10-01');
    expect(info.releaseDate).toBe(dayjs('1965-10-01').valueOf());
    expect(info.year).toBe(1965);
  });

  test('uses the release date when there is no original date', async () => {
    const info = releaseInfoFromTags(
      await parseTags(['RELEASEDATE=2003-05-06']),
    );

    expect(info.releaseDateString).toBe('2003-05-06');
    expect(info.year).toBe(2003);
  });

  test('falls back to the year when there is no full date', async () => {
    const info = releaseInfoFromTags(await parseTags(['DATE=2003']));

    expect(info.releaseDate).toBeNull();
    expect(info.releaseDateString).toBeNull();
    expect(info.year).toBe(2003);
  });

  test('splits and deduplicates genres', async () => {
    const info = releaseInfoFromTags(
      await parseTags(['GENRE=Jazz;Blues', 'GENRE=Soul|Jazz']),
    );

    expect(info.genres).toEqual(['Jazz', 'Blues', 'Soul']);
  });

  test('returns empty values for a file without these tags', async () => {
    expect(releaseInfoFromTags(await parseTags(['TITLE=Sinnerman']))).toEqual({
      releaseDate: null,
      releaseDateString: null,
      year: null,
      genres: [],
    });
  });
});

type Internals = {
  scanArtistFolder(dir: Dirent, context: LocalScanContext): Promise<void>;
  loadArtistMetadataFromNfo: unknown;
  scanMusicArtistArtwork: unknown;
  scanAlbum: unknown;
};

describe('LocalMusicScanner unchanged artist folders', () => {
  let libraryDir: string;
  let childDir: string;
  let file: string;

  beforeEach(async () => {
    libraryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-artist-'));
    childDir = path.join(libraryDir, 'Name', 'Album');
    await fs.mkdir(path.join(childDir, 'Extra'), { recursive: true });
    file = path.join(childDir, 'Extra', '01.mp3');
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
          if (type === 'artist' && groupings.size === 0) {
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
      indexMusicArtist: vi.fn(),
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
    ] as unknown as ConstructorParameters<typeof LocalMusicScanner>;
    const scanner = new LocalMusicScanner(...args);
    const internals = scanner as unknown as Internals;
    internals.loadArtistMetadataFromNfo = vi.fn(async () =>
      Result.success({ title: 'Name' }),
    );
    internals.scanMusicArtistArtwork = vi.fn(async () =>
      Result.success(undefined),
    );
    const scanChild = vi.fn(async () => Result.success({ genres: [] }));
    internals.scanAlbum = scanChild;

    const context = {
      mediaSource: { uuid: 'ms-1', type: 'local' },
      library: { uuid: 'lib-1', externalKey: libraryDir },
      force: false,
    } as unknown as LocalScanContext;
    const scan = async () => {
      for (const entry of await fs.readdir(libraryDir, {
        withFileTypes: true,
      })) {
        await internals.scanArtistFolder(entry, context);
      }
    };
    return { scan, scanChild, programDB, groupings, searchService };
  }

  const parentUpserts = (programDB: ReturnType<typeof setup>['programDB']) =>
    programDB.upsertProgramGrouping.mock.calls.filter(
      ([dao]) => dao.programGrouping.type === 'artist',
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
    await fs.writeFile(path.join(childDir, 'Extra', 'Sub', '01.mp3'), 'b');
    await scan();
    expect(scanChild).toHaveBeenCalledTimes(2);
  });

  test('hidden entries and ignored folders do not count', async () => {
    const { scan, scanChild } = setup();
    const ignored = path.join(childDir, 'Ignored');
    await fs.mkdir(ignored);
    await fs.writeFile(path.join(ignored, '.tunarrignore'), '');
    await fs.writeFile(path.join(ignored, '01.mp3'), 'a');
    await fs.writeFile(path.join(childDir, '.hidden'), 'a');
    await scan();
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(path.join(ignored, '01.mp3'), later, later);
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

  test('a changed album keeps the genres of the unchanged ones', async () => {
    const { scan, programDB } = setup();
    await scan();
    await fs.utimes(file, new Date(), new Date(Date.now() + 60_000));
    await scan();
    expect(programDB.upsertProgramGroupingGenres).toHaveBeenLastCalledWith(
      'g-1',
      [expect.objectContaining({ name: 'Old' })],
    );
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

describe('LocalMusicScanner embedded covers', () => {
  const pngCover = (content: string) =>
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
      Buffer.from(content),
    ]);

  let rootDir: string;
  let albumDir: string;
  let imageCache: ImageCache;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-cover-'));
    albumDir = path.join(rootDir, 'Artist', 'Album');
    await fs.mkdir(albumDir, { recursive: true });
    imageCache = new ImageCache({
      databaseDirectory: path.join(rootDir, 'db'),
    } as GlobalOptions);
  });

  afterEach(async () => {
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const writeTrack = async (no: number, cover?: Buffer, genre = 'Jazz') => {
    const file = path.join(albumDir, `0${no}.flac`);
    await fs.writeFile(
      file,
      flacWithTags(
        [`TITLE=Track ${no}`, `TRACKNUMBER=${no}`, `GENRE=${genre}`],
        cover,
      ),
    );
    return file;
  };

  /** Scans the album and returns the artwork stored for each track title. */
  async function scanAlbum() {
    const artworkByTitle = new Map<string, NewArtwork[]>();
    const upsertProgramGrouping = vi.fn(async () => ({
      entity: { uuid: 'album-1' },
    }));
    const indexMusicAlbum = vi.fn();
    const args = [
      {},
      {},
      {},
      imageCache,
      {
        mintMusicAlbum: () => ({ programGrouping: {}, artwork: [] }),
      },
      {
        mintMusicTrack: (_s: unknown, _l: unknown, { title }: Titled) => ({
          program: { title },
          artwork: [],
        }),
      },
      {},
      {},
      { indexMusicAlbum, indexMusicTracks: vi.fn() },
      {
        upsertProgramGrouping,
        upsertPrograms: vi.fn(
          async (dao: { program: Titled; artwork: NewArtwork[] }) => {
            artworkByTitle.set(dao.program.title, dao.artwork);
            return { title: dao.program.title, uuid: dao.program.title };
          },
        ),
      },
      { getCanonicalId: () => 'c' },
      { getAlbumFallbackMetadata: () => ({ title: 'Album' }) },
    ] as unknown as ConstructorParameters<typeof LocalMusicScanner>;
    const scanner = new LocalMusicScanner(...args) as unknown as {
      scanAlbum(
        context: LocalScanContext,
        albumDir: string,
        artist: { uuid: string },
        folderId: string,
      ): Promise<Result<{ genres: { name: string }[] }>>;
      getMediaItem: unknown;
    };
    scanner.getMediaItem = async () =>
      Result.success({ mediaItem: { duration: 1000 } });

    const album = (
      await scanner.scanAlbum(
        {
          mediaSource: { uuid: 'ms-1' },
          library: { uuid: 'lib-1' },
          force: false,
        } as unknown as LocalScanContext,
        albumDir,
        { uuid: 'artist-1' },
        'folder-1',
      )
    ).getOrThrow();
    return { album, artworkByTitle };
  }

  type Titled = { title: string };

  const cachedFiles = async () =>
    (
      await fs
        .readdir(path.join(rootDir, 'db'), {
          recursive: true,
          withFileTypes: true,
        })
        .catch(() => [])
    ).filter((entry) => entry.isFile());

  test('stores the embedded cover as the poster of the track', async () => {
    const cover = pngCover('a');
    const file = await writeTrack(1, cover);

    const { artworkByTitle } = await scanAlbum();

    const artwork = artworkByTitle.get('Track 1');
    expect(artwork).toEqual([
      expect.objectContaining({ artworkType: 'poster', sourcePath: file }),
    ]);
    const cachedPath = imageCache.getImagePath(
      artwork?.[0]?.cachePath ?? '',
      'poster',
    );
    expect(await fs.readFile(cachedPath)).toEqual(cover);
  });

  test('the folder image of the album wins over the embedded cover', async () => {
    await writeTrack(1, pngCover('a'));
    await writeTrack(2);
    const folderImage = path.join(albumDir, 'folder.png');
    await fs.writeFile(folderImage, pngCover('folder'));

    const { artworkByTitle } = await scanAlbum();

    const posters = ['Track 1', 'Track 2'].flatMap(
      (title) => artworkByTitle.get(title) ?? [],
    );
    // Both get a row of their own, which replaces the one of an earlier scan.
    expect(posters).toEqual([
      expect.objectContaining({
        artworkType: 'poster',
        sourcePath: folderImage,
      }),
      expect.objectContaining({
        artworkType: 'poster',
        sourcePath: folderImage,
      }),
    ]);
    expect(new Set(posters.map(({ uuid }) => uuid)).size).toBe(2);
    expect(await cachedFiles()).toHaveLength(1);
  });

  test('tracks with the same cover share one cached file', async () => {
    await writeTrack(1, pngCover('a'));
    await writeTrack(2, pngCover('a'));
    await writeTrack(3, pngCover('b'));

    const { artworkByTitle } = await scanAlbum();

    const cachePath = (title: string) =>
      artworkByTitle.get(title)?.[0]?.cachePath;
    expect(cachePath('Track 1')).toBeDefined();
    expect(cachePath('Track 2')).toBe(cachePath('Track 1'));
    expect(cachePath('Track 3')).not.toBe(cachePath('Track 1'));
    expect(await cachedFiles()).toHaveLength(2);
  });

  test('keeps a track whose cover is missing or not an image', async () => {
    await writeTrack(1);
    await writeTrack(2, Buffer.from('not an image'));

    const { artworkByTitle } = await scanAlbum();

    expect(artworkByTitle.get('Track 1')).toEqual([]);
    expect(artworkByTitle.get('Track 2')).toEqual([]);
    expect(await cachedFiles()).toHaveLength(0);
  });

  test('still merges the genres of the tracks into the album', async () => {
    await writeTrack(1, undefined, 'Jazz;Blues');
    await writeTrack(2, undefined, 'Soul|Jazz');

    const { album } = await scanAlbum();

    expect(album.genres).toEqual([
      { name: 'Jazz' },
      { name: 'Blues' },
      { name: 'Soul' },
    ]);
  });
});
