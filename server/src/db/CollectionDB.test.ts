import tmp from 'tmp-promise';
import { v4 } from 'uuid';
import { describe, expect, test } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { setGlobalOptionsUnchecked } from '../globals.ts';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { CollectionDB } from './CollectionDB.ts';
import { DBAccess } from './DBAccess.ts';

describe('CollectionDB and unified collections schema', () => {
  test('replaces collection content with deduplication and tracks lastSyncedAt', async () => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    try {
      await copyPreMigratedDb(dir.path);
      setGlobalOptionsUnchecked({
        database: dir.path,
        log_level: 'error',
        verbose: 0,
      });
      await bootstrapTunarr();

      const dbPath = `${dir.path}/db.db`;
      const conn = DBAccess.instance.getConnection(dbPath);
      const drizzle = DBAccess.instance.drizzle;
      if (!conn || !drizzle) {
        throw new Error('Expected DB handles for the test');
      }

      const collUuid = v4();
      const prog1 = v4();
      const prog2 = v4();

      conn.sqlite
        .prepare(
          'INSERT INTO collection (uuid, name, kind, query) VALUES (?, ?, ?, ?)',
        )
        .run(collUuid, 'Trailers', 'smart', 'genre:trailer');

      for (const [id, title] of [
        [prog1, 'Trailer 1'],
        [prog2, 'Trailer 2'],
      ] as const) {
        conn.sqlite
          .prepare(
            `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(id, 90_000, `key-${id}`, 'src-1', 'plex', title, 'movie');
      }

      const collectionDB = new CollectionDB(drizzle);

      expect(await collectionDB.getSmartCollections(true)).toHaveLength(1);

      const syncedAt = new Date('2026-12-16T12:00:00Z');
      collectionDB.replaceCollectionContent(
        collUuid,
        [prog1, prog2, prog1],
        syncedAt,
      );

      const loaded = await collectionDB.getCollection(collUuid);
      expect(loaded?.content.map((p) => p.uuid)).toEqual([prog1, prog2]);
      expect(loaded?.lastSyncedAt?.getTime()).toBe(syncedAt.getTime());
      expect(await collectionDB.getSmartCollections(true)).toHaveLength(0);
      expect(await collectionDB.getSmartCollections(false)).toHaveLength(1);

      // Empty result clears the snapshot.
      collectionDB.replaceCollectionContent(collUuid, [], new Date());
      const cleared = await collectionDB.getCollection(collUuid);
      expect(cleared?.content).toHaveLength(0);

      await DBAccess.instance.closeConnection(dbPath);
    } finally {
      await dir.cleanup();
    }
  });

  test('channel_filler enforces single-source CHECK constraint and partial unique indexes', async () => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    try {
      await copyPreMigratedDb(dir.path);
      setGlobalOptionsUnchecked({
        database: dir.path,
        log_level: 'error',
        verbose: 0,
      });
      await bootstrapTunarr();

      const dbPath = `${dir.path}/db.db`;
      const conn = DBAccess.instance.getConnection();
      if (!conn) {
        throw new Error('Expected DB connection for the test');
      }

      const channelUuid = v4();
      const collUuid = v4();
      const customShowUuid = v4();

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
          999998,
          '{}',
          0,
          'test-transcode-config',
        );

      conn.sqlite
        .prepare('INSERT INTO collection (uuid, name, kind) VALUES (?, ?, ?)')
        .run(collUuid, 'Smart Trailers', 'smart');

      conn.sqlite
        .prepare('INSERT INTO custom_show (uuid, name) VALUES (?, ?)')
        .run(customShowUuid, 'Bumper Playlist');

      const insertStmt = conn.sqlite.prepare(
        `INSERT INTO channel_filler (uuid, channel_uuid, collection_uuid, custom_show_uuid, cooldown, weight)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );

      // Both null violates CHECK constraint
      expect(() =>
        insertStmt.run(v4(), channelUuid, null, null, 60, 50),
      ).toThrow();

      // Both non-null violates CHECK constraint
      expect(() =>
        insertStmt.run(v4(), channelUuid, collUuid, customShowUuid, 60, 50),
      ).toThrow();

      // Assigning both a collection and a playlist to the same channel succeeds
      insertStmt.run(v4(), channelUuid, collUuid, null, 60, 50);
      insertStmt.run(v4(), channelUuid, null, customShowUuid, 60, 50);

      // Duplicate collection on the same channel violates partial unique index
      expect(() =>
        insertStmt.run(v4(), channelUuid, collUuid, null, 30, 25),
      ).toThrow();

      // Duplicate playlist on the same channel violates partial unique index
      expect(() =>
        insertStmt.run(v4(), channelUuid, null, customShowUuid, 30, 25),
      ).toThrow();

      await DBAccess.instance.closeConnection(dbPath);
    } finally {
      await dir.cleanup();
    }
  });

  test('getCollectionsByIds, getAllCollections, and getCollectionPrograms return expected counts and ordered programs', async () => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    try {
      await copyPreMigratedDb(dir.path);
      setGlobalOptionsUnchecked({
        database: dir.path,
        log_level: 'error',
        verbose: 0,
      });
      await bootstrapTunarr();

      const dbPath = `${dir.path}/db.db`;
      const conn = DBAccess.instance.getConnection(dbPath);
      const drizzle = DBAccess.instance.drizzle;
      if (!conn || !drizzle) {
        throw new Error('Expected DB handles for the test');
      }

      const manualUuid = v4();
      const smartUuid = v4();
      const progA = v4();
      const progB = v4();

      conn.sqlite
        .prepare('INSERT INTO collection (uuid, name, kind) VALUES (?, ?, ?)')
        .run(manualUuid, 'Zebra Manual', 'manual');
      conn.sqlite
        .prepare(
          'INSERT INTO collection (uuid, name, kind, query) VALUES (?, ?, ?, ?)',
        )
        .run(smartUuid, 'Alpha Smart', 'smart', 'genre:action');

      for (const [id, title] of [
        [progA, 'Program A'],
        [progB, 'Program B'],
      ] as const) {
        conn.sqlite
          .prepare(
            `INSERT INTO program (uuid, duration, external_key, external_source_id, source_type, title, type)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(id, 60_000, `key-${id}`, 'src-1', 'plex', title, 'movie');
      }

      const collectionDB = new CollectionDB(drizzle);
      collectionDB.replaceCollectionContent(manualUuid, [progB, progA]);
      collectionDB.replaceCollectionContent(smartUuid, [progA]);

      expect(await collectionDB.getCollectionsByIds([])).toEqual([]);

      const byIds = await collectionDB.getCollectionsByIds([manualUuid, v4()]);
      expect(byIds).toHaveLength(1);
      expect(byIds[0]?.uuid).toBe(manualUuid);
      expect(byIds[0]?.contentCount).toBe(2);

      const all = await collectionDB.getAllCollections();
      expect(all.map((c) => [c.name, c.kind, c.contentCount])).toEqual([
        ['Alpha Smart', 'smart', 1],
        ['Zebra Manual', 'manual', 2],
      ]);

      const manualOnly = await collectionDB.getAllCollections('manual');
      expect(manualOnly.map((c) => c.uuid)).toEqual([manualUuid]);

      const smartOnly = await collectionDB.getAllCollections('smart');
      expect(smartOnly.map((c) => c.uuid)).toEqual([smartUuid]);

      const programs = await collectionDB.getCollectionPrograms(manualUuid);
      expect(programs.map((p) => p.uuid)).toEqual([progB, progA]);
      expect(await collectionDB.getCollectionPrograms(v4())).toEqual([]);

      await DBAccess.instance.closeConnection(dbPath);
    } finally {
      await dir.cleanup();
    }
  });
});
