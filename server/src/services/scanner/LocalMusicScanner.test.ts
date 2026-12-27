import { parseBuffer } from 'music-metadata';
import { describe, expect, test } from 'vitest';
import dayjs from '../../util/dayjs.ts';
import { releaseInfoFromTags } from './LocalMusicScanner.ts';

/** Builds a FLAC file without audio frames, holding only the given tags. */
function flacWithTags(tags: string[]): Uint8Array {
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

  const streamInfo = Buffer.alloc(34);
  streamInfo.writeUInt16BE(4096, 0);
  streamInfo.writeUInt16BE(4096, 2);
  // 44.1 kHz, 2 channels, 16 bits per sample
  streamInfo.writeUInt32BE(((44100 << 12) | (1 << 9) | (15 << 4)) >>> 0, 10);

  return Buffer.concat([
    Buffer.from('fLaC'),
    metadataBlock(0, false, streamInfo),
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
