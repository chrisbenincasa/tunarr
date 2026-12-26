import { faker } from '@faker-js/faker';
import { tag } from '@tunarr/types';
import { OtherVideoMetadata, RemoteStream } from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import { eq } from 'drizzle-orm';
import type { Kysely } from 'kysely';
import tmp from 'tmp-promise';
import { v4 } from 'uuid';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../../bootstrap.ts';
import { setGlobalOptions } from '../../globals.ts';
import { copyPreMigratedDb } from '../../testing/testDbFactory.ts';
import type { MediaSourceMovie } from '../../types/Media.ts';
import { DBAccess } from '../DBAccess.ts';
import type { MediaSourceId, MediaSourceName } from '../schema/base.ts';
import { ProgramSourceType } from '../schema/base.ts';
import type { DB } from '../schema/db.ts';
import type { ProgramWithRelationsOrm } from '../schema/derivedTypes.ts';
import type { DrizzleDBAccess } from '../schema/index.ts';
import { MediaSource } from '../schema/MediaSource.ts';
import { MediaSourceLibrary } from '../schema/MediaSourceLibrary.ts';
import { Program, ProgramType } from '../schema/Program.ts';
import { ProgramConverter } from './ProgramConverter.ts';
import { ProgramDaoMinter } from './ProgramMinter.ts';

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
    audienceRating: null,
    canonicalId: uuid,
    criticRating: null,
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

  baseTest(
    'converts a remote_stream program with null mediaSourceId and libraryId and satisfies RemoteStream schema',
    () => {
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
    },
  );

  baseTest(
    'preserves artwork, identifiers, year, and originalAirDate on remote_stream programs',
    () => {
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
    },
  );

  baseTest(
    'passes summary, plot, and tagline through for other_video programs',
    () => {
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
    },
  );

  baseTest(
    'preserves null summary, plot, and tagline for other_video programs',
    () => {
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
    },
  );
});

type MovieOverrides = Partial<
  Pick<
    MediaSourceMovie,
    'audienceRating' | 'criticRating' | 'plot' | 'summary' | 'tagline'
  >
>;

type Fixture = {
  db: string;
  drizzle: DrizzleDBAccess;
};

const test = baseTest.extend<Fixture>({
  db: async ({}, use) => {
    const dbResult = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dbResult.path);
    setGlobalOptions({
      database: dbResult.path,
      log_level: 'debug',
      verbose: 0,
    });
    await bootstrapTunarr();
    await use(dbResult.path);
    await dbResult.cleanup();
  },
  drizzle: async ({ db: _ }, use) => {
    const drizzle = DBAccess.instance.drizzle;
    if (!drizzle) {
      throw new Error('Drizzle is not initialized');
    }

    // DBAccess is a process-wide singleton, so rows survive between tests.
    await drizzle.delete(Program);
    await use(drizzle);
  },
});

async function createLibrary(drizzle: DrizzleDBAccess) {
  const mediaSourceId = v4() as MediaSourceId;
  const [mediaSource] = await drizzle
    .insert(MediaSource)
    .values({
      uuid: mediaSourceId,
      name: tag(faker.string.alpha(10)),
      type: 'local',
      createdAt: +dayjs(),
      updatedAt: +dayjs(),
      uri: '',
      accessToken: '',
      index: 0,
      sendChannelUpdates: false,
      sendGuideUpdates: false,
    })
    .returning();

  const [library] = await drizzle
    .insert(MediaSourceLibrary)
    .values({
      uuid: v4(),
      name: faker.music.genre(),
      mediaSourceId,
      mediaType: 'movies',
      externalKey: faker.string.alphanumeric(10),
      enabled: true,
    })
    .returning();

  if (!mediaSource || !library) {
    throw new Error('Failed to create the media source and library');
  }
  return { mediaSource, library };
}

function makeMovie(
  mediaSourceId: string,
  libraryId: string,
  overrides: MovieOverrides,
): MediaSourceMovie {
  return {
    uuid: v4(),
    type: 'movie',
    sourceType: 'local',
    externalId: faker.string.alphanumeric(16),
    canonicalId: faker.string.alphanumeric(16),
    mediaSourceId,
    libraryId,
    identifiers: [],
    title: faker.word.words(3),
    sortTitle: faker.word.words(3),
    originalTitle: null,
    tags: [],
    year: 2001,
    releaseDate: null,
    releaseDateString: null,
    summary: null,
    plot: null,
    tagline: null,
    rating: 'PG',
    artwork: [],
    state: 'ok',
    duration: 60_000,
    ...overrides,
  };
}

async function roundTrip(drizzle: DrizzleDBAccess, overrides: MovieOverrides) {
  const { mediaSource, library } = await createLibrary(drizzle);
  const minted = new ProgramDaoMinter().mintMovie(
    mediaSource,
    library,
    makeMovie(mediaSource.uuid, library.uuid, overrides),
  );
  await drizzle.insert(Program).values(minted.program);

  const row = await drizzle.query.program.findFirst({
    where: eq(Program.uuid, minted.program.uuid),
    with: { externalIds: true },
  });
  if (!row) {
    throw new Error('Inserted program was not found');
  }

  const db = DBAccess.instance.db;
  if (!db) {
    throw new Error('Kysely is not initialized');
  }
  return new ProgramConverter(db).programDaoToTerminalProgram(row);
}

describe('movie ratings round trip', () => {
  test('keeps audience and critic ratings through the database', async ({
    drizzle,
  }) => {
    const program = await roundTrip(drizzle, {
      audienceRating: 7.8,
      criticRating: 91,
    });

    expect(program?.type).toBe('movie');
    if (program?.type !== 'movie') {
      return;
    }
    expect(program.audienceRating).toBe(7.8);
    expect(program.criticRating).toBe(91);
  });

  test('stores missing ratings as null', async ({ drizzle }) => {
    const program = await roundTrip(drizzle, {});

    expect(program?.type).toBe('movie');
    if (program?.type !== 'movie') {
      return;
    }
    expect(program.audienceRating).toBeNull();
    expect(program.criticRating).toBeNull();
  });
});

describe('movie description round trip', () => {
  test('keeps a plot stored without a summary', async ({ drizzle }) => {
    const program = await roundTrip(drizzle, {
      plot: 'A plot from Jellyfin',
      summary: null,
    });

    expect(program?.type).toBe('movie');
    if (program?.type !== 'movie') {
      return;
    }
    expect(program.plot).toBe('A plot from Jellyfin');
  });

  test('falls back to the summary when no plot is stored', async ({
    drizzle,
  }) => {
    const program = await roundTrip(drizzle, {
      plot: null,
      summary: 'A summary from Plex',
    });

    expect(program?.type).toBe('movie');
    if (program?.type !== 'movie') {
      return;
    }
    expect(program.plot).toBe('A summary from Plex');
    expect(program.summary).toBe('A summary from Plex');
  });

  test('keeps a stored tagline', async ({ drizzle }) => {
    const program = await roundTrip(drizzle, {
      tagline: 'In space no one can hear you scream.',
    });

    expect(program?.type).toBe('movie');
    if (program?.type !== 'movie') {
      return;
    }
    expect(program.tagline).toBe('In space no one can hear you scream.');
  });
});
