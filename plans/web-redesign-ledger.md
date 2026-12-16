# Web Redesign Ledger

> **Last updated:** 12/16/2026
> **Plan:** `plans/web-redesign.md` > **Parallel tracks:** `plans/mrt-replacement.md`, `plans/channels-lineup-lazy-loading.md`, `plans/frontend-audit-plan.md`

One-page tracker for the Tunarr web redesign. **Update this file in every redesign PR** (mark the row `In review` with the PR number when opened, and `Merged` when it lands) so the current state is always visible in one place.

## Next up

1. **Merge open Settings PRs** (in order): `#2693` (XMLTV, HDHR, Features) → `#2694` (Scanner) → `#2695` (FFmpeg + `SettingsLayout` cleanup).
2. **Continue Phase 4 (Entity new/edit pages)**: PR 5 — Channel new/edit (`CreateBar`, `General` / `Filler` / `Guide` / `Streaming` tabs, drop `EditChannelForm` from the legacy ban list).
3. **Unblock Phase 5 (Media Browser)**: Review the 9 open questions in the draft plan on branch `docs/web-redesign-phase-5-plan` (`plans/web-redesign-phase-5-media-browser.md`).

## Phase overview

| Phase | Area             | Status                                      | Mock                                                 | Summary                                                                                                                  |
| ----- | ---------------- | ------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **0** | Foundation       | Merged                                      | —                                                    | Tokens, MUI 7 theme, density, fonts, Storybook 10 + Vitest/a11y, initial primitives, story diff script                   |
| **1** | Mocks            | Done (Phases 2–7)                           | Private Claude canvases (local HTML exports)         | App shell, collection, forms/settings, media browser, lineup, slot editors, infinite schedules, guide agreed             |
| **2** | App shell        | Merged                                      | App shell mock (10/19/2026)                          | Top nav `AppShell`, ⌘K search, help menu, phone bottom nav (`#2356`; sticky sub-nav follow-up in `#2639`)                |
| **3** | Collection pages | Merged                                      | Collection mock                                      | `CollectionView` + `DataTable` across Channels, Playlists, Fillers, Smart Collections, Sources, Tasks, Logs, Trash shell |
| **4** | Forms & settings | In progress (1 merged, 3 in review, 4 todo) | Forms mock (11/30/2026)                              | Settings pages done/in review (PRs 1–4); entity new/edit pages remaining (PRs 5–8)                                       |
| **5** | Media browser    | Draft plan                                  | Media browser mock (11/30/2026)                      | Draft plan on `docs/web-redesign-phase-5-plan`; awaiting open-question calls                                             |
| **6** | Lineup editor    | Todo                                        | Lineup mock                                          | `LineupEditor` (poster rows / table / `Inspector` / `SaveBar`), coordinated with `plans/channels-lineup-lazy-loading.md` |
| **7** | Slot editors     | Todo                                        | Slot editors & infinite schedules mocks (11/30/2026) | Time-slot & random-slot editors, Rebuild each cycle, relative weights; coordinated with MRT Phase 3                      |
| **8** | One-offs         | Todo                                        | Guide mock (others TBD)                              | Guide, Watch, Welcome, System Status / Debug / Troubleshoot                                                              |
| **9** | Lock-in          | Todo                                        | —                                                    | Empty `web/.oxlintrc.json` legacy ban list (25 files remaining), remove duplicate `sx` colors, update docs               |

## Detailed ledger

### Phase 0 — Foundation

| Item                                                                       | Status | PR / Commit | Notes                                        |
| -------------------------------------------------------------------------- | ------ | ----------- | -------------------------------------------- |
| Design tokens, theme, density, self-hosted IBM Plex fonts                  | Merged | `42b8c5d7d` | `web/src/themeTokens.ts`, `web/src/theme.ts` |
| Storybook 10 + initial primitives (`StatusPill`, `MonoText`, `PageHeader`) | Merged | `d5fd14629` | Vitest + a11y add-ons                        |
| Story diff script                                                          | Merged | `377cc54d9` | Local visual diff against `main`             |
| `Segmented`, `KeyHint`, `EmptyState` primitives + `ToggleButtonGroup` ban  | Merged | `#2359`     | —                                            |

### Phase 2 — App shell

| Item                                                                      | Status    | PR      | Notes                             |
| ------------------------------------------------------------------------- | --------- | ------- | --------------------------------- |
| `AppShell`, ⌘K search, help menu, phone bottom nav, `AppBar`/`Drawer` ban | Merged    | `#2356` | Typed router nav links in `#2382` |
| Sticky secondary section nav under top bar                                | In review | `#2639` | Follow-up polish                  |

### Phase 3 — Collection pages

| Route / Scope                                                          | Status | PR      | Notes                                                    |
| ---------------------------------------------------------------------- | ------ | ------- | -------------------------------------------------------- |
| `DataTable` on TanStack Table v9 (MRT Phase 0)                         | Merged | `#2350` | Parity spec + Filler Lists table                         |
| Six tables ported to `DataTable` (MRT Phase 1)                         | Merged | `#2411` | —                                                        |
| `/channels` on `CollectionView` + now playing                          | Merged | `#2414` | Pilot collection page                                    |
| `/channels` bulk actions, J/K/X/Enter, status filter                   | Merged | `#2421` | `SelectionBar` + `selectColumn()`                        |
| `/library/playlists`, `/library/fillers`, `/library/smart_collections` | Merged | `#2507` | Header range filter + cards/table                        |
| `/settings/sources`                                                    | Merged | `#2516` | Health `StatusPill`, location display                    |
| `/system/tasks`                                                        | Merged | `#2519` | `TasksView` + `TaskCard`                                 |
| `/library/trash` (page shell + `FilterChip`)                           | Merged | `#2523` | Program grid & empty state move to Phase 5 (`MediaGrid`) |
| `/system/logs` (table + pause toggle + expandable detail)              | Merged | `#2524` | `DataTable` `renderDetail` + `expandColumn()`            |

### Phase 4 — Forms and settings

| #   | Scope                                                                                                                          | Status    | PR      | Notes / Bans                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | --------- | ------- | ---------------------------------------------------------------------------------- |
| 1   | Form patterns (`FormSection`, `FieldRow`, `DisclosureRow`, `SectionTabs`, `SaveBar`, `useFormStatus`) + **Settings → General** | Merged    | `#2608` | Banned MUI `Tabs`/`Tab`; removed `WebSettings`, `DarkModeButton`                   |
| 2   | **Settings → XMLTV, HDHR, Features**                                                                                           | In review | `#2693` | Shared `NumberField`, `FieldTag` neutral tone, `Restore defaults`                  |
| 3   | **Settings → Scanner**                                                                                                         | In review | `#2694` | `Segmented`, `FilterChip`, live preview, Storybook `dayjs` plugins                 |
| 4   | **Settings → FFmpeg** + remove legacy `SettingsLayout` heading/`Paper`                                                         | In review | `#2695` | Merge after `#2693` and `#2694`; updates `tables.spec.ts` to `/profiles/transcode` |
| 5   | **Channel new/edit** (`/channels/new`, `/channels/$id/edit`)                                                                   | Todo      | —       | Adds `CreateBar`; drops `EditChannelForm` from legacy list                         |
| 6   | **Playlist, filler list, smart collection new/edit**                                                                           | Todo      | —       | `Programs` / `General` / `Sync` tabs                                               |
| 7   | **Transcode config new/edit** (`/profiles/transcode/*`)                                                                        | Todo      | —       | ETV next compatibility banner; drops `TranscodeConfigSettingsForm`                 |
| 8   | **Stream selection profile new/edit** (`/profiles/stream-selection/*`)                                                         | Todo      | —       | Adds collapsible `Inspector` + "Read, then edit" conditions                        |

### Phase 5 — Media browser

| Scope                                                                                                                                                                                         | Status | PR / Branch                      | Notes                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------- | ----------------------------------------------------------- |
| Phase 5 detailed plan (`plans/web-redesign-phase-5-media-browser.md`)                                                                                                                         | Draft  | `docs/web-redesign-phase-5-plan` | 9 open questions to resolve before PR 1                     |
| `FloatingActionBar`, `MediaSelectionBar`, `MediaCard`, `MediaGrid`, `MediaFilterBar`, `MediaSourceRail` + Add Media, Libraries, `/search`, Smart Collection detail, Trash grid, Media details | Todo   | —                                | Replaces both search builders and `ProgramViewToggleButton` |

### Phases 6–9 — Remaining phases

| Phase | Scope                                                                                                      | Status | Notes                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------- |
| **6** | Lineup editor (`/channels/$id/programming`, playlists, fillers)                                            | Todo   | Coordinate with `plans/channels-lineup-lazy-loading.md`                 |
| **7** | Slot editors (`slot-editor`, `time-slot-editor`, infinite schedules UI)                                    | Todo   | Coordinate with `plans/mrt-replacement.md` Phase 3                      |
| **8** | One-offs (`/guide`, `/channels/$id/watch`, `/welcome`, `/system`, `/system/debug`, `/system/troubleshoot`) | Todo   | Welcome checklist refreshed in `#2337`; Guide mocks exist               |
| **9** | Lock-in (empty `web/.oxlintrc.json` legacy list, token cleanup, docs)                                      | Todo   | 25 files currently on the `web/.oxlintrc.json` legacy ban-list override |

### Parallel track — MRT replacement (`plans/mrt-replacement.md`)

| Phase | Scope                                                                     | Status  | PR      | Notes                                          |
| ----- | ------------------------------------------------------------------------- | ------- | ------- | ---------------------------------------------- |
| 0     | `DataTable` + Filler Lists port                                           | Merged  | `#2350` | —                                              |
| 1     | Six tables ported to `DataTable`                                          | Merged  | `#2411` | —                                              |
| 2     | `ChannelsPage` (`#2414`, `#2421`), `MediaSourceLibraryTable` (`/library`) | Partial | —       | Only `MediaSourceLibraryTable` left in Phase 2 |
| 3     | `useRowReorder` + `TimeSlotTable` / `RandomSlotTable`                     | Todo    | —       | Coordinates with Redesign Phase 7              |
| 4     | Remove `material-react-table` from `web/package.json`                     | Todo    | —       | Unblocks MUI 9 upgrade                         |
