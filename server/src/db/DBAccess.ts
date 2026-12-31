import type { TunarrMigrationInfo } from '@/migration/DrizzleMigrator.js';
import { DrizzleMigrator } from '@/migration/DrizzleMigrator.js';
import { attempt, isNonEmptyString } from '@/util/index.js';
import { getNumericEnvVar, TUNARR_ENV_VARS } from '@/util/env.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { Mutex } from 'async-mutex';
import Sqlite from 'better-sqlite3';
import dayjs from 'dayjs';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
  CamelCasePlugin,
  Kysely,
  Migrator,
  ParseJSONResultsPlugin,
  SqliteDialect,
} from 'kysely';
import { findIndex, isError, last, map, replace, slice } from 'lodash-es';
import { SqliteDatabaseBackup } from './backup/SqliteDatabaseBackup.ts';
import { resolveBundledSqliteBinding } from './sqliteBinding.ts';
import { FloorWholeMsPlugin } from './floorWholeMsPlugin.ts';
import {
  resolveSlowQueryThresholdMs,
  truncateSql,
  withSlowQueryLog,
} from './slowQueryLog.ts';
import { DatabaseSchemaTooNewError } from '../migration/DatabaseSchemaTooNewError.ts';
import { DatabaseCopyMigrator } from '../migration/db/DatabaseCopyMigrator.ts';
import {
  DirectMigrationProvider,
  LegacyMigrationNameToNewMigrationName,
} from '../migration/DirectMigrationProvider.ts';
import type { Maybe } from '../types/util.ts';
import { getDefaultDatabaseName } from '../util/defaults.ts';
import type { DB } from './schema/db.ts';
import type { DrizzleDBAccess } from './schema/index.ts';
import { schema } from './schema/index.ts';

const lock = new Mutex();

export const MigrationTableName = 'migrations';
export const MigrationLockTableName = 'migration_lock';

class Connection {
  private logger!: Logger;

  readonly kysely!: Kysely<DB>;
  readonly drizzle!: DrizzleDBAccess;
  readonly sqlite!: Sqlite.Database;

  constructor(readonly name: string) {
    this.logger = LoggerFactory.child({
      className: Connection.name,
      dbName: name,
    });
    const nativeBinding = resolveBundledSqliteBinding();
    this.sqlite = this.withSlowQueryLog(
      new Sqlite(name, {
        timeout: 5000,
        ...(nativeBinding ? { nativeBinding } : {}),
      }),
    );

    // Write to a separate WAL file, reads continue from main database
    // Multiple readers can work simultaneously with one writer.
    this.sqlite.pragma('journal_mode = WAL');
    // Syncs to disk at critical moments, but not after every write.
    // ~2-3x faster writes than FULL synchronization.
    this.sqlite.pragma('synchronous = NORMAL');
    // Use RAM for temporary operations (temp tables, sorting)
    this.sqlite.pragma('temp_store = MEMORY');
    // Keeps 10k DB pages in RAM; adds about 40MB of memory overhead.
    this.sqlite.pragma('cache_size = 10000');
    this.sqlite.pragma('mmap_size = 268435456');
    this.sqlite.pragma('foreign_keys = ON');

    this.kysely = new Kysely<DB>({
      dialect: new SqliteDialect({
        database: this.sqlite,
      }),
      log: (event) => {
        switch (event.level) {
          case 'query':
            if (process.env['DATABASE_DEBUG_LOGGING']) {
              this.logger.debug(
                'Query: %s (%d ms)',
                event.query.sql,
                event.queryDurationMillis,
              );
            }
            return;
          case 'error':
            this.logger.error(
              event.error,
              'Query error: %s\n%O',
              event.query.sql,
              event.query.parameters,
            );
            return;
        }
      },
      plugins: [
        new ParseJSONResultsPlugin(),
        new CamelCasePlugin(),
        new FloorWholeMsPlugin(),
      ],
    });

    this.drizzle = drizzle({
      client: this.sqlite,
      casing: 'snake_case',
      schema,
      logger: process.env['DATABASE_DEBUG_LOGGING']
        ? {
            logQuery: (query, params) => {
              this.logger.debug(
                'Query: %s. Params: %s',
                query,
                JSON.stringify(params),
              );
            },
          }
        : false,
    });
  }

  private get db() {
    return this.kysely;
  }

  /**
   * Logs every query that reaches the threshold, so user logs name the query
   * behind a stall. Parameters are left out because they can hold tokens.
   * `TUNARR_SLOW_QUERY_THRESHOLD_MS` overrides the threshold, and 0 turns the
   * log off.
   */
  private withSlowQueryLog(sqlite: Sqlite.Database): Sqlite.Database {
    const thresholdMs = resolveSlowQueryThresholdMs(
      getNumericEnvVar(TUNARR_ENV_VARS.SLOW_QUERY_THRESHOLD_MS),
    );
    if (thresholdMs === undefined) {
      return sqlite;
    }

    return withSlowQueryLog(sqlite, {
      thresholdMs,
      onSlowQuery: ({ sql, durationMs, callStack }) => {
        this.logger.warn(
          {
            durationMs,
            sql: truncateSql(sql),
            callStack,
          },
          'Slow database query took %d ms and blocked the event loop while it ran',
          durationMs,
        );
      },
    });
  }

  async pendingDatabaseMigrations(): Promise<TunarrMigrationInfo[]> {
    return lock.runExclusive(async () => {
      const tables = await this.db.introspection.getTables({
        withInternalKyselyTables: true,
      });

      const migrator = this.getDrizzleMigrator();
      if (!tables.some((table) => table.name === MigrationTableName)) {
        // Trigger internal Kysely code to create the migration table.
        await this.getMigrator().migrateUp();
        return migrator.getMigrations();
      }

      const executedMigrations =
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (this.db as Kysely<any>)
          .selectFrom(MigrationTableName)
          .select('name')
          .orderBy(['timestamp', 'name'])
          .execute();
      const executedMigrationNames = executedMigrations.map(
        (migration) => migration.name as string,
      );
      const knownMigrations = migrator.getMigrations();
      return knownMigrations.filter(
        (migration) => !executedMigrationNames.includes(migration.name),
      );
    });
  }

  async databaseNeedsMigration() {
    return (await this.pendingDatabaseMigrations()).length > 0;
  }

  /**
   * Migration names recorded in this database that this build does not know
   * about. Non-empty means the database was written by a newer Tunarr.
   */
  async unknownAppliedMigrations(): Promise<string[]> {
    const tables = await this.db.introspection.getTables({
      withInternalKyselyTables: true,
    });

    // Fresh install: nothing has been applied, so nothing can be unknown.
    if (!tables.some((table) => table.name === MigrationTableName)) {
      return [];
    }

    return this.getDrizzleMigrator().getUnknownAppliedMigrations();
  }

  getMigrator() {
    return new Migrator({
      db: this.db,
      provider: new DirectMigrationProvider(),
      migrationTableName: MigrationTableName,
      migrationLockTableName: MigrationLockTableName,
    });
  }

  getDrizzleMigrator() {
    return new DrizzleMigrator(this.drizzle, this.db);
  }

  async syncMigrationTablesIfNecessary() {
    const tables = await this.db.introspection.getTables({
      withInternalKyselyTables: true,
    });

    const newMigrationTableExists = tables.some(
      (table) => table.name === MigrationTableName,
    );
    const legacyMigrationTableExists = tables.some(
      (table) => table.name === 'mikro_orm_migrations',
    );

    const migrator = this.getMigrator();

    // If this is a fresh install, no tables exist. Check if the mikro-orm migrations table
    // is there and if not
    if (!newMigrationTableExists && legacyMigrationTableExists) {
      // This will run our placeholder "first" migration which will
      // force kysely to create the migration tables.
      // Now port over the legacy migrations
      await migrator.migrateUp();

      const result = await attempt(async () => {
        const previouslyRunLegacyMigrations = await this.db
          .selectFrom('mikroOrmMigrations')
          .selectAll()
          .orderBy('id asc')
          .execute();

        const lastRunMigration = last(previouslyRunLegacyMigrations);
        if (lastRunMigration) {
          const indexOfNextMigration =
            findIndex(
              LegacyMigrationNameToNewMigrationName,
              ([legacyName]) => legacyName === lastRunMigration.name,
            ) + 1;

          if (
            indexOfNextMigration ===
            LegacyMigrationNameToNewMigrationName.length
          ) {
            this.logger.debug('Migrations are all up to date.');
          }

          const alreadyRunMigrations = slice(
            LegacyMigrationNameToNewMigrationName,
            0,
            indexOfNextMigration,
          );

          const now = dayjs();
          const newMigrationRows = map(
            alreadyRunMigrations,
            ([, newMigrationName]) => {
              return {
                name: newMigrationName,
                timestamp: now.add(1).toISOString(),
              };
            },
          );

          this.logger.debug(
            'Detected %d already run legacy migration (last %s)',
            alreadyRunMigrations.length,
            last(alreadyRunMigrations)?.[1],
          );

          this.logger.debug('Fast-forwarding migrations: %O', newMigrationRows);

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (this.db as Kysely<any>)
            .insertInto(MigrationTableName)
            .values(newMigrationRows)
            .execute();
        }
      });

      // Try to reset state so we can try again on the next run
      if (isError(result)) {
        await migrator.migrateDown();
        await this.db.schema.dropTable(MigrationTableName).ifExists().execute();
        await this.db.schema
          .dropTable(MigrationLockTableName)
          .ifExists()
          .execute();
      }
    } else if (!newMigrationTableExists) {
      // This will run our placeholder "first" migration which will
      // force kysely to create the migration tables.
      // Now port over the legacy migrations
      this.logger.debug('No migration tables exist, running initial migration');
      await migrator.migrateUp();
    } else {
      this.logger.debug('New migration table already exists');
    }
  }

  async runDBMigrations(migrateTo?: string) {
    const migrator = this.getDrizzleMigrator();
    this.logger.trace(
      'Migrating DB %s %s',
      this.name,
      isNonEmptyString(migrateTo) ? `to ${migrateTo}` : 'to latest',
    );
    const { error, results } = await (isNonEmptyString(migrateTo)
      ? migrator.migrateTo(migrateTo)
      : migrator.migrateToLatest());

    results?.forEach((it) => {
      if (it.status === 'Success') {
        this.logger.debug(
          `migration "${it.migrationName}" was executed successfully`,
        );
      } else if (it.status === 'Error') {
        this.logger.error(`failed to execute migration "${it.migrationName}"`);
      }
    });

    if (error) {
      this.logger.error(error, 'failed to run `migrateToLatest`');
    }
  }
}

export class DBAccess {
  static instance: DBAccess = new DBAccess();
  private static connections: Map<string, Connection> = new Map();

  private logger = LoggerFactory.child({ className: DBAccess.name });

  static init(connName: string = getDefaultDatabaseName()): Connection {
    // A second init for the same database must reuse the live connection:
    // `didInit` guarded this and was never set, so the guard never engaged and
    // the map entry was replaced, abandoning the previous sqlite handle
    // without closing it.
    return DBAccess.instance.getOrCreateConnection(connName);
  }

  get db(): Maybe<Kysely<DB>> {
    return this.getKyselyDatabase();
  }

  get drizzle(): Maybe<DrizzleDBAccess> {
    return this.getConnection()?.drizzle;
  }

  getConnection(name: string = getDefaultDatabaseName()): Maybe<Connection> {
    return DBAccess.connections.get(name);
  }

  getKyselyDatabase(
    name: string = getDefaultDatabaseName(),
  ): Maybe<Kysely<DB>> {
    return this.getConnection(name)?.kysely;
  }

  getOrCreateKyselyDatabase(name?: string): Kysely<DB> {
    return this.getOrCreateConnection(name).kysely;
  }

  getOrCreateConnection(name: string = getDefaultDatabaseName()): Connection {
    const existing = DBAccess.connections.get(name);
    if (existing) {
      return existing;
    }
    const conn = new Connection(name);
    DBAccess.connections.set(name, conn);
    return conn;
  }

  setConnection(name: string) {
    DBAccess.connections.set(name, new Connection(name));
  }

  async closeConnection(name: string) {
    const conn = DBAccess.connections.get(name);
    conn?.sqlite.close();
    await conn?.kysely.destroy();
    DBAccess.connections.delete(name);
  }

  async migrateExistingDatabase(dbPathToMigrate: string) {
    const conn = this.getOrCreateConnection(dbPathToMigrate);

    // Checked before the pending-migration check: a database from a newer
    // Tunarr has nothing pending, so it would otherwise sail straight through.
    const unknownMigrations = await conn.unknownAppliedMigrations();
    if (unknownMigrations.length > 0) {
      throw new DatabaseSchemaTooNewError(dbPathToMigrate, unknownMigrations);
    }

    if (!(await conn.databaseNeedsMigration())) {
      return;
    }
    const pendingMigrations = await conn.pendingDatabaseMigrations();
    this.logger.info(
      'Running %d pending database migrations.',
      pendingMigrations.length,
    );

    // Special-case for in-memory database (tests)
    if (conn.name === ':memory:') {
      await conn.runDBMigrations();
      return;
    }

    await this.snapshotBeforeMigration(dbPathToMigrate);

    const copyMigrator = new DatabaseCopyMigrator(this);
    for (const migration of pendingMigrations) {
      this.logger.info('Running database migration "%s"', migration.name);
      if (migration.migration.fullCopy) {
        await copyMigrator.migrate(dbPathToMigrate, migration.name);
      } else {
        // Refresh the connection every time.
        await this.getOrCreateConnection(dbPathToMigrate).runDBMigrations(
          migration.name,
        );
      }
    }
  }

  /**
   * Copy the database before any migration touches it, so a user who upgrades,
   * hits a problem and rolls back has something to return to. Named apart from
   * the copy migrator's own per-migration .bak files so that its rotation
   * cannot evict this one first.
   */
  private async snapshotBeforeMigration(dbPath: string) {
    const snapshotPath = `${replace(dbPath, /\.db$/, '')}-pre-migration-${+dayjs()}.bak`;

    const result = await attempt(() =>
      new SqliteDatabaseBackup().backup(dbPath, snapshotPath),
    );

    if (isError(result)) {
      this.logger.error(
        result,
        'Could not snapshot the database before migrating. Migration will not proceed.',
      );
      throw result;
    }

    this.logger.info(
      'Snapshotted database to %s before migrating',
      snapshotPath,
    );

    return snapshotPath;
  }

  getMigrator(dbPath?: string) {
    return new Migrator({
      db: this.getKyselyDatabase(dbPath)!,
      provider: new DirectMigrationProvider(),
      migrationTableName: MigrationTableName,
      migrationLockTableName: MigrationLockTableName,
    });
  }
}
