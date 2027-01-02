import path from 'node:path';
import tmp from 'tmp-promise';
import { test as baseTest, describe, expect } from 'vitest';
import { DBAccess } from '../../db/DBAccess.ts';
import { setGlobalOptionsUnchecked } from '../../globals.ts';

const BeforeUnifiedCollections = 'migration1797896279';
const UnifiedCollections = 'migration1798140686';

type Fixture = { dbPath: string };

// Migrates a fresh database to just before 0066, so the test can seed the old
// filler and smart collection tables and then run 0066 for real.

const test = baseTest.extend<Fixture>({
  dbPath: async ({}, use) => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    setGlobalOptionsUnchecked({
      database: dir.path,
      log_level: 'error',
      verbose: 0,
    });
    const dbPath = path.join(dir.path, 'db.db');
    const conn = DBAccess.instance.getOrCreateConnection(dbPath);
    await conn.syncMigrationTablesIfNecessary();
    await conn.runDBMigrations(BeforeUnifiedCollections);
    await use(dbPath);
    await DBAccess.instance.closeConnection(dbPath);
    await dir.cleanup();
  },
});

function sqlite(dbPath: string) {
  return DBAccess.instance.getOrCreateConnection(dbPath).sqlite;
}

function tableExists(dbPath: string, name: string) {
  return (
    sqlite(dbPath)
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) !== undefined
  );
}

describe('0066 unified collections migration', () => {
  test('copies filler lists, smart collections, assignments, and history', async ({
    dbPath,
  }) => {
    expect(tableExists(dbPath, 'filler_show')).toBe(true);
    expect(tableExists(dbPath, 'collection')).toBe(false);

    const db = sqlite(dbPath);
    db.pragma('foreign_keys = OFF');
    db.prepare(
      `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
       VALUES (?, 1000, ?, 'src', 'plex', ?, 'movie')`,
    ).run('p1', 'k1', 'Program 1');
    db.prepare(
      `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
       VALUES (?, 1000, ?, 'src', 'plex', ?, 'movie')`,
    ).run('p2', 'k2', 'Program 2');
    db.prepare(
      `INSERT INTO channel (uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id)
       VALUES ('c1', 1000, 1000, '{}', 'Channel', 1, '{}', 0, 'tc')`,
    ).run();
    db.prepare(
      `INSERT INTO filler_show (uuid, created_at, updated_at, name, stream_selection_profile_id)
       VALUES ('f1', 10, 20, 'Bumpers', NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO filler_show_content (filler_show_uuid, "index", program_uuid)
       VALUES ('f1', 0, 'p2'), ('f1', 1, 'p1')`,
    ).run();
    db.prepare(
      `INSERT INTO channel_filler_show (channel_uuid, filler_show_uuid, cooldown, weight)
       VALUES ('c1', 'f1', 30, 7)`,
    ).run();
    db.prepare(
      `INSERT INTO smart_collection (uuid, name, query, keywords, search_fields)
       VALUES ('s1', 'Eighties', 'year < 1990', 'retro', '["title"]')`,
    ).run();
    db.prepare(
      `INSERT INTO program_play_history (uuid, program_uuid, channel_uuid, played_at, played_duration, created_at, filler_list_id)
       VALUES ('h1', 'p1', 'c1', 100, 1000, 100, 'f1')`,
    ).run();
    db.pragma('foreign_keys = ON');

    await DBAccess.instance
      .getOrCreateConnection(dbPath)
      .runDBMigrations(UnifiedCollections);

    expect(
      db
        .prepare(
          `SELECT uuid, created_at, updated_at, name, kind, query, keywords, search_fields, last_synced_at, stream_selection_profile_id
           FROM collection ORDER BY uuid`,
        )
        .all(),
    ).toEqual([
      {
        uuid: 'f1',
        created_at: 10,
        updated_at: 20,
        name: 'Bumpers',
        kind: 'manual',
        query: null,
        keywords: null,
        search_fields: null,
        last_synced_at: null,
        stream_selection_profile_id: null,
      },
      {
        uuid: 's1',
        created_at: null,
        updated_at: null,
        name: 'Eighties',
        kind: 'smart',
        query: 'year < 1990',
        keywords: 'retro',
        search_fields: '["title"]',
        last_synced_at: null,
        stream_selection_profile_id: null,
      },
    ]);

    expect(
      db
        .prepare(
          'SELECT collection_uuid, "index", program_uuid FROM collection_content ORDER BY "index"',
        )
        .all(),
    ).toEqual([
      { collection_uuid: 'f1', index: 0, program_uuid: 'p2' },
      { collection_uuid: 'f1', index: 1, program_uuid: 'p1' },
    ]);

    const fillers = db
      .prepare(
        'SELECT uuid, channel_uuid, collection_uuid, custom_show_uuid, cooldown, weight FROM channel_filler',
      )
      .all();
    expect(fillers).toEqual([
      {
        uuid: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        ),
        channel_uuid: 'c1',
        collection_uuid: 'f1',
        custom_show_uuid: null,
        cooldown: 30,
        weight: 7,
      },
    ]);

    expect(
      db
        .prepare(
          'SELECT uuid, filler_list_id, filler_custom_show_id FROM program_play_history',
        )
        .all(),
    ).toEqual([
      { uuid: 'h1', filler_list_id: 'f1', filler_custom_show_id: null },
    ]);

    for (const table of [
      'filler_show',
      'filler_show_content',
      'channel_filler_show',
      'smart_collection',
    ]) {
      expect(tableExists(dbPath, table), table).toBe(false);
    }

    for (const table of [
      'collection',
      'collection_content',
      'channel_filler',
      'program_play_history',
    ]) {
      expect(db.pragma(`foreign_key_check(${table})`), table).toEqual([]);
    }
  });

  test('succeeds and drops dangling filler_show_content and channel_filler_show rows', async ({
    dbPath,
  }) => {
    const db = sqlite(dbPath);
    db.pragma('foreign_keys = OFF');
    db.prepare(
      `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
       VALUES ('p1', 1000, 'k1', 'src', 'plex', 'Program 1', 'movie')`,
    ).run();
    db.prepare(
      `INSERT INTO channel (uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id)
       VALUES ('c1', 1000, 1000, '{}', 'Channel', 1, '{}', 0, 'tc')`,
    ).run();
    db.prepare(
      `INSERT INTO filler_show (uuid, created_at, updated_at, name, stream_selection_profile_id)
       VALUES ('f1', 10, 20, 'Bumpers', NULL)`,
    ).run();
    // Valid row + two dangling rows (missing program, missing filler_show)
    db.prepare(
      `INSERT INTO filler_show_content (filler_show_uuid, "index", program_uuid)
       VALUES ('f1', 0, 'p1'), ('f1', 1, 'missing-prog'), ('missing-filler', 0, 'p1')`,
    ).run();
    // Valid assignment + two dangling assignments (missing channel, missing filler_show)
    db.prepare(
      `INSERT INTO channel_filler_show (channel_uuid, filler_show_uuid, cooldown, weight)
       VALUES ('c1', 'f1', 30, 7), ('missing-chan', 'f1', 30, 7), ('c1', 'missing-filler', 30, 7)`,
    ).run();
    db.pragma('foreign_keys = ON');

    await DBAccess.instance
      .getOrCreateConnection(dbPath)
      .runDBMigrations(UnifiedCollections);

    expect(
      db
        .prepare(
          'SELECT collection_uuid, "index", program_uuid FROM collection_content',
        )
        .all(),
    ).toEqual([{ collection_uuid: 'f1', index: 0, program_uuid: 'p1' }]);

    expect(
      db
        .prepare(
          'SELECT channel_uuid, collection_uuid, cooldown, weight FROM channel_filler',
        )
        .all(),
    ).toEqual([
      {
        channel_uuid: 'c1',
        collection_uuid: 'f1',
        cooldown: 30,
        weight: 7,
      },
    ]);

    for (const table of [
      'collection',
      'collection_content',
      'channel_filler',
      'program_play_history',
    ]) {
      expect(db.pragma(`foreign_key_check(${table})`), table).toEqual([]);
    }
  });

  test('full-copy upgrade via migrateExistingDatabase preserves collections, assignments, and history', async ({
    dbPath,
  }) => {
    const db = sqlite(dbPath);
    db.pragma('foreign_keys = OFF');
    db.prepare(
      `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
       VALUES ('p1', 1000, 'k1', 'src', 'plex', 'Program 1', 'movie')`,
    ).run();
    db.prepare(
      `INSERT INTO channel (uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id)
       VALUES ('c1', 1000, 1000, '{}', 'Channel', 1, '{}', 0, 'tc')`,
    ).run();
    db.prepare(
      `INSERT INTO filler_show (uuid, created_at, updated_at, name, stream_selection_profile_id)
       VALUES ('f1', 10, 20, 'Bumpers', NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO filler_show_content (filler_show_uuid, "index", program_uuid)
       VALUES ('f1', 0, 'p1'), ('f1', 1, 'dangling-prog')`,
    ).run();
    db.prepare(
      `INSERT INTO channel_filler_show (channel_uuid, filler_show_uuid, cooldown, weight)
       VALUES ('c1', 'f1', 45, 5)`,
    ).run();
    db.prepare(
      `INSERT INTO smart_collection (uuid, name, query, keywords, search_fields)
       VALUES ('s1', 'Sci-Fi', 'genre:scifi', 'space', '["title"]')`,
    ).run();
    db.prepare(
      `INSERT INTO program_play_history (uuid, program_uuid, channel_uuid, played_at, played_duration, created_at, filler_list_id)
       VALUES ('h1', 'p1', 'c1', 100, 1000, 100, 'f1')`,
    ).run();
    db.pragma('foreign_keys = ON');

    await DBAccess.instance.migrateExistingDatabase(dbPath);

    // Re-fetch sqlite handle after full-copy swap replaced the DB file
    const upgradedDb = sqlite(dbPath);

    expect(
      upgradedDb
        .prepare('SELECT uuid, name, kind, query FROM collection ORDER BY uuid')
        .all(),
    ).toEqual([
      { uuid: 'f1', name: 'Bumpers', kind: 'manual', query: null },
      { uuid: 's1', name: 'Sci-Fi', kind: 'smart', query: 'genre:scifi' },
    ]);

    expect(
      upgradedDb
        .prepare(
          'SELECT collection_uuid, "index", program_uuid FROM collection_content',
        )
        .all(),
    ).toEqual([{ collection_uuid: 'f1', index: 0, program_uuid: 'p1' }]);

    expect(
      upgradedDb
        .prepare(
          'SELECT channel_uuid, collection_uuid, custom_show_uuid, cooldown, weight FROM channel_filler',
        )
        .all(),
    ).toEqual([
      {
        channel_uuid: 'c1',
        collection_uuid: 'f1',
        custom_show_uuid: null,
        cooldown: 45,
        weight: 5,
      },
    ]);

    expect(
      upgradedDb
        .prepare(
          'SELECT uuid, filler_list_id, filler_custom_show_id FROM program_play_history',
        )
        .all(),
    ).toEqual([
      { uuid: 'h1', filler_list_id: 'f1', filler_custom_show_id: null },
    ]);

    for (const table of [
      'filler_show',
      'filler_show_content',
      'channel_filler_show',
      'smart_collection',
    ]) {
      expect(tableExists(dbPath, table), table).toBe(false);
    }

    for (const table of [
      'collection',
      'collection_content',
      'channel_filler',
      'program_play_history',
    ]) {
      expect(upgradedDb.pragma(`foreign_key_check(${table})`), table).toEqual(
        [],
      );
    }
  });
});
