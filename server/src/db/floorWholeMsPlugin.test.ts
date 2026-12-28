import Sqlite from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
  CamelCasePlugin,
  Kysely,
  ParseJSONResultsPlugin,
  SqliteDialect,
} from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { FloorWholeMsPlugin, floorWholeMsRow } from './floorWholeMsPlugin.ts';
import { Channel } from './schema/Channel.ts';
import { Program } from './schema/Program.ts';
import { ProgramChapter } from './schema/ProgramChapter.ts';
import { ProgramVersion } from './schema/ProgramVersion.ts';
import type { DB } from './schema/db.ts';
import { schema } from './schema/index.ts';

function setupDb() {
  const sqlite = new Sqlite(':memory:');
  sqlite.exec(`
    CREATE TABLE channel (
      uuid TEXT PRIMARY KEY,
      created_at INTEGER,
      updated_at INTEGER,
      disable_filler_overlay INTEGER DEFAULT 0,
      duration INTEGER NOT NULL,
      filler_repeat_cooldown INTEGER,
      group_title TEXT,
      guide_flex_title TEXT,
      guide_minimum_duration INTEGER NOT NULL,
      icon TEXT NOT NULL,
      name TEXT NOT NULL,
      number INTEGER NOT NULL UNIQUE,
      sub_number INTEGER,
      offline TEXT NOT NULL,
      start_time INTEGER NOT NULL,
      stealth INTEGER DEFAULT 0,
      stream_mode TEXT NOT NULL DEFAULT 'hls',
      transcoding TEXT,
      transcode_config_id TEXT NOT NULL,
      watermark TEXT,
      subtitles_enabled INTEGER DEFAULT 0,
      use_etv_next INTEGER DEFAULT 0,
      stream_selection_profile_id TEXT
    );

    CREATE TABLE program (
      uuid TEXT PRIMARY KEY,
      created_at INTEGER,
      updated_at INTEGER,
      album_name TEXT,
      album_uuid TEXT,
      artist_name TEXT,
      artist_uuid TEXT,
      canonical_id TEXT,
      duration INTEGER NOT NULL,
      episode INTEGER,
      episode_icon TEXT,
      external_key TEXT NOT NULL,
      external_source_id TEXT NOT NULL,
      media_source_id TEXT,
      library_id TEXT,
      local_media_folder_id TEXT,
      local_media_source_path_id TEXT,
      file_path TEXT,
      grandparent_external_key TEXT,
      icon TEXT,
      original_air_date TEXT,
      parent_external_key TEXT,
      plex_file_path TEXT,
      plex_rating_key TEXT,
      rating TEXT,
      audience_rating REAL,
      critic_rating REAL,
      season_icon TEXT,
      season_number INTEGER,
      season_uuid TEXT,
      show_icon TEXT,
      show_title TEXT,
      source_type TEXT NOT NULL,
      summary TEXT,
      tagline TEXT,
      title TEXT NOT NULL,
      tv_show_uuid TEXT,
      type TEXT NOT NULL,
      year INTEGER,
      state TEXT NOT NULL DEFAULT 'ok',
      stream_selection_profile_id TEXT,
      plot TEXT
    );

    CREATE TABLE program_version (
      uuid TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      duration INTEGER NOT NULL,
      sample_aspect_ratio TEXT,
      display_aspect_ratio TEXT,
      frame_rate TEXT,
      scan_kind TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      program_id TEXT NOT NULL
    );

    CREATE TABLE program_chapter (
      uuid TEXT PRIMARY KEY,
      "index" INTEGER NOT NULL,
      start_time INTEGER NOT NULL,
      end_time INTEGER NOT NULL,
      title TEXT,
      chapter_type TEXT NOT NULL DEFAULT 'chapter',
      program_version_id TEXT NOT NULL
    );
  `);

  const drizzleDb = drizzle({
    client: sqlite,
    casing: 'snake_case',
    schema,
  });

  const kyselyDb = new Kysely<DB>({
    dialect: new SqliteDialect({ database: sqlite }),
    plugins: [
      new ParseJSONResultsPlugin(),
      new CamelCasePlugin(),
      new FloorWholeMsPlugin(),
    ],
  });

  return { sqlite, drizzleDb, kyselyDb };
}

describe('whole-millisecond SQLite read/write flooring', () => {
  const openDbs: Sqlite.Database[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('floors legacy REAL values in SQLite INTEGER columns across Drizzle and Kysely', async () => {
    const { sqlite, drizzleDb, kyselyDb } = setupDb();
    openDbs.push(sqlite);

    // Insert fractional REAL values directly via raw SQLite, matching what
    // legacy Jellyfin/Emby scans stored on disk.
    sqlite
      .prepare(
        `INSERT INTO channel (uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'chan-1',
        665156579.85,
        30000,
        '{}',
        'Test Channel',
        1,
        '{"mode":"pic"}',
        1700000000123.733,
        'tc-1',
      );

    sqlite
      .prepare(
        `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'prog-1',
        1478125.733,
        'ext-1',
        'jf',
        'jellyfin',
        'Episode 1',
        'episode',
      );

    sqlite
      .prepare(
        `INSERT INTO program_version (uuid, created_at, updated_at, duration, scan_kind, width, height, program_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'ver-1',
        1000,
        1000,
        1478125.999,
        'progressive',
        1920,
        1080,
        'prog-1',
      );

    sqlite
      .prepare(
        `INSERT INTO program_chapter (uuid, "index", start_time, end_time, title, chapter_type, program_version_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('chap-1', 0, 1234.567, 50000.987, 'Intro', 'chapter', 'ver-1');

    // Confirm SQLite actually stored REAL values on disk.
    const types = sqlite
      .prepare(
        `SELECT typeof(duration) AS t FROM program WHERE uuid = 'prog-1'`,
      )
      .get() as { t: string };
    expect(types.t).toBe('real');

    // Drizzle standard selects
    const [dChannel] = await drizzleDb
      .select()
      .from(Channel)
      .where(eq(Channel.uuid, 'chan-1'));
    expect(dChannel?.duration).toBe(665156579);
    expect(dChannel?.startTime).toBe(1700000000123);

    const [dProgram] = await drizzleDb
      .select()
      .from(Program)
      .where(eq(Program.uuid, 'prog-1'));
    expect(dProgram?.duration).toBe(1478125);

    const [dVersion] = await drizzleDb
      .select()
      .from(ProgramVersion)
      .where(eq(ProgramVersion.uuid, 'ver-1'));
    expect(dVersion?.duration).toBe(1478125);

    const [dChapter] = await drizzleDb
      .select()
      .from(ProgramChapter)
      .where(eq(ProgramChapter.uuid, 'chap-1'));
    expect(dChapter?.startTime).toBe(1234);
    expect(dChapter?.endTime).toBe(50000);

    // Drizzle relational query (`with`)
    const relProgram = await drizzleDb.query.program.findFirst({
      where: (fields, { eq: equals }) => equals(fields.uuid, 'prog-1'),
      with: {
        versions: {
          with: {
            chapters: true,
          },
        },
      },
    });
    expect(relProgram?.duration).toBe(1478125);
    expect(relProgram?.versions[0]?.duration).toBe(1478125);
    expect(relProgram?.versions[0]?.chapters[0]?.startTime).toBe(1234);
    expect(relProgram?.versions[0]?.chapters[0]?.endTime).toBe(50000);

    // Kysely top-level selects
    const kChannel = await kyselyDb
      .selectFrom('channel')
      .select(['uuid', 'duration', 'startTime'])
      .where('uuid', '=', 'chan-1')
      .executeTakeFirstOrThrow();
    expect(kChannel.duration).toBe(665156579);
    expect(kChannel.startTime).toBe(1700000000123);

    // Kysely nested jsonArrayFrom subquery
    const kProgramWithVersions = await kyselyDb
      .selectFrom('program')
      .select((eb) => [
        'program.uuid',
        'program.duration',
        jsonArrayFrom(
          eb
            .selectFrom('programVersion')
            .select((eb2) => [
              'programVersion.uuid',
              'programVersion.duration',
              jsonArrayFrom(
                eb2
                  .selectFrom('programChapter')
                  .select([
                    'programChapter.startTime',
                    'programChapter.endTime',
                  ])
                  .whereRef(
                    'programChapter.programVersionId',
                    '=',
                    'programVersion.uuid',
                  ),
              ).as('chapters'),
            ])
            .whereRef('programVersion.programId', '=', 'program.uuid'),
        ).as('versions'),
      ])
      .where('program.uuid', '=', 'prog-1')
      .executeTakeFirstOrThrow();

    expect(kProgramWithVersions.duration).toBe(1478125);
    expect(kProgramWithVersions.versions[0]?.duration).toBe(1478125);
    expect(kProgramWithVersions.versions[0]?.chapters[0]?.startTime).toBe(1234);
    expect(kProgramWithVersions.versions[0]?.chapters[0]?.endTime).toBe(50000);
  });

  it('floors fractional values written via Drizzle toDriver', async () => {
    const { sqlite, drizzleDb } = setupDb();
    openDbs.push(sqlite);

    await drizzleDb.insert(Program).values({
      uuid: 'prog-2',
      duration: 1480112.944,
      externalKey: 'ext-2',
      externalSourceId: 'jf' as never,
      sourceType: 'jellyfin',
      title: 'Episode 2',
      type: 'episode',
      state: 'ok',
    });

    const raw = sqlite
      .prepare(
        `SELECT duration, typeof(duration) AS t FROM program WHERE uuid = 'prog-2'`,
      )
      .get() as { duration: number; t: string };
    expect(raw).toEqual({ duration: 1480112, t: 'integer' });
  });

  it('returns the original row reference when all values are already integers', () => {
    const row = { uuid: 'p1', duration: 60000, startTime: 1700000000000 };
    expect(floorWholeMsRow(row)).toBe(row);
  });
});
