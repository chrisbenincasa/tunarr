# Tunarr

Domain language for Tunarr. It covers the channel-programming editor in `@tunarr/web`, the media library lifecycle in `@tunarr/server`, and streaming backends; extend it as other areas are documented.

## Language

### Streaming

**Streaming backend**:
The part of Tunarr that turns a channel's lineup into a stream. Each channel uses exactly one.
_Avoid_: pipeline (when you mean the choice of backend), stream mode (a separate channel setting)

**Built-in pipeline**:
The default **Streaming backend**, in which Tunarr builds and runs its own FFmpeg commands.
_Avoid_: legacy backend, legacy pipeline, Tunarr's own pipeline

**ErsatzTV next**:
The opt-in **Streaming backend**, in which Tunarr hands a channel to the `ersatztv-channel` worker.
_Avoid_: ETV, etv_next (both fine in code, not in prose)

### Media library lifecycle

**Missing**:
The state of a program or grouping that a scan no longer finds. The row stays in the database, lineups and search until it is found again or purged.
_Avoid_: deleted, removed, unavailable (a library state, not a program state)

**Trash**:
Every missing program and grouping, presented to the user for review before purge.
_Avoid_: recycle bin, deleted items

**Purge**:
The permanent removal of programs and groupings, after their lineup entries have been replaced with flex. The only way program rows leave the database.
_Avoid_: delete, cleanup, empty (except in the UI action "Empty trash")

**Purge scope**:
What a purge removes: the trash or one media source. A media source row is deleted only after its purge has emptied it.
_Avoid_: target, filter

### Channel programming

**Lineup**:
The ordered list of programs being edited for a channel, **Playlist**, or filler list. Each entry carries a `uiIndex`, an `originalIndex`, and a cumulative `startTimeOffset`; the list tracks a `dirty` flag (modified since load) and keeps an `original` copy for reset. A pure domain module — no React or store dependencies.
_Avoid_: playlist (a **Playlist** is a library entity), schedule (when you mean this editable ordered structure)

**Playlist**:
An ordered library list of programs that scheduling tools treat as one show. Code, the API, and the database still call it a custom show (`CustomShow`, `/api/custom-shows`, `custom_show`). A playlist can sync from a Plex playlist and can also be assigned as filler.
_Avoid_: custom show (in user-facing text)

**Collection**:
A named, deduplicated set of programs in the library — either **manual** (user-curated) or **smart** (backed by a search query whose resolved terminal programs are snapshotted into SQLite). A collection can be assigned as channel filler, slot filler, or slot content. Replaces the separate Filler List and Smart Collection entities.
_Avoid_: filler list (when referring to the unified library container)

**LineupSchedule**:
A scheduling rule — time slots or random slots — that the server evaluates to produce a channel's programming. Distinct from a **Lineup**: the schedule is a rule, the lineup is the resulting editable program list.
_Avoid_: lineup, schedule

**Program lookup**:
A `Record<id, ContentProgram>` cache used to materialize condensed program references into full content programs. Lives outside the **Lineup** and is passed into materialization.
_Avoid_: program map, content map

**Editor**:
The client working state for one editable entity (channel, **Playlist**, or filler list): the entity's metadata plus its **Lineup**.
_Avoid_: form, page state

### Infinite schedules

**Infinite schedule**:
A named set of **Placements** that several channels can share. Each channel generates its own timeline from it, extended forever as time passes. Distinct from a **LineupSchedule**, which belongs to one channel and produces a fixed **Lineup**.
_Avoid_: dynamic schedule, schedule template

**Slot**:
A reusable definition of what plays, in what order, and with what filler. A slot carries no timing and no length. A library slot can be placed by any number of infinite schedules. A private slot belongs to one schedule.
_Avoid_: slot template, block

**Placement**:
One use of a **Slot** inside a **Infinite schedule**. It holds when the slot plays, how much of it plays, and how it fits the schedule's grid.
_Avoid_: slot instance, schedule slot

**Preset**:
A built-in starting point for a new **Infinite schedule**, such as time slots or random slots. Applying a preset creates an ordinary infinite schedule, which keeps no link to the preset.
_Avoid_: template, mode, schedule type

**Spill over**:
How far content before an anchored **Placement** may run past the anchor's start time. Beyond it, the gap before the anchor gets filler or flex instead.
_Avoid_: overflow, run-over (in infinite schedules)

**Max start delay**:
How late an anchored **Placement** may start when earlier content ran long. Beyond it, the placement is skipped for that day.
_Avoid_: lateness, grace period
