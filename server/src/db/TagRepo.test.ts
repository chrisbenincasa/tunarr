import { faker } from '@faker-js/faker';
import { tag } from '@tunarr/types';
import dayjs from 'dayjs';
import tmp from 'tmp-promise';
import { v4 } from 'uuid';
import { test as baseTest } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { setGlobalOptions } from '../globals.ts';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { DBAccess } from './DBAccess.ts';
import type { MediaSourceId } from './schema/base.ts';
import type { DrizzleDBAccess } from './schema/index.ts';
import { MediaSource } from './schema/MediaSource.ts';
import { MediaSourceLibrary } from './schema/MediaSourceLibrary.ts';
import { Program } from './schema/Program.ts';
import { ProgramGrouping } from './schema/ProgramGrouping.ts';
import { TagRelations } from './schema/Tag.ts';
import { TagRepo } from './TagRepo.ts';

type Fixture = {
  db: string;
  tagRepo: TagRepo;
  drizzle: DrizzleDBAccess;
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
    await use(DBAccess.instance.drizzle!);
  },
  tagRepo: async ({ drizzle }, use) => {
    await use(new TagRepo(drizzle));
  },
});

describe('TagRepo', () => {
  test('upsertTag', async ({ tagRepo }) => {
    const tag1 = await tagRepo.upsertTag('tag1');
    const dupeTag = await tagRepo.upsertTag('tag1');
    expect(tag1).toBeDefined();
    expect(tag1!.uuid).toEqual(dupeTag?.uuid);

    const newTag = await tagRepo.upsertTag('tag2');
    expect(newTag?.uuid).not.toEqual(tag1!.uuid);
  });

  test('getCollectionTagsByProgramIds and getCollectionTagsByGroupingIds return only collection-sourced tags', async ({
    drizzle,
    tagRepo,
  }) => {
    const mediaSourceId = v4() as MediaSourceId;
    const mediaSourceName = tag<string, 'MediaSourceName'>(
      faker.string.alpha(10),
    );
    await drizzle.insert(MediaSource).values({
      uuid: mediaSourceId,
      name: mediaSourceName,
      type: 'plex',
      createdAt: +dayjs(),
      updatedAt: +dayjs(),
      uri: 'http://localhost:32400',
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
      externalKey: '1',
      enabled: true,
    });

    const programId = v4();
    await drizzle.insert(Program).values({
      uuid: programId,
      title: 'Iron Man',
      type: 'movie',
      duration: 60000,
      externalKey: 'movie-1',
      externalSourceId: mediaSourceName as never,
      mediaSourceId,
      libraryId,
      sourceType: 'plex',
    });

    const groupingId = v4();
    await drizzle.insert(ProgramGrouping).values({
      uuid: groupingId,
      title: 'Loki',
      type: 'show',
      mediaSourceId,
      libraryId,
      sourceType: 'plex',
      externalKey: 'show-1',
    });

    const collectionTag = await tagRepo.upsertTag('Marvel Cinematic Universe');
    const mediaTag = await tagRepo.upsertTag('4K');

    await tagRepo.tagPrograms(collectionTag.uuid, [programId]);
    await tagRepo.tagProgramGroupings(collectionTag.uuid, [groupingId]);
    await drizzle.insert(TagRelations).values([
      { tagId: mediaTag.uuid, programId, source: 'media' },
      { tagId: mediaTag.uuid, groupingId, source: 'media' },
    ]);

    const programTags = await tagRepo.getCollectionTagsByProgramIds([
      programId,
      'missing-program',
    ]);
    expect(programTags.get(programId)).toEqual(['Marvel Cinematic Universe']);
    expect(programTags.has('missing-program')).toBe(false);

    const groupingTags = await tagRepo.getCollectionTagsByGroupingIds([
      groupingId,
      'missing-grouping',
    ]);
    expect(groupingTags.get(groupingId)).toEqual(['Marvel Cinematic Universe']);
    expect(groupingTags.has('missing-grouping')).toBe(false);
  });
});
