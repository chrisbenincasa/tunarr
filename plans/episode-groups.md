# Episode Groups (Multi-Part & Linked Episodes)

> **Status (2026-12-16):** Design settled during triage of [#1139](https://github.com/chrisbenincasa/tunarr/issues/1139) (which also covers [#1324](https://github.com/chrisbenincasa/tunarr/issues/1324)). Ready for human implementation in slices; parent tracking issue is [#2096](https://github.com/chrisbenincasa/tunarr/issues/2096).

Keep multi-part and manually linked episodes together in order across shuffles, ordered schedules, and manual lineup tools. Groups live at the library level in SQLite, combine conservative scan-time auto-detection with manual user linking, and plug into the shared content iterator layer so both classic **LineupSchedules** and **Infinite schedules** inherit them.

## Goals

- Keep multi-part episodes (e.g., two-part finales, 3-part anime OVAs) together in order when shuffling.
- Support both scan-time auto-detected multi-part episodes and manually linked episodes (including Season 0 / Specials linked to main-season episodes, covering #1324) in one unified library-level model.
- Automatically share Episode groups across all channels, **LineupSchedules**, **Infinite schedules**, and manual **Lineup** / **Playlist** shuffles.
- Preserve user edits and dismissals across library re-scans.
- Support Episode groups across shuffle (`shuffle`, `stableShuffle`) and ordered (`next`, `chronological`, `alphanumeric`, `ordered_shuffle`) scheduling modes, with exact resume/checkpoint behavior for `rebuildEachCycle`.
- Give users per-slot control to disable grouping (enabled by default) and to choose how groups behave at slot boundaries (`sequence` vs `atomic`).

## Non-goals

- Cross-show Episode groups, or grouping movies/tracks with TV episodes.
- Allowing a single episode to belong to more than one Episode group.
- Heuristic detection of non-standard multi-part arcs without matching title/part cues (e.g., anime OVAs stored as Specials with unrelated titles — handled by manual linking).
- Bypassing a slot's season filters (filtered-out episodes are never pulled back in).

## Domain language

Add to `CONTEXT.md`:

> **Episode group**:
> An ordered list of two or more episodes of the same show (possibly spanning seasons, including Season 0) that schedulers and shuffle tools keep together in order. Stored at the library level; created either automatically during media scans or manually by the user.
> _Avoid_: program grouping (database table for shows, seasons, artists, albums), link group (linked slots in a schedule)

## Data model

Stored in SQLite via Drizzle (new migration). All foreign keys cascade on delete so **Purge** cleans up group membership automatically.

### Tables

1. **`episode_group`**

   - `uuid`: `text` primary key
   - `showUuid`: `text` not null, references `program_grouping.uuid` (`onDelete: 'cascade'`)
   - `name`: `text` nullable (optional user label; defaults to derived base title for auto groups)
   - `source`: `text` enum `('auto', 'manual')` not null default `'manual'`
   - `createdAt`: `integer` (epoch ms)
   - `updatedAt`: `integer` (epoch ms)
   - Index on `(showUuid)`

2. **`episode_group_member`**

   - `episodeGroupUuid`: `text` not null, references `episode_group.uuid` (`onDelete: 'cascade'`)
   - `programUuid`: `text` not null, references `program.uuid` (`onDelete: 'cascade'`)
   - `position`: `integer` not null (0-based order within the group)
   - Primary key `(episodeGroupUuid, programUuid)`
   - **Unique index on `(programUuid)`** — enforces at most one active Episode group per episode
   - Index on `(episodeGroupUuid, position)`

3. **`episode_group_dismissal`**
   - `uuid`: `text` primary key
   - `showUuid`: `text` not null, references `program_grouping.uuid` (`onDelete: 'cascade'`)
   - `memberHash`: `text` not null (deterministic hash of sorted member `programUuid`s)
   - `createdAt`: `integer` (epoch ms)
   - Unique index on `(showUuid, memberHash)`

Why a separate dismissal table instead of a `dismissed` flag on `episode_group`?
If a user unlinks an auto-detected group `[E01, E02]` and later manually groups `[E02, E03]`, keeping `E02` in a soft-deleted `episode_group_member` row would collide with `UNIQUE(programUuid)`. Recording the sorted `memberHash` in `episode_group_dismissal` prevents scans from recreating `[E01, E02]` without blocking manual re-grouping of any of its episodes.

### Lifecycle rules

- **User edits an `'auto'` group** (adds/removes/reorders members or renames): `source` flips to `'manual'`. Scans will never modify or delete `'manual'` groups.
- **User deletes an `'auto'` group**: delete the `episode_group` row (cascading members) and insert its sorted `memberHash` into `episode_group_dismissal`.
- **User deletes a `'manual'` group**: delete the `episode_group` row without adding a dismissal.
- **Episode is Missing**: row remains in `program` and `episode_group_member`. When the scheduler excludes missing programs, the remaining group members stay grouped in relative order.
- **Episode is Purged**: `ON DELETE CASCADE` removes the `episode_group_member` row. If a group drops to fewer than 2 members (either after purge or on cleanup), delete the now-singleton `episode_group` row (or treat groups with `< 2` members as inactive until cleaned up).

## Scan-time auto-detection

A shared `EpisodeGroupDetectionService` runs per scanned show after episodes are persisted (called from `MediaSourceTvShowLibraryScanner` and `LocalTvShowScanner`).

### Heuristic (high precision, conservative)

Within a single show, group episodes by `(seasonUuid / seasonNumber)` and sort by episode number (`episode` / `index`):

1. Parse each episode's `title` for a trailing part indicator:
   - Parenthetical digits: `(1)`, `(2)`, `(Part 1)`, `(Pt. 1)`, `(Pt 1)`
   - Explicit part suffix: `Part 1`, `Part I`, `Pt. 1`, `Pt 1`, with optional separator (`:`, `-`, `,`)
2. Normalize the base title (trim, collapse whitespace, case-insensitive) and convert Roman numerals (`I`–`X`) to integers.
3. Form a candidate group when 2+ **consecutive** episodes in the same season share the same non-empty normalized base title and have contiguous part numbers starting at `1` (`1, 2, ...`).
4. Skip any candidate whose `memberHash` exists in `episode_group_dismissal`.
5. Skip any candidate that overlaps with an existing `'manual'` group.
6. If a candidate extends an existing `'auto'` group (e.g., Part 3 airs later and is scanned), update the `'auto'` group's members in place.

False negatives are acceptable because users can manually link any episodes in the UI; false positives are worse because they force unrelated episodes together.

## Scheduling & shared iterators

Grouping lives in the shared content iterator layer (`server/src/services/scheduling/`, aligned with #2096) so classic **LineupSchedules** and **Infinite schedules** behave identically.

### Slot configuration (`types/src/api/CommonSlots.ts`)

Add two optional fields to `BaseSlotOrdering` (or a shared mixin applied to `ShowProgrammingSlotSchema`, `CustomShowProgrammingSlotSchema`, and `SmartCollectionProgrammingSlot`, since Playlists and Smart Collections can contain TV episodes):

```ts
episodeGrouping: z.enum(['enabled', 'disabled']).default('enabled').optional(),
episodeGroupBoundary: z.enum(['sequence', 'atomic']).default('sequence').optional(),
```

Both are optional with backward-compatible defaults (`'enabled'`, `'sequence'`), so existing lineup JSON files require no migration.

### Building program units

Before creating an iterator for a slot:

1. Apply all existing slot filters first (`seasonFilter`, `seasonExcludeFilter`, missing/purged exclusion).
2. If `episodeGrouping !== 'disabled'`, pass the filtered `SlotSchedulerProgram[]` and the show(s)' active Episode groups into a pure helper `buildProgramUnits(programs, episodeGroups)`:
   - Each surviving group with `>= 2` members present in the filtered pool becomes a multi-program `ProgramUnit` ordered by `episode_group_member.position`.
   - Any program not in a surviving multi-program group becomes a 1-program `ProgramUnit`.
   - Episodes excluded by a season filter are **not** pulled back in; remaining members stay ordered together.

### Ordering modes

- **`shuffle` (RNG-based and `stableShuffle`):**
  - Shuffle operates on `ProgramUnit[]` rather than individual programs, then flattens each unit's members in group order.
  - For `stableShuffle`, each unit's rank is `shuffleRank(seed, pass, unitKey)` where `unitKey` is the first member's `program.uuid` (so singletons keep identical ranks to today, and groups have a stable key independent of DB row recreation).
- **Ordered modes (`next`, `chronological`, `alphanumeric`):**
  - Each `ProgramUnit` is keyed by its anchor member (first member in group order, or minimum sort key within the unit) using `getProgramOrderer(order)`.
  - Units are sorted by that key, then expanded in group order — pulling a manually linked Season 0 Special directly alongside its main-season episode.
- **`ordered_shuffle` (`ProgramChunkedShuffle`):**
  - Same unit-level sort as ordered modes, followed by rotating at a **unit boundary** (not an arbitrary episode index) so a random rotation never starts in the middle of a multi-part group.

### Resuming & snapshots (`slotIteratorState.ts`)

`ProgramIteratorSnapshot` keeps its existing shape (`ordered` with `lastProgramId`, `shuffle` with `playedIds` + optional `seed`/`pass`):

- **Ordered / `ordered_shuffle`**: resuming after `lastProgramId` locates that program in the flattened unit-ordered list and advances to the next entry — automatically continuing mid-group if `lastProgramId` was Part 1 of 3.
- **Shuffle / `stableShuffle`**:
  - `playedIds` records each emitted `program.uuid` as `next()` advances.
  - On restore, inspect `ProgramUnit[]` against `playedIds`:
    - Any unit with **some** members in `playedIds` and **some** not is an in-progress group; place its unplayed members (in group order) at the **front** of the resumed queue.
    - Units with **all** members in `playedIds` are already done for this pass.
    - Units with **no** members in `playedIds` follow in `stablePassOrder` (using `cursor = max(shuffleRank(seed, pass, unitKey))` over all units with any played member) or shuffled order.
  - This preserves exact mid-group resume across `rebuildEachCycle` cycles and checkpoints without a breaking snapshot schema change.

### Slot boundary behavior (`sequence` vs `atomic`)

- **`sequence` (default):**
  - The iterator yields one program per `current()` / `next()`, with grouped episodes adjacent in the stream.
  - Fixed-duration time/random slots pack episodes as normal: if Part 1 fits in a 30-minute slot and Part 2 does not, Part 2 remains at the head of the iterator for the next occurrence of that slot.
  - Count-based random slots count each emitted episode toward the slot's episode count.
- **`atomic`:**
  - The iterator exposes the current unit's remaining members (e.g., `currentUnit()` returning `ProgramT[]` or total duration).
  - **Count-based random slots:** 1 count consumes and emits the entire remaining Episode group back-to-back.
  - **Fixed-duration time/random slots:**
    - If the slot has no content yet, emit the entire group even if its combined duration exceeds `slotDuration` (matching existing single-program behavior for programs longer than a slot).
    - If the slot already has content, check the group's combined duration (including padding) against `slotDuration + effectiveOverflow`. If the whole group fits, emit all parts; otherwise stop filling the slot so the entire group starts cleanly on the next occurrence.
  - Pre/post/mid-roll filler applies per episode within the emitted group as usual.

### Linked slots & schedule edits

- **`RecordingProgramIterator` / `ReplayProgramIterator`:** `RecordingProgramIterator` records each emitted program as `next()` runs, so rerun slots replay grouped parts in order automatically.
- **`RerunProgramIterator` (all-rerun link groups):** In `sequence` mode, unchanged. In `atomic` mode, `RerunProgramIterator` replays the whole unit across `groupSize` slots before advancing the inner iterator past the unit.
- **`slotIteratorRemap.ts`:** Include `episodeGrouping` and `episodeGroupBoundary` in `slotIdentity(slot)` so changing either setting on a rebuilding channel resets that slot's iterator cleanly instead of misaligning mid-pass state.

## Manual Lineup & Playlist shuffle (`@tunarr/web`)

- `ShuffleProgrammingModal` and `useProgramShuffle` (`web/src/hooks/programming_controls/useRandomSort.ts`):
  - Add a "Keep episode groups together" option (enabled by default).
  - When enabled, collapse consecutive or same-group episodes present in the current **Lineup** / **Playlist** into ordered units before shuffling (`none` shuffles units; `show` groups by show and preserves Episode group order within each show).
  - Group membership is fetched for the show IDs present in the editor (or attached via the lineup/program lookup response).

## API & Web UI

### Server API

REST endpoints (with Zod validation and regenerated OpenAPI / web client via `regen-api`):

- `GET /api/shows/:showId/episode-groups` — list active Episode groups (with ordered member episode metadata) for a show.
- `POST /api/shows/:showId/episode-groups` — create a manual Episode group (`{ name?, programIds: string[] }`, validates >= 2 episodes belonging to `:showId` and not already in another group).
- `PUT /api/episode-groups/:id` — update name or ordered `programIds` (flips `source` from `'auto'` to `'manual'`).
- `DELETE /api/episode-groups/:id` — delete group (records dismissal in `episode_group_dismissal` if `source === 'auto'`).
- Batch lookup endpoint (or query param on show/program lookups) for the web editor's manual shuffle to fetch Episode groups for multiple show IDs in one request.

### Web UI

- **Show detail page:** An "Episode Groups" panel/dialog listing active groups (badged `Auto` vs `Manual`), allowing users to:
  - Create a group by picking episodes from any season of the show (including Season 0 / Specials) and ordering them.
  - Edit/reorder an existing group.
  - Unlink (delete) a group.
- **Slot editors (`EditTimeSlotDialogContent`, `EditRandomSlotDialogContent`):**
  - Episode grouping toggle (enabled by default).
  - Slot boundary mode selector (`Sequence across slots` vs `Always play together (atomic)`), shown when episode grouping is enabled.
- **`ShuffleProgrammingModal`:**
  - "Keep episode groups together" checkbox (checked by default).

## Implementation slices

| Slice                                | Scope                                | Key deliverables                                                                                                                                                                                             |
| ------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Data model & detection**        | `server` DB + scanner + `CONTEXT.md` | Drizzle migration (`episode_group`, `episode_group_member`, `episode_group_dismissal`), repository, `EpisodeGroupDetectionService` hooked into TV scanners, `CONTEXT.md` update, unit tests                  |
| **2. API & show UI**                 | `types`, `server` API, `web`         | CRUD endpoints, OpenAPI/client regen, show-level Episode Groups management UI                                                                                                                                |
| **3. Shared iterators & schedulers** | `types`, `server` scheduling         | `buildProgramUnits`, `ShuffleProgramIterator` + `stableShuffle` mid-group resume, ordered & `ordered_shuffle` unit sorting, `sequence` vs `atomic` slot boundaries, `slotIteratorRemap`, property/unit tests |
| **4. Slot & lineup UI**              | `web`                                | Slot editor controls for grouping & boundary mode, `ShuffleProgrammingModal` integration                                                                                                                     |

## Edge cases to verify during implementation

- **Duplicate episodes in a Playlist (`CustomShow`)**: if a custom show contains the same episode twice, ensure `buildProgramUnits` matches each occurrence cleanly without duplicating or dropping entries.
- **`stableShuffle` pass boundary**: verify with a property test that splitting a build mid-group (after Part 1 of a 3-part group) and restoring produces the exact same sequence as an uninterrupted run.
- **Multi-part episodes in `desc` direction**: clarify during Slice 3 whether `direction: 'desc'` reverses unit order while keeping parts in `Part 1 -> Part 2` order (recommended: yes — nobody wants to watch Part 2 before Part 1).
- **Empty / single-member cleanup after Purge**: ensure `EmptyTrashService` / `ProgramDao` purge either deletes 1-member groups immediately or `EpisodeGroupRepository` filters them out and cleans them up opportunistically.
