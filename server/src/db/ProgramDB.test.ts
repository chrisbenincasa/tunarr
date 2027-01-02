import { faker } from '@faker-js/faker';
import { tag } from '@tunarr/types';
import dayjs from 'dayjs';
import { eq, sql, SQL } from 'drizzle-orm';
import { SelectResultFields } from 'drizzle-orm/query-builders/select.types';
import { SelectedFields } from 'drizzle-orm/sqlite-core';
import { range } from 'lodash-es';
import fs from 'node:fs/promises';
import path from 'node:path';
import tmp from 'tmp-promise';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { StrictOmit } from 'ts-essentials';
import { v4 } from 'uuid';
import { test as baseTest } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { globalOptions, setGlobalOptions } from '../globals.ts';
import { FileSystemService } from '../services/FileSystemService.ts';
import { fileExists } from '../util/fsUtil.ts';
import { DBAccess } from './DBAccess.ts';
import { IProgramDB } from './interfaces/IProgramDB.ts';
import { ProgramDB } from './ProgramDB.ts';
import { BasicProgramRepository } from './program/BasicProgramRepository.ts';
import { ProgramGroupingRepository } from './program/ProgramGroupingRepository.ts';
import { ProgramExternalIdRepository } from './program/ProgramExternalIdRepository.ts';
import { ProgramUpsertRepository } from './program/ProgramUpsertRepository.ts';
import { ProgramMetadataRepository } from './program/ProgramMetadataRepository.ts';
import { ProgramGroupingUpsertRepository } from './program/ProgramGroupingUpsertRepository.ts';
import { ProgramSearchRepository } from './program/ProgramSearchRepository.ts';
import { ProgramStateRepository } from './program/ProgramStateRepository.ts';
import { NewArtwork } from './schema/Artwork.ts';
import { NewProgramChapter, ProgramChapter } from './schema/ProgramChapter.ts';
import { ProgramVersion } from './schema/ProgramVersion.ts';
import {
  MediaSourceId,
  MediaSourceType,
  ProgramExternalIdSourceType,
} from './schema/base.ts';
import {
  NewCreditWithArtwork,
  NewProgramGroupingWithRelations,
  NewProgramWithRelations,
  SpecificProgramGroupingType,
} from './schema/derivedTypes.ts';
import { NewGenre } from './schema/Genre.ts';
import { DrizzleDBAccess } from './schema/index.ts';
import {
  MediaSource,
  MediaSourceOrm,
  NewMediaSourceOrm,
} from './schema/MediaSource.ts';
import {
  MediaSourceLibrary,
  MediaSourceLibraryOrm,
} from './schema/MediaSourceLibrary.ts';
import { NewProgramDao, Program, ProgramType } from './schema/Program.ts';
import {
  NewProgramGroupingOrm,
  ProgramGrouping,
  ProgramGroupingType,
} from './schema/ProgramGrouping.ts';
import { NewMultiProgramGroupingId } from './schema/ProgramGroupingExternalId.ts';
import {
  NewProgramSubtitles,
  ProgramSubtitles,
} from './schema/ProgramSubtitles.ts';
import { NewStudio, Studio, StudioEntity } from './schema/Studio.ts';
import { StreamSelectionProfile } from './schema/StreamSelectionProfile.ts';
import { NewTag } from './schema/Tag.ts';

export function jsonObject<T extends SelectedFields>(shape: T) {
  const chunks: SQL[] = [];

  Object.entries(shape).forEach(([key, value]) => {
    if (chunks.length > 0) {
      chunks.push(sql.raw(`,`));
    }

    chunks.push(sql.raw(`'${key}',`));

    chunks.push(sql`${value}`);
  });

  return sql<SelectResultFields<T>>`coalesce(json_object(${sql.join(
    chunks,
  )}),  ${sql`json_object()`})`;
}

export function jsonAggObject<T extends SelectedFields>(shape: T) {
  return sql<SelectResultFields<T>[]>`coalesce(json_group_array(${jsonObject(
    shape,
  )}), ${sql`json_array()`})`.mapWith(
    (v) => JSON.parse(v) as SelectResultFields<T>[],
  );
}

type Fixture = {
  db: string;
  programDb: IProgramDB;
  drizzle: DrizzleDBAccess;
  stateRepo: ProgramStateRepository;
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
  programDb: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;

    const metadataRepo = new ProgramMetadataRepository(
      dbAccess.drizzle!,
      new FileSystemService(globalOptions()),
    );
    const externalIdRepo = new ProgramExternalIdRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
    );
    const groupingUpsertRepo = new ProgramGroupingUpsertRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
      metadataRepo,
    );
    const upsertRepo = new ProgramUpsertRepository(
      dbAccess.drizzle!,
      externalIdRepo,
      metadataRepo,
    );
    const programDb = new ProgramDB(
      new BasicProgramRepository(dbAccess.db!, dbAccess.drizzle!),
      new ProgramGroupingRepository(dbAccess.db!, dbAccess.drizzle!),
      externalIdRepo,
      upsertRepo,
      metadataRepo,
      groupingUpsertRepo,
      new ProgramSearchRepository(dbAccess.db!, dbAccess.drizzle!),
      new ProgramStateRepository(dbAccess.drizzle!),
    );

    await use(programDb);
  },
  drizzle: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;
    await use(dbAccess.drizzle!);
  },
  stateRepo: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;
    const drizzle = dbAccess.drizzle!;
    // DBAccess is a process-wide singleton, so trashed rows can leak in from
    // earlier tests in this file. Start from an empty trash.
    await drizzle.delete(Program).where(eq(Program.state, 'missing'));
    await drizzle
      .delete(ProgramGrouping)
      .where(eq(ProgramGrouping.state, 'missing'));
    await use(new ProgramStateRepository(drizzle));
  },
});

// Test helper functions
async function createTestMediaSourceLibrary(
  drizzle: DrizzleDBAccess,
  overrides?: Partial<NewMediaSourceOrm>,
): Promise<MediaSourceLibraryOrm> {
  // First create a media source
  const mediaSource = {
    uuid: v4() as MediaSourceId,
    name: tag(faker.string.alpha()),
    type: 'local' as const,
    createdAt: +dayjs(),
    updatedAt: +dayjs(),
    uri: '',
    accessToken: '',
    clientIdentifier: null,
    index: 0,
    sendChannelUpdates: false,
    sendGuideUpdates: false,
    username: null,
    userId: null,
    mediaType: null,
    ...(overrides ?? {}),
  } satisfies MediaSourceOrm;

  await drizzle.insert(MediaSource).values(mediaSource);

  // Then create a library
  const library = {
    uuid: v4(),
    name: faker.music.genre(),
    mediaSourceId: mediaSource.uuid,
    mediaType: 'movies' as const,
    lastScannedAt: null,
    externalKey: faker.string.alphanumeric(10),
    enabled: true,
  } satisfies typeof MediaSourceLibrary.$inferInsert;

  await drizzle.insert(MediaSourceLibrary).values(library);

  return library;
}

function createBaseProgramGrouping<Typ extends ProgramGroupingType>(
  type: Typ,
  libraryId: string,
  sourceType: MediaSourceType = 'local',
  overrides?: StrictOmit<Partial<NewProgramGroupingOrm>, 'type'>,
): SpecificProgramGroupingType<Typ, NewProgramGroupingOrm> {
  const now = +dayjs();
  return {
    uuid: v4(),
    canonicalId: v4(),
    createdAt: now,
    updatedAt: now,
    icon: null,
    index: null,
    summary: faker.lorem.paragraph(),
    plot: null,
    tagline: null,
    title: faker.music.songName(),
    type,
    year: faker.date.past().getFullYear(),
    releaseDate: null,
    rating: null,
    sourceType,
    externalKey:
      sourceType === 'local'
        ? faker.system.filePath()
        : faker.string.alphanumeric(10),
    mediaSourceId: tag<MediaSourceId>(v4()),
    artistUuid: null,
    showUuid: null,
    libraryId,
    state: 'ok',
    ...overrides,
  } as const;
}

function createBaseProgram(
  type: ProgramType,
  libraryId: string,
  sourceType: MediaSourceType = 'local',
  overrides?: Partial<NewProgramDao>,
): NewProgramDao {
  const now = +dayjs();
  return {
    uuid: v4(),
    canonicalId: v4(),
    createdAt: now,
    updatedAt: now,
    albumName: null,
    albumUuid: null,
    artistName: null,
    artistUuid: null,
    duration: faker.number.int({ min: 60000, max: 7200000 }), // 1 minute to 2 hours in ms
    episode: type === 'episode' ? faker.number.int({ min: 1, max: 24 }) : null,
    episodeIcon: null,
    externalKey:
      sourceType === 'local'
        ? faker.system.filePath()
        : faker.string.alphanumeric(10),
    externalSourceId: tag(faker.string.alphanumeric(8)),
    mediaSourceId: tag<MediaSourceId>(v4()),
    libraryId,
    localMediaFolderId: null,
    localMediaSourcePathId: null,
    filePath: sourceType === 'local' ? faker.system.filePath() : null,
    grandparentExternalKey: null,
    icon: null,
    originalAirDate: null,
    parentExternalKey: null,
    plexFilePath: null,
    plexRatingKey: null,
    rating: null,
    seasonIcon: null,
    seasonNumber:
      type === 'episode' ? faker.number.int({ min: 1, max: 10 }) : null,
    seasonUuid: null,
    showIcon: null,
    showTitle: type === 'episode' ? faker.word.words(3) : null,
    sourceType,
    summary: faker.lorem.paragraph(),
    plot: null,
    tagline: null,
    title:
      type === 'movie'
        ? faker.word.words(3)
        : type === 'track'
          ? faker.music.songName()
          : faker.lorem.words(4),
    tvShowUuid: null,
    type,
    year: faker.date.past().getFullYear(),
    state: 'ok',
    ...overrides,
  };
}

function createGroupingExternalId(
  groupUuid: string,
  sourceType: Exclude<ProgramExternalIdSourceType, 'local'> = 'plex',
  mediaSourceId: string | MediaSourceId = v4(),
  externalKey: string = faker.string.alphanumeric(10),
): NewMultiProgramGroupingId {
  return {
    type: 'multi',
    uuid: v4(),
    groupUuid,
    sourceType,
    externalKey,
    externalSourceId: tag(faker.string.alphanumeric(8)),
    mediaSourceId: tag<MediaSourceId>(mediaSourceId),
    libraryId: null,
    externalFilePath: null,
    createdAt: +dayjs(),
    updatedAt: +dayjs(),
  };
}

function createGenre(): NewGenre {
  return {
    uuid: v4(),
    name: faker.music.genre(),
  };
}

function createStudio(): NewStudio {
  return {
    uuid: v4(),
    name: faker.company.name(),
  };
}

function createTag(): NewTag {
  return {
    uuid: v4(),
    tag: faker.string.alphanumeric({ length: 20 }),
  };
}

function createSubtitle(
  programId: string,
  overrides?: Partial<NewProgramSubtitles>,
): NewProgramSubtitles {
  const now = dayjs().toDate();
  return {
    uuid: v4(),
    programId,
    createdAt: now,
    updatedAt: now,
    language: faker.helpers.arrayElement(['eng', 'spa', 'fra', 'deu', 'jpn']),
    subtitleType: 'embedded',
    default: false,
    forced: false,
    path: null,
    sdh: false,
    streamIndex: faker.number.int({ min: 2, max: 10 }),
    codec: faker.helpers.arrayElement(['srt', 'ass', 'pgs', 'vobsub']),
    ...overrides,
  };
}

function createArtwork(groupingId: string): NewArtwork {
  return {
    uuid: v4(),
    artworkType: 'poster',
    groupingId,
    programId: null,
    creditId: null,
    sourcePath: faker.internet.url(),
    cachePath: null,
    createdAt: dayjs().toDate(),
    updatedAt: dayjs().toDate(),
  };
}

function createCreditWithArtwork(groupingId: string): NewCreditWithArtwork {
  const creditId = v4();
  return {
    credit: {
      type: 'cast',
      uuid: creditId,
      groupingId,
      programId: null,
      name: faker.person.fullName(),
      role: faker.person.jobTitle(),
      index: faker.number.int({ min: 0, max: 10 }),
      createdAt: dayjs().toDate(),
      updatedAt: dayjs().toDate(),
    },
    artwork: [
      {
        uuid: v4(),
        artworkType: 'thumbnail',
        groupingId: null,
        programId: null,
        creditId: creditId,
        sourcePath: faker.internet.url(),
        cachePath: null,
        createdAt: dayjs().toDate(),
        updatedAt: dayjs().toDate(),
      },
    ],
  };
}

function createProgramGrouping<Typ extends ProgramGroupingType>(
  type: Typ,
  libraryId: string,
  sourceType: MediaSourceType = 'local',
  overrides?: Partial<NewProgramGroupingOrm>,
): NewProgramGroupingWithRelations<Typ> {
  const groupingId = v4();
  const programGrouping = createBaseProgramGrouping(
    type,
    libraryId,
    sourceType,
    { uuid: groupingId, ...overrides },
  );

  return {
    programGrouping: programGrouping,
    externalIds:
      sourceType !== 'local'
        ? [
            createGroupingExternalId(
              programGrouping.uuid,
              sourceType,
              overrides?.mediaSourceId ?? programGrouping.mediaSourceId,
              programGrouping.externalKey,
            ),
          ]
        : [],
    artwork: [createArtwork(groupingId)],
    credits: [createCreditWithArtwork(groupingId)],
    genres: [createGenre()],
    studios: [createStudio()],
    tags: [createTag()],
  };
}

describe('ProgramDB', () => {
  describe('upsertProgramGrouping', () => {
    describe('local media - insert operations', () => {
      test('should insert a new show (local)', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.wasUpdated).toBe(false);
        expect(result.entity).toBeDefined();
        expect(result.entity.type).toBe('show');
        expect(result.entity.title).toBe(showGrouping.programGrouping.title);
        expect(result.entity.sourceType).toBe('local');
      });

      test('should insert a new season (local) with parent show', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const showResult = await programDb.upsertProgramGrouping(showGrouping);

        const seasonGrouping = createProgramGrouping(
          'season',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
            showUuid: showResult.entity.uuid,
          },
        );

        const result = await programDb.upsertProgramGrouping(seasonGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.wasUpdated).toBe(false);
        expect(result.entity).toBeDefined();
        expect(result.entity.type).toBe('season');
        expect(result.entity.showUuid).toBe(showResult.entity.uuid);
        expect(result.entity.title).toBe(seasonGrouping.programGrouping.title);
      });

      test('should insert a new artist (local)', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const artistGrouping = createProgramGrouping(
          'artist',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
          },
        );

        const result = await programDb.upsertProgramGrouping(artistGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.wasUpdated).toBe(false);
        expect(result.entity).toBeDefined();
        expect(result.entity.type).toBe('artist');
        expect(result.entity.title).toBe(artistGrouping.programGrouping.title);
      });

      test('should insert a new album (local) with parent artist', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const artistGrouping = createProgramGrouping(
          'artist',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
          },
        );
        const artistResult =
          await programDb.upsertProgramGrouping(artistGrouping);

        const albumGrouping = createProgramGrouping(
          'album',
          library.uuid,

          'local',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
            artistUuid: artistResult.entity.uuid,
          },
        );

        const result = await programDb.upsertProgramGrouping(albumGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.wasUpdated).toBe(false);
        expect(result.entity).toBeDefined();
        expect(result.entity.type).toBe('album');
        expect(result.entity.artistUuid).toBe(artistResult.entity.uuid);
        expect(result.entity.title).toBe(albumGrouping.programGrouping.title);
      });
    });

    describe('external media - insert operations', () => {
      test('should insert a new show from Plex', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.wasUpdated).toBe(false);
        expect(result.entity).toBeDefined();
        expect(result.entity.type).toBe('show');
        expect(result.entity.sourceType).toBe('plex');
        expect(result.entity.externalIds).toHaveLength(1);
      });

      test('should insert a new show from Jellyfin', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'jellyfin',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.wasUpdated).toBe(false);
        expect(result.entity.sourceType).toBe('jellyfin');
      });

      test('should insert a new show from Emby', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'emby',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.wasUpdated).toBe(false);
        expect(result.entity.sourceType).toBe('emby');
      });

      test('should insert a season from Plex with parent show', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const showResult = await programDb.upsertProgramGrouping(showGrouping);

        const seasonGrouping = createProgramGrouping(
          'season',
          library.uuid,
          'plex',
          {
            showUuid: showResult.entity.uuid,
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(seasonGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.entity.type).toBe('season');
        expect(result.entity.showUuid).toBe(showResult.entity.uuid);
        expect(result.entity.sourceType).toBe('plex');
      });

      test('should insert an artist from Plex', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const artistGrouping = createProgramGrouping(
          'artist',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(artistGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.entity.type).toBe('artist');
        expect(result.entity.sourceType).toBe('plex');
      });

      test('should insert an album from Jellyfin with parent artist', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const artistGrouping = createProgramGrouping(
          'artist',
          library.uuid,
          'jellyfin',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
          },
        );
        const artistResult =
          await programDb.upsertProgramGrouping(artistGrouping);

        const albumGrouping = createProgramGrouping(
          'album',
          library.uuid,
          'jellyfin',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
            artistUuid: artistResult.entity.uuid,
          },
        );

        const result = await programDb.upsertProgramGrouping(albumGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.entity.type).toBe('album');
        expect(result.entity.artistUuid).toBe(artistResult.entity.uuid);
        expect(result.entity.sourceType).toBe('jellyfin');
      });
    });

    describe('update operations - local media', () => {
      test('should find existing local show and not re-insert', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        // Insert first time
        const firstResult = await programDb.upsertProgramGrouping(showGrouping);
        expect(firstResult.wasInserted).toBe(true);

        // Try to insert again with same title, library, and type
        const secondResult =
          await programDb.upsertProgramGrouping(showGrouping);

        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.wasUpdated).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });

      test('should find existing local season by title, library, year, and parent show', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const showResult = await programDb.upsertProgramGrouping(showGrouping);

        const seasonGrouping = createProgramGrouping(
          'season',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
            showUuid: showResult.entity.uuid,
          },
        );

        const firstResult =
          await programDb.upsertProgramGrouping(seasonGrouping);
        const secondResult =
          await programDb.upsertProgramGrouping(seasonGrouping);

        expect(firstResult.wasInserted).toBe(true);
        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });

      test('should find existing local album by title, library, year, and parent artist', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const artistGrouping = createProgramGrouping(
          'artist',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
          },
        );
        const artistResult =
          await programDb.upsertProgramGrouping(artistGrouping);

        const albumGrouping = createProgramGrouping(
          'album',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
            artistUuid: artistResult.entity.uuid,
          },
        );

        const firstResult =
          await programDb.upsertProgramGrouping(albumGrouping);
        const secondResult =
          await programDb.upsertProgramGrouping(albumGrouping);

        expect(firstResult.wasInserted).toBe(true);
        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });

      test('should update existing local show when forceUpdate is true', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
          },
        );

        const firstResult = await programDb.upsertProgramGrouping(showGrouping);
        const secondResult = await programDb.upsertProgramGrouping(
          showGrouping,
          true,
        );

        expect(firstResult.wasInserted).toBe(true);
        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.wasUpdated).toBe(true); // wasUpdated tracks DB updates
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });
    });

    describe('update operations - external media', () => {
      test('should find existing Plex show by external ID', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const firstResult = await programDb.upsertProgramGrouping(showGrouping);
        const secondResult =
          await programDb.upsertProgramGrouping(showGrouping);

        expect(firstResult.wasInserted).toBe(true);
        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });

      test('should update existing external show when canonicalId changes', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const firstResult = await programDb.upsertProgramGrouping(showGrouping);

        // Change the canonical ID to simulate a version update
        const updatedGrouping = {
          ...showGrouping,
          programGrouping: {
            ...showGrouping.programGrouping,
            canonicalId: v4(),
            summary: 'Updated summary',
          },
        };

        const secondResult =
          await programDb.upsertProgramGrouping(updatedGrouping);

        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });

      test('should update external season when parent association changes', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const show1Grouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const show1Result =
          await programDb.upsertProgramGrouping(show1Grouping);

        const show2Grouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const show2Result =
          await programDb.upsertProgramGrouping(show2Grouping);

        const seasonGrouping = createProgramGrouping(
          'season',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
            showUuid: show1Result.entity.uuid,
          },
        );

        const firstResult =
          await programDb.upsertProgramGrouping(seasonGrouping);

        // Change the parent show
        const updatedSeasonGrouping = {
          ...seasonGrouping,
          programGrouping: {
            ...seasonGrouping.programGrouping,
            showUuid: show2Result.entity.uuid,
          },
        };

        const secondResult = await programDb.upsertProgramGrouping(
          updatedSeasonGrouping as any,
        );

        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
        // The parent association change should trigger an update
      });

      test('should update external album when parent association changes', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const artist1Grouping = createProgramGrouping(
          'artist',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const artist1Result =
          await programDb.upsertProgramGrouping(artist1Grouping);

        const artist2Grouping = createProgramGrouping(
          'artist',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const artist2Result =
          await programDb.upsertProgramGrouping(artist2Grouping);

        const albumGrouping = createProgramGrouping(
          'album',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
            libraryId: library.uuid,
            artistUuid: artist1Result.entity.uuid,
          },
        );

        const firstResult =
          await programDb.upsertProgramGrouping(albumGrouping);

        // Change the parent artist
        const updatedAlbumGrouping = {
          ...albumGrouping,
          programGrouping: {
            ...albumGrouping.programGrouping,
            artistUuid: artist2Result.entity.uuid,
          },
        };

        const secondResult = await programDb.upsertProgramGrouping(
          updatedAlbumGrouping as any,
        );

        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });
    });

    describe('relations - genres, studios, credits, artwork, tags', () => {
      test('should upsert tags for a show', async ({ programDb, drizzle }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = {
          ...createProgramGrouping('show', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          tags: [createTag(), createTag(), createTag()],
        };

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity).toBeDefined();

        // Retrieve the grouping with tags to verify they were saved
        const groupings = await programDb.getProgramGroupings([
          result.entity.uuid,
        ]);
        const retrievedGrouping = groupings[result.entity.uuid];

        expect(retrievedGrouping).toBeDefined();
        expect(retrievedGrouping?.tags).toHaveLength(3);

        // Verify tag names match
        const savedTagNames = retrievedGrouping!.tags
          .map((t) => t.tag?.tag)
          .sort();
        const expectedTagNames = showGrouping.tags.map((t) => t.tag).sort();
        expect(savedTagNames).toEqual(expectedTagNames);
      });

      test('should update tags when forceUpdate is true', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const initialTags = [createTag(), createTag()];
        const showGrouping = {
          ...createProgramGrouping('show', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          tags: initialTags,
        };

        const firstResult = await programDb.upsertProgramGrouping(showGrouping);

        // Update with new tags
        const newTags = [createTag(), createTag(), createTag()];
        const updatedGrouping = {
          ...showGrouping,
          tags: newTags,
        };

        await programDb.upsertProgramGrouping(updatedGrouping, true);

        // Verify tags were updated
        const groupings = await programDb.getProgramGroupings([
          firstResult.entity.uuid,
        ]);
        const retrievedGrouping = groupings[firstResult.entity.uuid];

        expect(retrievedGrouping?.tags).toHaveLength(3);
        const savedTagNames = retrievedGrouping!.tags
          .map((t) => t.tag?.tag)
          .sort();
        const expectedTagNames = newTags.map((t) => t.tag).sort();
        expect(savedTagNames).toEqual(expectedTagNames);
      });

      test('should preserve tags when upserting existing grouping without forceUpdate', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const initialTags = [createTag(), createTag()];
        const showGrouping = {
          ...createProgramGrouping('show', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          tags: initialTags,
        };

        const firstResult = await programDb.upsertProgramGrouping(showGrouping);

        // Upsert again without forceUpdate - tags should remain unchanged
        const updatedGrouping = {
          ...showGrouping,
          tags: [createTag()], // Different tags
        };

        await programDb.upsertProgramGrouping(updatedGrouping, false);

        // Verify original tags are preserved
        const groupings = await programDb.getProgramGroupings([
          firstResult.entity.uuid,
        ]);
        const retrievedGrouping = groupings[firstResult.entity.uuid];

        expect(retrievedGrouping?.tags).toHaveLength(2);
        const savedTagNames = retrievedGrouping!.tags
          .map((t) => t.tag?.tag)
          .sort();
        const expectedTagNames = initialTags.map((t) => t.tag).sort();
        expect(savedTagNames).toEqual(expectedTagNames);
      });

      test('should upsert genres for a show', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = {
          ...createProgramGrouping('show', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          genres: [createGenre(), createGenre(), createGenre()],
        };

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity).toBeDefined();
        // Genres should be upserted
        const retrievedGrouping = await programDb.getProgramGrouping(
          result.entity.uuid,
        );
        expect(retrievedGrouping).toBeDefined();
      });

      test('should upsert studios for a show', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = {
          ...createProgramGrouping('show', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          studios: [createStudio(), createStudio()],
        };

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity).toBeDefined();
        const retrievedGrouping = await programDb.getProgramGrouping(
          result.entity.uuid,
        );
        expect(retrievedGrouping).toBeDefined();
      });

      test('reuses one studio row for a name shared across shows', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const groupingIds: string[] = [];
        for (let i = 0; i < 2; i++) {
          const show = {
            ...createProgramGrouping('show', library.uuid, 'local', {
              mediaSourceId: library.mediaSourceId,
            }),
            studios: [{ uuid: v4(), name: 'Shared Studio' }],
          };
          const result = await programDb.upsertProgramGrouping(show);
          groupingIds.push(result.entity.uuid);
        }

        const studios = await drizzle
          .select()
          .from(Studio)
          .where(eq(Studio.name, 'Shared Studio'));
        expect(studios).toHaveLength(1);
        const [studio] = studios;
        if (studio === undefined) {
          throw new Error('Expected one shared studio');
        }

        const links = await drizzle
          .select()
          .from(StudioEntity)
          .where(eq(StudioEntity.studioId, studio.uuid));
        expect(links.map((l) => l.groupId).sort()).toEqual(groupingIds.sort());
      });

      test('should upsert credits with artwork for a show', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        // Credits are already added in helper function

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity).toBeDefined();
        expect(showGrouping.credits).toHaveLength(1);
        expect(showGrouping.credits[0]?.artwork).toHaveLength(1);
      });

      test('should upsert artwork for a show', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const groupingId = v4();
        const showGrouping = {
          ...createProgramGrouping('show', library.uuid, 'local', {
            uuid: groupingId,
            mediaSourceId: library.mediaSourceId,
          }),
          artwork: [createArtwork(groupingId), createArtwork(groupingId)],
        };

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity).toBeDefined();
        // Artwork should be upserted
      });

      test('should handle empty relations arrays', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const groupingId = v4();
        const programGrouping = createBaseProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            uuid: groupingId,
            mediaSourceId: library.mediaSourceId,
          },
        );

        const showGrouping: NewProgramGroupingWithRelations<'show'> = {
          programGrouping: programGrouping as any,
          externalIds: [],
          artwork: [],
          credits: [],
          genres: [],
          studios: [],
          tags: [],
        };

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.entity).toBeDefined();
      });

      test('should update relations when forceUpdate is true', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const firstResult = await programDb.upsertProgramGrouping(showGrouping);

        // Update with new genres and studios
        const updatedGrouping = {
          ...showGrouping,
          genres: [createGenre(), createGenre()],
          studios: [createStudio(), createStudio(), createStudio()],
        };

        const secondResult = await programDb.upsertProgramGrouping(
          updatedGrouping,
          true,
        );

        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
        // Relations should be updated
      });
    });

    describe('external IDs management', () => {
      test('should insert external IDs for external media', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity.externalIds).toBeDefined();
        expect(result.entity.externalIds.length).toBeGreaterThan(0);
        expect(result.entity.externalIds[0]?.sourceType).toBe('plex');
      });

      test('should handle multiple external IDs for same grouping', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const groupingId = v4();
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            uuid: groupingId,
            mediaSourceId: library.mediaSourceId,
          },
        );

        // Add multiple external IDs
        showGrouping.externalIds.push({
          type: 'single',
          groupUuid: groupingId,
          uuid: v4(),
          sourceType: 'plex-guid',
          externalKey: '123',
        });

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity.externalIds.length).toBe(2);
      });

      test('should not add external IDs for local media', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(showGrouping);

        expect(result.entity.externalIds).toHaveLength(0);
      });
    });

    describe('edge cases', () => {
      test('should handle null year for local media', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            year: null,
            mediaSourceId: library.mediaSourceId,
          },
        );

        const firstResult = await programDb.upsertProgramGrouping(showGrouping);
        const secondResult =
          await programDb.upsertProgramGrouping(showGrouping);

        expect(firstResult.wasInserted).toBe(true);
        expect(secondResult.wasInserted).toBe(false);
        expect(secondResult.entity.uuid).toBe(firstResult.entity.uuid);
      });

      test('should differentiate shows with different years (local)', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const title = 'Same Title';

        const show2020 = createProgramGrouping('show', library.uuid, 'local', {
          title,
          year: 2020,
          mediaSourceId: library.mediaSourceId,
        });

        const show2024 = createProgramGrouping('show', library.uuid, 'local', {
          title,
          year: 2024,
          mediaSourceId: library.mediaSourceId,
        });

        const result2020 = await programDb.upsertProgramGrouping(show2020);
        const result2024 = await programDb.upsertProgramGrouping(show2024);

        expect(result2020.wasInserted).toBe(true);
        expect(result2024.wasInserted).toBe(true);
        expect(result2020.entity.uuid).not.toBe(result2024.entity.uuid);
      });

      test('should handle season with null index', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const showGrouping = createProgramGrouping(
          'show',
          library.uuid,
          'local',
          {
            mediaSourceId: library.mediaSourceId,
          },
        );
        const showResult = await programDb.upsertProgramGrouping(showGrouping);

        const seasonGrouping = createProgramGrouping(
          'season',
          library.uuid,
          'local',
          {
            index: null,
            showUuid: showResult.entity.uuid,
            mediaSourceId: library.mediaSourceId,
          },
        );

        const result = await programDb.upsertProgramGrouping(seasonGrouping);

        expect(result.wasInserted).toBe(true);
        expect(result.entity.index).toBeNull();
      });
    });
  });

  describe('Program State Management (trash/missing)', () => {
    test('should update programs state to missing', async ({
      programDb,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      // Create test programs

      const program1Grouping: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
            title: 'Test Show 1',
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const result1 = await programDb.upsertProgramGrouping(program1Grouping);

      const program2Grouping: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
            title: 'Test Show 2',
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const result2 = await programDb.upsertProgramGrouping(program2Grouping);

      // Update state to missing
      await programDb.updateGroupingsState(
        [result1.entity.uuid, result2.entity.uuid],
        'missing',
      );

      // Verify state was updated
      const updated1 = await programDb.getProgramGrouping(result1.entity.uuid);
      const updated2 = await programDb.getProgramGrouping(result2.entity.uuid);

      expect(updated1?.state).toBe('missing');
      expect(updated2?.state).toBe('missing');
    });

    test('should handle empty array in updateProgramsState', async ({
      programDb,
    }) => {
      // Should not throw with empty array
      await expect(
        programDb.updateProgramsState([], 'missing'),
      ).resolves.not.toThrow();
    });

    test('should handle empty array in updateGroupingsState', async ({
      programDb,
    }) => {
      // Should not throw with empty array
      await expect(
        programDb.updateGroupingsState([], 'missing'),
      ).resolves.not.toThrow();
    });

    test('should update programs state back to active', async ({
      programDb,
      drizzle,
    }) => {
      // Create media source and library
      const library = await createTestMediaSourceLibrary(drizzle);

      // Create test grouping
      const programGrouping: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
            title: 'Test Show',
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const result = await programDb.upsertProgramGrouping(programGrouping);

      // Mark as missing
      await programDb.updateGroupingsState([result.entity.uuid], 'missing');

      // Restore to active
      await programDb.updateGroupingsState([result.entity.uuid], 'ok');

      // Verify state was updated back to active
      const updated = await programDb.getProgramGrouping(result.entity.uuid);
      expect(updated?.state).toBe('ok');
    });

    test('should batch update large number of program states', async ({
      programDb,
      drizzle,
    }) => {
      // Create media source
      const library = await createTestMediaSourceLibrary(drizzle);

      // Create 150 groupings (more than batch size of 100)
      const groupingIds: string[] = [];
      for (let i = 0; i < 150; i++) {
        const grouping: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'show',
            library.uuid,
            'plex',
            {
              title: `Test Show ${i}`,
              mediaSourceId: library.mediaSourceId,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };

        const result = await programDb.upsertProgramGrouping(grouping);
        groupingIds.push(result.entity.uuid);
      }

      // Update all states (should batch automatically)
      await programDb.updateGroupingsState(groupingIds, 'missing');

      // Verify all were updated
      for (const id of groupingIds.slice(0, 10)) {
        // Check first 10
        const grouping = await programDb.getProgramGrouping(id);
        expect(grouping?.state).toBe('missing');
      }
    });
  });

  describe('Program External ID Operations', () => {
    test('should lookup program by external ID', async ({
      programDb,
      drizzle,
    }) => {
      // Create media source
      const library = await createTestMediaSourceLibrary(drizzle);

      // Create grouping with external ID
      const programGrouping = createBaseProgramGrouping(
        'show',
        library.uuid,
        'plex',
        {
          title: `Test Show`,
          mediaSourceId: library.mediaSourceId,
        },
      );
      const externalId = createGroupingExternalId(
        programGrouping.uuid,
        'plex',
        library.mediaSourceId,
        programGrouping.externalKey,
      );

      const grouping: NewProgramGroupingWithRelations = {
        programGrouping,
        externalIds: [externalId],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const result = await programDb.upsertProgramGrouping(grouping);

      // Lookup by external ID
      const found = await programDb.getProgramGroupingByExternalId({
        externalSourceId: externalId.mediaSourceId,
        externalKey: externalId.externalKey,
        sourceType: 'plex',
      });

      expect(found).toBeDefined();
      expect(found?.uuid).toBe(result.entity.uuid);
      expect(found?.title).toBe('Test Show');
    });
  });

  describe('Trash drain primitives', () => {
    const emptyRelations = {
      externalIds: [],
      genres: [],
      studios: [],
      artwork: [],
      credits: [],
      versions: [],
      subtitles: [],
      tags: [],
    } as const;

    /**
     * Runs the same phases the EmptyTrashService drives, without the service's
     * scheduling/eventing, so the DB-level ordering guarantees can be asserted
     * directly.
     */
    async function drain(stateRepo: ProgramStateRepository) {
      for (;;) {
        const batch = await stateRepo.nextMissingProgramIds(100);
        if (batch.length === 0) {
          break;
        }
        await stateRepo.deleteProgramsByIds(batch);
      }

      for (const types of [
        ['season', 'album'],
        ['show', 'artist'],
      ] as const) {
        for (;;) {
          const ids = await stateRepo.nextDeletableMissingGroupingIds(
            types,
            100,
          );
          if (ids.length === 0) {
            break;
          }
          await stateRepo.deleteGroupingsByIds(ids);
        }
      }
    }

    test('countMissingPrograms counts only trashed programs', async ({
      programDb,
      stateRepo,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const programs = await programDb.upsertPrograms([
        {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          ...emptyRelations,
        },
        {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          ...emptyRelations,
        },
        {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          ...emptyRelations,
        },
      ]);

      expect(await stateRepo.countMissingPrograms()).toBe(0);

      await programDb.updateProgramsState(
        [programs[0].uuid, programs[1].uuid],
        'missing',
      );

      expect(await stateRepo.countMissingPrograms()).toBe(2);
    });

    test('nextMissingProgramIds returns only trashed ids and drains', async ({
      programDb,
      stateRepo,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const programs = await programDb.upsertPrograms(
        range(0, 5).map(() => ({
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          ...emptyRelations,
        })),
      );

      const missingIds = programs.slice(0, 4).map((p) => p.uuid);
      const survivorId = programs[4].uuid;
      await programDb.updateProgramsState(missingIds, 'missing');

      const first = await stateRepo.nextMissingProgramIds(3);
      expect(first).toHaveLength(3);
      expect(first).not.toContain(survivorId);

      await stateRepo.deleteProgramsByIds(first);

      const second = await stateRepo.nextMissingProgramIds(3);
      expect(second).toHaveLength(1);
      expect(second).not.toContain(survivorId);

      await stateRepo.deleteProgramsByIds(second);
      expect(await stateRepo.nextMissingProgramIds(3)).toEqual([]);
    });

    test('allMissingProgramIds pages through every trashed id', async ({
      programDb,
      stateRepo,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const programs = await programDb.upsertPrograms(
        range(0, 7).map(() => ({
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          ...emptyRelations,
        })),
      );

      const missingIds = programs.map((p) => p.uuid);
      await programDb.updateProgramsState(missingIds, 'missing');

      const seen: string[] = [];
      let pages = 0;
      for await (const page of stateRepo.allMissingProgramIds(3)) {
        pages++;
        seen.push(...page);
      }

      expect(pages).toBe(3);
      expect(seen.sort()).toEqual([...missingIds].sort());
    });

    test('deleteProgramsByIds cascades to child tables', async ({
      programDb,
      stateRepo,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const program = createBaseProgram('movie', library.uuid, 'local', {
        mediaSourceId: library.mediaSourceId,
      });
      const [inserted] = await programDb.upsertPrograms([
        {
          program,
          ...emptyRelations,
          subtitles: [createSubtitle(program.uuid)],
        },
      ]);

      expect(
        await drizzle
          .select()
          .from(ProgramSubtitles)
          .where(eq(ProgramSubtitles.programId, inserted.uuid)),
      ).toHaveLength(1);

      await programDb.updateProgramsState([inserted.uuid], 'missing');
      await stateRepo.deleteProgramsByIds([inserted.uuid]);

      expect(
        await drizzle
          .select()
          .from(ProgramSubtitles)
          .where(eq(ProgramSubtitles.programId, inserted.uuid)),
      ).toHaveLength(0);
      expect(await programDb.getProgramById(inserted.uuid)).toBeUndefined();
    });

    test('a trashed show with a surviving program is left intact and the drain does not throw', async ({
      programDb,
      stateRepo,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const show = createProgramGrouping('show', library.uuid, 'plex', {
        mediaSourceId: library.mediaSourceId,
      });
      const showResult = await programDb.upsertProgramGrouping(show);

      const season = createProgramGrouping('season', library.uuid, 'plex', {
        mediaSourceId: library.mediaSourceId,
        showUuid: showResult.entity.uuid,
      });
      const seasonResult = await programDb.upsertProgramGrouping(season);

      const episodes = await programDb.upsertPrograms([
        {
          program: createBaseProgram('episode', library.uuid, 'plex', {
            mediaSourceId: library.mediaSourceId,
            tvShowUuid: showResult.entity.uuid,
            seasonUuid: seasonResult.entity.uuid,
          }),
          ...emptyRelations,
        },
        {
          program: createBaseProgram('episode', library.uuid, 'plex', {
            mediaSourceId: library.mediaSourceId,
            tvShowUuid: showResult.entity.uuid,
            seasonUuid: seasonResult.entity.uuid,
          }),
          ...emptyRelations,
        },
      ]);

      // Only one of the two episodes is trashed, but the show and season are.
      await programDb.updateProgramsState([episodes[0].uuid], 'missing');
      await programDb.updateGroupingsState(
        [showResult.entity.uuid, seasonResult.entity.uuid],
        'missing',
      );

      await expect(drain(stateRepo)).resolves.not.toThrow();

      expect(await programDb.getProgramById(episodes[0].uuid)).toBeUndefined();
      expect(await programDb.getProgramById(episodes[1].uuid)).toBeDefined();
      expect(
        await programDb.getProgramGrouping(showResult.entity.uuid),
      ).toBeDefined();
      expect(
        await programDb.getProgramGrouping(seasonResult.entity.uuid),
      ).toBeDefined();

      // Once the last child is trashed, both groupings become deletable.
      await programDb.updateProgramsState([episodes[1].uuid], 'missing');
      await drain(stateRepo);

      expect(await programDb.getProgramById(episodes[1].uuid)).toBeUndefined();
      expect(
        await programDb.getProgramGrouping(showResult.entity.uuid),
      ).toBeUndefined();
      expect(
        await programDb.getProgramGrouping(seasonResult.entity.uuid),
      ).toBeUndefined();
    });

    test('a show is not deletable while a trashed season still hangs off it', async ({
      programDb,
      stateRepo,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const show = createProgramGrouping('show', library.uuid, 'plex', {
        mediaSourceId: library.mediaSourceId,
      });
      const showResult = await programDb.upsertProgramGrouping(show);

      const season = createProgramGrouping('season', library.uuid, 'plex', {
        mediaSourceId: library.mediaSourceId,
        showUuid: showResult.entity.uuid,
      });
      const seasonResult = await programDb.upsertProgramGrouping(season);

      await programDb.updateGroupingsState(
        [showResult.entity.uuid, seasonResult.entity.uuid],
        'missing',
      );

      expect(
        await stateRepo.nextDeletableMissingGroupingIds(['show', 'artist'], 10),
      ).toEqual([]);

      expect(
        await stateRepo.nextDeletableMissingGroupingIds(
          ['season', 'album'],
          10,
        ),
      ).toEqual([seasonResult.entity.uuid]);
    });

    test('draining twice is a no-op the second time', async ({
      programDb,
      stateRepo,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const programs = await programDb.upsertPrograms(
        range(0, 3).map(() => ({
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          ...emptyRelations,
        })),
      );

      await programDb.updateProgramsState(
        programs.map((p) => p.uuid),
        'missing',
      );

      await drain(stateRepo);
      expect(await stateRepo.countMissingPrograms()).toBe(0);

      await expect(drain(stateRepo)).resolves.not.toThrow();
      expect(await stateRepo.countMissingPrograms()).toBe(0);
    });
  });

  describe('stream program relations (#2216)', () => {
    test('an episode loaded for streaming carries its show title', async ({
      programDb,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      const showResult = await programDb.upsertProgramGrouping(
        createProgramGrouping('show', library.uuid, 'plex', {
          mediaSourceId: library.mediaSourceId,
          title: 'Breaking Bad',
        }),
      );

      const [episode] = await programDb.upsertPrograms([
        {
          program: createBaseProgram('episode', library.uuid, 'plex', {
            mediaSourceId: library.mediaSourceId,
            tvShowUuid: showResult.entity.uuid,
            title: 'Pilot',
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags: [],
        },
      ]);

      const loaded = await programDb.getStreamProgramById(episode.uuid);

      expect(loaded?.show?.title).toBe('Breaking Bad');
    });
  });

  describe('Program Parent-Child Relationships', () => {
    // Skip for now - this method requires inserting a program for each child grouping
    // in order to work
    test.skip('should get children of a show', async ({
      programDb,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);

      // Create show
      const showGrouping: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const showResult = await programDb.upsertProgramGrouping(showGrouping);

      // Create seasons
      const season1: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'season',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
            index: 1,
            showUuid: showGrouping.programGrouping.uuid,
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const season2: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'season',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
            index: 2,
            showUuid: showGrouping.programGrouping.uuid,
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      await programDb.upsertProgramGrouping(season1);
      await programDb.upsertProgramGrouping(season2);

      // Get children
      const children = await programDb.getChildren(
        showResult.entity.uuid,
        'show',
      );

      expect(children.results).toHaveLength(2);
      expect(children.results.some((c) => c.title === 'Season 1')).toBe(true);
      expect(children.results.some((c) => c.title === 'Season 2')).toBe(true);
    });

    test('should get child counts for groupings', async ({
      programDb,
      drizzle,
    }) => {
      // Create media source
      const library = await createTestMediaSourceLibrary(drizzle);

      // Create show
      const showGrouping: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const showResult = await programDb.upsertProgramGrouping(showGrouping);

      // Create 3 seasons
      for (let i = 1; i <= 3; i++) {
        const season: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'season',
            library.uuid,
            'plex',
            {
              mediaSourceId: library.mediaSourceId,
              index: i,
              showUuid: showGrouping.programGrouping.uuid,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        await programDb.upsertProgramGrouping(season);
      }

      // Get child counts
      const counts = await programDb.getProgramGroupingChildCounts([
        showResult.entity.uuid,
      ]);

      const showCount = counts[showResult.entity.uuid];
      expect(showCount?.childCount).toBe(3);
    });

    test('should get descendants of a show', async ({ programDb, drizzle }) => {
      // Create media source
      const library = await createTestMediaSourceLibrary(drizzle);

      // Create show
      const showGrouping: NewProgramGroupingWithRelations = {
        programGrouping: createBaseProgramGrouping(
          'show',
          library.uuid,
          'plex',
          {
            mediaSourceId: library.mediaSourceId,
          },
        ),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      const showResult = await programDb.upsertProgramGrouping(showGrouping);

      // Create season with episodes would go here
      const episode: NewProgramWithRelations = {
        program: createBaseProgram('episode', library.uuid, 'plex', {
          mediaSourceId: library.mediaSourceId,
          tvShowUuid: showGrouping.programGrouping.uuid,
          episode: 1,
        }),
        externalIds: [],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        versions: [],
        subtitles: [],
        tags: [],
      };

      await programDb.upsertPrograms([episode]);

      // await programDb.upsertProgramGrouping(season);

      // Get descendants (should include seasons)
      const descendants = await programDb.getProgramGroupingDescendants(
        showResult.entity.uuid,
      );

      expect(descendants.length).toBeGreaterThan(0);
      expect(descendants[0]?.uuid).toEqual(episode.program.uuid);
    });

    describe('getProgramGroupingDescendants ordering', () => {
      function makeEpisode(
        libraryId: string,
        mediaSourceId: string,
        showUuid: string,
        seasonUuid: string,
        seasonNumber: number,
        episodeNumber: number,
      ): NewProgramWithRelations {
        return {
          program: createBaseProgram('episode', libraryId, 'local', {
            mediaSourceId: tag<MediaSourceId>(mediaSourceId),
            tvShowUuid: showUuid,
            seasonUuid,
            seasonNumber,
            episode: episodeNumber,
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags: [],
        };
      }

      test('returns episodes ordered by season then episode number', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);

        const showGrouping: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'show',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        const showResult = await programDb.upsertProgramGrouping(showGrouping);
        const showUuid = showResult.entity.uuid;

        // Create two seasons
        const season1: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'season',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
              showUuid,
              index: 1,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        const season2: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'season',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
              showUuid,
              index: 2,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        const season1Result = await programDb.upsertProgramGrouping(season1);
        const season2Result = await programDb.upsertProgramGrouping(season2);

        // Insert in deliberately scrambled order: s2e1, s1e2, s1e1
        await programDb.upsertPrograms([
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            season2Result.entity.uuid,
            2,
            1,
          ),
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            season1Result.entity.uuid,
            1,
            2,
          ),
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            season1Result.entity.uuid,
            1,
            1,
          ),
        ]);

        const descendants = await programDb.getProgramGroupingDescendants(
          showUuid,
          'show',
        );

        expect(descendants).toHaveLength(3);
        // s1e1, s1e2, s2e1
        expect(descendants[0]?.seasonNumber).toBe(1);
        expect(descendants[0]?.episode).toBe(1);
        expect(descendants[1]?.seasonNumber).toBe(1);
        expect(descendants[1]?.episode).toBe(2);
        expect(descendants[2]?.seasonNumber).toBe(2);
        expect(descendants[2]?.episode).toBe(1);
      });

      test('orders by season.index (grouping index) rather than seasonNumber fallback', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);

        const showGrouping: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'show',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        const showResult = await programDb.upsertProgramGrouping(showGrouping);
        const showUuid = showResult.entity.uuid;

        // Season index=1 but give it a higher seasonNumber to verify index wins
        const season1: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'season',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
              showUuid,
              index: 1,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        // Season index=2
        const season2: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'season',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
              showUuid,
              index: 2,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        const season1Result = await programDb.upsertProgramGrouping(season1);
        const season2Result = await programDb.upsertProgramGrouping(season2);

        // Insert s2e1 first, then s1e1 — result should still be s1e1, s2e1
        await programDb.upsertPrograms([
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            season2Result.entity.uuid,
            2,
            1,
          ),
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            season1Result.entity.uuid,
            1,
            1,
          ),
        ]);

        const descendants = await programDb.getProgramGroupingDescendants(
          showUuid,
          'show',
        );

        expect(descendants).toHaveLength(2);
        expect(descendants[0]?.season?.index).toBe(1);
        expect(descendants[1]?.season?.index).toBe(2);
      });

      test('returns episodes for a specific season in episode order', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);

        const showGrouping: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'show',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        const showResult = await programDb.upsertProgramGrouping(showGrouping);
        const showUuid = showResult.entity.uuid;

        const season: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'season',
            library.uuid,
            'local',
            {
              mediaSourceId: library.mediaSourceId,
              showUuid,
              index: 1,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };
        const seasonResult = await programDb.upsertProgramGrouping(season);
        const seasonUuid = seasonResult.entity.uuid;

        // Insert episodes out of order: e3, e1, e2
        await programDb.upsertPrograms([
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            seasonUuid,
            1,
            3,
          ),
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            seasonUuid,
            1,
            1,
          ),
          makeEpisode(
            library.uuid,
            library.mediaSourceId,
            showUuid,
            seasonUuid,
            1,
            2,
          ),
        ]);

        const descendants = await programDb.getProgramGroupingDescendants(
          seasonUuid,
          'season',
        );

        expect(descendants).toHaveLength(3);
        expect(descendants[0]?.episode).toBe(1);
        expect(descendants[1]?.episode).toBe(2);
        expect(descendants[2]?.episode).toBe(3);
      });
    });
  });

  describe('Idempotency and Concurrent Operations', () => {
    test('should handle multiple upserts of same grouping idempotently', async ({
      programDb,
      drizzle,
    }) => {
      // Create media source
      const library = await createTestMediaSourceLibrary(drizzle);

      const programGrouping = createBaseProgramGrouping(
        'show',
        library.uuid,
        'plex',
        {
          mediaSourceId: library.mediaSourceId,
        },
      );
      const grouping: NewProgramGroupingWithRelations = {
        programGrouping,
        externalIds: [
          createGroupingExternalId(
            programGrouping.uuid,
            'plex',
            programGrouping.mediaSourceId,
            programGrouping.externalKey,
          ),
        ],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      // First upsert
      const result1 = await programDb.upsertProgramGrouping(grouping);
      expect(result1.wasInserted).toBe(true);

      // Second upsert with same external ID
      const result2 = await programDb.upsertProgramGrouping(grouping);
      expect(result2.wasInserted).toBe(false);
      expect(result2.entity.uuid).toBe(result1.entity.uuid);

      // Third upsert
      const result3 = await programDb.upsertProgramGrouping(grouping);
      expect(result3.wasInserted).toBe(false);
      expect(result3.entity.uuid).toBe(result1.entity.uuid);
    });

    test('should handle forceUpdate correctly', async ({
      programDb,
      drizzle,
    }) => {
      // Create media source
      const library = await createTestMediaSourceLibrary(drizzle);

      const programGrouping = createBaseProgramGrouping(
        'show',
        library.uuid,
        'local',
        {
          mediaSourceId: library.mediaSourceId,
        },
      );
      const grouping: NewProgramGroupingWithRelations = {
        programGrouping,
        externalIds: [
          // createGroupingExternalId(
          //   programGrouping.uuid,
          //   'plex',
          //   programGrouping.mediaSourceId,
          //   programGrouping.externalKey,
          // ),
        ],
        genres: [],
        studios: [],
        artwork: [],
        credits: [],
        tags: [],
      };

      // Initial insert
      const result1 = await programDb.upsertProgramGrouping(grouping);

      // Update with forceUpdate
      const updatedGrouping: NewProgramGroupingWithRelations = {
        ...grouping,
        programGrouping: {
          ...grouping.programGrouping,
          title: 'Updated Title',
        },
      };

      const result2 = await programDb.upsertProgramGrouping(
        updatedGrouping,
        true, // forceUpdate
      );

      expect(result2.entity.uuid).toBe(result1.entity.uuid);
      expect(result2.entity.title).toBe('Updated Title');
    });
  });

  describe('upsertPrograms', () => {
    test('refreshes provider IDs in place', async ({ programDb, drizzle }) => {
      const sourceName = tag<MediaSourceOrm['name']>('Fixture Jellyfin');
      const library = await createTestMediaSourceLibrary(drizzle, {
        type: 'jellyfin',
        name: sourceName,
      });
      const movie = createBaseProgram('movie', library.uuid, 'jellyfin', {
        mediaSourceId: library.mediaSourceId,
        externalSourceId: sourceName,
        externalKey: 'jellyfin-movie-id',
      });

      function scanRequest(imdbId: string): NewProgramWithRelations {
        const program = { ...movie, uuid: v4(), canonicalId: v4() };
        return {
          program,
          externalIds: [
            {
              type: 'single',
              sourceType: 'imdb',
              externalKey: imdbId,
              programUuid: program.uuid,
              uuid: v4(),
            },
            {
              type: 'single',
              sourceType: 'tmdb',
              externalKey: '123',
              programUuid: program.uuid,
              uuid: v4(),
            },
            {
              type: 'multi',
              sourceType: 'jellyfin',
              externalKey: program.externalKey,
              externalSourceId: sourceName,
              mediaSourceId: library.mediaSourceId,
              programUuid: program.uuid,
              uuid: v4(),
            },
          ],
          versions: [],
          artwork: [],
          subtitles: [],
          credits: [],
          genres: [],
          studios: [],
          tags: [],
        };
      }

      const originalId = 'tt0000001';
      const inserted = await programDb.upsertPrograms(scanRequest(originalId));
      const readExternalIds = () =>
        drizzle.query.programExternalId.findMany({
          columns: {
            uuid: true,
            programUuid: true,
            sourceType: true,
            externalKey: true,
            mediaSourceId: true,
            externalSourceId: true,
          },
          where: (fields, { eq }) => eq(fields.programUuid, inserted.uuid),
          orderBy: (fields, { asc }) => asc(fields.sourceType),
        });
      const originalIds = await readExternalIds();
      expect(originalIds).toHaveLength(3);
      expect(
        originalIds.find(({ sourceType }) => sourceType === 'imdb'),
      ).toMatchObject({ externalKey: originalId });

      const correctedId = 'tt0000002';
      const expectedIds = originalIds.map((id) =>
        id.sourceType === 'imdb' ? { ...id, externalKey: correctedId } : id,
      );
      for (const request of [
        scanRequest(correctedId),
        scanRequest(correctedId),
      ]) {
        const refreshed = await programDb.upsertPrograms(request);
        expect(refreshed.uuid).toBe(inserted.uuid);
        expect(await readExternalIds()).toEqual(expectedIds);
      }
    });

    test('preserves the assigned stream selection profile when refreshing metadata', async ({
      programDb,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle, {
        type: 'plex',
      });
      const program = createBaseProgram('episode', library.uuid, 'plex', {
        mediaSourceId: library.mediaSourceId,
      });
      const request: NewProgramWithRelations = {
        program,
        externalIds: [],
        versions: [],
        artwork: [],
        subtitles: [],
        credits: [],
        genres: [],
        studios: [],
        tags: [],
      };
      const inserted = await programDb.upsertPrograms(request);
      const profileId = v4();
      await drizzle.insert(StreamSelectionProfile).values({
        uuid: profileId,
        name: 'English subtitles',
        rules: [],
      });
      await drizzle
        .update(Program)
        .set({ streamSelectionProfileId: profileId })
        .where(eq(Program.uuid, inserted.uuid));

      // Scanners mint fresh metadata without the Tunarr profile assignment.
      const refreshed = await programDb.upsertPrograms({
        ...request,
        program: {
          ...program,
          uuid: v4(),
          title: 'Updated episode title',
          duration: 1800000,
        },
      });

      expect(refreshed).toMatchObject({
        uuid: inserted.uuid,
        title: 'Updated episode title',
        duration: 1800000,
        streamSelectionProfileId: profileId,
      });
      const saved = await drizzle.query.program.findFirst({
        where: eq(Program.uuid, inserted.uuid),
      });
      expect(saved?.streamSelectionProfileId).toBe(profileId);
    });

    test('restores a trashed program when a scan upserts it unchanged', async ({
      programDb,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle, {
        type: 'jellyfin',
      });
      const program = createBaseProgram('movie', library.uuid, 'jellyfin', {
        mediaSourceId: library.mediaSourceId,
      });
      const request: NewProgramWithRelations = {
        program,
        externalIds: [],
        versions: [],
        artwork: [],
        subtitles: [],
        credits: [],
        genres: [],
        studios: [],
        tags: [],
      };
      const inserted = await programDb.upsertPrograms(request);
      await programDb.updateProgramsState([inserted.uuid], 'missing');

      // Scanners mint each program with a fresh uuid and state 'ok'.
      await programDb.upsertPrograms({
        ...request,
        program: { ...program, uuid: v4(), state: 'ok' },
      });

      const saved = await drizzle.query.program.findFirst({
        where: eq(Program.uuid, inserted.uuid),
      });
      expect(saved?.state).toBe('ok');

      const lookup = await programDb.getProgramInfoForMediaSourceLibrary(
        library.uuid,
        'movie',
      );
      expect(lookup[program.externalKey]).toMatchObject({
        uuid: inserted.uuid,
        state: 'ok',
      });
    });

    test('getChaptersByProgramIds returns chapters in time order', async ({
      programDb,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);
      const makeMovie = (chapters: NewProgramChapter[]) => {
        const program = createBaseProgram('movie', library.uuid, 'local', {
          mediaSourceId: library.mediaSourceId,
        });
        const versionId = v4();
        return {
          program,
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          subtitles: [],
          tags: [],
          versions: [
            {
              uuid: versionId,
              createdAt: new Date(),
              updatedAt: new Date(),
              duration: program.duration,
              scanKind: 'unknown',
              width: 1920,
              height: 1080,
              programId: program.uuid,
              mediaStreams: [],
              mediaFiles: [],
              chapters: chapters.map((chapter) => ({
                ...chapter,
                programVersionId: versionId,
              })),
            },
          ],
        } satisfies NewProgramWithRelations;
      };
      const chapter = (
        chapterType: 'chapter' | 'intro',
        index: number,
        startTime: number,
        endTime: number,
      ): NewProgramChapter => ({
        uuid: v4(),
        programVersionId: '',
        chapterType,
        index,
        startTime,
        endTime,
      });

      // Plex numbers intro markers from 0, separately from the chapters.
      const [withChapters, withoutChapters] = await programDb.upsertPrograms([
        makeMovie([
          chapter('chapter', 1, 10_000, 20_000),
          chapter('chapter', 0, 0, 10_000),
          chapter('intro', 0, 12_000, 15_000),
        ]),
        makeMovie([]),
      ]);

      // One ID per batch, so the results span batches.
      const result = await programDb.getChaptersByProgramIds(
        [withChapters!.uuid, withoutChapters!.uuid],
        1,
      );

      expect([...result.keys()]).toEqual([withChapters!.uuid]);
      expect(
        result
          .get(withChapters!.uuid)
          ?.map(({ chapterType, startTime }) => [chapterType, startTime]),
      ).toEqual([
        ['chapter', 0],
        ['chapter', 10_000],
        ['intro', 12_000],
      ]);
    });

    test('getChaptersByProgramIds uses the oldest version when a program has several', async ({
      programDb,
      drizzle,
    }) => {
      const library = await createTestMediaSourceLibrary(drizzle);
      const olderTime = new Date('2024-01-01T00:00:00.000Z');
      const newerTime = new Date('2024-06-01T00:00:00.000Z');
      const insertVersion = async (
        programId: string,
        createdAt: Date,
        duration: number,
        chapters: Array<[number, number]>,
      ) => {
        const versionId = v4();
        await drizzle.insert(ProgramVersion).values({
          uuid: versionId,
          createdAt,
          updatedAt: createdAt,
          duration,
          scanKind: 'unknown',
          width: 1920,
          height: 1080,
          programId,
        });
        if (chapters.length > 0) {
          await drizzle.insert(ProgramChapter).values(
            chapters.map(([startTime, endTime], index) => ({
              uuid: v4(),
              programVersionId: versionId,
              chapterType: 'chapter' as const,
              index,
              startTime,
              endTime,
            })),
          );
        }
      };

      const oldestHasChapters = createBaseProgram(
        'movie',
        library.uuid,
        'local',
        { mediaSourceId: library.mediaSourceId },
      );
      const oldestEmpty = createBaseProgram('movie', library.uuid, 'local', {
        mediaSourceId: library.mediaSourceId,
      });

      await programDb.upsertPrograms([
        {
          program: oldestHasChapters,
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          subtitles: [],
          tags: [],
          versions: [],
        },
        {
          program: oldestEmpty,
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          subtitles: [],
          tags: [],
          versions: [],
        },
      ]);

      // upsertPrograms keeps only one version per program, so insert multiple
      // versions directly to exercise the multi-version ordering.
      await insertVersion(oldestHasChapters.uuid, newerTime, 60_000, [
        [0, 40_000],
        [40_000, 60_000],
      ]);
      await insertVersion(oldestHasChapters.uuid, olderTime, 60_000, [
        [0, 20_000],
        [20_000, 60_000],
      ]);
      await insertVersion(oldestEmpty.uuid, olderTime, 60_000, []);
      await insertVersion(oldestEmpty.uuid, newerTime, 60_000, [
        [0, 30_000],
        [30_000, 60_000],
      ]);

      const result = await programDb.getChaptersByProgramIds([
        oldestHasChapters.uuid,
        oldestEmpty.uuid,
      ]);

      expect([...result.keys()]).toEqual([oldestHasChapters.uuid]);
      expect(
        result
          .get(oldestHasChapters.uuid)
          ?.map(({ startTime, endTime }) => [startTime, endTime]),
      ).toEqual([
        [0, 20_000],
        [20_000, 60_000],
      ]);
    });

    describe('program tags', () => {
      test('should save tags for a program', async ({ programDb, drizzle }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const tags = [createTag(), createTag(), createTag()];

        const program: NewProgramWithRelations = {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags,
        };

        const result = await programDb.upsertPrograms([program]);

        expect(result).toHaveLength(1);

        // Retrieve the program with tags
        const programs = await programDb.getProgramsByIds([result[0]!.uuid]);

        expect(programs).toHaveLength(1);
        expect(programs[0]!.tags).toHaveLength(3);

        // Verify tag names match
        const savedTagNames = programs[0]!.tags.map((t) => t.tag?.tag).sort();
        const expectedTagNames = tags.map((t) => t.tag).sort();
        expect(savedTagNames).toEqual(expectedTagNames);
      });

      test('should save tags for multiple programs', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);

        const program1Tags = [createTag(), createTag()];
        const program2Tags = [createTag(), createTag(), createTag()];

        const program1: NewProgramWithRelations = {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags: program1Tags,
        };

        const program2: NewProgramWithRelations = {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags: program2Tags,
        };

        const results = await programDb.upsertPrograms([program1, program2]);

        expect(results).toHaveLength(2);

        // Retrieve both programs with tags
        const programs = await programDb.getProgramsByIds(
          results.map((r) => r.uuid),
        );

        expect(programs).toHaveLength(2);

        // Find each program by uuid
        const savedProgram1 = programs.find(
          (p) => p.uuid === results[0]!.uuid,
        )!;
        const savedProgram2 = programs.find(
          (p) => p.uuid === results[1]!.uuid,
        )!;

        expect(savedProgram1.tags).toHaveLength(2);
        expect(savedProgram2.tags).toHaveLength(3);

        // Verify tag names for program 1
        const savedTags1 = savedProgram1.tags.map((t) => t.tag?.tag).sort();
        const expectedTags1 = program1Tags.map((t) => t.tag).sort();
        expect(savedTags1).toEqual(expectedTags1);

        // Verify tag names for program 2
        const savedTags2 = savedProgram2.tags.map((t) => t.tag?.tag).sort();
        const expectedTags2 = program2Tags.map((t) => t.tag).sort();
        expect(savedTags2).toEqual(expectedTags2);
      });

      test('should update tags when upserting existing program', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const initialTags = [createTag(), createTag()];

        const program: NewProgramWithRelations = {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags: initialTags,
        };

        const firstResult = await programDb.upsertPrograms([program]);

        // Upsert the same program with different tags
        const newTags = [createTag(), createTag(), createTag()];
        const updatedProgram: NewProgramWithRelations = {
          ...program,
          tags: newTags,
        };

        await programDb.upsertPrograms([updatedProgram]);

        // Retrieve the program with tags
        const programs = await programDb.getProgramsByIds([
          firstResult[0]!.uuid,
        ]);

        expect(programs).toHaveLength(1);
        expect(programs[0]!.tags).toHaveLength(3);

        // Verify new tag names
        const savedTagNames = programs[0]!.tags.map((t) => t.tag?.tag).sort();
        const expectedTagNames = newTags.map((t) => t.tag).sort();
        expect(savedTagNames).toEqual(expectedTagNames);
      });

      test('should handle programs with no tags', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);

        const program: NewProgramWithRelations = {
          program: createBaseProgram('movie', library.uuid, 'local', {
            mediaSourceId: library.mediaSourceId,
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags: [],
        };

        const result = await programDb.upsertPrograms([program]);

        expect(result).toHaveLength(1);

        // Retrieve the program
        const programs = await programDb.getProgramsByIds([result[0]!.uuid]);

        expect(programs).toHaveLength(1);
        expect(programs[0]!.tags).toHaveLength(0);
      });

      test('should save tags for episode program', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);

        // Create show grouping first
        const showGrouping: NewProgramGroupingWithRelations = {
          programGrouping: createBaseProgramGrouping(
            'show',
            library.uuid,
            'plex',
            {
              mediaSourceId: library.mediaSourceId,
            },
          ),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          tags: [],
        };

        const showResult = await programDb.upsertProgramGrouping(showGrouping);

        // Create episode with tags
        const episodeTags = [createTag(), createTag()];
        const episode: NewProgramWithRelations = {
          program: createBaseProgram('episode', library.uuid, 'plex', {
            mediaSourceId: library.mediaSourceId,
            tvShowUuid: showResult.entity.uuid,
            episode: 1,
            seasonNumber: 1,
          }),
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: [],
          tags: episodeTags,
        };

        const result = await programDb.upsertPrograms([episode]);

        expect(result).toHaveLength(1);

        // Retrieve the episode with tags
        const programs = await programDb.getProgramsByIds([result[0]!.uuid]);

        expect(programs).toHaveLength(1);
        expect(programs[0]!.tags).toHaveLength(2);

        // Verify tag names
        const savedTagNames = programs[0]!.tags.map((t) => t.tag?.tag).sort();
        const expectedTagNames = episodeTags.map((t) => t.tag).sort();
        expect(savedTagNames).toEqual(expectedTagNames);
      });
    });

    describe('program subtitles', () => {
      test('should preserve embedded subtitles on re-upsert', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const programData = createBaseProgram('movie', library.uuid, 'local', {
          mediaSourceId: library.mediaSourceId,
        });

        const subtitles = [
          createSubtitle(programData.uuid, { streamIndex: 2, language: 'eng' }),
          createSubtitle(programData.uuid, { streamIndex: 3, language: 'spa' }),
        ];

        const program: NewProgramWithRelations = {
          program: programData,
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles,
          tags: [],
        };

        const firstResult = await programDb.upsertPrograms([program]);
        expect(firstResult).toHaveLength(1);

        const subsAfterFirst = await drizzle.query.programSubtitles.findMany({
          where: (fields, { eq }) => eq(fields.programId, firstResult[0]!.uuid),
        });
        expect(subsAfterFirst).toHaveLength(2);

        const secondUpsertSubtitles = [
          createSubtitle(programData.uuid, { streamIndex: 2, language: 'eng' }),
          createSubtitle(programData.uuid, { streamIndex: 3, language: 'spa' }),
        ];

        const updatedProgram: NewProgramWithRelations = {
          program: { ...programData, uuid: firstResult[0]!.uuid },
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: secondUpsertSubtitles,
          tags: [],
        };

        await programDb.upsertPrograms([updatedProgram]);

        const subsAfterSecond = await drizzle.query.programSubtitles.findMany({
          where: (fields, { eq }) => eq(fields.programId, firstResult[0]!.uuid),
        });
        expect(subsAfterSecond).toHaveLength(2);
        const indexes = subsAfterSecond.map((s) => s.streamIndex).sort();
        expect(indexes).toEqual([2, 3]);
      });

      test('should add new subtitles and remove old ones on re-upsert', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const programData = createBaseProgram('movie', library.uuid, 'local', {
          mediaSourceId: library.mediaSourceId,
        });

        const initialSubtitles = [
          createSubtitle(programData.uuid, { streamIndex: 2, language: 'eng' }),
          createSubtitle(programData.uuid, { streamIndex: 3, language: 'spa' }),
        ];

        const program: NewProgramWithRelations = {
          program: programData,
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: initialSubtitles,
          tags: [],
        };

        const firstResult = await programDb.upsertPrograms([program]);

        const changedSubtitles = [
          createSubtitle(programData.uuid, { streamIndex: 3, language: 'spa' }),
          createSubtitle(programData.uuid, { streamIndex: 4, language: 'fra' }),
        ];

        const updatedProgram: NewProgramWithRelations = {
          program: { ...programData, uuid: firstResult[0]!.uuid },
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: changedSubtitles,
          tags: [],
        };

        await programDb.upsertPrograms([updatedProgram]);

        const subsAfterSecond = await drizzle.query.programSubtitles.findMany({
          where: (fields, { eq }) => eq(fields.programId, firstResult[0]!.uuid),
        });
        expect(subsAfterSecond).toHaveLength(2);
        const indexes = subsAfterSecond.map((s) => s.streamIndex).sort();
        expect(indexes).toEqual([3, 4]);
      });

      test('should update metadata of existing subtitle on re-upsert', async ({
        programDb,
        drizzle,
      }) => {
        const library = await createTestMediaSourceLibrary(drizzle);
        const programData = createBaseProgram('movie', library.uuid, 'local', {
          mediaSourceId: library.mediaSourceId,
        });

        const initialSubtitles = [
          createSubtitle(programData.uuid, {
            streamIndex: 2,
            language: 'eng',
            default: false,
            sdh: false,
          }),
        ];

        const program: NewProgramWithRelations = {
          program: programData,
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: initialSubtitles,
          tags: [],
        };

        const firstResult = await programDb.upsertPrograms([program]);

        const updatedSubtitles = [
          createSubtitle(programData.uuid, {
            streamIndex: 2,
            language: 'eng',
            default: true,
            sdh: true,
          }),
        ];

        const updatedProgram: NewProgramWithRelations = {
          program: { ...programData, uuid: firstResult[0]!.uuid },
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          subtitles: updatedSubtitles,
          tags: [],
        };

        await programDb.upsertPrograms([updatedProgram]);

        const subsAfterSecond = await drizzle.query.programSubtitles.findMany({
          where: (fields, { eq }) => eq(fields.programId, firstResult[0]!.uuid),
        });
        expect(subsAfterSecond).toHaveLength(1);
        expect(subsAfterSecond[0]!.streamIndex).toBe(2);
        expect(subsAfterSecond[0]!.default).toBe(true);
        expect(subsAfterSecond[0]!.sdh).toBe(true);
      });

      async function upsertTwice(
        programDb: IProgramDB,
        drizzle: DrizzleDBAccess,
        first: Partial<NewProgramSubtitles>,
        second: Partial<NewProgramSubtitles>,
      ) {
        const library = await createTestMediaSourceLibrary(drizzle);
        const programData = createBaseProgram('movie', library.uuid, 'local', {
          mediaSourceId: library.mediaSourceId,
        });
        const base: Omit<NewProgramWithRelations, 'subtitles'> = {
          program: programData,
          externalIds: [],
          genres: [],
          studios: [],
          artwork: [],
          credits: [],
          versions: [],
          tags: [],
        };

        const firstResult = await programDb.upsertPrograms([
          { ...base, subtitles: [createSubtitle(programData.uuid, first)] },
        ]);
        const programUuid = firstResult[0]!.uuid;

        await programDb.upsertPrograms([
          {
            ...base,
            program: { ...programData, uuid: programUuid },
            subtitles: [createSubtitle(programData.uuid, second)],
          },
        ]);

        return await drizzle.query.programSubtitles.findMany({
          where: (fields, { eq }) => eq(fields.programId, programUuid),
        });
      }

      test('should keep an extracted subtitle extracted when the stream is unchanged', async ({
        programDb,
        drizzle,
      }) => {
        const extracted = {
          streamIndex: 2,
          language: 'eng',
          codec: 'srt',
          isExtracted: true,
          path: '/cache/subtitles/ab/cd/abcd.srt',
        };

        const subs = await upsertTwice(programDb, drizzle, extracted, {
          streamIndex: 2,
          language: 'eng',
          codec: 'srt',
        });

        expect(subs).toHaveLength(1);
        expect(subs[0]!.isExtracted).toBe(true);
        expect(subs[0]!.path).toBe('/cache/subtitles/ab/cd/abcd.srt');
      });

      test('should invalidate an extracted subtitle when its codec changes', async ({
        programDb,
        drizzle,
      }) => {
        const subs = await upsertTwice(
          programDb,
          drizzle,
          {
            streamIndex: 2,
            language: 'eng',
            codec: 'srt',
            isExtracted: true,
            path: '/cache/subtitles/ab/cd/abcd.srt',
          },
          { streamIndex: 2, language: 'eng', codec: 'ass' },
        );

        expect(subs).toHaveLength(1);
        expect(subs[0]!.isExtracted).toBe(false);
      });

      describe('sidecar cache files', () => {
        async function writeFile(dir: string, name: string) {
          await fs.mkdir(dir, { recursive: true });
          const filePath = path.join(dir, name);
          await fs.writeFile(
            filePath,
            '1\n00:00:01,000 --> 00:00:02,000\nhi\n',
          );
          return filePath;
        }

        function cacheDir() {
          return path.join(
            new FileSystemService(globalOptions()).getSubtitleCacheFolder(),
            'ab',
            'cd',
          );
        }

        function sidecar(programId: string, filePath: string) {
          return createSubtitle(programId, {
            subtitleType: 'sidecar',
            streamIndex: null,
            codec: 'srt',
            language: 'eng',
            path: filePath,
          });
        }

        async function upsertSidecars(
          programDb: IProgramDB,
          drizzle: DrizzleDBAccess,
          first: (programId: string) => NewProgramSubtitles[],
          second: (programId: string) => NewProgramSubtitles[],
        ) {
          const library = await createTestMediaSourceLibrary(drizzle);
          const programData = createBaseProgram(
            'movie',
            library.uuid,
            'jellyfin',
            { mediaSourceId: library.mediaSourceId },
          );
          const base = {
            externalIds: [],
            genres: [],
            studios: [],
            artwork: [],
            credits: [],
            versions: [],
            tags: [],
          };

          const [inserted] = await programDb.upsertPrograms([
            {
              ...base,
              program: programData,
              subtitles: first(programData.uuid),
            },
          ]);
          if (!inserted) {
            throw new Error('Expected the first upsert to return a program');
          }

          // A rescan mints a fresh UUID; the upsert keeps the stored one.
          await programDb.upsertPrograms([
            {
              ...base,
              program: { ...programData, uuid: v4() },
              subtitles: second(v4()),
            },
          ]);

          return await drizzle.query.programSubtitles.findMany({
            where: (fields, { eq }) => eq(fields.programId, inserted.uuid),
          });
        }

        test('deletes the cached copy a rescan replaces', async ({
          programDb,
          drizzle,
        }) => {
          const oldCopy = await writeFile(cacheDir(), 'old.srt');
          const newCopy = await writeFile(cacheDir(), 'new.srt');

          const subs = await upsertSidecars(
            programDb,
            drizzle,
            (id) => [sidecar(id, oldCopy)],
            (id) => [sidecar(id, newCopy)],
          );

          expect(subs.map((s) => s.path)).toEqual([newCopy]);
          expect(await fileExists(oldCopy)).toBe(false);
          expect(await fileExists(newCopy)).toBe(true);
        });

        test('keeps a cached copy the rescan still points at', async ({
          programDb,
          drizzle,
        }) => {
          const copy = await writeFile(cacheDir(), 'same.srt');

          await upsertSidecars(
            programDb,
            drizzle,
            (id) => [sidecar(id, copy)],
            (id) => [sidecar(id, copy)],
          );

          expect(await fileExists(copy)).toBe(true);
        });

        test('deletes the cached copy of a sidecar the source dropped', async ({
          programDb,
          drizzle,
        }) => {
          const copy = await writeFile(cacheDir(), 'dropped.srt');

          const subs = await upsertSidecars(
            programDb,
            drizzle,
            (id) => [
              sidecar(id, copy),
              createSubtitle(id, { streamIndex: 2, codec: 'srt' }),
            ],
            (id) => [createSubtitle(id, { streamIndex: 2, codec: 'srt' })],
          );

          expect(subs.map((s) => s.subtitleType)).toEqual(['embedded']);
          expect(await fileExists(copy)).toBe(false);
        });

        test('never deletes a sidecar outside the subtitle cache', async ({
          programDb,
          drizzle,
        }) => {
          const sharedDir = await tmp.dir({ unsafeCleanup: true });
          try {
            const shared = await writeFile(sharedDir.path, 'Movie.en.srt');
            const newCopy = await writeFile(cacheDir(), 'replacement.srt');

            await upsertSidecars(
              programDb,
              drizzle,
              (id) => [sidecar(id, shared)],
              (id) => [sidecar(id, newCopy)],
            );

            expect(await fileExists(shared)).toBe(true);
          } finally {
            await sharedDir.cleanup();
          }
        });
      });
    });
  });
});

test('finds a local grouping by folder path, or by title and year', async ({
  programDb,
  drizzle,
}) => {
  const library = await createTestMediaSourceLibrary(drizzle);
  const grouping = {
    ...createBaseProgramGrouping(ProgramGroupingType.Show, library.uuid),
    externalKey: '/media/tv/Show',
    mediaSourceId: library.mediaSourceId,
    title: 'Show',
    year: null,
  };
  await drizzle.insert(ProgramGrouping).values(grouping);
  const find = (
    type: 'show' | 'artist',
    match: Parameters<typeof programDb.getLocalProgramGrouping>[3],
  ) =>
    programDb.getLocalProgramGrouping(
      library.mediaSourceId,
      library.uuid,
      type,
      match,
    );

  const byPath = await find('show', { externalKey: '/media/tv/Show' });
  const byTitle = await find('show', { title: 'Show', year: null });
  const wrongType = await find('artist', { externalKey: '/media/tv/Show' });
  const wrongYear = await find('show', { title: 'Show', year: 2000 });

  expect(byPath?.uuid).toBe(grouping.uuid);
  expect(byTitle?.uuid).toBe(grouping.uuid);
  expect(wrongType).toBeUndefined();
  expect(wrongYear).toBeUndefined();
});

test('prefers the live local grouping when two share a folder', async ({
  programDb,
  drizzle,
}) => {
  const library = await createTestMediaSourceLibrary(drizzle);
  const row = (title: string, state: 'ok' | 'missing', updatedAt: number) => ({
    ...createBaseProgramGrouping(ProgramGroupingType.Show, library.uuid),
    externalKey: '/media/tv/Show',
    mediaSourceId: library.mediaSourceId,
    title,
    state,
    updatedAt,
  });
  const old = row('Show (2020)', 'missing', 3000);
  const stale = row('Shw', 'ok', 1000);
  const current = row('Show', 'ok', 2000);
  await drizzle.insert(ProgramGrouping).values([old, stale, current]);

  const found = await programDb.getLocalProgramGrouping(
    library.mediaSourceId,
    library.uuid,
    'show',
    { externalKey: '/media/tv/Show' },
  );

  expect(found?.uuid).toBe(current.uuid);
});
