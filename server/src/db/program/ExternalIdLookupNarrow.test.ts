import { faker } from '@faker-js/faker';
import { tag } from '@tunarr/types';
import dayjs from 'dayjs';
import tmp from 'tmp-promise';
import { v4 } from 'uuid';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../../bootstrap.ts';
import { setGlobalOptions } from '../../globals.ts';
import { copyPreMigratedDb } from '../../testing/testDbFactory.ts';
import { DBAccess } from '../DBAccess.ts';
import type { MediaSourceId } from '../schema/base.ts';
import type { DrizzleDBAccess } from '../schema/index.ts';
import { MediaSource } from '../schema/MediaSource.ts';
import { MediaSourceLibrary } from '../schema/MediaSourceLibrary.ts';
import { Program } from '../schema/Program.ts';
import { ProgramExternalId } from '../schema/ProgramExternalId.ts';
import { ProgramGrouping } from '../schema/ProgramGrouping.ts';
import { ProgramGroupingExternalId } from '../schema/ProgramGroupingExternalId.ts';
import { ProgramExternalIdRepository } from './ProgramExternalIdRepository.ts';
import { ProgramGroupingRepository } from './ProgramGroupingRepository.ts';

type Fixture = {
  db: string;
  drizzle: DrizzleDBAccess;
  programExternalIdRepo: ProgramExternalIdRepository;
  programGroupingRepo: ProgramGroupingRepository;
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
  programExternalIdRepo: async ({ drizzle }, use) => {
    const kysely = DBAccess.instance.db;
    if (!kysely) {
      throw new Error('Kysely is not initialized');
    }
    await use(new ProgramExternalIdRepository(kysely, drizzle));
  },
  programGroupingRepo: async ({ drizzle }, use) => {
    const kysely = DBAccess.instance.db;
    if (!kysely) {
      throw new Error('Kysely is not initialized');
    }
    await use(new ProgramGroupingRepository(kysely, drizzle));
  },
});

describe('Narrow external ID lookups (#2649)', () => {
  test('lookupProgramIdsByExternalIds returns only uuid, type, and externalIds for matching keys', async ({
    drizzle,
    programExternalIdRepo,
  }) => {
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
      name: 'Movies',
      mediaSourceId,
      mediaType: 'movies',
      externalKey: 'lib-1',
      enabled: true,
    });

    const movieUuid = v4();
    await drizzle.insert(Program).values({
      uuid: movieUuid,
      title: 'Example Movie',
      type: 'movie',
      duration: 60000,
      externalKey: 'jf-movie-1',
      externalSourceId: mediaSourceName,
      mediaSourceId,
      libraryId,
      sourceType: 'jellyfin',
    });
    await drizzle.insert(ProgramExternalId).values({
      uuid: v4(),
      programUuid: movieUuid,
      sourceType: 'jellyfin',
      externalKey: 'jf-movie-1',
      mediaSourceId,
      externalSourceId: mediaSourceName,
    });

    expect(
      await programExternalIdRepo.lookupProgramIdsByExternalIds(new Set()),
    ).toEqual([]);

    const results = await programExternalIdRepo.lookupProgramIdsByExternalIds(
      new Set([
        ['jellyfin', mediaSourceId, 'jf-movie-1'] as const,
        ['jellyfin', mediaSourceId, 'missing-key'] as const,
      ]),
    );

    expect(results).toEqual([
      {
        uuid: movieUuid,
        type: 'movie',
        externalIds: [{ sourceType: 'jellyfin', externalKey: 'jf-movie-1' }],
      },
    ]);
  });

  test('lookupProgramGroupingIdsByExternalIds returns only uuid, type, and externalIds for matching keys', async ({
    drizzle,
    programGroupingRepo,
  }) => {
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
      name: 'Shows',
      mediaSourceId,
      mediaType: 'shows',
      externalKey: 'lib-2',
      enabled: true,
    });

    const showUuid = v4();
    await drizzle.insert(ProgramGrouping).values({
      uuid: showUuid,
      title: 'Example Show',
      type: 'show',
      mediaSourceId,
      libraryId,
      sourceType: 'jellyfin',
      externalKey: 'jf-show-1',
    });
    await drizzle.insert(ProgramGroupingExternalId).values({
      uuid: v4(),
      groupUuid: showUuid,
      sourceType: 'jellyfin',
      externalKey: 'jf-show-1',
      mediaSourceId,
      libraryId,
    });

    expect(
      await programGroupingRepo.lookupProgramGroupingIdsByExternalIds(
        new Set(),
      ),
    ).toEqual([]);

    const results =
      await programGroupingRepo.lookupProgramGroupingIdsByExternalIds(
        new Set([
          ['jellyfin', mediaSourceId, 'jf-show-1'] as const,
          ['jellyfin', mediaSourceId, 'missing-show'] as const,
        ]),
      );

    expect(results).toEqual([
      {
        uuid: showUuid,
        type: 'show',
        externalIds: [{ sourceType: 'jellyfin', externalKey: 'jf-show-1' }],
      },
    ]);
  });
});
