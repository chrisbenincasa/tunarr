# Kysely Removal Migration Plan

Goal: remove `kysely`, `kysely-ctl`, `patches/kysely.patch`, `KyselifyBetter`, and the dual DI/type layer so Tunarr runs solely on **Drizzle ORM + `better-sqlite3`**.

> [!IMPORTANT] > **Key cross-cutting gotcha:** Kysely returns SQLite booleans as `0 | 1` and timestamps as raw `number` (via `KyselifyBetter`), whereas Drizzle returns `boolean` (`integer({ mode: 'boolean' })`) and `Date` / custom-mapped types. Because of this, Tunarr currently maintains parallel row types (`Channel` vs `ChannelOrm`, `ProgramDao` vs `ProgramOrm`, `TranscodeConfig` vs `TranscodeConfigOrm`, etc. in `server/src/db/schema/derivedTypes.ts`). Porting each slice means converging callers onto the `*Orm` types (or `InferSelectModel` / `InferInsertModel`) and removing `booleanToNumber` / `numberToBoolean` shims at those boundaries.

## Overview of Phases

```mermaid
flowchart LR
    P0["Phase 0<br/>Quick Wins"] --> P1["Phase 1<br/>Fixers, Tasks &<br/>Health Checks"]
    P1 --> P2["Phase 2<br/>API & Services"]
    P2 --> P3["Phase 3<br/>Repositories &<br/>Query Builders"]
    P3 --> P4["Phase 4<br/>Migrator, CopyMigrator<br/>& CLI Commands"]
    P4 --> P5["Phase 5<br/>25 Legacy<br/>Migrations"]
    P5 --> P6["Phase 6<br/>Remove Kysely,<br/>Bridge & Patch"]
```

Phases 1–3 and Phases 4–5 are largely independent and can be interleaved, as long as Phase 6 runs last.

---

## Phase 0: Immediate Cleanup (1 tiny PR)

- Remove unused `kysely-ctl` from `server/package.json` and update `pnpm-lock.yaml`.
- Zero runtime or test impact.

---

## Phase 1: Tasks, Fixers & Health Checks (1–2 PRs)

These are leaf classes with no downstream consumers of Kysely row types, making them the lowest-risk starting point.

| File                                                                         | Kysely calls | Notes                                                                                                             |
| ---------------------------------------------------------------------------- | -----------: | ----------------------------------------------------------------------------------------------------------------- |
| `server/src/tasks/fixers/BackfillMediaSourceIdFixer.ts`                      |           10 | Straightforward `select` / `update` / `delete`                                                                    |
| `server/src/tasks/fixers/FixMislabeledGroupingExternalIdSourceType.ts`       |           10 | Has unit test `FixMislabeledGroupingExternalIdSourceType.test.ts` — port test setup to Drizzle                    |
| `server/src/tasks/fixers/EnsureTranscodeConfigIds.ts`                        |            5 | Straightforward `select` / `update`                                                                               |
| `server/src/tasks/fixers/BackfillProgramExternalIds.ts`                      |            2 | Uses `withProgramExternalIds` — replace with Drizzle `db.query.program.findMany({ with: { externalIds: true } })` |
| `server/src/tasks/ReconcileProgramDurationsTask.ts`                          |            1 | Has unit test `ReconcileProgramDurationsTask.test.ts`                                                             |
| `server/src/services/health_checks/MissingProgramAssociationsHealthCheck.ts` |            1 | Single `select`                                                                                                   |
| `server/src/services/health_checks/MissingSeasonNumbersHealthCheck.ts`       |            2 | Two `select`s                                                                                                     |

**Verification:** Unit tests for each fixer/task + `pnpm typecheck`.

---

## Phase 2: API Routes, Services & Converters (1–2 PRs)

| File                                           | Kysely calls | Notes                                                                    |
| ---------------------------------------------- | -----------: | ------------------------------------------------------------------------ |
| `server/src/api/programmingApi.ts`             |            7 | Already injects `KEYS.DrizzleDB`; swap remaining `this.db` calls         |
| `server/src/services/cacheImageService.ts`     |            4 | `CachedImage` CRUD (`select`, `insert ... onConflictDoUpdate`, `delete`) |
| `server/src/services/TvGuideService.ts`        |            1 | Single query; swap `KEYS.Database` -> `KEYS.DrizzleDB`                   |
| `server/src/db/converters/ProgramConverter.ts` |            1 | Single query; verify boolean/timestamp field conversions                 |

**Verification:** Existing API/service tests + `pnpm typecheck`.

---

## Phase 3: Repositories & Query Builders (3–4 PRs, grouped by domain)

Most of these files _already_ inject both `KEYS.Database` and `KEYS.DrizzleDB`, so each PR finishes a migration that is already halfway done.

### 3a. Media Sources, Custom Shows & Filler Lists

- `server/src/db/mediaSourceDB.ts` (7 calls) + `server/src/db/MediaSourceDB.test.ts`
- `server/src/db/CustomShowDB.ts` (5 calls) + `server/src/db/CustomShowDB.test.ts`
- `server/src/db/FillerListDB.ts` (8 calls)

### 3b. Channel Repositories & `ChannelQueryBuilder`

- `server/src/db/channel/BasicChannelRepository.ts` (2 calls)
- `server/src/db/channel/ChannelConfigRepository.ts` (1 call)
- `server/src/db/channel/ChannelProgramRepository.ts` (1 call)
- `server/src/db/channel/LineupRepository.ts` (6 calls) + `server/src/migration/lineups/MovieSlotToCustomShowMigration.test.ts`
- `server/src/db/interfaces/IChannelDB.ts` — remove any Kysely type imports
- Delete `server/src/db/ChannelQueryBuilder.ts` once callers use Drizzle `db.query.channel.findFirst` / `findMany` with `{ with: { channelFillerShow: true, transcodeConfig: true } }`.

### 3c. Program Repositories & `programQueryHelpers`

- `server/src/db/program/BasicProgramRepository.ts` (3 calls)
- `server/src/db/program/ProgramExternalIdRepository.ts` (5 calls)
- `server/src/db/program/ProgramGroupingRepository.ts` (1 call)
- `server/src/db/program/ProgramGroupingUpsertRepository.ts` (2 calls)
- `server/src/db/program/ProgramSearchRepository.ts` (2 calls) + `server/src/db/program/ProgramSearchRepository.test.ts`
- Clean up `server/src/db/programQueryHelpers.ts`: remove `withProgramExternalIds` (Kysely `jsonArrayFrom`), keep `ProgramUpsertSetClause` (already Drizzle).

> [!TIP]
> After Phase 3, **zero runtime application code** executes Kysely queries. You can immediately stop injecting `KEYS.Database` / `KEYS.DatabaseFactory` in `server/src/db/DBModule.ts` and `server/src/ServerContext.ts`, restricting Kysely solely to the migration subsystem.

---

## Phase 4: Migrator Infrastructure, CopyMigrator & CLI (1 PR)

Decouple the migration _machinery_ from Kysely before touching the 25 legacy migration files.

1. **`DBAccess.ts` migration bootstrapping** (`server/src/db/DBAccess.ts`):
   - Replace `this.db.introspection.getTables({ withInternalKyselyTables: true })` with a small helper querying `sqlite_master` (`SELECT name FROM sqlite_master WHERE type = 'table'`).
   - Replace `await migrator.migrateUp()` table-creation trick with explicit `CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY NOT NULL, timestamp TEXT NOT NULL)` (matching Kysely's exact schema so existing databases stay 100% compatible).
   - Port the `mikro_orm_migrations` fast-forward read/insert to Drizzle or raw `better-sqlite3`.
2. **`DatabaseCopyMigrator.ts`** (`server/src/migration/db/DatabaseCopyMigrator.ts`):
   - Replace `db.introspection.getTables()` with `sqlite_master` + `PRAGMA table_info(<table>)`.
   - Run `PRAGMA`, `ATTACH DATABASE`, `BEGIN TRANSACTION`, `INSERT INTO ... SELECT ...`, `COMMIT` directly on `conn.sqlite` (`better-sqlite3`) instead of Kysely `sql` templates.
3. **Database CLI commands** (`DatabaseListMigrationsCommand.ts`, `DatabaseMigrateUpCommand .ts`, `DatabaseMigrateDownCommand.ts`, `databaseCommandUtil.ts`):
   - Point `list` and `up` at `DrizzleMigrator` instead of `conn.getMigrator()`.
   - Decide on `DatabaseMigrateDownCommand`: Drizzle SQL migrations don't have `down` scripts, so either remove `migrate down` or document it as unsupported.
4. **Define own lightweight `MigrationInfo` / `MigrationResult` / `MigrationResultSet` types** in `server/src/migration/DrizzleMigrator.ts` instead of importing them from `kysely`.

---

## Phase 5: The 25 Legacy Kysely Migrations (1 PR)

There are **25** `kyselyOnly: true` migrations in `server/src/migration/DirectMigrationProvider.ts`:

- **16 pure-DDL migrations:** `LegacyMigration0`–`5`, `7`–`10`, `13`, `15`, `16`, `Migration1741297998`, `Migration1741658292` (plus `_ALWAYS_FIRST` and `_Legacy_Migration08_dupe` no-ops).
- **9 DDL + data-backfill migrations:** `LegacyMigration6`, `11`, `12`, `14`, `Migration1730806741`, `Migration1731982492`, `Migration1732969335_AddTranscodeConfig`, `Migration1735044379_AddHlsDirect`, `Migration1738604866_AddEmby` (the only caller of `server/src/db/migrationUtil.ts`).

### Two options for Phase 5

| Option                                                        | Approach                                                                                                                                                                                                                                                                           | Pros                                                                                                                                                                  | Cons                                                                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Convert all 25 to SQL / `better-sqlite3`** (Recommended) | Compile each of the 16 pure-DDL migrations once using Kysely's SQLite query compiler (or capture the exact SQL they emit on a fresh DB) and store them via `makeMigrationFromSqlString`. Rewrite the 9 data-backfill migrations using `BaseDrizzleDBAccess` / `sqlite` statements. | Preserves 100% upgrade compatibility from every historical Tunarr version; deterministic & easy to test by diffing `sqlite_master` schema before/after on a fresh DB. | Mechanical work for the 9 data-backfill files (~1,500 LOC total).                                                                        |
| **B. Fresh-install baseline + drop pre-v0.9 upgrades**        | Dump the schema right after `Migration1741658292` as a single baseline SQL for fresh installs, and require ancient pre-March-2025 DBs to pass through an older Tunarr release first.                                                                                               | Much less code to maintain; fresh installs and tests boot faster.                                                                                                     | Breaking change for users upgrading directly from very old versions; needs a clear error message if an unmigrated legacy DB is detected. |

**Verification for Option A (or B):**

- Write a snapshot test that runs the full migration chain on an in-memory SQLite DB and compares `SELECT type, name, sql FROM sqlite_master ORDER BY type, name` against the current main branch — **byte-for-byte identical schema** guarantees zero drift.
- Also test upgrading from a fixture DB created at `LegacyMigration0` and at `Migration1732969335`.

Once done, delete `server/src/db/migrationUtil.ts` and remove the `kyselyOnly` branch from `server/src/migration/DrizzleMigrator.ts` and `server/src/migration/DirectMigrationProvider.ts`.

---

## Phase 6: Final Removal & Type Consolidation (1–2 PRs)

1. **Remove Kysely from `DBAccess.ts`:**
   - Remove `readonly kysely`, `getKyselyDatabase`, `getOrCreateKyselyDatabase`, `getMigrator`, `kysely.destroy()`.
   - Delete `server/src/db/floorWholeMsPlugin.ts` and `server/src/db/floorWholeMsPlugin.test.ts`.
   - Trim Kysely test cases from `server/src/db/slowQueryLog.test.ts`.
2. **Delete the Kysely type bridge:**
   - Delete `server/src/db/schema/KyselifyBetter.ts`, `server/src/db/schema/db.ts`, and `server/src/db/schema/MikroOrmMigrations.d.ts`.
   - Remove `Selectable` / `Insertable` / `Updateable` / `*Table = KyselifyBetter<...>` exports across the ~20 schema files in `server/src/db/schema/`, unifying `Channel` / `ChannelOrm` (etc.) in `server/src/db/schema/derivedTypes.ts`. _(Optionally split the `*Orm` rename into its own mechanical PR so the removal PR stays small.)_
3. **Remove packages, patch & docs:**
   - Remove `kysely` from `server/package.json` and `patchedDependencies` in `pnpm-workspace.yaml`.
   - Delete `patches/kysely.patch`.
   - Update `CLAUDE.md`, `docs/dev/contributing.md`, and refresh `.claude/.codebase-info/database.md`.
4. **Full verification:** `pnpm preflight` (formatting, lint, commitlint, typecheck, web build, tests) and a fresh-DB server startup smoke test.

---

## Open Decisions Before Starting

1. **Phase 5 strategy:** Option A (convert all 25 legacy migrations to SQL/Drizzle for seamless upgrades from any historical version) vs Option B (squash into a baseline for fresh installs and drop direct upgrades from pre-March-2025 DBs)?
2. **`DatabaseMigrateDownCommand`:** Drop the `migrate down` CLI command since Drizzle migrations are forward-only?
3. **Type naming in Phase 6:** Collapse `ChannelOrm` → `Channel` (and `ProgramOrm` → `ProgramDao` / `Program`) in a follow-up mechanical PR, or keep the `*Orm` names as-is to minimize diff churn?
