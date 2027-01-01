import { tag } from '@tunarr/types';
import { RemoteStream } from '@tunarr/types/schemas';
import { v4 } from 'uuid';
import { describe, expect, test } from 'vitest';
import type { MediaSourceId, MediaSourceName } from '../db/schema/base.ts';
import { ProgramSourceType } from '../db/schema/base.ts';
import type { ProgramWithRelationsOrm } from '../db/schema/derivedTypes.ts';
import { ProgramType } from '../db/schema/Program.ts';
import type { TerminalProgramSearchDocument } from '../services/MeilisearchService.ts';
import { createFakeProgramOrm } from '../testing/fakes/entityCreators.ts';
import { ApiProgramConverters } from './ApiProgramConverters.ts';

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
    audienceRating: null,
    criticRating: null,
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

describe('ApiProgramConverters.convertProgram', () => {
  test('converts a remote_stream program without mediaSource or library and satisfies RemoteStream schema', () => {
    const row = makeRemoteProgramRow({
      title: 'The Synthwave Channel',
      canonicalId: null,
      duration: 3_600_000,
    });

    const result = ApiProgramConverters.convertProgram(row, undefined);
    expect(result).not.toBeNull();

    const parsed = RemoteStream.parse(result);
    expect(parsed.uuid).toBe(row.uuid);
    expect(parsed.type).toBe('remote_stream');
    expect(parsed.sourceType).toBe('remote_stream');
    expect(parsed.title).toBe('The Synthwave Channel');
    expect(parsed.sortTitle).toBe('synthwave channel');
    expect(parsed.duration).toBe(3_600_000);
    expect(parsed.mediaSourceId).toBe('');
    expect(parsed.libraryId).toBe('');
    expect(parsed.canonicalId).toBe(row.uuid);
    expect(parsed.externalId).toBe(row.externalKey);
    expect(parsed.tags).toEqual([]);
    expect(parsed.artwork).toEqual([]);
    expect(parsed.year).toBeNull();
    expect(parsed.releaseDate).toBeNull();
  });

  test('maps artwork URLs, genres, tags, and release date for remote_stream programs', () => {
    const validArtId = v4();
    const invalidArtId = v4();
    const row = makeRemoteProgramRow({
      title: 'Big Buck Bunny',
      originalAirDate: '2008-04-10',
      artwork: [
        {
          uuid: validArtId,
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
        {
          uuid: invalidArtId,
          artworkType: 'poster',
          cachePath: null,
          createdAt: null,
          groupingId: null,
          programId: null,
          creditId: null,
          sourcePath: '/relative/path.jpg',
          updatedAt: null,
          blurHash43: null,
          blurHash64: null,
        },
      ],
      genres: [
        {
          genreId: v4(),
          programId: v4(),
          groupId: null,
          genre: { uuid: v4(), name: 'Animation' },
        },
      ],
    });

    const searchDoc = {
      tags: ['live', 'featured'],
    } as TerminalProgramSearchDocument;

    const result = ApiProgramConverters.convertProgram(row, searchDoc);
    const parsed = RemoteStream.parse(result);

    expect(parsed.year).toBe(2008);
    expect(parsed.releaseDateString).toBe('2008-04-10');
    expect(parsed.releaseDate).toEqual(expect.any(Number));
    expect(parsed.artwork).toEqual([
      {
        id: validArtId,
        type: 'thumbnail',
        path: 'https://example.com/thumb.jpg',
      },
      { id: invalidArtId, type: 'poster', path: null },
    ]);
    expect(parsed.genres).toEqual([{ name: 'Animation' }]);
    expect(parsed.tags).toEqual(['live', 'featured']);
  });

  test('passes movie audience and critic ratings through', () => {
    const row = makeRemoteProgramRow({
      type: ProgramType.Movie,
      sourceType: ProgramSourceType.Plex,
      externalSourceId: 'plex' as MediaSourceName,
      mediaSourceId: v4(),
      libraryId: v4(),
      title: 'Spirited Away',
      audienceRating: 8.6,
      criticRating: 9.7,
    });

    const result = ApiProgramConverters.convertProgram(row, undefined);

    expect(result).toMatchObject({
      type: 'movie',
      audienceRating: 8.6,
      criticRating: 9.7,
    });
  });

  test('keeps missing movie ratings null', () => {
    const row = makeRemoteProgramRow({
      type: ProgramType.Movie,
      sourceType: ProgramSourceType.Plex,
      externalSourceId: 'plex' as MediaSourceName,
      mediaSourceId: v4(),
      libraryId: v4(),
    });

    const result = ApiProgramConverters.convertProgram(row, undefined);

    expect(result).toMatchObject({
      type: 'movie',
      audienceRating: null,
      criticRating: null,
    });
  });
});

describe('ApiProgramConverters.convertProgram with other_video', () => {
  test('includes summary, plot, and tagline from the program row', () => {
    const program = createFakeProgramOrm({
      type: 'other_video',
      sourceType: 'local',
      externalKey: '/media/filler.mkv',
      mediaSourceId: tag<MediaSourceId>('media-source-1'),
      libraryId: 'library-1',
      canonicalId: 'canonical-1',
      summary: 'A local NFO plot',
      plot: 'A movie-style plot',
      tagline: 'A tagline',
    });

    const result = ApiProgramConverters.convertProgram(program, undefined);

    expect(result).toMatchObject({
      type: 'other_video',
      summary: 'A local NFO plot',
      plot: 'A movie-style plot',
      tagline: 'A tagline',
    });
  });
});
