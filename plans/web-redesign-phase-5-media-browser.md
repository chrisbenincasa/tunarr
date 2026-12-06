# Web Redesign — Phase 5 (Media Browser)

> **Status (12/06/2026):** Draft plan. The media browser mock was agreed on 11/30/2026 (`https://claude.ai/artifact/Gv7eY9V3y7mAv88a4qSMX7`). Next step is maintainer review of the open questions before PR 1 starts.

## Scope

Phase 5 rebuilds the media browser screens on the Tunarr component layer in `web/src/components/ui/`.

- **Routes in scope** are Add Media (channels, playlists, and filler lists), media source libraries, media source browse, global search, smart collection detail, trash's deferred program grid, and media details.
- **Settled decisions** stay fixed across every PR in this phase.
  - `MediaGrid` follows the app-wide density setting. Comfortable renders a poster or landscape card grid, Dense renders a `DataTable`, and phones always render a two-column poster grid. The grid/list toggle (`ProgramViewToggleButton.tsx`) is deleted.
  - `MediaFilterBar` (keywords, filter chips, and a live query preview with `Edit as text`) replaces both existing search builders. Those are the DSL text builder (`SearchInput.tsx` and `SearchFilterBuilder.tsx`, toggled by `SearchInputToggle.tsx`) and the point-and-click builder (`PointAndClickSearchBuilder.tsx` and its node components). The mock's callout confirms these are the exact two controls it replaces.
  - Add Media drills into shows, seasons, and episodes with breadcrumbs instead of opening `InlineModal` inside the grid.
  - Add Media uses a floating selection bar that matches Phase 4's `SaveBar` (`#2608`, in review).
  - Views take data as props and thin wrappers fetch it. Every new primitive and pattern gets Storybook stories before a page uses it.
  - All new forms and dialogs use TanStack Form. Every React Hook Form instance on these pages moves to TanStack Form or is deleted during this phase.
  - Search filters are built as structured `SearchFilter` ASTs, never by joining strings. Scope uses `search.makeLibraryIdFilter` and `search.makeMediaSourceIdFilter`. DSL previews use `search.searchFilterToString` with `grouped: true` on compound `or` groups. `MeilisearchService` does not change to suit a caller.
  - Rebuild PRs change layout and the view/data split. They keep query hooks, query keys, and invalidations unchanged.

## Components

Phase 5 reuses `FilterChip`, `PageHeader`, `EmptyState`, `MonoText`, `StatusPill`, `KeyHint`, and `DataTable` from `web/src/components/ui/`, plus `SectionTabs`, `SectionPanel`, `SaveBar`, and `Inspector` from Phase 4.

### New and extended patterns

| Component | Location | Outline of props | Stories | Bans / legacy changes |
| --- | --- | --- | --- | --- |
| `FloatingActionBar` | `web/src/components/ui/patterns/FloatingActionBar/` | `visible`, `aria-label`, `title`, `subtitle`, `error`, `actions`, `layout` | Default, with error, with subtitle, dense, phone | None (shared fixed bottom shell extracted from Phase 4 `SaveBar`) |
| `MediaSelectionBar` | `web/src/components/ui/patterns/MediaBrowser/` | `programCount`, `pickCount`, `totalDurationMs`, `reviewOpen`, `adding`, `onToggleReview`, `onClear`, `onAdd`, `layout` | Single pick, bulk picks, review open, adding, phone | None (wraps `FloatingActionBar`) |
| `DataTable` extension | `web/src/components/ui/table/DataTable.tsx` | Adds optional `hideToolbar` and `hidePagination` booleans | Bare table, dense selection table | Keeps the existing MUI `Table*` ban intact for `MediaGrid` and `MediaStreamInfo` |
| `MediaCard` | `web/src/components/ui/patterns/MediaBrowser/` | `item`, `aspect` (`portrait` \| `landscape` \| `square`), `mode` (`open` \| `pick`), `pickState` (`off` \| `selected` \| `inherited`), `inheritedLabel`, `onOpen`, `onTogglePick` | Show, movie, episode, season, selected, inherited, missing artwork, long title | None |
| `MediaGrid` | `web/src/components/ui/patterns/MediaBrowser/` | `items`, `columns`, `mode`, `pickState`, `onOpen`, `onTogglePick`, `totalCount`, `sort`, `sortOptions`, `onSortChange`, `headerActions`, `hasMore`, `loadingMore`, `onLoadMore`, `loading`, `empty`, `error`, `layout` | Comfortable grid, dense table, pick mode, grouped sections, loading, empty, error, long titles, phone | Deletes `ProgramViewToggleButton.tsx` (removes it from the `ToggleButtonGroup` legacy list) |
| `MediaFilterBar` | `web/src/components/ui/patterns/MediaFilterBar/` | `keywords`, `onKeywordsChange`, `restrictControl`, `facets`, `activeFilters`, `onToggleValue`, `onClearFacet`, `onAddFacet`, `queryPreview`, `mode` (`chips` \| `text`), `textValue`, `textError`, `onModeChange`, `onTextChange`, `onTextSubmit`, `canUseChips`, `extraAction` | Empty, active chips, panel open, text mode, parse error, read-only text fallback, with Save as Smart Collection, phone | Deletes `SearchInputToggle.tsx` (removes it from the `ToggleButtonGroup` legacy list) |
| `MediaSourceRail` | `web/src/components/ui/patterns/MediaBrowser/` | `groups` (sources with libraries and `scanned` flag), `selectedId`, `showPlaylists`, `onSelect`, `layout` | Desktop rail, unscanned library badge, playlists selected, phone dropdown | None |
| `SelectionInspector` | `web/src/components/ui/patterns/MediaBrowser/` | `picks`, `programCount`, `totalDurationMs`, `onRemove`, `onClearAll`, `onClose`, `layout` | Populated list, long titles, phone full-view | Deletes `SelectedProgrammingList.tsx` (removes the `AppShell` `Drawer` legacy exemption) |
| `MediaDetails` pieces | `web/src/components/ui/patterns/MediaDetails/` | `MediaHero`, `KeyValueList`, `EpisodeList`, `CastGrid`, `MediaStreamInfo` (tables via `DataTable` with `hideToolbar` and `hidePagination`) | Show hero with season chips, episode hero with prev/next, movie hero, stream info tables, empty summary, phone | Deletes `ProgramDetailsDialog.tsx` (removes it from the `Tabs` legacy list once Phase 4 PR 1 lands) |

- Every story runs in both color schemes and both densities through Storybook's toolbar, plus a phone-width story where layout changes below `sm`.
- No new MUI ban rule is required for Phase 5. The existing `no-restricted-imports` rules in `web/.oxlintrc.json` already ban `ToggleButtonGroup`, `ToggleButton`, `AppBar`, `Drawer`, `SwipeableDrawer`, `BottomNavigation`, `Table*`, `material-react-table`, and (in PR #2608) `Tabs` and `Tab`.
- Phase 5 removes five files from the `web/.oxlintrc.json` legacy exemption list as their PRs land (`ProgramViewToggleButton.tsx`, `SearchInputToggle.tsx`, `ProgrammingSelector.tsx`, `SelectedProgrammingList.tsx`, and `ProgramDetailsDialog.tsx`).

## Pages

Every media browser route splits into a pure view component (props only, with stories) and a thin data wrapper (route or page) that owns TanStack Query hooks, mutations, and router navigation.

| Route(s) | View component | Data wrapper | Query hooks and mutations kept unchanged | Form / store notes |
| --- | --- | --- | --- | --- |
| `/channels/$channelId/programming/add`, `/library/playlists/new/programming`, `/library/playlists/$showId/programming`, `/library/fillers/new/programming`, `/library/fillers/$fillerId/programming` | `AddMediaView` in `web/src/components/media-browser/` | `ProgrammingSelectorPage` and the 5 route wrappers | `preloadChannelAndProgramming`, `preloadCustomShowAndProgramming`, `preloadFillerAndProgramming`, `useMediaSources`, `useMediaSourceLibraries`, `useCustomShows`, `customShowProgramsQuery`, `useInfiniteQuery(['programs', 'search', ...])`, `enumerateSyncedItems`, `useAddSelectedItems` (`getApiProgramsByIdDescendants`) | Deletes `SearchInput` RHF form. Removes `LibraryProgramGrid`'s `useEffect` that copied pages into `knownMediaByServer` (`plans/frontend-audit-plan.md` C2/C5). |
| `/media_sources/$mediaSourceId/libraries/$libraryId` | `LibraryBrowserView` in `web/src/components/media-browser/` | `web/src/routes/media_sources_/$mediaSourceId/libraries_.$libraryId.tsx` | `MediaSourceLibraryQueryOpts` (`getApiMediaLibrariesByLibraryIdOptions`), `useScanLibraryMutation`, `useLibraryScanState`, `useInfiniteQuery(['programs', 'search', ...])`, `useCreateSmartCollection`, `useUpdateSmartCollection` | Replaces `SearchInput` with `MediaFilterBar`. `CreateSmartCollectionDialog` moves from RHF to TanStack Form. |
| `/media_sources/$mediaSourceId` | `MediaSourceBrowserView` (shares `LibraryBrowserView`) | `web/src/routes/media_sources_/$mediaSourceId/index.tsx` | `getApiMediaSourcesByMediaSourceIdOptions`, `useInfiniteQuery(['programs', 'search', ...])` | Passes `search.makeMediaSourceIdFilter(mediaSourceId)` for scope. |
| `/search` | `SearchBrowserView` in `web/src/components/media-browser/` | `web/src/routes/search.tsx` and `__root.tsx` loader | `programSearchQueryOpts`, `useInfiniteQuery(['programs', 'search', ...])`, `useCreateSmartCollection`, `useUpdateSmartCollection` | Hydrates both `keywords` and `filter` from loader data instead of dropping keywords. |
| `/library/smart_collections/$id` | `SmartCollectionDetailView` (shares `SearchBrowserView` + `SaveBar`) | `web/src/routes/library/smart_collections/$id.tsx` | `getApiSmartCollectionsByIdOptions`, `programSearchQueryOpts`, `useUpdateSmartCollection` (`putApiSmartCollectionsByIdMutation`) | Disables program selection on this page. `EditSmartCollectionDialog` moves from RHF to TanStack Form. Dirty query edits bring up `SaveBar` to update the collection in place. |
| `/library/trash` | `TrashView` (rebuilt in Phase 3 `#2523`) | `TrashPage` | `useEmptyTrash` (`getApiTrashStatusOptions`, `deleteApiTrashMutation`, `postApiTrashCancelMutation`, SSE invalidation), `useInfiniteQuery(['programs', 'search', ...])` | Replaces `LibraryProgramGrid` with `MediaGrid` and wires `totalCount` into `TrashView`'s `EmptyState` (deferred from Phase 3). |
| `/media/$programType/$programId` | `ShowDetailView`, `MediaItemDetailView` (episode, movie, track, music video, other video), `ArtistDetailView` / `AlbumDetailView` in `web/src/components/media/` | `ProgramPage` (`web/src/pages/media/ProgramPage.tsx`) | `getApiProgramsByIdOptions`, `getApiProgramGroupingsByIdOptions`, `getApiProgramsByIdStreamDetailsOptions`, `useScanNow` (`postApiProgramsByIdScanMutation`) | Replaces `ProgramDetailsDialog` with `SectionTabs` (Overview, Stream info, Source). Keeps external link (`${backendUri}/api/programs/${uuid}/external-link`). |

- **State ownership** follows `plans/frontend-audit-plan.md`. Server results live only in TanStack Query, never mirrored into Zustand via `useEffect`. Filter state for a page lives in one local controller (or URL search params on `/search`), and `LibraryProgramGrid`'s `knownMediaByServer` sync disappears once `SelectionInspector` stores display metadata alongside each pick.
- **Libraries index (`/library`)** renders `MediaSourceLibraryTable` (`MaterialReactTable`) today. It is tracked under `plans/mrt-replacement.md` Phase 2 and is not drawn in the Phase 5 mock, so it stays out of Phase 5 unless the maintainer asks to fold it in.

## Filter chips

`MediaFilterBar` replaces both `SearchInput.tsx` / `SearchFilterBuilder.tsx` (DSL text) and `PointAndClickSearchBuilder.tsx` (tree builder) with one bar.

### AST mapping

The chip bar is a projection of a `SearchFilter` AST (`types/src/schemas/SearchRequest.ts`). A pure module (`web/src/components/ui/patterns/MediaFilterBar/filterChipModel.ts`) owns both directions of conversion and has full unit test coverage.

| Chip facet | `SearchFilter` representation | DSL preview (`search.searchFilterToString`) |
| --- | --- | --- |
| Single value (`genre`, `rating`, `type`, `studio`, `actor`, `director`, `writer`, `video_codec`, `audio_codec`, `audio_language`, `subtitle_language`, `tags`) | `{ type: 'value', fieldSpec: { key, name, type: 'faceted_string', op: '=', value: [v] } }` | `genre = "Science Fiction"` |
| Multiple values on one facet | Same node with `op: 'in'`, `value: [v1, v2]` | `genre in ["Science Fiction", "Drama"]` |
| Year decades (`1980s`, `1990s`) | `{ type: 'op', op: 'or', grouped: true, children: [{ type: 'value', fieldSpec: { key: 'originalReleaseYear', name: 'year', type: 'numeric', op: 'to', value: [1980, 1989] } }, ...] }` (single decade omits outer `or`) | `(year to [1980, 1989] OR year to [1990, 1999])` |
| Length buckets (`< 30m`, `30–60m`, `> 60m`) | `op: 'or'` with `grouped: true` over `duration` (`minutes`) `<`, `to`, `>` clauses using millisecond values | `(minutes < 30 OR minutes > 60)` |
| Library scope (on library and media source pages) | Composed outside user chips with `search.makeLibraryIdFilter(libraryId)` or `search.makeMediaSourceIdFilter(mediaSourceId)` in an outer `and` node | Omitted from the user query preview on a scoped library page; included when saving a smart collection from that page |

- **Query preview** displays `search.searchFilterToString(userFilter)` in `MonoText` underneath the chip row, or a muted placeholder when no filter is active.
- **Common chips** vary by context. Search and Smart Collection show `Type`, `Library`, `Genre`, `Year`, and `Rating`. A TV library shows `Genre`, `Year`, and `Rating`. A Movie library adds `Length`. `+ Filter` adds any remaining field from the search language registry (including `actor`, `director`, `writer`, `studio`, `release_date`, `added_date`, `audio_language`, `subtitle_language`, `video_codec`, `audio_codec`, `video_height`/`video_width`, and `video_dynamic_range`).
- **Sort control** sits in the results header and maps directly to `SearchRequest.sort` (`sortTitle:asc`, `originalReleaseYear:desc`, `originalReleaseYear:asc`, `addedAt:desc`). All four fields already exist in `ProgramsIndex.sortable`.

### Saved DSL strings and legacy queries

Smart collections store a DSL string in SQLite (`smart_collection.query`) and parse it back to `SearchFilter` on read. Deep links (`/search?query=...`) carry raw DSL text.

1. On load or when switching from `Edit as text` back to `Use chips`, the page parses the DSL string with `useSearchQueryParser().parseToSearchFilterOrNull`.
2. `filterToChips(filter)` checks whether the AST is a flat `and` of representable chip clauses (single value, `in`, decade `or`-of-`to`, or length `or`-of-ranges).
3. If representable, the bar opens in `chips` mode with those chips populated.
4. If the AST uses features chips cannot represent losslessly (nested `or` groups across different fields, `!=`, `not in`, `contains`, `starts with`, custom numeric/date bounds, or relative dates like `inthelast`), the bar opens directly in `Edit as text` mode with the exact DSL preserved and a short note explaining why `Use chips` is disabled. Queries authored in the old builders never lose clauses or silently rewrite.
5. In `Edit as text` mode, live syntax validation uses `useSearchQueryParser().getSearchExpression` and surfaces parse errors inline before submitting.

## Add Media drill-down

Add Media replaces the inline grid modal (`InlineModal`) and the media-source/library dropdowns with a source rail and breadcrumb drill-down.

### Navigation and selection model

- **Source rail** (`MediaSourceRail`) lists each configured media source grouped by server with its libraries underneath, plus a `Tunarr → Playlists` group (hidden when `entityType === 'custom-show'`). Libraries that have never been scanned show a warning tag and render an `EmptyState` with `Scan <Library> now` and `Library settings` actions. On phones, the rail collapses into a grouped `<Select>`.
- **Drill-down path** is local state (`path: DrillCrumb[]`) reset when the user switches source or library. Clicking a show opens its seasons; clicking a season opens its episodes. Clicking an artist opens albums; clicking an album opens tracks. Breadcrumbs (`TV Shows / Star Trek: TNG / Season 2`) jump back to any level.
- **Inherited selection** lives in a pure selection model (`web/src/components/media-browser/selectionModel.ts`).
  - Picking a show or season records that container key (`show:<uuid>`, `season:<uuid>`) and prunes any already-picked descendants of that container so items are never double-counted.
  - While an ancestor is picked, descendant checkboxes render checked and disabled with a tooltip naming the ancestor (`Included with <Show>`).
  - Each drill-down header offers a `Pick the whole show` / `Pick the whole season` toggle button bound to the current container key.
  - Each pick stores lightweight display metadata (`title`, `subtitle`, `programCount`, `durationMs`) captured at click time, eliminating the need for `SelectedProgrammingList` to look items up in `knownMediaByServer`.

### Narrow handoff to the lineup editor

Phase 6 rebuilds the channel, playlist, and filler lineup editors. Phase 5 keeps the boundary between Add Media and the editors narrow so Phase 6 can swap editors without touching Add Media.

- Keep `ProgrammingSelectionContext` (`entityType`, `onAddSelectedMedia`, `onAddMediaSuccess`, `onSourceChange`) as the sole contract between the 5 Add Media routes and `AddMediaView`.
- Keep `useAddSelectedItems` (`web/src/hooks/programming_controls/useAddProgramming.ts`) responsible for expanding picked containers via `getApiProgramsByIdDescendants`, deduplicating imported items with `dedupeImportedMedia`, invoking `onAddSelectedMedia`, clearing the selection, and navigating back.
- Do not change `channelEditor`, `customShowEditor`, or `fillerListEditor` store shapes in Phase 5.

## Selection bar

The redesign now has two distinct selection bars with different jobs.

| Bar | Location | Behavior | Stays or changes |
| --- | --- | --- | --- |
| `CollectionView` `SelectionBar` | `web/src/components/ui/patterns/CollectionView/SelectionBar.tsx` | Static inline bar above `DataTable` on collection pages (`/channels`). Always visible in table mode so `J/K/X/Enter` keyboard hints stay discoverable. | Stays unchanged for collection pages. |
| Phase 4 `SaveBar` | `web/src/components/ui/patterns/Form/SaveBar.tsx` (`#2608`) | Fixed floating bottom bar (`maxWidth: 760`, `surfaceRaised`, `borderStrong`, `radiusCard`, rise animation, clears `PhoneBottomBarHeight` on phones). Appears only when dirty. | Extract its visual container into `FloatingActionBar`. `SaveBar` becomes a thin wrapper with form change counts and `⌘S`. Smart collection detail reuses `SaveBar` (with an optional custom `title` prop for `"Query changed"`). |
| Phase 5 `MediaSelectionBar` | `web/src/components/ui/patterns/MediaBrowser/MediaSelectionBar.tsx` | Built on the same `FloatingActionBar` shell. Appears only when `pickCount > 0`. Shows program count, total runtime, pick count, `Review` / `Hide list` toggle, `Clear`, and primary `Add to lineup` button. | New in Phase 5. |

## PR breakdown

Each PR targets `main`, ships with Storybook stories and Vitest tests, and leaves the app working. **PR 1** starts once Phase 4 PR 1 (`#2608`, `SaveBar` and `SectionTabs`) merges (or extracts `FloatingActionBar` directly if PR 1 starts first).

| # | PR | Scope | Legacy list / files removed |
| --- | --- | --- | --- |
| 1 | **`MediaGrid` + `MediaCard` + Trash finish** | Extend `DataTable` with `hideToolbar` / `hidePagination`. Build `MediaCard` and `MediaGrid` with stories and unit tests. Wire `MediaGrid` into `TrashPage` and enable `TrashView`'s `EmptyState` using `totalCount`. | None yet (`LibraryProgramGrid` still serves other pages) |
| 2 | **`MediaFilterBar` + AST chip model** | Build `filterChipModel.ts` (round-trip `SearchFilter` ↔ chips + lossless text fallback) and `MediaFilterBar` with stories and unit tests. Add missing DSL fields (`subtitle_language`, `audio_language`, `video_dynamic_range`, `show_genre`, `show_studio`) to the field registry. | None yet |
| 3 | **Search, Library, Media Source, and Smart Collection pages** | Rebuild `/search`, `/media_sources/$mediaSourceId/libraries/$libraryId`, `/media_sources/$mediaSourceId`, and `/library/smart_collections/$id` on `MediaGrid` + `MediaFilterBar`. Extract `FloatingActionBar` from `SaveBar` and add `SaveBar` dirty-query editing to Smart Collection detail. Port `CreateSmartCollectionDialog` and `EditSmartCollectionDialog` to TanStack Form. | Removes `SearchInputToggle.tsx`, `SearchInput.tsx`, `SearchFilterBuilder.tsx`, `PointAndClickSearchBuilder.tsx`, `ProgramViewToggleButton.tsx` (after PR 4 if Add Media still uses them; otherwise in PR 4) |
| 4 | **Add Media rebuild (channels, playlists, fillers)** | Build `MediaSourceRail`, `MediaSelectionBar`, `SelectionInspector` (on Phase 4 `Inspector` shell), and `selectionModel.ts` with stories and unit tests. Rebuild `ProgrammingSelectorPage` and all 5 Add Media routes with show/season/episode drill-down while keeping `ProgrammingSelectionContext` and `useAddSelectedItems` unchanged. | Removes `ProgrammingSelector.tsx`, `SelectedProgrammingList.tsx` (clears the `AppShell` `Drawer` exemption), `SelectedProgrammingActions.tsx`, `CustomShowProgrammingSelector.tsx`, `LibraryProgramGrid.tsx`, `MediaItemGrid.tsx`, `MediaItemList.tsx`, `MediaGridItem.tsx`, `ProgramGridItem.tsx`, `ProgramListItem.tsx`, `SearchInput*`, `ProgramViewToggleButton.tsx` |
| 5 | **Media Details rebuild (`/media/$programType/$programId`)** | Build `MediaHero`, `KeyValueList`, `EpisodeList`, `CastGrid`, and `MediaStreamInfo` (on `DataTable`) with stories and unit tests. Rebuild `ProgramPage` using `SectionTabs` (Overview, Stream info, Source) and inline season chips on show pages. | Removes `ProgramDetailsDialog.tsx` (clears its `Tabs` legacy exemption) and legacy `programs/*` components |

## Tests

- **Storybook stories** cover every new primitive and pattern in `default`, `loading`, `empty`, `error`, and `long text` states across both color schemes, both densities, and phone width where layout changes. The Storybook Vitest add-on and `@storybook/addon-a11y` run in CI on every PR.
- **Vitest unit tests** ship with every PR.
  - `filterChipModel.test.ts` tests single-value, multi-value `in`, decade `or`-of-`to`, length buckets, `grouped: true` parenthesization via `search.searchFilterToString`, scope composition via `makeLibraryIdFilter` / `makeMediaSourceIdFilter`, and lossless fallback to text mode for unsupported ASTs (nested `or`, `!=`, `contains`, `inthelast`).
  - `selectionModel.test.ts` tests ancestor inheritance, descendant pruning on parent pick, disabled child state, count/duration totals, and clear-all behavior.
  - Component tests cover `MediaGrid` (comfortable vs dense vs phone), `MediaFilterBar` (chip toggle, clear, text edit error, mode switch), `MediaSelectionBar`, `SelectionInspector`, `CreateSmartCollectionDialog` / `EditSmartCollectionDialog` on TanStack Form, and each rebuilt page view.
- **E2E route sweep** (`cd e2e && pnpm e2e`) runs on every page PR against the seeded server.
  - All Phase 5 routes already exist in `e2e/tests/routes.ts` (`/search`, `/channels/$channelId/programming/add`, `/library/playlists/new/programming`, `/library/playlists/$showId/programming`, `/library/fillers/new/programming`, `/library/fillers/$fillerId/programming`, `/library/smart_collections/$id`, `/library/trash`, `/media/movie/$id`, `/media/episode/$id`, `/media/show/$id`, `/media_sources/$id`, `/media_sources/$id/libraries/$libraryId`).
  - Add targeted Playwright assertions for filter chip selection on `/search`, Add Media show → season → episode drill-down and selection bar handoff, and Media Details tabs on `/media/episode/$id`.
  - Attach side-by-side desktop (both densities) and phone screenshots from the story diff script to every page PR.

## Coordination

| Work item | Coordination needed |
| --- | --- |
| `plans/search-field-restriction.md` (#1538) | Replaces `SearchFieldRestrictMenu` with a 6-group multi-select menu (`Summary` off by default), adds `?fields=` URL sync in `__root.tsx`, adds `season_title`, and persists `searchFields` on smart collections in its PR 2. `MediaFilterBar` takes `restrictControl` as a slot so Phase 5 and `#1538` do not block each other. |
| PR #2593 (merged 12/06/2026) | `subtitle_language` (`subtitleLanguages`) now indexes embedded, external, and local sidecar subtitles. Phase 5 adds `subtitle_language` and `audio_language` to the `+ Filter` field registry because today's `SearchFieldSpecs` omits both. |
| Phase 4 (`#2608`, in review) | Adds `SaveBar`, `SectionTabs`, and `SectionPanel`, and bans MUI `Tabs`/`Tab` (putting `ProgramDetailsDialog.tsx` on the legacy list). Phase 4 PR 8 adds `Inspector`. Phase 5 PR 3 builds on `SaveBar`, PR 4 builds on `Inspector`, and PR 5 builds on `SectionTabs` and `SectionPanel`. |
| Phase 6 (`LineupEditor`) | Add Media keeps `ProgrammingSelectionContext` and `useAddSelectedItems` as a narrow handoff so Phase 6 can replace the lineup editor without changing Add Media. |
| `web/.oxlintrc.json` exemptions | `SelectedProgrammingList.tsx` stays exempt from the `AppShell` `Drawer` ban until PR 4 deletes it. `MediaSourceLibraryTable.tsx` stays exempt until `plans/mrt-replacement.md` Phase 2 ports `/library`. |
| `plans/frontend-audit-plan.md` | Rebuilt pages must not reintroduce `LibraryProgramGrid`'s `useEffect` sync into `knownMediaByServer` (C2/C5) or whole-object stale submits (C4). |

## Open questions

The agreed mock leaves these calls unsettled or conflicts with `main` or another active plan. Each needs a maintainer call before the PR that touches it.

1. **Keyword field restriction control (PR 2).** The mock draws a single-select `Search in` dropdown (`All fields`, `Titles`, `Summaries`), while `plans/search-field-restriction.md` (decided 10/18/2026) specifies a 6-group multi-select checkbox menu with Summary off by default. Should `MediaFilterBar` keep the 6-group menu from `plans/search-field-restriction.md`, or replace it with the mock's 3-option dropdown?
2. **Facet counts and unsupported facets without changing `MeilisearchService` (PR 2).** `POST /api/programs/facets/:facetName` does not accept free-text `query` keywords, does not resolve `library_name` (only base32 `libraryId` is filterable, and `facetSearch` skips `preprocessSearchFilter`), returns per-year counts (capped at 100 values) rather than decades, and returns raw millisecond counts for `duration` rather than length buckets. Without modifying `MeilisearchService`, which fallback do you want?
   - Option A shows `facetSearch` counts for supported string facets (`type`, `genre`, `rating`, `studio`, `subtitle_language`, and similar) scoped to active filters (ignoring keywords), derives `Library` chip options from `useMediaSources()` without counts, and renders static decade and length chips without counts.
   - Option B omits counts inside chip panels altogether until a dedicated server endpoint exists.
3. **Grouped results on `/search` and `/library/smart_collections/$id` (PR 3).** The mock groups results into Shows, Movies, and Episodes (one row each) with `Show all N` setting the `Type` filter. `POST /api/programs/search` returns a single flat paginated list (45 items per page), and `facetDistribution` is only returned when `query.query` is non-empty. Should Search and Smart Collection issue one small query per type (`limit: 8`) when no `Type` filter is set, or show a flat `MediaGrid` like `main` does today? If grouped, should music and video types (`artist`, `album`, `track`, `music_video`, `other_video`) get their own groups too?
4. **⌘K `"Search library for …"` landing state (PR 3).** On `main`, `paletteEntries.ts` navigates to `/search?query=title ~ "<term>"` (a filter chip), whereas the mock's Search page puts `"star"` in the Keywords box. Should ⌘K land in the Keywords box, or keep `title ~ "<term>"`?
5. **Show/season duration totals in `MediaSelectionBar` (PR 4).** The mock's selection bar shows total running time (`Xh Ym in all`) even when whole shows or seasons are picked. On `main`, `ProgramGrouping` search hits carry `childCount` but not total descendant runtime. Should `MediaSelectionBar` show runtime only when known (or omit runtime when containers are picked), or should we fetch/add duration metadata in a separate server PR?
6. **Add Media `Select all` scope (PR 4).** On `main`, `Select All` calls `enumerateSyncedItems` to select every matching item across all server pages. In the mock, `Select all N` selects the visible items. Should `Select all` keep server-side `enumerateSyncedItems` for all matching items, or select only the loaded items?
7. **Music and other-video coverage in Add Media and Media Details (PR 4 and PR 5).** The mock draws shows, seasons, episodes, movies, and bumpers, but does not draw `artist → album → track` drill-down or detail views for `artist`, `album`, `track`, `music_video`, and `other_video`. Should Phase 5 follow the same pattern for music (artist page with album chips like show page with season chips; track/music-video/other-video pages with Overview/Stream info/Source tabs) and `artist → album → track` drill-down in Add Media?
8. **Season route (`/media/season/$id`) and debug tools on Media Details (PR 5).** The mock folds seasons into the Show page and drops `ProgramDetailsDialog` (including its Raw JSON tab) and `ProgramOperationsMenu`'s `Troubleshoot` link.
   - Should `/media/season/$seasonId` redirect to `/media/show/$showId?season=$seasonId` so existing links keep working?
   - Should `Troubleshoot` and a `Raw JSON` (or `Copy JSON`) action stay in the `Source` tab or an overflow menu for debugging, or be removed?
9. **Libraries index (`/library`) timing.** `MediaSourceLibraryTable` at `/library` is the last Phase 2 MRT table in `plans/mrt-replacement.md` and is not drawn in the Phase 5 mock. Should it stay in `plans/mrt-replacement.md` as its own PR, or move into Phase 5?
