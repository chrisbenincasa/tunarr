---
name: new-migration
description: Generate a new Drizzle ORM migration after schema changes
allowed-tools: Bash(cd server && pnpm drizzle-kit:*), Bash(git diff:*), Bash(git status:*), Bash(date +%s), Read, Edit
---

## Context

Gather this first:

- Current schema changes: `git diff --name-only HEAD | grep -E "^server/src/db/schema/"`
- Existing migrations: `ls server/src/migration/db/sql/`

## Your task

A schema change has been made and needs a migration generated. Drizzle generates the SQL file, but Kysely's `DirectMigrationProvider` is what actually runs migrations at startup — both steps are mandatory.

1. Confirm there are uncommitted schema changes under `server/src/db/schema/`. If there are none, tell the user and stop.
2. Run `cd server && pnpm drizzle-kit generate` to generate the migration SQL file. If it fails with `MODULE_NOT_FOUND` for `@tunarr/types` (common in a fresh worktree), run `pnpm turbo build --filter=@tunarr/types --filter=@tunarr/shared` from the repo root and retry.
3. Show the contents of the newly created migration file.
4. Register the migration in `server/src/migration/DirectMigrationProvider.ts`:
   a. Generate a Unix timestamp key: `date +%s`
   b. Add an entry at the END of the `getMigrations()` object (Kysely runs migrations in alphanumeric ascending order):
      ```typescript
      migration<TIMESTAMP>: makeMigrationFromSqlFile(
        './sql/<GENERATED_FILENAME>.sql',
      ),
      ```
      The `makeMigrationFromSqlFile` import (from `./db/util.ts`) already exists at the top of the file.
5. Remind the user to review the migration before committing — Drizzle sometimes generates destructive statements (DROP COLUMN, DROP TABLE) that need manual adjustment.

If the user gave a short description (for example "add-channel-tags"), use it as the migration name hint.
