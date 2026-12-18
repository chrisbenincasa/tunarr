import path from 'node:path';
import tmp from 'tmp-promise';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../../bootstrap.ts';
import { DBAccess } from '../../db/DBAccess.ts';
import { setGlobalOptionsUnchecked } from '../../globals.ts';
import { copyPreMigratedDb } from '../../testing/testDbFactory.ts';

const RemoteProgramSourceMigration = 'migration1796705858';

type Fixture = { dbPath: string };

// Rewinds a migrated database to just before the remote_program_source
// migration (which rebuilds the `program` table), so the test can seed
// program + cascading child rows and verify the migration preserves them.
const test = baseTest.extend<Fixture>({
  dbPath: async ({}, use) => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dir.path);
    await bootstrapTunarr(
      setGlobalOptionsUnchecked({
        database: dir.path,
        log_level: 'error',
        verbose: 0,
      }),
    );
    const dbPath = path.join(dir.path, 'db.db');
    const db = DBAccess.instance.getOrCreateConnection(dbPath).sqlite;
    db.exec('DROP TABLE remote_program_source;');
    db.prepare('DELETE FROM migrations WHERE name >= ?').run(
      RemoteProgramSourceMigration,
    );
    await use(dbPath);
    await DBAccess.instance.closeConnection(dbPath);
    await dir.cleanup();
  },
});

function sqlite(dbPath: string) {
  return DBAccess.instance.getOrCreateConnection(dbPath).sqlite;
}

describe('remote_program_source migration', () => {
  test('preserves program child rows across program table rebuild', async ({
    dbPath,
  }) => {
    const db = sqlite(dbPath);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);

    db.prepare(
      `INSERT INTO program (
        uuid, duration, external_key, external_source_id, source_type, title, type
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'p-1',
      60000,
      'ext-1',
      'local-src',
      'local',
      'Existing Movie',
      'movie',
    );

    db.prepare(
      `INSERT INTO channel (
        uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('ch-1', 60000, 30000, '{}', 'Test Channel', 1, '{}', 0, 'tc-1');

    db.prepare(
      'INSERT INTO channel_programs (channel_uuid, program_uuid) VALUES (?, ?)',
    ).run('ch-1', 'p-1');

    db.prepare(
      `INSERT INTO artwork (uuid, source_path, artwork_type, program_id)
       VALUES (?, ?, ?, ?)`,
    ).run('art-1', '/poster.jpg', 'poster', 'p-1');

    db.prepare(
      `INSERT INTO program_external_id (uuid, external_key, program_uuid, source_type)
       VALUES (?, ?, ?, ?)`,
    ).run('peid-1', 'tt1234567', 'p-1', 'imdb');

    await DBAccess.instance
      .getOrCreateConnection(dbPath)
      .runDBMigrations(RemoteProgramSourceMigration);

    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);

    expect(
      db.prepare('SELECT uuid, title FROM program WHERE uuid = ?').all('p-1'),
    ).toEqual([{ uuid: 'p-1', title: 'Existing Movie' }]);

    expect(
      db
        .prepare(
          'SELECT channel_uuid, program_uuid FROM channel_programs WHERE program_uuid = ?',
        )
        .all('p-1'),
    ).toEqual([{ channel_uuid: 'ch-1', program_uuid: 'p-1' }]);

    expect(
      db
        .prepare('SELECT uuid, program_id FROM artwork WHERE program_id = ?')
        .all('p-1'),
    ).toEqual([{ uuid: 'art-1', program_id: 'p-1' }]);

    expect(
      db
        .prepare(
          'SELECT uuid, program_uuid FROM program_external_id WHERE program_uuid = ?',
        )
        .all('p-1'),
    ).toEqual([{ uuid: 'peid-1', program_uuid: 'p-1' }]);

    // Confirm the new CHECK constraints and remote_program_source table work.
    db.prepare(
      `INSERT INTO program (
        uuid, duration, external_key, external_source_id, source_type, title, type
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'p-remote',
      0,
      'remote-key',
      'remote_stream',
      'remote_stream',
      'Live Feed',
      'remote_stream',
    );

    db.prepare(
      `INSERT INTO remote_program_source (
        uuid, program_id, stream_url, provider, duration_behavior, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'rps-1',
      'p-remote',
      'https://example.com/live.m3u8',
      'raw',
      'live',
      1,
      1,
    );

    expect(
      db.prepare('SELECT uuid, program_id FROM remote_program_source').all(),
    ).toEqual([{ uuid: 'rps-1', program_id: 'p-remote' }]);
  });
});
