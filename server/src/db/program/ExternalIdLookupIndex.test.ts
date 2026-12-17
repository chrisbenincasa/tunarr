import { sql } from 'drizzle-orm';
import tmp from 'tmp-promise';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../../bootstrap.ts';
import { setGlobalOptions } from '../../globals.ts';
import { copyPreMigratedDb } from '../../testing/testDbFactory.ts';
import { DBAccess } from '../DBAccess.ts';
import type { DrizzleDBAccess } from '../schema/index.ts';

type Fixture = {
  db: string;
  drizzle: DrizzleDBAccess;
};

type ExplainRow = {
  id: number;
  parent: number;
  notused: number;
  detail: string;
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
});

describe('External ID lookup indexes (#2649)', () => {
  test('program_external_id OR-of-ANDs lookup uses program_external_id_lookup_index instead of SCAN', ({
    drizzle,
  }) => {
    const plan = drizzle.all<ExplainRow>(sql`
      EXPLAIN QUERY PLAN
      SELECT program_uuid FROM program_external_id
      WHERE (external_key = 'k1' AND source_type = 'jellyfin' AND media_source_id = 'ms1')
         OR (external_key = 'k2' AND source_type = 'jellyfin' AND media_source_id = 'ms1')
    `);

    const details = plan.map((row) => row.detail);
    expect(
      details.some((d) =>
        d.includes('USING INDEX program_external_id_lookup_index'),
      ),
    ).toBe(true);
    expect(details.some((d) => d.startsWith('SCAN program_external_id'))).toBe(
      false,
    );
  });

  test('program_grouping_external_id OR-of-ANDs lookup uses program_grouping_external_id_lookup_index instead of SCAN', ({
    drizzle,
  }) => {
    const plan = drizzle.all<ExplainRow>(sql`
      EXPLAIN QUERY PLAN
      SELECT group_uuid FROM program_grouping_external_id
      WHERE (external_key = 'g1' AND source_type = 'jellyfin' AND media_source_id = 'ms1')
         OR (external_key = 'g2' AND source_type = 'jellyfin' AND media_source_id = 'ms1')
    `);

    const details = plan.map((row) => row.detail);
    expect(
      details.some((d) =>
        d.includes('USING INDEX program_grouping_external_id_lookup_index'),
      ),
    ).toBe(true);
    expect(
      details.some((d) => d.startsWith('SCAN program_grouping_external_id')),
    ).toBe(false);
  });
});
