# Unified Collections and Lifted Filler Assignments

> **Status (12/16/2026):** In progress — Phase 1 (`feat/1750-collections-phase-1`, PR #2696) and Phase 2 (`feat/1750-collections-phase-2`: lifted filler assignments across channel/slot/streaming + `/api/collections` API + regenerated OpenAPI/web client) complete; Phase 3 (Web UI, docs & E2E) remains. Supersedes `plans/obsolete/filler-smart-collection-backing.md`.

Issue: [#1750](https://github.com/chrisbenincasa/tunarr/issues/1750)

## Goal

- Unify **Filler Lists** (`filler_show`) and **Smart Collections** (`smart_collection`) into a single **Collection** entity (`collection`, `kind: 'manual' | 'smart'`) backed by a SQLite snapshot table (`collection_content`).
- Lift the filler assignment restriction so **any Collection (manual or smart) or Playlist (`custom_show`)** can be assigned as channel flex filler or slot filler.
- Keep the streaming hot path SQL-only and resilient to Meilisearch outages by syncing smart collection snapshots into `collection_content`.

## Domain Model

Tunarr's library exposes two program-container families (three conceptual kinds):

| Entity            | Table(s)                              | Backing                                                              | Duplicates / Order          | Assignable as Filler? |
| ----------------- | ------------------------------------- | -------------------------------------------------------------------- | --------------------------- | --------------------- |
| Manual Collection | `collection` (`kind = 'manual'`)      | User-curated rows in `collection_content`                            | Deduplicated set            | Yes (channel & slot)  |
| Smart Collection  | `collection` (`kind = 'smart'`)       | Meilisearch `filter`/`keywords`, snapshotted to `collection_content` | Deduplicated set            | Yes (channel & slot)  |
| Playlist          | `custom_show` + `custom_show_content` | Ordered list, optional Plex sync                                     | Ordered, duplicates allowed | Yes (channel & slot)  |

### Key Decisions

1. **Preserve UUIDs on migration:** Existing `filler_show` rows migrate into `collection` (`kind = 'manual'`) and existing `smart_collection` rows migrate into `collection` (`kind = 'smart'`) with their original UUIDs intact. Existing lineup JSON files and saved slot schedules continue resolving with zero lineup migration.
2. **Referential integrity for filler assignments:** `channel_filler` replaces `channel_filler_show` with two nullable foreign keys — `collection_uuid` (`ON DELETE CASCADE`) and `custom_show_uuid` (`ON DELETE CASCADE`) — plus a `CHECK` constraint enforcing that exactly one is non-null.
3. **Play history for cooldowns:** `program_play_history` tracks filler plays for both collections (`filler_collection_uuid`, migrated from `filler_list_id`) and playlists (`filler_custom_show_uuid`), both `ON DELETE SET NULL`, so `FillerPickerV2` enforces per-source cooldowns uniformly.
4. **Snapshot sync semantics:**
   - Materializes matching programs via Meilisearch + grouping expansion (shows/seasons/albums → terminal programs), deduplicates by program UUID, drops programs without `mediaSourceId`, and **excludes missing (`state === 'missing'`) programs**.
   - Runs **synchronously** on collection create, collection update, and `POST /api/collections/:id/sync`.
   - Runs **asynchronously** via the background task queue on debounced (30 s) `scanEnd` events, plus a startup backfill for smart collections that have not yet been synced.
   - An empty search result clears the snapshot; a search outage or unparseable query logs the error and preserves the last snapshot.
5. **Backwards-compatible API aliases:** Introduce `/api/collections` (CRUD + `POST /api/collections/:id/sync`) while keeping `/api/filler-lists` and `/api/smart_collections` as thin aliases backed by the unified collection layer.
6. **Single Library "Collections" view:** Consolidate the Web UI Library `Filler Lists` and `Smart Collections` pages into a single **Collections** view (with Manual/Smart type badge & filter, and redirects from legacy routes).

## Phases

### Phase 1 — Schema, Migration, Materializer & Snapshot Sync (PR 1)

1. **Drizzle schema & SQL migration:**
   - Add `collection` table (`uuid`, `name`, `kind: 'manual' | 'smart'`, `query`, `keywords`, `stream_selection_profile_id`, `last_synced_at`, `created_at`, `updated_at`) and `collection_content` (`collection_uuid`, `program_uuid`, `index`, PK `(collection_uuid, program_uuid)`).
   - Migrate existing `filler_show` → `collection` (`kind = 'manual'`), `filler_show_content` → `collection_content`, and `smart_collection` → `collection` (`kind = 'smart'`).
   - Add `channel_filler` (migrated from `channel_filler_show`) with nullable `collection_uuid` and `custom_show_uuid` FKs + `CHECK` constraint.
   - Update `program_play_history` (`filler_list_id` → `collection(uuid)` or `filler_collection_uuid` + `filler_custom_show_uuid`) so existing history stays intact.
   - Drop legacy `filler_show`, `filler_show_content`, `channel_filler_show`, `smart_collection` tables in the same migration (or keep read/write repositories pointed directly at `collection` / `collection_content` / `channel_filler`).
2. **Repository layer:**
   - Add `CollectionDB` (`ICollectionDB`) for unified collection CRUD and snapshot writes (1,000-row chunked transaction inserts).
   - Adapt `FillerDB` and `SmartCollectionsDB` to read/write `collection`, `collection_content`, and `channel_filler` so all existing callers and tests stay green in Phase 1.
3. **Shared materializer (`SmartCollectionMaterializer`):**
   - Extract grouping expansion out of `SlotSchedulerHelper.materializeSmartCollections` into an injectable `SmartCollectionMaterializer` service.
   - Support an option to exclude `state === 'missing'` programs (used by snapshot sync) while preserving `SlotSchedulerHelper`'s exact behavior for slot scheduling.
4. **Snapshot sync (`CollectionSnapshotSyncService`):**
   - `syncCollection(collectionId)` and `syncAllSmartCollections()`: wait for `MeilisearchService.waitForPendingIndexTasks()`, materialize, filter missing/`mediaSourceId`, dedupe by program UUID, rewrite `collection_content` in one transaction, and update `lastSyncedAt`.
   - Wire debounced (30 s) `scanEnd` listener to enqueue a sync task on the background task queue; add a startup task to backfill any smart collection with `lastSyncedAt IS NULL`.
5. **Unit tests:** Materializer, snapshot sync (dedupe, missing exclusion, empty result, failure preserves snapshot), migration integrity, debounced `scanEnd` trigger, and existing slot scheduler & filler DB regressions.

### Phase 2 — Lifted Filler Assignments & `/api/collections` API (PR 2)

1. Lift filler assignment restrictions in `ChannelDB`, `FillerPickerV2`, `SlotSchedulerHelper`, `StreamSelectionProfileResolver`, `SubtitleExtractorTask`, and `SlotFiller` schema (`fillerSourceType?: 'collection' | 'custom-show'`, defaulting to `'collection'`).
2. Add `/api/collections` routes (`GET`, `GET /:id`, `GET /:id/programs`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /:id/sync`) and Zod schemas in `@tunarr/types`.
3. Keep `/api/filler-lists` and `/api/smart_collections` as thin backwards-compatible aliases (triggering synchronous snapshot sync on smart collection create/update).
4. Regenerate OpenAPI spec and web API client (`regen-api`).

### Phase 3 — Web UI, Docs & E2E (PR 3)

1. Unified Library **Collections** page (`/library/collections`) showing Manual and Smart collections with type indicator/filter, read-only snapshot view + "Refresh now" button for Smart collections, and legacy redirects from `/library/fillers` and `/library/smart_collections`.
2. Update channel filler and slot filler pickers to allow selecting any Collection (Manual or Smart) or Playlist.
3. Update user documentation and add E2E fixture/route coverage.

## Out of Scope

- Merging `custom_show` (Playlists) into the `collection` table.
- Resolving smart collections live via Meilisearch at stream time.
- Mixing a smart query with manually pinned programs in one collection.
- Periodic time-based syncs unrelated to library scans.
