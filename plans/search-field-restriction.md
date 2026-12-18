# Search field restriction (#1538, completing PR #1545)

> **Status (12/03/2026):** Plan updated with movie `plot` indexing fix, `facetSearch` verification, and file-level implementation/test steps for #1538. PR #1545 closed; its `search-restrict` branch is kept for reference. Next step is implementing PR 1 on `main`.

## Goal

Users pick which fields keyword search matches (title, show title, summary/plot, cast & crew, tagline, etc.). The choice must be accurate across all media sources (Plex, Jellyfin, Emby, local NFO), persistent across navigation/reloads and smart collections, and validated end to end.

## Where things stand

### Already on `main`

- `SearchRequestSchema.restrictSearchTo` (`types/src/schemas/SearchRequest.ts:172`) carries a field list.
- `SearchProgramsCommand` casts it to `Path<ProgramSearchDocument>[]` and passes it on (`server/src/commands/SearchProgramsCommand.ts:56-57`).
- `MeilisearchService.search` sends it as `attributesToSearchOn` (`server/src/services/MeilisearchService.ts:1491`).
- `SearchFieldRestrictMenu` renders checkboxes behind the filter icon in `SearchInput`.
- Slot scheduler (`ShowSearchSlotProgrammingForm.tsx`), cyclic shuffle dialog (`SlotSchedulerCyclicShuffleDialog.tsx`), stream selection preview (`StreamSelectionPreviewPanel.tsx`), and troubleshoot page (`TroubleshootPage.tsx`) already pass `['title']`.

### Defects on `main`

| #   | Defect                                                            | Effect                                                                                                                                     |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | "Title" and "Show Title" both use key `title`                     | One checkbox toggles both. React duplicate-key warning when the menu opens.                                                                |
| 2   | `syncIndexSettings` never sets `searchableAttributes`             | Meilisearch defaults to `*`. Keywords match IDs, external IDs, `titleReverse`, codecs. Ranking follows document field order.               |
| 3   | "All checked" and "none checked" both send `undefined`            | Both mean "search every field", including fields the menu never lists.                                                                     |
| 4   | `selectedDefault` is ignored                                      | Initial state is all keys, so Summary is on despite `selectedDefault: false`.                                                              |
| 5   | Restriction lives in `SearchInput` local state                    | Lost on reload and navigation. Not in the URL. The `__root.tsx` loader overwrites `currentSearchRequest` and drops it.                     |
| 6   | Smart collections save `filter` and `keywords` only               | A saved collection searches all fields even if the user restricted them.                                                                   |
| 7   | Server accepts any string array, unchecked cast                   | No validation. Unknown names pass straight to Meilisearch.                                                                                 |
| 8   | `ProgramSearchRequest.restrictSeachTo` (typo)                     | Dead field in the API schema and generated client.                                                                                         |
| 9   | `mediaType` prop is commented out at the call site                | `libraryType` is always `undefined`, so `SearchFieldRestrictMenu` filters out both `title` entries and only shows `Summary`.               |
| 10  | `MeilisearchService` hardcodes `plot: null` for terminal programs | Jellyfin, Emby, and local NFO movies store their overview in `plot` (`summary: null`), so movie summaries are never indexed or searchable. |

### What PR #1545 does

- Removes the `restrictSeachTo` typo field (fixes #8).
- Turns each option's `key` into `keys[]` and adds Tagline.
- Uses `show.title` for Show Title. **No such document field exists.** Episodes/tracks carry the show/artist in `grandparent.title` and seasons/albums in `parent.title`.
- Comments out library-type filtering instead of fixing it.
- Merges `currentSearchRequest` in `__root.tsx` so the loader stops dropping fields (partial fix for #5).
- Leaves #2, #3, #4, #6, #7, #10 untouched.

Salvage the typo removal and the root-loader merge. Redo the rest.

## Decisions (grilled 10/18/2026)

| Topic                   | Decision                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Branch                  | Close #1545, restart on `main`. Carry over the `restrictSeachTo` removal and the `__root.tsx` merge.                                            |
| Field identity          | Store filter-language field names, resolved through `virtualFieldToIndexField`. Same scheme as smart collection filters.                        |
| Searchable set and rank | Menu fields first, then `genres.name`, `studio.name`, `tags` last. IDs, external IDs, `titleReverse`, and stream fields stop matching keywords. |
| Empty selection         | Blocked. "Reset" replaces "Clear". Server rejects `[]`.                                                                                         |
| Defaults                | Everything except Summary.                                                                                                                      |
| Smart collections       | Persist the selection now, in a stacked PR released with the main one.                                                                          |

## Plan

### 1. Field names and schemas (`types`, `shared`)

- **`shared/src/util/searchUtil.ts`**
  - Add `season_title: 'parent.title'` to `virtualFieldToIndexField` and `StringFields` so it works both as a keyword restriction field and as a filter DSL field.
- **`types/src/schemas/SearchRequest.ts`**
  - Define `KeywordSearchFields` as a `const` tuple and exported type `KeywordSearchField`:
    `['title', 'show_title', 'season_title', 'actor', 'director', 'writer', 'tagline', 'summary', 'plot'] as const`.
  - Change `SearchRequestSchema.restrictSearchTo` from `z.string().array().optional()` to `z.enum(KeywordSearchFields).array().min(1).optional()`.
- **`types/src/api/index.ts`**
  - Remove the unused typo field `ProgramSearchRequest.restrictSeachTo`.

Menu groups (UI only; stored/sent lists hold flat `KeywordSearchField` names):

| Label          | Field names                   | Index paths                                   | Default | Hidden for library types |
| -------------- | ----------------------------- | --------------------------------------------- | ------- | ------------------------ |
| Title          | `title`                       | `title`                                       | on      | —                        |
| Show / Artist  | `show_title`                  | `grandparent.title`                           | on      | `movies`, `other_videos` |
| Season / Album | `season_title`                | `parent.title`                                | on      | `movies`, `other_videos` |
| Cast & Crew    | `actor`, `director`, `writer` | `actors.name`, `director.name`, `writer.name` | on      | —                        |
| Tagline        | `tagline`                     | `tagline`                                     | on      | —                        |
| Summary        | `summary`, `plot`             | `summary`, `plot`                             | off     | —                        |

Summary needs both paths because sources disagree: Plex movies and all episodes fill `summary`, while Jellyfin/Emby/local NFO movies and shows/seasons/albums fill `plot`.

### 2. Server (`server`)

- **`server/src/services/MeilisearchService.ts`**
  - Add `searchable?: Path<DocumentType>[]` to `TunarrSearchIndex` (and `searchable?: string[]` to `GenericTunarrSearchIndex`).
  - Set `searchable` on `ProgramsIndex` in priority order:
    `['title', 'grandparent.title', 'parent.title', 'actors.name', 'director.name', 'writer.name', 'tagline', 'summary', 'plot', 'genres.name', 'studio.name', 'tags']`.
  - Update `syncIndexSettings` to include `searchableAttributes: index.searchable` in the `updateSettings` payload. Meilisearch will re-index once in the background after upgrade.
  - **Fix movie `plot` indexing:** in both `convertProgramToSearchDocument` (~line 1932) and `convertPartialProgramToSearchDocument` (~line 2066), replace `plot: null` with `plot: program.type === 'movie' ? (program.plot ?? null) : null` (for partial updates, omit `plot` when `program.plot === undefined` so partial updates don't wipe an existing `plot`). Existing Jellyfin/Emby/local movies will populate `plot` on their next library scan/reindex.
  - **Check `facetSearch` compatibility:** `facetSearch` (~line 1587) calls `searchForFacetValues({ facetName, facetQuery, filter, attributesToSearchOn: request.facetQuery ? [request.facetName] : null, sort: [request.facetName] })`. Verify against a real Meilisearch instance that `searchForFacetValues` still works for filterable facets not in `searchableAttributes` (e.g., `videoCodec`, `rating`, `audioLanguages`), and remove `attributesToSearchOn` from `searchForFacetValues` if it conflicts or is redundant with `facetName`.
- **Shared field-resolution helper (e.g., `server/src/util/search.ts`)**
  - Export a small, unit-tested function `resolveRestrictSearchFields(fields?: KeywordSearchField[]): Maybe<Path<ProgramSearchDocument>[]>` that maps each `KeywordSearchField` through `virtualFieldToIndexField` (falling back to the field name itself for `title`, `tagline`, `summary`, `plot`) and deduplicates.
  - Use it in **`server/src/commands/SearchProgramsCommand.ts`** (deleting the `as Path<ProgramSearchDocument>[]` cast) and later in **`SmartCollectionsDB.ts`** (PR 2).
  - Leaving `restrictSearchTo` omitted/`undefined` searches the entire `searchableAttributes` list (including `genres.name`, `studio.name`, and `tags`).

### 3. Web menu, state, and URL sync (`web`)

- **`web/src/components/search/SearchFieldRestrictMenu.tsx`**
  - Define the 6 menu groups from the table above (`id`, `label`, `keys: NonEmptyArray<KeywordSearchField>`, `defaultSelected`, `libraryTypes: 'all' | MediaSourceContentType[]`).
  - Export `DefaultSearchRestrictKeys` (all groups except Summary) and `AllSearchRestrictKeys`.
  - Render one checkbox per group using `group.id` as React `key` (fixes duplicate-key warning).
  - Toggling a group adds/removes all of its `keys`.
  - Disable the last remaining checked group's checkbox so the selection can never become empty.
  - Replace "Clear" with "Reset" (resets to `DefaultSearchRestrictKeys` filtered to visible groups, or full `DefaultSearchRestrictKeys`) and keep "Select All" (selects all visible groups).
  - Filter visible groups by `mediaType` when provided; show all groups when `mediaType` is `undefined` (global search, multi-library media source, smart collections).
  - **All-checked rule:** send `restrictSearchTo: undefined` only when _every_ visible group is checked (so in a movie library where Show/Season are hidden, checking all visible groups still behaves consistently as "unrestricted", while unchecking Summary sends the explicit list of checked fields). When `DefaultSearchRestrictKeys` is active (Summary off), an explicit list is always sent.
- **`web/src/store/programmingSelector/store.ts` & `actions.ts`**
  - Store the active keyword field restriction alongside `currentSearchRequest` (or keep it on `currentSearchRequest.restrictSearchTo` with a dedicated action so toggling/resetting updates it cleanly without wiping `query`/`filter`).
- **`web/src/components/search/SearchInput.tsx`**
  - Pass `mediaType?: MediaSourceContentType` prop down to `SearchFieldRestrictMenu`.
  - Wire `mediaType` at the call sites that have a single library/source type:
    - `web/src/routes/media_sources_/$mediaSourceId/libraries_.$libraryId.tsx` (`library.mediaType`)
    - `web/src/components/channel_config/ProgrammingSelector.tsx` (`selectedLibrary.view.mediaType` for imported libraries; `selectedServer.mediaType` for local sources)
    - `web/src/routes/media_sources_/$mediaSourceId/index.tsx` (`mediaSource.type === 'local' ? mediaSource.mediaType : undefined`)
    - Leave `undefined` on `web/src/routes/search.tsx` and `web/src/routes/library/smart_collections/$id.tsx`.
  - Show a subtle active indicator (e.g., colored icon or badge) on the `<FilterList />` button when the selection differs from unrestricted/all.
  - Clean up the unused `keywordSearch` state (`SearchInput.tsx:135, 240-246`).
- **`web/src/routes/__root.tsx`**
  - Add an optional `fields` search param to `searchQuerySchema` (comma-separated `KeywordSearchField`s, parsed/validated with Zod and `.catch(undefined)`).
  - Merge into `currentSearchRequest` instead of replacing it when `query` is absent so navigating or reloading preserves `restrictSearchTo`.
- **`web/src/helpers/searchBuilderConstants.ts`**
  - Add `season_title` (`parent.title`) to `SearchFieldSpecs` for `['shows']` libraries if exposing it in the visual filter builder alongside `show_title`.

### 4. Smart collections (PR 2, stacked on PR 1)

- **`server/src/db/schema/SmartCollection.ts` + Drizzle migration**
  - Add nullable `searchFields: text('search_fields')` column storing a JSON-serialized `KeywordSearchField[]` (`null` means unrestricted / full `searchableAttributes`, preserving existing collections' behavior).
  - Generate migration via `pnpm drizzle-kit generate` (follow `.agents/skills/new-migration/SKILL.md`).
- **`types/src/schemas/collectionsSchema.ts` & `server/src/api/smartCollectionsApi.ts`**
  - Add optional/nullable `searchFields: z.enum(KeywordSearchFields).array().min(1).nullish()` to `SmartCollection`, create, and update schemas.
- **`server/src/db/SmartCollectionsDB.ts`**
  - Serialize/deserialize `searchFields` in `convertSmartCollectionDao`, `insert`, and `update` (validating with Zod on read and warning/falling back to `undefined` on corrupt JSON).
  - In `materializeSmartCollection`, pass `restrictSearchTo: resolveRestrictSearchFields(parsedSearchFields)` into `this.searchService.search('programs', ...)`.
- **`web/src/components/smart_collections/CreateSmartCollectionDialog.tsx` & `web/src/routes/library/smart_collections/$id.tsx`**
  - Pass current `restrictSearchTo` from `SearchInput` into `CreateSmartCollectionDialog` and persist it on create/update.
  - On `/library/smart_collections/$id`, hydrate `searchRequest.restrictSearchTo` from `smartCollection.searchFields` and pass it into `SearchInput` so the menu and grid match the materialized collection.

### 5. Docs, generated clients, and tests

- **Generated code:**
  - `cd server && pnpm generate-openapi`
  - `cd web && pnpm generate-client`
- **Documentation:**
  - Update `docs/configure/library/smart-collections.md` to document keyword field selection, default fields, low-ranked genre/studio/tag matches when unrestricted, and the new `season_title` filter field.
- **Unit tests:**
  - `types` / `shared`: `KeywordSearchFields` validation (rejects `[]` and unknown field names), `season_title` parsing and `virtualFieldToIndexField` round-trip in `shared/src/util/searchUtil.test.ts`.
  - `server`:
    - `resolveRestrictSearchFields` maps every `KeywordSearchField` to the exact `ProgramSearchDocument` path and deduplicates.
    - `MeilisearchService` `convertProgramToSearchDocument` and `convertPartialProgramToSearchDocument` populate `plot` for movies (and leave `plot` untouched when omitted in partial updates).
    - `syncIndexSettings` sends the expected `searchableAttributes` order.
    - `facetSearch` works against Meilisearch with `searchableAttributes` configured.
    - (PR 2) `SmartCollectionsDB` round-trips `searchFields` and passes resolved `restrictSearchTo` in `materializeSmartCollection` (with `null` leaving `restrictSearchTo` undefined).
  - `web`:
    - `SearchFieldRestrictMenu` unit test: no duplicate React keys, defaults exclude Summary, last checked group is disabled, Reset restores defaults, Select All selects visible groups, `mediaType: 'movies'` hides Show/Artist and Season/Album.
- **E2E (`e2e/tests/`):**
  - Add a Playwright test (or step in the route sweep) that opens the restrict-fields menu on `/search` and toggles options, ensuring zero console errors / React key warnings and valid search API responses.

## Delivery

| PR               | Steps            | Size           | Migration |
| ---------------- | ---------------- | -------------- | --------- |
| 1                | 1, 2, 3, 5       | ~350–450 lines | No        |
| 2 (stacked on 1) | 4, plus its docs | ~150–200 lines | Yes       |

Both PRs go to `main` and ship in the same release. Otherwise the smart collection page would show default fields while the collection searches all of them.
