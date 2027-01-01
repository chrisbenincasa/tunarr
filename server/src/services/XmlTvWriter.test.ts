import { globalOptions } from '@/globals.js';
import { faker } from '@faker-js/faker';
import { parseXmltv, writeXmltv } from '@iptv/xmltv';
import { tag } from '@tunarr/types';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { v4 } from 'uuid';
import type { Artwork } from '../db/schema/Artwork.ts';
import type { MediaSourceId } from '../db/schema/base.ts';
import type { MaterializedGuideItem } from '../types/guide.ts';
import type {
  ProgramGroupingOrmWithRelations,
  ProgramWithRelationsOrm,
} from '../db/schema/derivedTypes.ts';
import {
  createChannel,
  createChannelOrm,
  createFakeProgram,
  createFakeShow,
} from '../testing/fakes/entityCreators.ts';
import {
  inMemorySettingsDB,
  setTestGlobalOptions,
} from '../testing/getFakeSettingsDb.ts';
import {
  MaterializedChannelPrograms,
  writeChunksAtomically,
  XmlTvWriter,
} from './XmlTvWriter.ts';

beforeAll(async () => {
  await setTestGlobalOptions();
});

function makeArtwork(
  artworkType: Artwork['artworkType'],
  overrides?: Partial<Artwork>,
): Artwork {
  return {
    uuid: v4(),
    sourcePath: faker.internet.url(),
    artworkType,
    cachePath: null,
    blurHash43: null,
    blurHash64: null,
    programId: null,
    groupingId: null,
    creditId: null,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeProgram(
  overrides: Partial<ProgramWithRelationsOrm>,
): ProgramWithRelationsOrm {
  return {
    uuid: v4(),
    type: 'movie',
    title: faker.music.songName(),
    duration: faker.number.int({ min: 1000 }),
    sourceType: 'plex',
    canonicalId: null,
    createdAt: null,
    updatedAt: null,
    episode: null,
    externalKey: faker.string.alphanumeric(10),
    externalSourceId: null,
    filePath: null,
    icon: null,
    libraryId: null,
    mediaSourceId: null,
    originalAirDate: null,
    parentExternalKey: null,
    plot: null,
    rating: null,
    seasonNumber: null,
    showTitle: null,
    summary: null,
    year: null,
    albumUuid: null,
    artistUuid: null,
    seasonUuid: null,
    tvShowUuid: null,
    sortTitle: null,
    artistName: null,
    grandparentExternalKey: null,
    ...overrides,
  } as ProgramWithRelationsOrm;
}

function makeGrouping(
  overrides: Partial<ProgramGroupingOrmWithRelations>,
): ProgramGroupingOrmWithRelations {
  return {
    uuid: v4(),
    type: 'show',
    title: faker.music.songName(),
    artwork: [],
    sourceType: null,
    externalKey: null,
    mediaSourceId: null,
    ...overrides,
  } as ProgramGroupingOrmWithRelations;
}

describe('XmlTvWriter', () => {
  describe('write', () => {
    let tmpDir: string;

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-xmltv-'));
    });

    afterEach(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    function makeWriter(outputPath: string) {
      return new XmlTvWriter(
        inMemorySettingsDB({ settings: { xmltv: { outputPath } } }),
        { ...globalOptions(), databaseDirectory: tmpDir },
      );
    }

    test('writes to the configured path when it is writable', async () => {
      const configured = path.join(tmpDir, 'custom', 'xmltv.xml');
      await fs.mkdir(path.dirname(configured));
      const writer = makeWriter(configured);

      await writer.write([]);

      await expect(fs.readFile(configured, 'utf8')).resolves.toContain('<tv');
      await expect(writer.resolveOutputPath()).resolves.toBe(configured);
    });

    test('writes to the default path when the configured directory is missing', async () => {
      const configured = path.join(tmpDir, 'unmounted', 'xmltv.xml');
      const writer = makeWriter(configured);

      await writer.write([]);

      const fallback = path.join(tmpDir, 'xmltv.xml');
      await expect(fs.readFile(fallback, 'utf8')).resolves.toContain('<tv');
      await expect(fs.stat(path.dirname(configured))).rejects.toThrow();
      await expect(writer.resolveOutputPath()).resolves.toBe(fallback);
    });

    test('writes the same document as serialize', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.parse('2026-09-22T00:00:00Z'));
      try {
        const outputPath = path.join(tmpDir, 'xmltv.xml');
        const writer = makeWriter(outputPath);
        // Enough programmes to span several serialize batches.
        const channels: MaterializedChannelPrograms[] = [
          {
            channel: createChannelOrm({ number: 1, name: 'Channel 1' }),
            programs: Array.from({ length: 250 }, (_, i) => {
              const program = makeProgram({ title: `Program ${i}` });
              return {
                programming: { type: 'program' as const, program },
                title: program.title,
                start: i * 1_800_000,
                stop: (i + 1) * 1_800_000,
                durationMs: 1_800_000,
              };
            }),
          },
        ];

        await writer.write(channels);

        await expect(fs.readFile(outputPath, 'utf8')).resolves.toEqual(
          await writer.serialize(channels),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    test('writes through a symlinked output path', async () => {
      const target = path.join(tmpDir, 'target.xml');
      const link = path.join(tmpDir, 'xmltv.xml');
      await fs.writeFile(target, 'previous guide');
      await fs.symlink(target, link);
      const writer = makeWriter(link);

      await writer.write([]);

      expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
      await expect(fs.readFile(target, 'utf8')).resolves.toContain('<tv');
      expect((await fs.readdir(tmpDir)).sort()).toEqual([
        'target.xml',
        'xmltv.xml',
      ]);
    });

    test('replaces a scratch file left by a crashed write', async () => {
      const outputPath = path.join(tmpDir, 'xmltv.xml');
      await fs.writeFile(`${outputPath}.tmp`, 'partial guide from a crash');
      const writer = makeWriter(outputPath);

      await writer.write([]);

      await expect(fs.readFile(outputPath, 'utf8')).resolves.toContain('<tv');
      await expect(fs.readdir(tmpDir)).resolves.toEqual(['xmltv.xml']);
    });

    test('keeps the previous file when serializing fails', async () => {
      const outputPath = path.join(tmpDir, 'xmltv.xml');
      await fs.writeFile(outputPath, 'previous guide');
      const writer = makeWriter(outputPath);
      vi.spyOn(writer, 'serializeChunks').mockImplementation(
        async function* () {
          yield '<tv>';
          throw new Error('serialize failed');
        },
      );

      await expect(writer.write([])).rejects.toThrow('serialize failed');

      await expect(fs.readFile(outputPath, 'utf8')).resolves.toEqual(
        'previous guide',
      );
      await expect(fs.readdir(tmpDir)).resolves.toEqual(['xmltv.xml']);
    });

    test('does not corrupt an in-flight reader when replacing the guide', async () => {
      const outputPath = path.join(tmpDir, 'xmltv.xml');
      const writer = makeWriter(outputPath);

      const firstChannels: MaterializedChannelPrograms[] = [
        {
          channel: createChannelOrm({ number: 1, name: 'Channel One' }),
          programs: Array.from({ length: 50 }, (_, i) => {
            const program = makeProgram({
              title: `First Batch Program ${i}`,
              summary: `Stardate ${i} `.repeat(20),
            });
            return {
              programming: { type: 'program' as const, program },
              title: program.title,
              start: i * 1_800_000,
              stop: (i + 1) * 1_800_000,
              durationMs: 1_800_000,
            };
          }),
        },
      ];
      const secondChannels: MaterializedChannelPrograms[] = [
        {
          channel: createChannelOrm({ number: 2, name: 'Channel Two' }),
          programs: Array.from({ length: 10 }, (_, i) => {
            const program = makeProgram({
              title: `Second Batch Program ${i}`,
              summary: `Replacement summary ${i}`,
            });
            return {
              programming: { type: 'program' as const, program },
              title: program.title,
              start: i * 1_800_000,
              stop: (i + 1) * 1_800_000,
              durationMs: 1_800_000,
            };
          }),
        },
      ];

      await writer.write(firstChannels);
      const expectedFirst = await fs.readFile(outputPath, 'utf8');

      // Open the file and read only the first 1024 bytes, simulating a client
      // actively streaming GET /api/xmltv.xml when a guide rebuild lands.
      const reader = await fs.open(outputPath, 'r');
      try {
        const prefixBuf = Buffer.alloc(1024);
        const { bytesRead } = await reader.read(prefixBuf, 0, 1024, 0);
        const prefix = prefixBuf.subarray(0, bytesRead).toString('utf8');

        // Overwrite the guide while the reader still holds the old handle.
        await writer.write(secondChannels);

        // Drain the rest of the open handle from offset bytesRead.
        const chunks: Buffer[] = [];
        let offset = bytesRead;
        while (true) {
          const buf = Buffer.alloc(4096);
          const res = await reader.read(buf, 0, buf.length, offset);
          if (res.bytesRead === 0) break;
          chunks.push(buf.subarray(0, res.bytesRead));
          offset += res.bytesRead;
        }
        const fullRead = prefix + Buffer.concat(chunks).toString('utf8');

        // Atomic rename keeps the old inode intact until the reader closes it.
        expect(fullRead).toBe(expectedFirst);
        expect(() => parseXmltv(fullRead)).not.toThrow();
      } finally {
        await reader.close();
      }

      // New readers see the replacement guide.
      const latest = await fs.readFile(outputPath, 'utf8');
      expect(latest).toContain('Second Batch Program 0');
      expect(latest).not.toContain('First Batch Program 0');
      expect(() => parseXmltv(latest)).not.toThrow();
    });

    test('preserves permissions on an existing output file', async () => {
      const outputPath = path.join(tmpDir, 'xmltv.xml');
      await fs.writeFile(outputPath, 'previous guide');
      await fs.chmod(outputPath, 0o640);
      const writer = makeWriter(outputPath);

      await writer.write([]);

      const stat = await fs.stat(outputPath);
      expect(stat.mode & 0o777).toBe(0o640);
    });

    test('does not corrupt an in-flight reader when replacing a symlinked output path', async () => {
      const target = path.join(tmpDir, 'target.xml');
      const link = path.join(tmpDir, 'xmltv.xml');
      await fs.writeFile(target, '');
      await fs.symlink(target, link);
      const writer = makeWriter(link);

      const firstChannels: MaterializedChannelPrograms[] = [
        {
          channel: createChannelOrm({ number: 1, name: 'Symlink Channel One' }),
          programs: Array.from({ length: 40 }, (_, i) => {
            const program = makeProgram({
              title: `Symlink First ${i}`,
              summary: `Long symlink description ${i} `.repeat(15),
            });
            return {
              programming: { type: 'program' as const, program },
              title: program.title,
              start: i * 1_800_000,
              stop: (i + 1) * 1_800_000,
              durationMs: 1_800_000,
            };
          }),
        },
      ];
      const secondChannels: MaterializedChannelPrograms[] = [
        {
          channel: createChannelOrm({ number: 2, name: 'Symlink Channel Two' }),
          programs: [
            {
              programming: {
                type: 'program' as const,
                program: makeProgram({ title: 'Symlink Replacement' }),
              },
              title: 'Symlink Replacement',
              start: 0,
              stop: 1_800_000,
              durationMs: 1_800_000,
            },
          ],
        },
      ];

      await writer.write(firstChannels);
      const expectedFirst = await fs.readFile(link, 'utf8');

      const reader = await fs.open(link, 'r');
      try {
        const prefixBuf = Buffer.alloc(1024);
        const { bytesRead } = await reader.read(prefixBuf, 0, 1024, 0);
        const prefix = prefixBuf.subarray(0, bytesRead).toString('utf8');

        await writer.write(secondChannels);

        const chunks: Buffer[] = [];
        let offset = bytesRead;
        while (true) {
          const buf = Buffer.alloc(4096);
          const res = await reader.read(buf, 0, buf.length, offset);
          if (res.bytesRead === 0) break;
          chunks.push(buf.subarray(0, res.bytesRead));
          offset += res.bytesRead;
        }
        const fullRead = prefix + Buffer.concat(chunks).toString('utf8');

        expect(fullRead).toBe(expectedFirst);
        expect(() => parseXmltv(fullRead)).not.toThrow();
      } finally {
        await reader.close();
      }

      expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
      const latest = await fs.readFile(target, 'utf8');
      expect(latest).toContain('Symlink Replacement');
      expect(latest).not.toContain('Symlink First 0');
      expect((await fs.readdir(tmpDir)).sort()).toEqual([
        'target.xml',
        'xmltv.xml',
      ]);
    });

    test.each(['EBUSY', 'EXDEV', 'EPERM', 'EACCES'] as const)(
      'falls back to streaming copy when rename fails with %s',
      async (code) => {
        const outputPath = path.join(tmpDir, 'xmltv.xml');
        await fs.writeFile(outputPath, 'previous guide');
        const err = Object.assign(new Error(`rename failed: ${code}`), {
          code,
        });

        await writeChunksAtomically(
          outputPath,
          (async function* () {
            yield '<tv>';
            yield '<programme/>';
            yield '</tv>';
          })(),
          () => Promise.reject(err),
        );

        await expect(fs.readFile(outputPath, 'utf8')).resolves.toBe(
          '<tv><programme/></tv>',
        );
        await expect(fs.readdir(tmpDir)).resolves.toEqual(['xmltv.xml']);
      },
    );

    test('rethrows non-fallback rename errors and cleans up the scratch file', async () => {
      const outputPath = path.join(tmpDir, 'xmltv.xml');
      await fs.writeFile(outputPath, 'previous guide');
      const err = Object.assign(new Error('no space left'), { code: 'ENOSPC' });

      await expect(
        writeChunksAtomically(
          outputPath,
          (async function* () {
            yield '<tv></tv>';
          })(),
          () => Promise.reject(err),
        ),
      ).rejects.toThrow('no space left');

      await expect(fs.readFile(outputPath, 'utf8')).resolves.toBe(
        'previous guide',
      );
      await expect(fs.readdir(tmpDir)).resolves.toEqual(['xmltv.xml']);
    });

    test('writes through a dangling symlink and creates the target atomically', async () => {
      const target = path.join(tmpDir, 'target.xml');
      const link = path.join(tmpDir, 'xmltv.xml');
      await fs.symlink(target, link);
      const writer = makeWriter(link);

      await writer.write([]);

      expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
      await expect(fs.readFile(target, 'utf8')).resolves.toContain('<tv');
      expect((await fs.readdir(tmpDir)).sort()).toEqual([
        'target.xml',
        'xmltv.xml',
      ]);
    });

    test('atomically renames across directories when outputPath symlinks to another directory', async () => {
      const linkDir = path.join(tmpDir, 'links');
      const targetDir = path.join(tmpDir, 'targets');
      await fs.mkdir(linkDir);
      await fs.mkdir(targetDir);
      const target = path.join(targetDir, 'guide.xml');
      const link = path.join(linkDir, 'xmltv.xml');
      await fs.writeFile(target, 'previous guide');
      await fs.symlink(target, link);
      const writer = makeWriter(link);

      await writer.write([]);

      expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
      await expect(fs.readFile(target, 'utf8')).resolves.toContain('<tv');
      await expect(fs.readdir(linkDir)).resolves.toEqual(['xmltv.xml']);
      await expect(fs.readdir(targetDir)).resolves.toEqual(['guide.xml']);
    });

    test('falls back to staging beside the symlink when the target directory is not writable', async () => {
      const linkDir = path.join(tmpDir, 'links');
      const targetDir = path.join(tmpDir, 'readonly-targets');
      await fs.mkdir(linkDir);
      await fs.mkdir(targetDir);
      const target = path.join(targetDir, 'guide.xml');
      const link = path.join(linkDir, 'xmltv.xml');
      await fs.writeFile(target, 'previous guide');
      await fs.symlink(target, link);
      await fs.chmod(targetDir, 0o555);
      try {
        const writer = makeWriter(link);

        await writer.write([]);

        expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
        await expect(fs.readFile(target, 'utf8')).resolves.toContain('<tv');
        await expect(fs.readdir(linkDir)).resolves.toEqual(['xmltv.xml']);
      } finally {
        await fs.chmod(targetDir, 0o755);
      }
    });
  });

  describe('serialize', () => {
    // Rotates through the shapes the writer branches on, so batch splicing is
    // checked against credits, categories, icons and episode numbers.
    function richProgram(i: number): ProgramWithRelationsOrm {
      const genres = [
        {
          genre: { uuid: v4(), name: 'Comedy' },
          genreId: '',
          groupId: '',
          programId: '',
        },
      ];
      const tags = [
        {
          tag: { uuid: v4(), tag: 'Keyword & <Tag>' },
          tagId: v4(),
          programId: null,
          source: 'media' as const,
          groupingId: null,
        },
      ];
      const credits = [
        {
          uuid: v4(),
          name: `Actor ${i}`,
          type: 'cast' as const,
          role: 'Lead',
          index: 0,
          createdAt: null,
          updatedAt: null,
          programId: null,
          groupingId: null,
        },
      ];

      switch (i % 3) {
        case 0:
          return makeProgram({
            type: 'movie',
            title: `Movie ${i} <&>`,
            summary: 'A "quoted" summary',
            year: 2001,
            rating: 'PG',
            artwork: [makeArtwork('poster')],
            credits,
            genres,
            tags,
          });
        case 1:
          return makeProgram({
            type: 'episode',
            title: `Episode ${i}`,
            seasonNumber: 2,
            episode: i,
            artwork: [makeArtwork('thumbnail')],
            show: makeGrouping({
              type: 'show',
              title: 'Show "A" & B',
              artwork: [makeArtwork('poster')],
              credits,
              genres,
              tags,
            }),
            season: makeGrouping({ type: 'season', index: 2 }),
          });
        default:
          return makeProgram({
            type: 'track',
            title: `Track ${i}`,
            episode: i,
            album: makeGrouping({
              type: 'album',
              index: 1,
              artwork: [makeArtwork('poster')],
            }),
            artist: makeGrouping({ type: 'artist', title: 'Artist' }),
          });
      }
    }

    it('matches serializing the whole document at once', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.parse('2026-09-22T00:00:00Z'));
      try {
        const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
        // Enough programmes per channel to span several serialize batches.
        const channels: MaterializedChannelPrograms[] = [1, 2, 3].map(
          (number) => ({
            channel: createChannelOrm({ number, name: `Channel ${number}` }),
            programs: Array.from({ length: 600 }, (_, i) => {
              const program = richProgram(number * 1000 + i);
              return {
                programming: { type: 'program' as const, program },
                title: program.title,
                start: i * 1_800_000,
                stop: (i + 1) * 1_800_000,
                durationMs: 1_800_000,
              };
            }),
          }),
        );

        const xml = await writer.serialize(channels);
        expect(xml).toEqual(writeXmltv(writer.generateXmltv(channels)));

        // Guards the fixture: each element below comes from a different shape.
        for (const element of [
          '<credits>',
          '<category',
          '<icon',
          '<episode-num',
        ]) {
          expect(xml).toContain(element);
        }
      } finally {
        vi.useRealTimers();
      }
    });

    // @iptv/xmltv drops its declaration or DOCTYPE when the content already
    // contains `?xml` or `!DOCTYPE`, so batches can arrive without a prefix.
    function channelWithTitles(titles: string[]): MaterializedChannelPrograms {
      return {
        channel: createChannelOrm({ number: 1, name: 'Channel 1' }),
        programs: titles.map((title, i) => {
          const program = makeProgram({ title });
          return {
            programming: { type: 'program' as const, program },
            title,
            start: i * 1_800_000,
            stop: (i + 1) * 1_800_000,
            durationMs: 1_800_000,
          };
        }),
      };
    }

    it('keeps the header when a title contains ?xml', async () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const xml = await writer.serialize([
        channelWithTitles(['Parsing <?xml in Python']),
      ]);

      expect(xml.startsWith('<?xml')).toBe(true);
      expect(parseXmltv(xml).programmes?.[0]?.title[0]?._value).toBe(
        'Parsing &lt;?xml in Python',
      );
    });

    it('does not throw when a title contains !DOCTYPE', async () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const xml = await writer.serialize([
        channelWithTitles(['The <!DOCTYPE story']),
      ]);

      expect(xml.startsWith('<?xml')).toBe(true);
    });
  });

  describe('serialized program order', () => {
    function serializeProgram(program: ProgramWithRelationsOrm) {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const xml = writeXmltv(
        writer.generateXmltv([
          {
            channel: createChannelOrm({ number: 1, name: 'Test Channel' }),
            programs: [
              {
                programming: { type: 'program', program },
                title: program.title,
                start: Date.parse('2026-09-22T00:00:00Z'),
                stop: Date.parse('2026-09-22T00:30:00Z'),
                durationMs: 1_800_000,
              },
            ],
          },
        ]),
      );

      // Parse the serialized document as a DOM to retain sibling order.
      const tv = parseXmltv(xml, { asDom: true }).find(
        (node) => typeof node !== 'string' && node.tagName === 'tv',
      );
      if (!tv || typeof tv === 'string') throw new Error('Missing tv element');
      const programElement = tv.children.find(
        (node) => typeof node !== 'string' && node.tagName === 'programme',
      );
      if (!programElement || typeof programElement === 'string') {
        throw new Error('Missing <programme> element');
      }
      const children = programElement.children.filter(
        (node) => typeof node !== 'string',
      );
      return { xml, children };
    }

    describe.each(['episode', 'movie', 'track'] as const)('%s', (type) => {
      test.each([true, false])(
        'serializes metadata in XMLTV order (artwork: %s)',
        (hasArtwork) => {
          const program = makeProgram({
            uuid: 'test-program',
            type,
            title: 'Test Title',
            showTitle: type === 'episode' ? 'Test Show' : null,
            tagline: type === 'movie' ? 'Test Tagline' : null,
            summary: 'Test summary & description',
            duration: 1_800_000,
            originalAirDate: '2020-05-04T00:00:00Z',
            rating: 'PG',
            seasonNumber: type === 'episode' ? 6 : null,
            episode: type === 'movie' ? null : 4,
            sourceType: 'local',
            artwork: hasArtwork ? [makeArtwork('poster')] : [],
            credits: [
              {
                uuid: 'test-director',
                name: 'Test Director',
                type: 'director',
                role: null,
                index: 0,
                createdAt: null,
                updatedAt: null,
                programId: 'test-program',
                groupingId: null,
              },
            ],
            genres: [
              {
                genre: { uuid: 'test-genre', name: 'Comedy' },
                genreId: 'test-genre',
                groupId: null,
                programId: 'test-program',
              },
            ],
            tags: [
              {
                tag: { uuid: 'test-tag', tag: 'Test Keyword' },
                tagId: 'test-tag',
                programId: 'test-program',
                source: 'media',
                groupingId: null,
              },
            ],
          });
          const { xml, children } = serializeProgram(program);

          expect(children.map((node) => node.tagName)).toEqual([
            'title',
            ...(type === 'movie' ? [] : ['sub-title']),
            'desc',
            'credits',
            'date',
            'category',
            'keyword',
            'length',
            ...(hasArtwork ? ['icon'] : []),
            ...(type === 'movie' ? [] : ['episode-num', 'episode-num']),
            ...(type === 'track' ? ['video'] : []),
            'previously-shown',
            'rating',
            ...(hasArtwork ? ['image'] : []),
          ]);
          expect(xml).toContain('<desc>Test summary &amp; description</desc>');
          expect(xml).toContain('<date>20200504</date>');
          expect(xml).toContain('<length units="seconds">1800</length>');
          expect(xml).not.toContain('Test Tagline');

          const icons = children.filter((node) => node.tagName === 'icon');
          const images = children.filter((node) => node.tagName === 'image');
          if (hasArtwork) {
            const url = '{{host}}/api/programs/test-program/artwork/poster';
            expect(icons).toEqual([
              { tagName: 'icon', attributes: { src: url }, children: [] },
            ]);
            expect(images).toEqual([
              {
                tagName: 'image',
                attributes: { size: '3', type: 'poster' },
                children: [url],
              },
            ]);
            expect(xml).toContain(`<icon src="${url}"/>`);
            expect(xml).toContain('</image></programme>');
          } else {
            expect(icons).toEqual([]);
            expect(images).toEqual([]);
          }
        },
      );
    });

    test.each([true, false])(
      'omits absent optional metadata (artwork: %s)',
      (hasArtwork) => {
        const { children } = serializeProgram(
          makeProgram({
            title: 'Minimal Movie',
            type: 'movie',
            sourceType: 'local',
            duration: 0,
            artwork: hasArtwork ? [makeArtwork('poster')] : [],
          }),
        );
        expect(children.map((node) => node.tagName)).toEqual([
          'title',
          ...(hasArtwork ? ['icon'] : []),
          'previously-shown',
          ...(hasArtwork ? ['image'] : []),
        ]);
      },
    );

    describe('programme <date> formatting', () => {
      test.each([
        ['bare ISO date', '1988-07-20', '19880720'],
        [
          'local-midnight negative UTC offset',
          '1988-07-20T00:00:00-05:00',
          '19880720',
        ],
        [
          'local-midnight positive UTC offset',
          '1988-07-20T00:00:00+02:00',
          '19880720',
        ],
        ['UTC Z timestamp', '2020-05-04T00:00:00Z', '20200504'],
        [
          'UTC midnight converted to negative offset (Jellyfin/Emby west of UTC)',
          '2020-05-03T20:00:00-04:00',
          '20200504',
        ],
        [
          'UTC midnight converted to positive offset (Jellyfin/Emby east of UTC)',
          '2020-05-04T02:00:00+02:00',
          '20200504',
        ],
        ['non-ISO date fallback', '2020/05/04', '20200504'],
      ])(
        'emits YYYYMMDD for %s without time or timezone',
        (_label, originalAirDate, expected) => {
          const { xml } = serializeProgram(
            makeProgram({
              type: 'movie',
              title: 'Die Hard',
              originalAirDate,
            }),
          );

          expect(xml).toContain(`<date>${expected}</date>`);
          const parsed = parseXmltv(xml);
          expect(parsed.programmes?.[0]?.date).toEqual(
            new Date(
              Date.UTC(
                Number(expected.slice(0, 4)),
                Number(expected.slice(4, 6)) - 1,
                Number(expected.slice(6, 8)),
              ),
            ),
          );
        },
      );

      test.each([null, undefined, '', '   ', 'not a date'])(
        'omits <date> when originalAirDate is %s',
        (originalAirDate) => {
          const { xml } = serializeProgram(
            makeProgram({
              type: 'movie',
              title: 'Unknown Date Movie',
              originalAirDate,
            }),
          );

          expect(xml).not.toContain('<date>');
        },
      );
    });

    test('writes an other_video summary as <desc>', () => {
      const { xml, children } = serializeProgram(
        makeProgram({
          type: 'other_video',
          title: 'Filler Clip',
          summary: 'A local NFO plot',
          sourceType: 'local',
        }),
      );

      expect(children.map((node) => node.tagName)).toContain('desc');
      expect(xml).toContain('<desc>A local NFO plot</desc>');
    });

    test('marks flex programmes as previously shown', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const xml = writeXmltv(
        writer.generateXmltv([
          {
            channel: createChannelOrm({ number: 1, name: 'Test Channel' }),
            programs: [
              {
                programming: { type: 'flex' },
                title: 'Flex',
                start: Date.parse('2026-09-22T00:00:00Z'),
                stop: Date.parse('2026-09-22T00:30:00Z'),
                durationMs: 1_800_000,
              },
            ],
          },
        ]),
      );
      expect(xml).toMatch(
        /<title>Flex<\/title><previously-shown\s*\/><\/programme>/,
      );
    });
  });

  describe('title and sub-title', () => {
    function titles(item: Omit<MaterializedGuideItem, 'start' | 'stop'>) {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const [programme] =
        writer.generateXmltv([
          {
            channel: createChannelOrm({ number: 1, name: 'Test Channel' }),
            programs: [
              {
                ...item,
                start: Date.parse('2026-09-22T00:00:00Z'),
                stop: Date.parse('2026-09-22T00:30:00Z'),
              },
            ],
          },
        ]).programmes ?? [];
      return {
        title: programme?.title?.[0]?._value,
        subTitle: programme?.subTitle?.[0]?._value,
      };
    }

    const durationMs = 1_800_000;

    test('movie uses the guide title and has no sub-title', () => {
      const program = makeProgram({ type: 'movie', title: 'Movie' });
      expect(
        titles({
          programming: { type: 'program', program },
          title: 'Guide Movie',
          durationMs,
        }),
      ).toEqual({ title: 'Guide Movie', subTitle: undefined });
    });

    test('episode uses the show title and the episode title as sub-title', () => {
      const program = makeProgram({
        type: 'episode',
        title: 'Episode',
        showTitle: 'Show',
      });
      expect(
        titles({
          programming: { type: 'program', program },
          title: 'Episode',
          durationMs,
        }),
      ).toEqual({ title: 'Show', subTitle: 'Episode' });
    });

    test('episode titled like its show has no sub-title', () => {
      const program = makeProgram({
        type: 'episode',
        title: 'Show',
        showTitle: 'Show',
      });
      expect(
        titles({
          programming: { type: 'program', program },
          title: 'Show',
          durationMs,
        }),
      ).toEqual({ title: 'Show', subTitle: undefined });
    });

    test('track uses the album title and prefixes the sub-title with it', () => {
      const program = makeProgram({
        type: 'track',
        title: 'Song',
        album: makeGrouping({ type: 'album', title: 'Album' }),
      } as Partial<ProgramWithRelationsOrm>);
      expect(
        titles({
          programming: { type: 'program', program },
          title: 'Song',
          durationMs,
        }),
      ).toEqual({ title: 'Album', subTitle: 'Album - Song' });
    });

    test('flex uses the guide title', () => {
      expect(
        titles({ programming: { type: 'flex' }, title: 'Off Air', durationMs }),
      ).toEqual({ title: 'Off Air', subTitle: undefined });
    });

    test('redirect names the target channel', () => {
      expect(
        titles({
          programming: {
            type: 'redirect',
            channelId: v4(),
            channelNumber: 7,
            channelName: 'Seven',
          },
          durationMs,
        }),
      ).toEqual({ title: 'Redirect to Channel 7', subTitle: undefined });
    });
  });

  describe('television', () => {
    const channels: MaterializedChannelPrograms[] = [
      {
        channel: createChannel({
          number: 1,
        }),
        programs: [
          {
            programming: {
              type: 'program',
              program: {
                ...createFakeProgram({
                  summary: `The family's trip to Itchy & Scratchy Land takes an unexpected turn when high-tech robots malfunction and become violent.`,
                  type: 'episode',
                }),
                seasonNumber: 6,
                episode: 4,
                genres: [
                  {
                    genre: { uuid: v4(), name: 'Comedy' },
                    genreId: '',
                    groupId: '',
                    programId: '',
                  },
                  {
                    genre: { uuid: v4(), name: 'Animated' },
                    genreId: '',
                    groupId: '',
                    programId: '',
                  },
                ],
                tags: [
                  {
                    tag: { uuid: v4(), tag: 'Theme Park' },
                    tagId: v4(),
                    programId: null,
                    source: 'media',
                    groupingId: null,
                  },
                  {
                    tag: { uuid: v4(), tag: 'Itchy & Scratchy' },
                    tagId: v4(),
                    programId: null,
                    source: 'media',
                    groupingId: null,
                  },
                ],
                show: {
                  ...createFakeShow({
                    genres: [
                      {
                        genre: { uuid: v4(), name: 'Comedy' },
                        genreId: '',
                        groupId: '',
                        programId: '',
                      },
                      {
                        genre: { uuid: v4(), name: 'Animated' },
                        genreId: '',
                        groupId: '',
                        programId: '',
                      },
                      {
                        genre: { uuid: v4(), name: 'Long-Running' },
                        genreId: '',
                        groupId: '',
                        programId: '',
                      },
                      {
                        genre: { uuid: v4(), name: '< 30 min' },
                        genreId: '',
                        groupId: '',
                        programId: '',
                      },
                    ],
                    tags: [
                      {
                        tag: { uuid: v4(), tag: 'Dysfunctional Family' },
                        tagId: v4(),
                        programId: null,
                        source: 'media',
                        groupingId: null,
                      },
                    ],
                  }),
                },
              },
            },
          },
        ],
      },
    ];

    test('escapes summaries', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const output = writer.generateXmltv(channels);
      expect(output.programmes[0]?.desc?.[0]?._value).includes('&amp;');
    });

    test('adds and escapes genres as categories', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const output = writer.generateXmltv(channels);
      expect(output.programmes[0]?.category?.map((c) => c._value)).toEqual([
        'Comedy',
        'Animated',
        'Long-Running',
        '&lt; 30 min',
      ]);
    });

    test('adds and escapes tags as keywords', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const output = writer.generateXmltv(channels);
      expect(output.programmes[0]?.keyword?.map((c) => c._value)).toEqual([
        'Theme Park',
        'Itchy &amp; Scratchy',
        'Dysfunctional Family',
      ]);
    });

    test('zero-pads single digit onscreen season and episode numbers', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const output = writer.generateXmltv(channels);
      const onscreenEpisodeNum = output.programmes[0]?.episodeNum?.find(
        (e) => e.system === 'onscreen',
      );
      expect(onscreenEpisodeNum?._value).toBe('S06E04');
    });

    test('generates xmltv_ns format with 0-based indices', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const output = writer.generateXmltv(channels);
      const xmltvNs = output.programmes[0]?.episodeNum?.find(
        (e) => e.system === 'xmltv_ns',
      );
      expect(xmltvNs?._value).toBe('5.3.');
    });

    test('handles double digit season and episode numbers', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const channels: MaterializedChannelPrograms[] = [
        {
          channel: createChannel(),
          programs: [
            {
              programming: {
                type: 'program',
                program: {
                  ...createFakeProgram({
                    type: 'episode',
                    seasonNumber: 12,
                    episode: 25,
                  }),
                },
              },
              title: 'Test Episode',
            },
          ],
        },
      ];

      const output = writer.generateXmltv(channels);
      const onscreenEpisodeNum = output.programmes[0]?.episodeNum?.find(
        (e) => e.system === 'onscreen',
      );
      expect(onscreenEpisodeNum?._value).toBe('S12E25');
    });

    test('omits season number for season 0 (specials) in xmltv_ns', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const channels: MaterializedChannelPrograms[] = [
        {
          channel: createChannel(),
          programs: [
            {
              programming: {
                type: 'program',
                program: {
                  ...createFakeProgram({
                    type: 'episode',
                    seasonNumber: 0,
                    episode: 1,
                  }),
                },
              },
              title: 'Test Special',
            },
          ],
        },
      ];

      const output = writer.generateXmltv(channels);
      const xmltvNs = output.programmes[0]?.episodeNum?.find(
        (e) => e.system === 'xmltv_ns',
      );
      expect(xmltvNs?._value).toBe('.0.');
    });
  });

  describe('resolveArtworkUrl', () => {
    const resolveArtworkUrl = XmlTvWriter.resolveArtworkUrl;

    describe('movies', () => {
      test('returns poster artwork URL when available', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'movie',
          artwork: [makeArtwork('poster')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      test('returns undefined when no poster artwork exists', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'movie',
          artwork: [makeArtwork('fanart'), makeArtwork('banner')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });

      test('returns undefined when artwork array is empty', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'movie',
          artwork: [],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });

      test('returns undefined when artwork is undefined', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'movie',
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });
    });

    describe('episodes', () => {
      test('uses show poster when useShowPoster is true and show has poster', () => {
        const showId = v4();
        const program = makeProgram({
          type: 'episode',
          show: {
            uuid: showId,
            artwork: [makeArtwork('poster')],
          },
          artwork: [makeArtwork('thumbnail')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: true });
        expect(url).toBe(`{{host}}/api/programs/${showId}/artwork/poster`);
      });

      test('falls back to episode artwork when useShowPoster is true but show has no poster', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'episode',
          show: {
            uuid: v4(),
            artwork: [makeArtwork('fanart')],
          },
          artwork: [makeArtwork('poster')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: true });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      test('falls back to tvShowUuid when show.uuid is null', () => {
        const tvShowUuid = v4();
        const program = makeProgram({
          type: 'episode',
          tvShowUuid,
          show: {
            uuid: null,
            artwork: [makeArtwork('poster')],
          },
        });

        const url = resolveArtworkUrl(program, { useShowPoster: true });
        expect(url).toBe(`{{host}}/api/programs/${tvShowUuid}/artwork/poster`);
      });

      test('skips show poster when useShowPoster is false', () => {
        const programId = v4();
        const showId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'episode',
          show: {
            uuid: showId,
            artwork: [makeArtwork('poster')],
          },
          artwork: [makeArtwork('thumbnail')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(
          `{{host}}/api/programs/${programId}/artwork/thumbnail`,
        );
      });

      test('uses first matching artwork type (poster or thumbnail)', () => {
        const programId = v4();
        const posterFirst = makeProgram({
          uuid: programId,
          type: 'episode',
          artwork: [makeArtwork('poster'), makeArtwork('thumbnail')],
        });

        expect(resolveArtworkUrl(posterFirst, { useShowPoster: false })).toBe(
          `{{host}}/api/programs/${programId}/artwork/poster`,
        );

        const thumbFirst = makeProgram({
          uuid: programId,
          type: 'episode',
          artwork: [makeArtwork('thumbnail'), makeArtwork('poster')],
        });

        expect(resolveArtworkUrl(thumbFirst, { useShowPoster: false })).toBe(
          `{{host}}/api/programs/${programId}/artwork/thumbnail`,
        );
      });

      test('uses thumbnail when episode has no poster', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'episode',
          artwork: [makeArtwork('thumbnail')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(
          `{{host}}/api/programs/${programId}/artwork/thumbnail`,
        );
      });

      test('returns undefined when no artwork exists for episode or show', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'episode',
          artwork: [],
          show: { uuid: v4(), artwork: [] },
        });

        const url = resolveArtworkUrl(program, { useShowPoster: true });
        expect(url).toBeUndefined();
      });

      test('returns undefined when episode has no artwork and useShowPoster is false', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'episode',
          artwork: [],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });
    });

    describe('tracks', () => {
      test('uses album poster when available', () => {
        const albumId = v4();
        const program = makeProgram({
          type: 'track',
          album: {
            uuid: albumId,
            artwork: [makeArtwork('poster')],
          },
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${albumId}/artwork/poster`);
      });

      test('falls back to albumUuid when album.uuid is null', () => {
        const albumUuid = v4();
        const program = makeProgram({
          type: 'track',
          albumUuid,
          album: {
            uuid: null,
            artwork: [makeArtwork('poster')],
          },
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${albumUuid}/artwork/poster`);
      });

      test('falls back to program poster when album has no poster', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'track',
          album: {
            uuid: v4(),
            artwork: [makeArtwork('fanart')],
          },
          artwork: [makeArtwork('poster')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      test('returns undefined when album and track have no poster artwork', () => {
        const albumUuid = v4();
        const program = makeProgram({
          type: 'track',
          albumUuid,
          album: {
            uuid: albumUuid,
            artwork: [],
          },
          artwork: [],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });

      test('returns undefined when album has no UUID and no poster artwork', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'track',
          album: {
            uuid: null,
            artwork: [],
          },
          artwork: [],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });
    });

    describe('music_video and other_video', () => {
      test('music_video uses poster when available', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'music_video',
          artwork: [makeArtwork('poster')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      // Local scanners store only a thumbnail for these types.
      test.each(['other_video', 'music_video'] as const)(
        '%s uses thumbnail when it has no poster',
        (type) => {
          const programId = v4();
          const program = makeProgram({
            uuid: programId,
            type,
            sourceType: 'local',
            artwork: [makeArtwork('thumbnail')],
          });

          const url = resolveArtworkUrl(program, { useShowPoster: false });
          expect(url).toBe(
            `{{host}}/api/programs/${programId}/artwork/thumbnail`,
          );
        },
      );

      test('other_video returns undefined when it has no poster or thumbnail', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'other_video',
          artwork: [makeArtwork('fanart')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });
    });

    // The backfill may not have reached an item, and never reaches one whose
    // artwork was never scanned. The artwork endpoint derives the remote URL
    // from the item's own media source, so the guide emits a URL it can answer
    // rather than dropping the <icon> entirely. See #2129.
    describe('derivation fallback when nothing is stored', () => {
      const derivable = {
        sourceType: 'plex',
        externalKey: 'ext-key-1',
        mediaSourceId: tag<MediaSourceId>(v4()),
      } satisfies Partial<ProgramWithRelationsOrm>;

      test('derives a poster URL for a program with no artwork rows', () => {
        const programId = v4();
        const program = makeProgram({
          ...derivable,
          uuid: programId,
          type: 'movie',
          artwork: [],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      test('derives for a jellyfin program too', () => {
        const programId = v4();
        const program = makeProgram({
          ...derivable,
          sourceType: 'jellyfin' as const,
          uuid: programId,
          type: 'movie',
          artwork: [],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      test('a stored artwork row still wins over derivation', () => {
        const programId = v4();
        const program = makeProgram({
          ...derivable,
          uuid: programId,
          type: 'movie',
          artwork: [makeArtwork('poster')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      test('returns undefined for a local source, which has no remote URL', () => {
        const program = makeProgram({
          ...derivable,
          sourceType: 'local' as const,
          type: 'movie',
          artwork: [],
        });

        expect(
          resolveArtworkUrl(program, { useShowPoster: false }),
        ).toBeUndefined();
      });

      // `externalKey` is NOT NULL on `program`, so empty is its degenerate
      // state; `mediaSourceId` is genuinely nullable.
      test.each([
        ['externalKey', { externalKey: '' }],
        ['mediaSourceId', { mediaSourceId: null }],
      ] as const)(
        'returns undefined when %s is missing, since the endpoint would 404',
        (_name, missing) => {
          const program = makeProgram({
            ...derivable,
            ...missing,
            type: 'movie',
            artwork: [],
          });

          expect(
            resolveArtworkUrl(program, { useShowPoster: false }),
          ).toBeUndefined();
        },
      );

      test('derives from the show when useShowPoster is set', () => {
        const showId = v4();
        const program = makeProgram({
          ...derivable,
          type: 'episode',
          artwork: [],
          show: makeGrouping({
            ...derivable,
            uuid: showId,
            externalKey: 'show-key-1',
          }),
        });

        const url = resolveArtworkUrl(program, { useShowPoster: true });
        expect(url).toBe(`{{host}}/api/programs/${showId}/artwork/poster`);
      });

      test('falls back to the episode when the show is not derivable', () => {
        const programId = v4();
        const program = makeProgram({
          ...derivable,
          uuid: programId,
          type: 'episode',
          artwork: [],
          show: makeGrouping({ uuid: v4(), sourceType: 'plex' }),
        });

        const url = resolveArtworkUrl(program, { useShowPoster: true });
        expect(url).toBe(`{{host}}/api/programs/${programId}/artwork/poster`);
      });

      // The old /thumb fallback redirected a track to its album uuid; nothing
      // replaced it when artwork moved to stored rows.
      test('derives a track poster from its album', () => {
        const albumId = v4();
        const program = makeProgram({
          ...derivable,
          type: 'track',
          artwork: [],
          album: makeGrouping({
            ...derivable,
            type: 'album',
            uuid: albumId,
            externalKey: 'album-key-1',
          }),
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBe(`{{host}}/api/programs/${albumId}/artwork/poster`);
      });
    });

    describe('edge cases', () => {
      test('skips candidates with null entity IDs', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'episode',
          tvShowUuid: null,
          show: {
            uuid: null,
            artwork: [makeArtwork('poster')],
          },
          artwork: [makeArtwork('thumbnail')],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: true });
        expect(url).toBe(
          `{{host}}/api/programs/${programId}/artwork/thumbnail`,
        );
      });

      test('returns undefined when artwork has null artworkType', () => {
        const programId = v4();
        const program = makeProgram({
          uuid: programId,
          type: 'movie',
          artwork: [
            {
              ...makeArtwork('poster'),
              artworkType: null,
            } as unknown as Artwork,
          ],
        });

        const url = resolveArtworkUrl(program, { useShowPoster: false });
        expect(url).toBeUndefined();
      });
    });
  });

  describe('credits', () => {
    test('maps cast type to actor credits', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const channels: MaterializedChannelPrograms[] = [
        {
          channel: createChannel(),
          programs: [
            {
              programming: {
                type: 'program',
                program: {
                  ...createFakeProgram({
                    type: 'movie',
                    credits: [
                      {
                        uuid: v4(),
                        name: 'Alan Smithee',
                        type: 'cast',
                        role: 'Himself',
                        artwork: [],
                      },
                    ],
                  }),
                },
              },
              start: Date.now(),
              stop: Date.now() + 3600000,
              title: 'See You Next Wednesday',
            },
          ],
        },
      ];

      const output = writer.generateXmltv(channels);
      const credits = output.programmes[0]?.credits;
      expect(credits?.actor).toBeDefined();
      expect(credits?.actor?.[0]?._value).toBe('Alan Smithee');
      expect(credits?.actor?.[0]?.role).toBe('Himself');
    });

    test('escapes quotes, apostrophes, and ampersands in actor roles', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const xml = writeXmltv(
        writer.generateXmltv([
          {
            channel: createChannel(),
            programs: [
              {
                programming: {
                  type: 'program',
                  program: createFakeProgram({
                    type: 'movie',
                    credits: [
                      {
                        uuid: v4(),
                        name: 'Michael Palin',
                        type: 'cast',
                        role: 'Various / "It\'s" man',
                        artwork: [],
                      },
                      {
                        uuid: v4(),
                        name: 'Tómas Matos',
                        type: 'cast',
                        role: 'Lattes & Lashes Technician',
                        artwork: [],
                      },
                    ],
                  }),
                },
                start: Date.now(),
                stop: Date.now() + 3600000,
                title: 'Live at the Hollywood Bowl',
              },
            ],
          },
        ]),
      );

      expect(xml).toContain(
        '<actor role="Various / &quot;It&#39;s&quot; man">Michael Palin</actor>',
      );
      expect(xml).toContain(
        '<actor role="Lattes &amp; Lashes Technician">Tómas Matos</actor>',
      );
    });

    test('maps director, writer, and producer credits correctly', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const channels: MaterializedChannelPrograms[] = [
        {
          channel: createChannel(),
          programs: [
            {
              programming: {
                type: 'program',
                program: {
                  ...createFakeProgram({
                    type: 'movie',
                    credits: [
                      {
                        uuid: v4(),
                        name: 'Alan Smithee',
                        type: 'director',
                      },
                      {
                        uuid: v4(),
                        name: 'Cordwainer Bird',
                        type: 'writer',
                      },
                      {
                        uuid: v4(),
                        name: 'John Doe',
                        type: 'producer',
                      },
                    ],
                  }),
                },
              },
              start: Date.now(),
              stop: Date.now() + 3600000,
              title: 'See You Next Wednesday',
            },
          ],
        },
      ];

      const output = writer.generateXmltv(channels);
      const credits = output.programmes[0]?.credits;
      expect(credits?.director?.[0]?._value).toBe('Alan Smithee');
      expect(credits?.writer?.[0]?._value).toBe('Cordwainer Bird');
      expect(credits?.producer?.[0]?._value).toBe('John Doe');
    });
  });

  describe('duration and metadata', () => {
    test('omits length when duration is zero or negative', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const channels: MaterializedChannelPrograms[] = [
        {
          channel: createChannel(),
          programs: [
            {
              programming: {
                type: 'program',
                program: {
                  ...createFakeProgram({
                    duration: 0,
                  }),
                },
              },
              start: Date.now(),
              stop: Date.now() + 3600000,
              title: 'Test',
            },
          ],
        },
      ];

      const output = writer.generateXmltv(channels);
      expect(output.programmes[0]?.length).toBeUndefined();
    });

    test('adds video present: false for tracks', () => {
      const writer = new XmlTvWriter(inMemorySettingsDB(), globalOptions());
      const channels: MaterializedChannelPrograms[] = [
        {
          channel: createChannel(),
          programs: [
            {
              programming: {
                type: 'program',
                program: {
                  ...createFakeProgram({
                    type: 'track',
                  }),
                },
              },
              start: Date.now(),
              stop: Date.now() + 3600000,
              title: 'Test Track',
            },
          ],
        },
      ];

      const output = writer.generateXmltv(channels);
      expect(output.programmes[0]?.video?.present).toBe(false);
    });
  });
});
