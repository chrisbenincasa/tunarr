import path from 'node:path';
import tmp from 'tmp-promise';
import { test as baseTest, describe, expect } from 'vitest';
import { DBAccess } from '../../db/DBAccess.ts';
import { setGlobalOptionsUnchecked } from '../../globals.ts';

const PreviousMigration = 'migration1797537407';
const DropLegacySubtitleTablesMigration = 'migration1797713550';

type Fixture = { dbPath: string };

// Builds a fresh database migrated only up to 0063 (just before 0064 drops
// legacy subtitle tables/column and rebuilds channel, custom_show, and
// filler_show to add ON DELETE SET NULL on stream_selection_profile_id).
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
    await conn.runDBMigrations(PreviousMigration);
    await use(dbPath);
    await DBAccess.instance.closeConnection(dbPath);
    await dir.cleanup();
  },
});

function sqlite(dbPath: string) {
  return DBAccess.instance.getOrCreateConnection(dbPath).sqlite;
}

describe('drop legacy subtitle tables migration (0064)', () => {
  test('preserves channel, custom_show, filler_show, and child rows across table rebuilds', async ({
    dbPath,
  }) => {
    const db = sqlite(dbPath);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);

    db.prepare(
      `INSERT INTO stream_selection_profiles (uuid, name, rules, locked, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('prof-1', 'Test Profile', '[]', 0, 1000, 1000);

    db.prepare(
      `INSERT INTO program (
        uuid, duration, external_key, external_source_id, source_type, title, type, stream_selection_profile_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'p-1',
      60000,
      'ext-1',
      'local-src',
      'local',
      'Existing Movie',
      'movie',
      'prof-1',
    );

    db.prepare(
      `INSERT INTO channel (
        uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time,
        subtitles_enabled, transcode_config_id, stream_selection_profile_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'ch-1',
      60000,
      30000,
      '{}',
      'Test Channel',
      1,
      '{}',
      0,
      1,
      'tc-1',
      'prof-1',
    );

    db.prepare(
      `INSERT INTO custom_show (uuid, name, created_at, updated_at, stream_selection_profile_id)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('cs-1', 'Test Custom Show', 1000, 1000, 'prof-1');

    db.prepare(
      `INSERT INTO filler_show (uuid, name, created_at, updated_at, stream_selection_profile_id)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('fs-1', 'Test Filler', 1000, 1000, 'prof-1');

    // Legacy subtitle preference rows that 0064 drops with their tables.
    db.prepare(
      `INSERT INTO channel_subtitle_preferences (
        uuid, channel_id, language_code, priority, allow_image_based, allow_external, filter_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('csp-1', 'ch-1', 'eng', 0, 1, 1, 'any');

    db.prepare(
      `INSERT INTO custom_show_subtitle_preferences (
        uuid, custom_show_id, language_code, priority, allow_image_based, allow_external, filter_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('cssp-1', 'cs-1', 'jpn', 0, 1, 1, 'forced');

    // Cascading child rows referencing channel, custom_show, and filler_show.
    db.prepare(
      'INSERT INTO channel_programs (channel_uuid, program_uuid) VALUES (?, ?)',
    ).run('ch-1', 'p-1');

    db.prepare(
      'INSERT INTO channel_filler_show (channel_uuid, filler_show_uuid, cooldown, weight) VALUES (?, ?, ?, ?)',
    ).run('ch-1', 'fs-1', 60, 1);

    db.prepare(
      'INSERT INTO channel_fallback (channel_uuid, program_uuid) VALUES (?, ?)',
    ).run('ch-1', 'p-1');

    db.prepare(
      'INSERT INTO custom_show_content (content_uuid, custom_show_uuid, "index") VALUES (?, ?, ?)',
    ).run('p-1', 'cs-1', 0);

    db.prepare(
      'INSERT INTO filler_show_content (filler_show_uuid, "index", program_uuid) VALUES (?, ?, ?)',
    ).run('fs-1', 0, 'p-1');

    await DBAccess.instance
      .getOrCreateConnection(dbPath)
      .runDBMigrations(DropLegacySubtitleTablesMigration);

    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);

    const legacyTables = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name IN ('channel_subtitle_preferences', 'custom_show_subtitle_preferences')`,
      )
      .all();
    expect(legacyTables).toEqual([]);

    const channelCols = (
      db.prepare(`PRAGMA table_info('channel')`).all() as { name: string }[]
    ).map((c) => c.name);
    expect(channelCols).not.toContain('subtitles_enabled');

    // Verify parent rows and profile references survived intact.
    expect(
      db
        .prepare(
          'SELECT uuid, name, number, stream_selection_profile_id FROM channel WHERE uuid = ?',
        )
        .all('ch-1'),
    ).toEqual([
      {
        uuid: 'ch-1',
        name: 'Test Channel',
        number: 1,
        stream_selection_profile_id: 'prof-1',
      },
    ]);
    expect(
      db
        .prepare(
          'SELECT uuid, name, stream_selection_profile_id FROM custom_show WHERE uuid = ?',
        )
        .all('cs-1'),
    ).toEqual([
      {
        uuid: 'cs-1',
        name: 'Test Custom Show',
        stream_selection_profile_id: 'prof-1',
      },
    ]);
    expect(
      db
        .prepare(
          'SELECT uuid, name, stream_selection_profile_id FROM filler_show WHERE uuid = ?',
        )
        .all('fs-1'),
    ).toEqual([
      {
        uuid: 'fs-1',
        name: 'Test Filler',
        stream_selection_profile_id: 'prof-1',
      },
    ]);

    // Verify child rows were not cascade-deleted during the table rebuilds.
    expect(
      db
        .prepare('SELECT channel_uuid, program_uuid FROM channel_programs')
        .all(),
    ).toEqual([{ channel_uuid: 'ch-1', program_uuid: 'p-1' }]);
    expect(
      db
        .prepare(
          'SELECT channel_uuid, filler_show_uuid, cooldown, weight FROM channel_filler_show',
        )
        .all(),
    ).toEqual([
      {
        channel_uuid: 'ch-1',
        filler_show_uuid: 'fs-1',
        cooldown: 60,
        weight: 1,
      },
    ]);
    expect(
      db
        .prepare('SELECT channel_uuid, program_uuid FROM channel_fallback')
        .all(),
    ).toEqual([{ channel_uuid: 'ch-1', program_uuid: 'p-1' }]);
    expect(
      db
        .prepare(
          'SELECT content_uuid, custom_show_uuid, "index" FROM custom_show_content',
        )
        .all(),
    ).toEqual([{ content_uuid: 'p-1', custom_show_uuid: 'cs-1', index: 0 }]);
    expect(
      db
        .prepare(
          'SELECT filler_show_uuid, "index", program_uuid FROM filler_show_content',
        )
        .all(),
    ).toEqual([{ filler_show_uuid: 'fs-1', index: 0, program_uuid: 'p-1' }]);

    // Verify the recreated unique index on channel.number is in place.
    expect(() =>
      db
        .prepare(
          `INSERT INTO channel (
            uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('ch-dup', 60000, 30000, '{}', 'Dup', 1, '{}', 0, 'tc-1'),
    ).toThrow(/UNIQUE/);

    // Verify ON DELETE SET NULL is enforced across all four tables.
    db.prepare('DELETE FROM stream_selection_profiles WHERE uuid = ?').run(
      'prof-1',
    );
    expect(
      db
        .prepare(
          'SELECT stream_selection_profile_id FROM channel WHERE uuid = ?',
        )
        .get('ch-1'),
    ).toEqual({ stream_selection_profile_id: null });
    expect(
      db
        .prepare(
          'SELECT stream_selection_profile_id FROM custom_show WHERE uuid = ?',
        )
        .get('cs-1'),
    ).toEqual({ stream_selection_profile_id: null });
    expect(
      db
        .prepare(
          'SELECT stream_selection_profile_id FROM filler_show WHERE uuid = ?',
        )
        .get('fs-1'),
    ).toEqual({ stream_selection_profile_id: null });
    expect(
      db
        .prepare(
          'SELECT stream_selection_profile_id FROM program WHERE uuid = ?',
        )
        .get('p-1'),
    ).toEqual({ stream_selection_profile_id: null });
  });
});
