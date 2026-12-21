import { tag } from '@tunarr/types';
import { OtherVideoMetadata, RemoteStream } from '@tunarr/types/schemas';
import type { Kysely } from 'kysely';
import { v4 } from 'uuid';
import { describe, expect, test } from 'vitest';
import type { MediaSourceId, MediaSourceName } from '../schema/base.ts';
import { ProgramSourceType } from '../schema/base.ts';
import type { DB } from '../schema/db.ts';
import type { ProgramWithRelationsOrm } from '../schema/derivedTypes.ts';
import { ProgramType } from '../schema/Program.ts';
import { ProgramConverter } from './ProgramConverter.ts';

function makeRemoteProgramRow(
  overrides: Partial<ProgramWithRelationsOrm> = {},
): ProgramWithRelationsOrm {
  const uuid = v4();
  const now = Date.now();
  return {
    uuid,
    createdAt: now,
    updatedAt: now,
    albumName: null,
    albumUuid: null,
    artistName: null,
    artistUuid: null,
    canonicalId: uuid,
    duration: 1_800_000,
    episode: null,
    episodeIcon: null,
    externalKey: uuid,
    externalSourceId: ProgramSourceType.RemoteStream as MediaSourceName,
    mediaSourceId: null,
    libraryId: null,
    localMediaFolderId: null,
    localMediaSourcePathId: null,
    filePath: null,
    grandparentExternalKey: null,
    icon: null,
    originalAirDate: null,
    parentExternalKey: null,
    plexFilePath: null,
    plexRatingKey: null,
    rating: null,
    seasonIcon: null,
    seasonNumber: null,
    seasonUuid: null,
    showIcon: null,
    showTitle: null,
    sourceType: ProgramSourceType.RemoteStream,
    summary: null,
    plot: null,
    tagline: null,
    title: 'Lofi Radio',
    tvShowUuid: null,
    type: ProgramType.RemoteStream,
    year: null,
    state: 'ok',
    streamSelectionProfileId: null,
    ...overrides,
  };
}

describe('ProgramConverter.programDaoToTerminalProgram', () => {
  const converter = new ProgramConverter({} as Kysely<DB>);

  test('converts a remote_stream program with null mediaSourceId and libraryId and satisfies RemoteStream schema', () => {
    const row = makeRemoteProgramRow({
      title: 'The Lofi Stream',
      canonicalId: null,
      duration: 634_000,
    });

    const result = converter.programDaoToTerminalProgram(row);
    expect(result).not.toBeNull();

    const parsed = RemoteStream.parse(result);
    expect(parsed.uuid).toBe(row.uuid);
    expect(parsed.type).toBe('remote_stream');
    expect(parsed.sourceType).toBe('remote_stream');
    expect(parsed.title).toBe('The Lofi Stream');
    expect(parsed.sortTitle).toBe('lofi stream');
    expect(parsed.duration).toBe(634_000);
    expect(parsed.mediaSourceId).toBe('');
    expect(parsed.libraryId).toBe('');
    expect(parsed.canonicalId).toBe(row.uuid);
    expect(parsed.externalId).toBe(row.externalKey);
    expect(parsed.identifiers).toEqual([]);
    expect(parsed.artwork).toEqual([]);
    expect(parsed.releaseDate).toBeNull();
    expect(parsed.releaseDateString).toBeNull();
    expect(parsed.state).toBe('ok');
  });

  test('preserves artwork, identifiers, year, and originalAirDate on remote_stream programs', () => {
    const artworkId = v4();
    const row = makeRemoteProgramRow({
      title: 'Big Buck Bunny',
      year: 2008,
      originalAirDate: '2008-04-10',
      externalIds: [
        {
          uuid: v4(),
          createdAt: null,
          updatedAt: null,
          directFilePath: null,
          externalFilePath: null,
          externalKey: 'yt-123',
          externalSourceId: 'youtube',
          mediaSourceId: null,
          programUuid: v4(),
          sourceType: 'imdb',
        },
      ],
      artwork: [
        {
          uuid: artworkId,
          artworkType: 'thumbnail',
          cachePath: null,
          createdAt: null,
          groupingId: null,
          programId: null,
          creditId: null,
          sourcePath: 'https://example.com/thumb.jpg',
          updatedAt: null,
          blurHash43: null,
          blurHash64: null,
        },
      ],
    });

    const result = converter.programDaoToTerminalProgram(row);
    const parsed = RemoteStream.parse(result);

    expect(parsed.year).toBe(2008);
    expect(parsed.releaseDateString).toBe('2008-04-10');
    expect(parsed.releaseDate).toEqual(expect.any(Number));
    expect(parsed.identifiers).toEqual([
      { id: 'yt-123', type: 'imdb', sourceId: 'youtube' },
    ]);
    expect(parsed.artwork).toEqual([{ id: artworkId, type: 'thumbnail' }]);
  });

  test('passes summary, plot, and tagline through for other_video programs', () => {
    const row = makeRemoteProgramRow({
      type: ProgramType.OtherVideo,
      sourceType: ProgramSourceType.Local,
      externalSourceId: 'Local Videos' as MediaSourceName,
      mediaSourceId: tag<MediaSourceId>('media-source-1'),
      libraryId: 'library-1',
      externalKey: '/media/filler.mkv',
      externalIds: [],
      title: 'Filler Clip',
      summary: 'A local NFO plot',
      plot: 'A detailed plot',
      tagline: 'A catchy tagline',
    });

    const result = converter.programDaoToTerminalProgram(row);
    expect(result).not.toBeNull();

    const parsed = OtherVideoMetadata.parse(result);
    expect(parsed.type).toBe('other_video');
    expect(parsed.summary).toBe('A local NFO plot');
    expect(parsed.plot).toBe('A detailed plot');
    expect(parsed.tagline).toBe('A catchy tagline');
  });

  test('preserves null summary, plot, and tagline for other_video programs', () => {
    const row = makeRemoteProgramRow({
      type: ProgramType.OtherVideo,
      sourceType: ProgramSourceType.Local,
      externalSourceId: 'Local Videos' as MediaSourceName,
      mediaSourceId: tag<MediaSourceId>('media-source-1'),
      libraryId: 'library-1',
      externalKey: '/media/filler.mkv',
      externalIds: [],
      title: 'Filler Clip',
      summary: null,
      plot: null,
      tagline: null,
    });

    const result = converter.programDaoToTerminalProgram(row);
    expect(result).not.toBeNull();

    const parsed = OtherVideoMetadata.parse(result);
    expect(parsed.type).toBe('other_video');
    expect(parsed.summary).toBeNull();
    expect(parsed.plot).toBeNull();
    expect(parsed.tagline).toBeNull();
  });
});
