import { faker } from '@faker-js/faker';
import { tag } from '@tunarr/types';
import dayjs from 'dayjs';
import tmp from 'tmp-promise';
import { v4 } from 'uuid';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { setGlobalOptions } from '../globals.ts';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { DBAccess } from './DBAccess.ts';
import { ExternalCollectionRepo } from './ExternalCollectionRepo.ts';
import type { MediaSourceId } from './schema/base.ts';
import type { DrizzleDBAccess } from './schema/index.ts';
import { MediaSource } from './schema/MediaSource.ts';
import { MediaSourceLibrary } from './schema/MediaSourceLibrary.ts';
import { Program } from './schema/Program.ts';
import type { ProgramGroupingType } from './schema/ProgramGrouping.ts';
import { ProgramGrouping } from './schema/ProgramGrouping.ts';

type Fixture = {
  db: string;
  drizzle: DrizzleDBAccess;
  repo: ExternalCollectionRepo;
};

const test = baseTest.extend<Fixture>({
  db: async ({}, use) => {
    const dbResult = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dbResult.path);
    setGlobalOptions({
      database: dbResult.path,
      log_level: 'info',
      verbose: 0,
    });
    await bootstrapTunarr();
    await use(dbResult.path);
    const dbPath = `${dbResult.path}/db.db`;
    await DBAccess.instance.closeConnection(dbPath);
    await dbResult.cleanup();
  },
  drizzle: async ({ db: _ }, use) => {
    const drizzle = DBAccess.instance.drizzle;
    if (!drizzle) {
      throw new Error('Drizzle is not initialized');
    }
    await use(drizzle);
  },
  repo: async ({ drizzle }, use) => {
    await use(new ExternalCollectionRepo(drizzle));
  },
});

async function createMediaSourceAndLibrary(drizzle: DrizzleDBAccess) {
  const mediaSourceId = v4() as MediaSourceId;
  const mediaSourceName = tag<string, 'MediaSourceName'>(
    faker.string.alpha(10),
  );
  await drizzle.insert(MediaSource).values({
    uuid: mediaSourceId,
    name: mediaSourceName,
    type: 'jellyfin',
    createdAt: +dayjs(),
    updatedAt: +dayjs(),
    uri: 'http://localhost:8096',
    accessToken: 'token',
    index: 0,
    sendChannelUpdates: false,
    sendGuideUpdates: false,
  });

  const libraryId = v4();
  await drizzle.insert(MediaSourceLibrary).values({
    uuid: libraryId,
    name: 'Library',
    mediaSourceId,
    mediaType: 'movies',
    externalKey: faker.string.alphanumeric(10),
    enabled: true,
  });

  return { mediaSourceId, mediaSourceName, libraryId };
}

async function insertProgram(
  drizzle: DrizzleDBAccess,
  mediaSourceId: MediaSourceId,
  mediaSourceName: string,
  libraryId: string,
  externalKey: string,
) {
  const uuid = v4();
  await drizzle.insert(Program).values({
    uuid,
    title: faker.word.words(2),
    type: 'movie',
    duration: 60000,
    externalKey,
    externalSourceId: mediaSourceName as never,
    mediaSourceId,
    libraryId,
    sourceType: 'jellyfin',
  });
  return uuid;
}

async function insertGrouping(
  drizzle: DrizzleDBAccess,
  mediaSourceId: MediaSourceId,
  libraryId: string,
  type: ProgramGroupingType,
  externalKey: string,
) {
  const uuid = v4();
  await drizzle.insert(ProgramGrouping).values({
    uuid,
    title: faker.word.words(2),
    type,
    mediaSourceId,
    libraryId,
    sourceType: 'jellyfin',
    externalKey,
  });
  return uuid;
}

describe('ExternalCollectionRepo', () => {
  test('records, deduplicates, reads, and removes program and grouping membership', async ({
    drizzle,
    repo,
  }) => {
    const { mediaSourceId, mediaSourceName, libraryId } =
      await createMediaSourceAndLibrary(drizzle);

    const collectionId = v4();
    await repo.insertCollection({
      uuid: collectionId,
      mediaSourceId,
      libraryId,
      externalKey: 'boxset-1',
      sourceType: 'jellyfin',
      title: 'Mixed Collection',
    });

    const movieId = await insertProgram(
      drizzle,
      mediaSourceId,
      mediaSourceName,
      libraryId,
      'movie-1',
    );
    const showId = await insertGrouping(
      drizzle,
      mediaSourceId,
      libraryId,
      'show',
      'show-1',
    );
    const seasonId = await insertGrouping(
      drizzle,
      mediaSourceId,
      libraryId,
      'season',
      'season-1',
    );
    const artistId = await insertGrouping(
      drizzle,
      mediaSourceId,
      libraryId,
      'artist',
      'artist-1',
    );
    const albumId = await insertGrouping(
      drizzle,
      mediaSourceId,
      libraryId,
      'album',
      'album-1',
    );

    await repo.addPrograms(collectionId, [movieId]);
    await repo.addProgramGroupings(collectionId, [
      showId,
      seasonId,
      artistId,
      albumId,
    ]);

    // Re-adding duplicates should be a no-op via unique constraints (including
    // grouping rows where program_id is NULL).
    await repo.addPrograms(collectionId, [movieId]);
    await repo.addProgramGroupings(collectionId, [showId, albumId]);

    const programs = await repo.getCollectionPrograms(collectionId);
    expect(programs.map((p) => p?.uuid)).toEqual([movieId]);

    const groupings = await repo.getCollectionProgramGroupings(collectionId);
    expect(groupings.map((g) => g?.uuid).sort()).toEqual(
      [showId, seasonId, artistId, albumId].sort(),
    );

    const full = await repo.getById(collectionId);
    expect(full).toBeDefined();
    if (!full) {
      throw new Error('Expected collection to be defined');
    }
    const fullProgramIds = full.programs
      .map((p) => p.program?.uuid)
      .filter(Boolean);
    const fullGroupingIds = full.groupings
      .map((g) => g.grouping?.uuid)
      .filter(Boolean);
    expect(fullProgramIds).toEqual([movieId]);
    expect(fullGroupingIds.sort()).toEqual(
      [showId, seasonId, artistId, albumId].sort(),
    );

    await repo.removePrograms(collectionId, [movieId]);
    await repo.removeProgramGroupings(collectionId, [showId, seasonId]);

    expect(await repo.getCollectionPrograms(collectionId)).toEqual([]);
    const remainingGroupings =
      await repo.getCollectionProgramGroupings(collectionId);
    expect(remainingGroupings.map((g) => g?.uuid).sort()).toEqual(
      [artistId, albumId].sort(),
    );
  });

  test('keeps membership isolated between same-titled collections on different media sources', async ({
    drizzle,
    repo,
  }) => {
    const ms1 = await createMediaSourceAndLibrary(drizzle);
    const ms2 = await createMediaSourceAndLibrary(drizzle);

    const coll1Id = v4();
    const coll2Id = v4();
    await repo.insertCollection({
      uuid: coll1Id,
      mediaSourceId: ms1.mediaSourceId,
      libraryId: ms1.libraryId,
      externalKey: 'boxset-a',
      sourceType: 'jellyfin',
      title: 'Action',
    });
    await repo.insertCollection({
      uuid: coll2Id,
      mediaSourceId: ms2.mediaSourceId,
      libraryId: ms2.libraryId,
      externalKey: 'boxset-b',
      sourceType: 'jellyfin',
      title: 'Action',
    });

    const movie1Id = await insertProgram(
      drizzle,
      ms1.mediaSourceId,
      ms1.mediaSourceName,
      ms1.libraryId,
      'm1',
    );
    const movie2Id = await insertProgram(
      drizzle,
      ms2.mediaSourceId,
      ms2.mediaSourceName,
      ms2.libraryId,
      'm2',
    );

    await repo.addPrograms(coll1Id, [movie1Id]);
    await repo.addPrograms(coll2Id, [movie2Id]);

    await repo.removePrograms(coll1Id, [movie1Id]);

    expect(await repo.getCollectionPrograms(coll1Id)).toEqual([]);
    expect(
      (await repo.getCollectionPrograms(coll2Id)).map((p) => p?.uuid),
    ).toEqual([movie2Id]);
  });

  test('finds collections by title holding given programs or groupings', async ({
    drizzle,
    repo,
  }) => {
    const { mediaSourceId, mediaSourceName, libraryId } =
      await createMediaSourceAndLibrary(drizzle);

    const fav1 = v4();
    const fav2 = v4();
    const other = v4();
    await repo.insertCollection({
      uuid: fav1,
      mediaSourceId,
      libraryId,
      externalKey: 'fav-1',
      sourceType: 'jellyfin',
      title: 'Favorites',
    });
    await repo.insertCollection({
      uuid: fav2,
      mediaSourceId,
      libraryId,
      externalKey: 'fav-2',
      sourceType: 'jellyfin',
      title: 'Favorites',
    });
    await repo.insertCollection({
      uuid: other,
      mediaSourceId,
      libraryId,
      externalKey: 'other-1',
      sourceType: 'jellyfin',
      title: 'Other',
    });

    const movieShared = await insertProgram(
      drizzle,
      mediaSourceId,
      mediaSourceName,
      libraryId,
      'm-shared',
    );
    const movieOnlyOther = await insertProgram(
      drizzle,
      mediaSourceId,
      mediaSourceName,
      libraryId,
      'm-other',
    );
    const showShared = await insertGrouping(
      drizzle,
      mediaSourceId,
      libraryId,
      'show',
      's-shared',
    );

    await repo.addPrograms(fav1, [movieShared]);
    await repo.addPrograms(fav2, [movieShared]);
    await repo.addPrograms(other, [movieShared, movieOnlyOther]);
    await repo.addProgramGroupings(fav1, [showShared]);
    await repo.addProgramGroupings(fav2, [showShared]);

    const programMap = await repo.getProgramCollectionIdsByTitle('Favorites', [
      movieShared,
      movieOnlyOther,
    ]);
    expect([...(programMap.get(movieShared) ?? [])].sort()).toEqual(
      [fav1, fav2].sort(),
    );
    expect(programMap.has(movieOnlyOther)).toBe(false);

    const groupingMap = await repo.getGroupingCollectionIdsByTitle(
      'Favorites',
      [showShared],
    );
    expect([...(groupingMap.get(showShared) ?? [])].sort()).toEqual(
      [fav1, fav2].sort(),
    );

    expect(
      (await repo.getProgramCollectionIdsByTitle('Favorites', [])).size,
    ).toBe(0);
    expect(
      (await repo.getGroupingCollectionIdsByTitle('Favorites', [])).size,
    ).toBe(0);
  });
});
