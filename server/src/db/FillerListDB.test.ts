import tmp from 'tmp-promise';
import { v4 } from 'uuid';
import { GenericBadRequestError } from '../types/errors.ts';
import { describe, expect, test } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { setGlobalOptions } from '../globals.ts';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { DBAccess } from './DBAccess.ts';
import { FillerDB } from './FillerListDB.ts';

describe('FillerDB.deleteFiller', () => {
  test('deletes a filler list still referenced by program_play_history (#2054)', async () => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    try {
      await copyPreMigratedDb(dir.path);
      setGlobalOptions({ database: dir.path, log_level: 'error', verbose: 0 });
      await bootstrapTunarr();

      const dbPath = `${dir.path}/db.db`;
      const conn = DBAccess.instance.getConnection(dbPath);
      if (!conn) {
        throw new Error('Expected a DB connection for the test');
      }

      const fillerUuid = v4();
      const programUuid = v4();
      const channelUuid = v4();
      const historyUuid = v4();

      conn.sqlite
        .prepare(
          'INSERT INTO collection (uuid, created_at, updated_at, name, kind) VALUES (?, ?, ?, ?, ?)',
        )
        .run(fillerUuid, 0, 0, 'Test Filler', 'manual');

      conn.sqlite
        .prepare(
          `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          programUuid,
          1000,
          'test-key',
          'test-source',
          'plex',
          'Test Program',
          'movie',
        );

      conn.sqlite
        .prepare(
          `INSERT INTO channel (uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          channelUuid,
          1000,
          1000,
          '{}',
          'Test Channel',
          999999,
          '{}',
          0,
          'test-transcode-config',
        );

      conn.sqlite
        .prepare(
          `INSERT INTO program_play_history (uuid, program_uuid, channel_uuid, played_at, played_duration, created_at, filler_list_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(historyUuid, programUuid, channelUuid, 0, 1000, 0, fillerUuid);

      const db = DBAccess.instance.db;
      const drizzle = DBAccess.instance.drizzle;
      if (!db || !drizzle) {
        throw new Error('Expected DB handles for the test');
      }
      const fillerDb = new FillerDB(db, drizzle);

      await fillerDb.deleteFiller(fillerUuid);

      const fillerCount = conn.sqlite
        .prepare('SELECT COUNT(*) AS count FROM collection WHERE uuid = ?')
        .get(fillerUuid) as { count: number };
      expect(fillerCount.count).toBe(0);

      // The playback history row survives, with its reference to the deleted
      // filler list nulled out by the FK's ON DELETE SET NULL.
      const history = conn.sqlite
        .prepare(
          'SELECT filler_list_id FROM program_play_history WHERE uuid = ?',
        )
        .get(historyUuid) as { filler_list_id: string | null } | undefined;
      expect(history).toBeDefined();
      expect(history?.filler_list_id).toBeNull();

      await DBAccess.instance.closeConnection(dbPath);
    } finally {
      await dir.cleanup();
    }
  });
});

describe('FillerDB content resolution', () => {
  test('content rows whose program is gone are not reported as programs', async () => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    try {
      await copyPreMigratedDb(dir.path);
      setGlobalOptions({ database: dir.path, log_level: 'error', verbose: 0 });
      await bootstrapTunarr();

      const conn = DBAccess.instance.getConnection();
      if (!conn) {
        throw new Error('Expected a DB connection for the test');
      }

      const fillerUuid = v4();
      const programUuid = v4();
      const danglingProgramUuid = v4();

      conn.sqlite
        .prepare(
          'INSERT INTO collection (uuid, created_at, updated_at, name, kind) VALUES (?, ?, ?, ?, ?)',
        )
        .run(fillerUuid, 0, 0, 'Test Filler', 'manual');

      conn.sqlite
        .prepare(
          `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          programUuid,
          1000,
          'test-key',
          'test-source',
          'plex',
          'Test Program',
          'movie',
        );

      conn.sqlite
        .prepare(
          'INSERT INTO collection_content (collection_uuid, program_uuid, "index") VALUES (?, ?, ?)',
        )
        .run(fillerUuid, programUuid, 0);

      // A content row left behind by a program that no longer exists. Writes
      // like this are only possible with foreign keys off, which several
      // historical migrations did.
      conn.sqlite.pragma('foreign_keys = OFF');
      conn.sqlite
        .prepare(
          'INSERT INTO collection_content (collection_uuid, program_uuid, "index") VALUES (?, ?, ?)',
        )
        .run(fillerUuid, danglingProgramUuid, 1);
      conn.sqlite.pragma('foreign_keys = ON');

      const db = DBAccess.instance.db;
      const drizzle = DBAccess.instance.drizzle;
      if (!db || !drizzle) {
        throw new Error('Expected DB handles for the test');
      }
      const fillerDb = new FillerDB(db, drizzle);

      const programs = await fillerDb.getFillerPrograms(fillerUuid);
      expect(programs).toHaveLength(1);
      expect(programs[0]?.uuid).toBe(programUuid);

      const filler = await fillerDb.getFiller(fillerUuid);
      expect(filler?.fillerContent).toHaveLength(1);

      // contentCount only counts content that actually resolves.
      const allFillers = await fillerDb.getAllFillers();
      const thisFiller = allFillers.find((f) => f.uuid === fillerUuid);
      expect(thisFiller?.content).toHaveLength(1);

      await DBAccess.instance.closeConnection(`${dir.path}/db.db`);
    } finally {
      await dir.cleanup();
    }
  });
});

describe('FillerDB and smart collections', () => {
  test('filler list methods ignore smart collections', async () => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    try {
      await copyPreMigratedDb(dir.path);
      setGlobalOptions({ database: dir.path, log_level: 'error', verbose: 0 });
      await bootstrapTunarr();

      const conn = DBAccess.instance.getConnection();
      const db = DBAccess.instance.db;
      const drizzle = DBAccess.instance.drizzle;
      if (!conn || !db || !drizzle) {
        throw new Error('Expected DB handles for the test');
      }

      const smartUuid = v4();
      const programUuid = v4();
      const channelUuid = v4();

      conn.sqlite
        .prepare(
          'INSERT INTO collection (uuid, created_at, updated_at, name, kind) VALUES (?, ?, ?, ?, ?)',
        )
        .run(smartUuid, 0, 0, 'Smart', 'smart');
      conn.sqlite
        .prepare(
          `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(programUuid, 1000, 'k', 's', 'plex', 'Snapshot Program', 'movie');
      conn.sqlite
        .prepare(
          'INSERT INTO collection_content (collection_uuid, program_uuid, "index") VALUES (?, ?, ?)',
        )
        .run(smartUuid, programUuid, 0);
      conn.sqlite
        .prepare(
          `INSERT INTO channel (uuid, duration, guide_minimum_duration, icon, name, number, offline, start_time, transcode_config_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT uuid FROM transcode_config LIMIT 1))`,
        )
        .run(channelUuid, 1000, 1000, '{}', 'Smart Channel', 4242, '{}', 0);

      const fillerDb = new FillerDB(db, drizzle);

      expect(await fillerDb.getFiller(smartUuid)).toBeUndefined();
      expect(await fillerDb.getFillerListsByIds([smartUuid])).toEqual([]);
      expect(await fillerDb.getFillerPrograms(smartUuid)).toEqual([]);
      expect(
        await fillerDb.saveFiller(smartUuid, { name: 'Renamed' }),
      ).toBeNull();
      expect(() =>
        fillerDb.bulkAssignFillers({
          channelIds: [channelUuid],
          fillers: [{ fillerShowId: smartUuid, weight: 1, cooldownSeconds: 0 }],
          mode: 'add',
        }),
      ).toThrow(GenericBadRequestError);

      fillerDb.deleteFiller(smartUuid);

      expect(
        conn.sqlite
          .prepare('SELECT name FROM collection WHERE uuid = ?')
          .get(smartUuid),
      ).toEqual({ name: 'Smart' });
      expect(
        conn.sqlite
          .prepare(
            'SELECT count(*) AS n FROM collection_content WHERE collection_uuid = ?',
          )
          .get(smartUuid),
      ).toEqual({ n: 1 });

      await DBAccess.instance.closeConnection(`${dir.path}/db.db`);
    } finally {
      await dir.cleanup();
    }
  });
});
