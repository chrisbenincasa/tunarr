# Web Redesign on a Tunarr Component Layer

> **Status (12/02/2026):** Partial. Phases 0 and 2 merged. Phase 3's pages all merged: `/channels` (#2414, #2421), the custom shows, filler lists, and smart collections pages (#2507), sources (#2516), tasks (#2519), logs (#2524), and trash (#2523). The trash program grid moves to Phase 5 with `MediaGrid`. `plans/mrt-replacement.md` Phase 1 merged in #2411. The forms, media browser, slot editors and infinite schedules mocks were all agreed on 11/30/2026 (see Decisions). Phase 4 started: PR 1 (form patterns and Settings → General) is in review in #2608. Phases 5–9 are not started.

## Why

- MUI's default look makes Tunarr feel dated. The old theme set only palette colors.
- The mocks change page layouts, not just colors. A theme alone cannot reach them (screenshots, 10/18/2026).
- So every page gets rebuilt. That is about 35 distinct screens behind 53 routes.
- The maintainer is not a designer. The rebuild has to make consistency the default, not something each page re-decides.

## Decisions

Decided 10/18–10/19/2026 unless a row gives a later date.

| Decision                       | Choice                                                                                            | Reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI framework                   | Stay on MUI 7                                                                                     | It keeps date pickers, accessible menus and dialogs, and forms integration. The dated feel came from the theme and layouts, not MUI itself.                                                                                                                                                                                                                                                                                                                                     |
| Component layer                | Tunarr components in `web/src/components/ui/`, plus a ban list of MUI components they replace     | Pages still import MUI plumbing (`Box`, `Stack`, `Typography`, `Button`, `TextField`, `Dialog`), styled by the theme. Pass-through wrappers add code without a design decision. The ban list stops pages from hand-rolling the designed patterns.                                                                                                                                                                                                                               |
| Visual direction               | "Hybrid" mocks: direction A's look with direction B's tools                                       | Chosen 10/18/2026. Canvas: https://claude.ai/artifact/MusrMMnDAuzxk2odbKhRhV (private)                                                                                                                                                                                                                                                                                                                                                                                          |
| Density                        | One app-wide setting, Comfortable or Dense                                                        | Comfortable means visual layouts (cards, poster rows). Dense means tables and tight spacing. Patterns may change their layout by density, not just their sizes. Below `sm`, patterns always use the Comfortable layout, and density still sets sizes. Set in Web Settings and persisted with the theme state. No per-table or per-page toggles.                                                                                                                                 |
| Tokens                         | `web/src/themeTokens.ts`, consumed by `web/src/theme.ts`                                          | Colors per scheme, two fonts, one size table per density                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Fonts                          | IBM Plex Sans (variable) and IBM Plex Mono (400, 500, 600) via `@fontsource`                      | Self-hosted, so offline installs work. Mono is for channel numbers, times and durations. Chosen 10/19/2026 from six pairings on the canvas. Plus Jakarta Sans read as generic generated UI, and Plex reads as a technical tool.                                                                                                                                                                                                                                                 |
| Component workbench            | Storybook 10 with the React + Vite builder                                                        | Builds components in isolation, in every state, in both schemes and densities                                                                                                                                                                                                                                                                                                                                                                                                   |
| Data split                     | View components take data as props. Thin wrappers fetch it.                                       | Views become easy to story, test and reuse. Today many components call query hooks inside.                                                                                                                                                                                                                                                                                                                                                                                      |
| Tables                         | The `DataTable` wrapper from `plans/mrt-replacement.md`, in `components/ui/table/`                | TanStack Table v9 owns the state and MUI `Table*` only draws the HTML. It's built now, in parallel with Phases 1 and 2, and styled once to the dense collection mock. Its tables follow the app-wide density.                                                                                                                                                                                                                                                                   |
| Slot editors                   | In scope                                                                                          | Legacy schedules stay after infinite schedules ship, and an unrestyled screen would look broken                                                                                                                                                                                                                                                                                                                                                                                 |
| Release                        | Each phase merges to `main` as it lands                                                           | Theme and shell changes reach every page first, so the gap between rebuilt and old pages stays small. This fits the `main`/`dev` rule in `CLAUDE.md`, because each PR is a small-to-medium change that leaves the app working and needs no prerelease iteration.                                                                                                                                                                                                                |
| App shell                      | Top nav only, no left rail                                                                        | Chosen 10/19/2026 from the two shell mocks. Six sections leave the bar plenty of room. The canvas's "Top bar — how it degrades" board shows the collapse order.                                                                                                                                                                                                                                                                                                                 |
| Top-level sections             | Guide, Channels, Schedules, Library, Profiles, System. Settings sits at the right end of the bar. | Schedules holds infinite schedules and the slot library. Profiles holds Transcode configs and Stream selection, as on `main` since #1876, and phones reach it under More. The FFmpeg settings page drops its transcode configs table and links to Profiles instead (forms mock, 11/30/2026). Sources moves under Settings, which already has a Sources tab. Section pages show as a sub-tab row under the bar.                                                                  |
| Density control                | Settings → General only                                                                           | It is set once and rarely changed, so it does not earn space in the top bar. Color mode keeps a top-bar button.                                                                                                                                                                                                                                                                                                                                                                 |
| Form section layout            | One tab per section on any settings or edit page whose sections are unrelated                     | Chosen 10/20/2026. Stacking sections as cards on one scrolling page overwhelmed, and made unrelated settings look related. Settings → General gets Server, Logging, Backups and This browser. Channel edit gets General, Filler, Guide and Streaming. Tab dots mark changes and errors, and the `SaveBar` counts changes across all tabs. Mock: https://claude.ai/artifact/2PWVduEbpN1iW6E66uu8T7 (private)                                                                     |
| Section tab style              | Underline tabs, the same look as the Settings tab row                                             | Chosen 10/20/2026 over pills and a side list. One tab style across the app is simpler to learn and build. On phone the row scrolls sideways.                                                                                                                                                                                                                                                                                                                                    |
| Form library                   | TanStack Form for Phase 4 and later                                                               | Chosen 11/30/2026. Phase 4 builds `FormSection`, field rows and the `SaveBar` for TanStack Form. It is already a dependency and runs the transcode config forms. The React Hook Form forms (71 files on 11/30/2026) move to TanStack Form when the phase that rebuilds their page reaches them. No separate migration pass.                                                                                                                                                     |
| Stream selection conditions    | "Read, then edit"                                                                                 | Chosen 11/30/2026. Each condition reads as a plain line, and dropdowns open for one condition at a time. Today's rows of dropdowns are cramped on medium screens and hard to read. The Test panel collapses. Its × hides it, and "Test rules" in the page header brings it back with a dot when the rules changed since the last run. It starts open at 1280 px and wider, and the page remembers the choice. Mock: https://claude.ai/artifact/2PWVduEbpN1iW6E66uu8T7 (private) |
| Media browser                  | As drawn in the media browser mock                                                                | Agreed 11/30/2026. `MediaGrid` follows the app-wide density, FilterChips with a query preview replace both search builders, Add Media drills into seasons and episodes, and a selection bar works like the `SaveBar`. Mock: https://claude.ai/artifact/Gv7eY9V3y7mAv88a4qSMX7 (private)                                                                                                                                                                                         |
| Slot editors scope             | Keep both time slots and random slots                                                             | Chosen 11/30/2026. Movie slots are already gone, migrated to custom-show slots in #2235. The renames "Days to build" (for Days to Precalculate) and "Pick filler: When it airs / When the schedule builds" (for Lazy / Eager) stay. Mock: https://claude.ai/artifact/SbCbseYQMtThfY5GhSKbae (private)                                                                                                                                                                           |
| Rebuild each cycle             | Shown in both slot editors, on by default                                                         | Chosen 11/30/2026, matching `main` (#2312, #2567). With it on, Days to build becomes Preview length, because the lineup never runs out. On-demand channels can't rebuild, so the switch turns off there and says why.                                                                                                                                                                                                                                                           |
| Weights                        | Relative in the random slots and infinite schedule editors                                        | Chosen 11/30/2026. Each weight counts against the others and shows as a share of picks, so moving one never moves the rest. The Keep weights at 100% switch (today's Lock Weights) is removed, and its rename goes with it.                                                                                                                                                                                                                                                     |
| Private copy of a library slot | Changes this schedule only                                                                        | Chosen 11/30/2026. "Make a private copy" detaches the slot for the current schedule, and other schedules keep the library slot. Infinite schedules mock: https://claude.ai/artifact/Nwxu9d6csn6jQtXDhP3e3M (private)                                                                                                                                                                                                                                                            |
| Cyclic shuffle preset          | Matches cyclic shuffle on `main`                                                                  | Fixed 11/30/2026 because the mock had it backwards. Shows come up at random, one episode per turn, and each show's episodes play in order from a random start (`docs/configure/scheduling/cyclic-shuffle.md`).                                                                                                                                                                                                                                                                  |
| Phone page heading             | Dropped on phones                                                                                 | Chosen 11/30/2026 for every page type. The phone top bar already names the page, so the big heading repeats it.                                                                                                                                                                                                                                                                                                                                                                 |

## Ban list

- A `no-restricted-imports` rule in `web/.oxlintrc.json` blocks MUI components that have a Tunarr replacement, outside `components/ui/`.
- The PR that adds a replacement bans the MUI component in the same commit.
- Files that already use it go on a legacy list, as an `overrides` entry that turns the ban off for them. Each page rebuild removes its own files.
- If a banned component has a second use the replacement doesn't cover (a `Chip` used as a filter tag, say), add a second primitive rather than narrowing the ban.
- Examples: `Chip` (`StatusPill`), `Table*` and MRT (`DataTable`), `AppBar`/`Drawer`/`BottomNavigation` (`AppShell`), `ToggleButtonGroup` (`Segmented`), `Tabs`/`Tab` (`SectionTabs`).

## Layers

Each layer has stories before the layer above uses it.

| Layer      | Examples                                                                                         | Where                        |
| ---------- | ------------------------------------------------------------------------------------------------ | ---------------------------- |
| Tokens     | colors, fonts, radii, density sizes                                                              | `themeTokens.ts`, `theme.ts` |
| Primitives | `StatusPill`, `MonoText`, `KeyHint`, `PageHeader`, `Segmented`, `FilterChip`, `EmptyState`       | `components/ui/`             |
| Patterns   | `AppShell`, `CollectionView`, `FormSection`, `MediaGrid`, `LineupEditor`, `Inspector`, `SaveBar` | `components/ui/patterns/`    |
| Pages      | route components assembled from patterns                                                         | `routes/`, `pages/`          |

## Page types

| Type            | Screens | Routes                                                                                                                                                                                                    |
| --------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App shell       | all     | top nav, ⌘K search, color mode, Settings                                                                                                                                                                  |
| Collection      | ~9      | `/channels`, `/library/custom-shows`, `/library/fillers`, `/library/smart_collections`, `/library/trash`, `/media_sources`, `/settings/sources`, `/system/tasks`, `/system/logs` (table at every density) |
| Form / settings | ~14     | channel new/edit, custom show and filler new/edit, `/settings/*` tabs, `/settings/ffmpeg/$configId`                                                                                                       |
| Lineup editor   | 3       | `/channels/$id/programming`, custom show and filler `programming`                                                                                                                                         |
| Slot editors    | 2       | `/channels/$id/programming/slot-editor`, `time-slot-editor`                                                                                                                                               |
| Media browser   | ~4      | `programming/add`, `/media_sources/$id/libraries/$libraryId`, `/search`, `/media/$programType/$programId`                                                                                                 |
| One-offs        | ~6      | `/guide`, `/channels/$id/watch`, `/welcome`, `/system`, `/system/debug`, `/system/troubleshoot`                                                                                                           |

## Storybook

- Lives in `web/.storybook/`. Stories sit next to their component as `*.stories.tsx`.
- Run with `cd web && pnpm storybook`. Build with `pnpm build-storybook`.
- It reuses `web/vite.config.ts`, so path aliases, Lingui and SVG imports work the same as in the app.
- A global decorator wraps every story in the app providers: the MUI theme, Lingui and the date adapter.
- Toolbar controls switch color scheme (light or dark) and density (comfortable or dense) for all stories at once.
- Every primitive and pattern has stories for these states where they apply:
  - default
  - loading, empty, error
  - long text (a 60-character channel name, a 4-digit channel number)
  - both densities and both schemes (through the toolbar)
- Components that cannot split from their data use `msw-storybook-addon` to fake API responses. This is the exception.

## Testing

| Check                      | What it catches                                      | When                                                                                                                                                                                                                                                          |
| -------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storybook Vitest add-on    | A story that throws or fails a play function         | Phase 0, in CI with the web tests                                                                                                                                                                                                                             |
| `@storybook/addon-a11y`    | Contrast and role violations against WCAG AA         | Phase 0, in the Vitest run with `a11y.test: 'todo'`, so violations warn and never fail CI. Review the warnings as primitives land. Switching to `'error'` is a later decision.                                                                                |
| Story diff against `main`  | Unintended visual change from a token or theme edit  | Phase 0 adds it. Run on demand, locally. A script builds Storybook from `main` and from the branch, screenshots every story on the same machine in both schemes and densities, and writes an HTML report of the stories that changed. No committed baselines. |
| `e2e/` route sweep         | A rebuilt page that errors against the seeded server | Every page PR, unchanged                                                                                                                                                                                                                                      |
| Side-by-side with the mock | A page that drifts from the agreed design            | Every page PR attaches screenshots of both densities, taken by the story diff script                                                                                                                                                                          |

## Phases

Each phase is one or more PRs against `main`. Each PR leaves the app working.

### Phase 0. Foundation

- Tokens, theme, density setting and self-hosted fonts. Done on branch.
- Density reaches the MRT tables through `useStoreBackedTableSettings`. Done on branch, and temporary until `DataTable` replaces MRT.
- Storybook with the provider decorator and the scheme and density toolbar.
- First primitives with stories: `StatusPill`, `MonoText`, `PageHeader`.
- Then `Segmented` (bans `ToggleButtonGroup` and `ToggleButton`), `KeyHint` and `EmptyState`. `EmptyState` has no mock yet, so its stories are the reference. Multi-select toggle groups use `FilterChip`, the multi-select primitive. `TrashPage` left the legacy list by switching to it.
- The Vitest add-on, the a11y add-on (warnings only) and the story diff script.

### Phase 1. Mocks for the remaining page types

- Mock on the canvas, in both densities: app shell, form/settings, media browser, slot editors, and each one-off.
- Add a phone-width frame for every page type, including the existing collection, lineup editor and guide mocks.
- The app shell was mocked twice, top nav only and top nav plus a left rail, and compared side by side. Top nav only won on 10/19/2026.
- Collection, lineup editor and guide mocks exist already.
- Phase 1 does not gate the later phases. Each phase needs its own page type's mock agreed before it starts. Mocking stays one phase ahead, so the next mock is agreed before the current phase ends. The shell mock gates Phase 2.
- The first time a shared pattern appears (`SaveBar`, `Inspector`, `FormSection`), mock it against every page type that uses it.
- The forms, media browser, slot editors and infinite schedules mocks were agreed on 11/30/2026. Decisions lists their links and calls.

### Phase 2. App shell

- `AppShell` with top navigation, ⌘K search, color mode and Settings. Density stays in Settings → General.
- Sections are Guide, Channels, Schedules, Library, Profiles and System. Library, Profiles, System, Schedules and Settings show their pages as a sub-tab row.
- Sources moves into Settings as its second tab. `/media_sources` redirects there.
- The Schedules section appears when the infinite schedules web pages land (`architecture/infinite-schedules/README.md`, phase 7).
- The bar degrades in a fixed order as it narrows. The search pill becomes an icon below about 1000 px, then the wordmark drops, then sections that don't fit move under More from the right. The active section always stays visible.
- Replaces the left drawer and `TopBar` on every route at once.
- ⌘K matches nav pages, settings tabs, channels, custom shows, filler lists and smart collections by name, all from data the app already loads. Its last row, "Search library for '…'", opens `/search` with a query built by the structured `SearchFilter` builder. Inline program results are out of scope for now.
- Phone layout keeps a bottom nav bar with five items: Guide, Channels, Schedules, Library and More (Profiles, System, Settings). Section pages show as a chip row.

Built on `feat/app-shell` (10/19/2026):

- Views live in `web/src/components/ui/patterns/AppShell/`. Data wrappers live in `web/src/components/shell/`. The nav tree is `useShellNav.tsx`, so Schedules is one more entry in `sections`.
- Settings is a gear icon at the right end of the bar.
- XMLTV/M3U copy, Docs, GitHub, Discord and the version line moved from the old `TopBar` into one help menu, a "?" button beside color mode. The phone header has the same button.
- System keeps the health-check badge.
- Library gained a Libraries tab (`/library`) that the mock doesn't show. System tabs follow the mock order: Status, Tasks, Logs, Debug, Troubleshoot.
- The phone layout starts below MUI's `sm` breakpoint (600 px). The bottom bar shows up to five items and folds the rest under More.
- `no-restricted-imports` in `web/.oxlintrc.json` bans `AppBar`, `Drawer`, `SwipeableDrawer` and `BottomNavigation` outside `components/ui/`. `SelectedProgrammingList.tsx` is exempt until its page is rebuilt.
- Page sticky offsets still use the fixed 64 px `TopBarPadddingPx`. The dense bar is shorter, so dense pages show a small gap under sticky headers.

### Phase 3. Collection pages

- Needs `DataTable` from `plans/mrt-replacement.md` Phase 0. That phase runs in parallel with Phases 1 and 2.
- `CollectionView` switches between cards (Comfortable) and a table (Dense). It holds the bulk-selection bar and keyboard hints.
- Pilot is `/channels`, which also needs a "now playing" field per channel. `GET /api/channels/all/lineups?from=<now>&to=<now>` supplies it in one call. It reads the in-memory guide cache (`TvGuideService.getChannelLineup`), so it needs no new endpoint.
- Then the other collection routes.

Built on `feat/collection-view` (11/01/2026):

- `CollectionView` lives in `web/src/components/ui/patterns/CollectionView/`. It takes `items`, `renderCard` and a `table` element, and picks one from the density. `collectionLayout()` holds the rule, and phones always get cards.
- `/channels` splits into `ChannelsView` (props only, with stories) and `ChannelsPage` (data). Both live under `web/src/components/channels/` and `web/src/pages/channels/`.
- `ChannelCard` shows the now-playing program's artwork. It falls back to the channel icon when the art is missing or fails to load.
- `useChannelsNowPlaying` reads `GET /api/channels/all/lineups` with `from` and `to` set to the same instant. It refetches when the first current program ends and recomputes progress every 30 seconds. The guide returns no artwork, so `programArtworkUrl` builds the URL from the program and its show. `ChannelNowPlayingCard` uses the same helper.
- The pilot keeps today's behavior. Row selection, the bulk bar, J/K/X/Enter navigation and the All/Streaming/Stealth filter come in the next PR (decided 11/01/2026).
- The mock's phone frame for collections was never drawn. Phones use the Comfortable card grid in one column.
- The table parity spec runs Channels at dense density, because Comfortable shows cards.

Built on `feat/channels-bulk`, stacked on `feat/collection-view` (11/02/2026):

- `DataTable` registers row selection. `selectColumn()` adds row checkboxes and a page checkbox. Its clicks never reach the row.
- `DataTable`'s `keyboardNavigation` prop turns on J/K to move, X to select and Enter to open. The keys work from the page body or inside the table, never while typing in a field.
- `SelectionBar` in `CollectionView/` shows the count, the bulk actions, Clear and the key hints. It always shows in the table layout, so the hints stay visible.
- The All/Streaming/Stealth filter applies to cards and table. "Streaming" means someone is watching, the same rule as the header count. Changing the filter clears the selection.
- Selection and keyboard navigation exist only in the table. The card mock has no checkboxes.
- Bulk Export M3U links to `/api/channels.m3u?channels=1,4,7`. That param builds an uncached playlist of just those channels. Selected stealth channels are included when basic auth is off or the request carries valid credentials, because the route itself is public. The `download` flag makes the server send the playlist as an attachment.
- Bulk duplicate and delete run one channel at a time and report failures in one toast.

Built on `feat/custom-shows-collection` (11/09/2026):

- `/library/custom-shows` splits into `CustomShowsView` (props only, with stories) in `web/src/components/custom-shows/` and `CustomShowsPage` (data).
- The list endpoint returns no artwork, so `CustomShowCard` has no hero image. It shows the name, program count, total runtime, a sync pill for linked playlists, Edit and Delete.
- The table gains a Duration column, so both layouts show the same facts.
- The view owns the delete confirmation. The page only runs the mutation.
- No bulk selection yet. Bulk delete is the only candidate action, so whether it earns a follow-up PR is still open.
- The page header drops the explainer paragraph. The empty state carries it instead.
- The `# Programs` range filter sits in the page header (`HeaderRangeFilter`), so it filters the cards and the table alike. Its value lives in the table's filter state, so it survives a switch between densities. Filters are not saved across reloads. The column sets `filterInHeader`, which keeps `DataTable` from drawing a second copy in its filter row. The Name filter and search controls stay in the table, but the cards honor their values too, because they show the table's filtered rows. The header filter hides with the `# Programs` column unless it holds a value. `/library/fillers` uses the same header filter.
- User-facing text says "Playlists" and links go to `/library/playlists`, both from the rename in PR #2513. Code names stay `CustomShow*`.

Built on `feat/fillers-collection` and merged into `feat/custom-shows-collection` as PR #2511 (11/09/2026):

- `/library/fillers` splits the same way, into `FillerListsView` and `FillerListCard` in `web/src/components/fillers/` and `FillerListsPage` (data).
- A filler list has only a name and a program count, so its card shows those plus Edit, Assign and Delete.
- `AssignFillerToChannelsDialog` fetches channels itself, so it stays in the page. The view reports which list to assign.

Built on `feat/smart-collections-collection`, stacked on `feat/fillers-collection` (11/09/2026):

- `/library/smart_collections` splits into `SmartCollectionsView` and `SmartCollectionCard` in `web/src/components/smart_collections/` and `SmartCollectionsPage` (data). `SmartCollectionsTable` is gone.
- A smart collection has no item count, so its card shows the name and its query. Keywords show in quotes and the filter in mono. The table gains a Query column to match.
- `EditSmartCollectionDialog` fetches the collection itself, so it stays in the page.
- Rows now open the collection on click, like every other collection page. The old table only opened it from the View button.
- The e2e table spec runs CustomShows, FillerLists and SmartCollections at dense density, because Comfortable shows cards. The saved-MRT-settings test stores dense density for the same reason.

Built on `feat/media-sources-collection`, stacked on `feat/smart-collections-collection` (11/09/2026):

- `/settings/sources` splits into `MediaSourcesView` and `MediaSourceCard` in `web/src/components/settings/media_source/` and `MediaSourceSettingsPage` (data). The page keeps the four edit dialogs and the libraries dialog.
- The card shows the type logo, name, type, health pill, enabled-library chip and location. Remote sources add Refresh libraries and Edit libraries next to Edit and Delete.
- The page fetches every source's health with `useQueries` and hands the view a map, so the view needs no API. Both layouts show health as a `StatusPill` (Healthy, Unreachable, Checking). `MediaSourceHealthyTableCell` is gone.
- Local sources have no URL, so both layouts show the first folder and a "+N more" count. The table's URL column becomes Location.
- `AddMediaSourceButton` owns its own dialogs and Plex login, so the view takes it as an `addButton` slot. It shows in the header and the empty state.
- The page sits inside `SettingsLayout`, which keeps its Settings heading and `Paper` until Phase 4. `PageHeader` takes the place of the old in-paper heading.
- Rows open the source's browse page at `/media_sources/$mediaSourceId`, and the card title links there. Nothing on this page opened it before (decided 11/09/2026).
- The e2e table spec runs MediaSourceSettings at dense density too.
- `/library/trash` is skipped here. It renders `LibraryProgramGrid`, a grid of programs rather than a list of entities, so it gets its own rebuild below.

Built on `feat/tasks-collection`, stacked on `feat/media-sources-collection` (11/09/2026):

- `/system/tasks` splits into `TasksView` and `TaskCard` in `web/src/components/system/tasks/` and `TaskSettingsPage` (data). The page's separate phone list is gone, because `CollectionView` gives phones cards.
- The card shows the name, a status pill, the description, the last and next run, and Run now. Names are single CamelCase words, so the title offers a line break at each capital.
- The status pill reads Running, Scheduled or Manual only, from the scheduler's `running` flag and whether the task has a schedule. The table gains a Status column to match.
- Run now is a button in both layouts. The table's one-item Actions menu is gone.
- The table now saves its sort, hidden columns and page size like the other collection pages. The e2e table spec runs Tasks at dense density with persistence on, and waits on `ScanLibrariesTask`, which stays on the first page in every order the spec uses.
- The page sits inside `SystemLayout`, which keeps its System heading and `Paper` like `SettingsLayout`.
- Tasks have no detail page, so rows don't open anything.

Built on `feat/logs-collection`, stacked on `feat/tasks-collection` (11/11/2026):

- `/system/logs` is not a card page. Log lines have no identity or actions, people scan them down a time column, and new lines arrive at the top. The table shows at every density, and only phones get a list of entries. Mocks of cards, this table and a log console were compared on a canvas, and the user chose the table plus the console's pause toggle (11/11/2026). Canvas: https://claude.ai/artifact/44KbwQ3JL6tLGiyaFqV5JR (private)
- `SystemLogsView`, `LogEntry` (phone), `LogDetail` and `LogLevelPill` live in `web/src/components/system/system-logs/`. `web/.gitignore` ignores every folder named `logs`, so the folder can't use that name. `SystemLogsPage` keeps the `EventSource`, the 1,000-line buffer and the pause snapshot.
- Rows expand to show the line's `err` (type, message, stack) and its other fields, with a Copy raw line button. The old page dropped all of these.
- `DataTable` gains `renderDetail`, which draws a full-width row under each expanded row. `expandColumn()` adds the chevron. Row expanding is registered in `tunarrFeatures`, so any table can use it with `getRowCanExpand`.
- Pause freezes the lines on screen while the stream keeps filling the buffer. The header shows Live, or Paused with a count of new lines. Resume shows everything.
- `CollectionView` gains `equalRowHeights`, so an opened phone entry doesn't stretch the others. Its phone column is now `minmax(0, 1fr)`, because unbreakable text in a card widened the page past the screen.
- The e2e table spec gains a phone-width check for every ported page. `TranscodeConfigs` skips it, because its table already overflows by 275px at 390px.

Built on `feat/trash-page` in PR #2523 (11/09/2026):

- Trash lists programs, not entities, so it doesn't use `CollectionView`. Its grid is `LibraryProgramGrid`, shared with search and the library pages, and Phase 5 (`MediaGrid`) rebuilds it. This PR rebuilds only the page around the grid.
- `/library/trash` splits into `TrashView` (props only, with stories) in `web/src/components/library/` and `TrashPage` (data). The view takes the grid as `children`, so its stories use a placeholder box.
- `PageHeader` holds the Empty Trash button. The explainer paragraph shrinks to the header subtitle, and the breadcrumbs are gone.
- The type filter stays multi-select. It uses `FilterChip` from `components/ui/`, plus an All chip that clears the selection. `TrashPage` is off the `ToggleButtonGroup` legacy list.
- The drain shows in a token-styled panel with its count, a progress bar and Cancel. The bar turns to the warning color while cancelling.
- The page passes the view one `TrashDrain` state (`idle`, `starting`, `running` or `cancelling`) built from `useEmptyTrash`.
- An empty trash shows the grid's "Total hits: 0" line, not an `EmptyState`. The page would need the grid's result count, which `LibraryProgramGrid` doesn't expose, so the empty state waits for Phase 5.

### Phase 4. Forms and settings

- `FormSection`, field rows and a sticky `SaveBar`, built for TanStack Form (see Decisions).
- Settings and edit pages with unrelated sections put each section on its own tab (see Decisions), including Settings → General and channel edit. The section tabs use the underline style. The form stays one TanStack Form instance across tabs, so switching tabs keeps edits and one Save covers them all.
- All settings tabs, then the entity new/edit pages.
- Each page that still uses React Hook Form moves to TanStack Form when this phase rebuilds it. Later phases do the same for their own pages.
- New pages show a fixed Cancel and Create bar in place of the `SaveBar`, because nothing is unsaved yet.
- Stream selection keeps one ordered list of rules with no section tabs. Conditions use "Read, then edit", and the Test panel is a collapsible `Inspector`.

PR sequence. Each PR merges to `main` on its own.

| #   | PR                                                     | Adds                                                                                                                                                             | Bans / legacy list                                       |
| --- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1   | Form patterns + Settings → General                     | `FormSection`, `FieldRow`, `DisclosureRow`, `SectionTabs`, `SaveBar`, `useFormStatus`; `MuiSwitch` theme; General on Server, Logging, Backups, This browser tabs | Bans `Tabs`/`Tab`; drops `WebSettings`, `DarkModeButton` |
| 2   | XMLTV, HDHR, Features                                  | "Restore defaults" row action                                                                                                                                    | —                                                        |
| 3   | Scanner                                                | —                                                                                                                                                                | —                                                        |
| 4   | FFmpeg                                                 | Removes the old `SettingsLayout` heading and `Paper`                                                                                                             | —                                                        |
| 5   | Channel new/edit                                       | `CreateBar` (Cancel/Create)                                                                                                                                      | Drops `EditChannelForm` from the legacy list             |
| 6   | Custom show, filler list and smart collection new/edit | —                                                                                                                                                                | —                                                        |
| 7   | Transcode config                                       | —                                                                                                                                                                | Drops `TranscodeConfigSettingsForm`                      |
| 8   | Stream selection                                       | `Inspector`                                                                                                                                                      | —                                                        |

- Split point: if PR 1 grows too big, the patterns and their stories land first and General follows.
- Rebuilt settings pages set `staticData: { rebuiltSettingsPage: true }` on their route, so `SettingsLayout` skips its heading and `Paper` for them. PR 4 removes the old layout.
- Section tab state stays local, not in the URL. A search-param change would trip the unsaved-changes blocker.
- Pass the form's `defaultValues` to `useFormStatus`. The API `useForm` returns keeps a copy of its first-render options, so `form.options.defaultValues` goes stale after a save.

### Phase 5. Media browser

- `MediaGrid` and filters for Add Media, library views and search, plus the media details page.
- Mock agreed 11/30/2026: https://claude.ai/artifact/Gv7eY9V3y7mAv88a4qSMX7 (private).

### Phase 6. Lineup editor

- `LineupEditor` with poster rows (Comfortable), a table (Dense), the `Inspector` panel and the `SaveBar`.
- Shared by channel, custom show and filler programming.
- Coordinate with `plans/channels-lineup-lazy-loading.md`. Its server-side drafts change how the editor loads and saves, and they also ship on `main`.
- The `LineupEditor` view takes a window of rows, a total count, and edit callbacks (move, remove, add), not one full array. Today's wrapper serves it from the in-browser lineup. When drafts land, only the wrapper changes, and it reads pages from the server.
- Drafts add three UI pieces, each with its own stories. They are a "draft" badge on the channel, custom show and filler lists, a resume-or-discard banner in the editor, and a drafts list in Settings. Phase 3's collection cards leave room for the badge.

### Phase 7. Slot editors

- Time-slot and random-slot editors on the shared patterns.
- Mock agreed 11/30/2026: https://claude.ai/artifact/SbCbseYQMtThfY5GhSKbae (private). It adds the Rebuild each cycle switch and relative weights (see Decisions).
- The infinite schedules pages share these parts. Their mock is https://claude.ai/artifact/Nwxu9d6csn6jQtXDhP3e3M (private), and they ship with `architecture/infinite-schedules/README.md` phase 7.
- Coordinate with `plans/mrt-replacement.md` Phase 3, which ports their tables.

### Phase 8. One-offs

- Guide (comfortable and dense mocks exist), Watch, Welcome, and the System pages.

### Phase 9. Lock-in

- Every legacy list in the ban-list lint rule is empty. Delete the lists.
- Remove per-page `sx` colors that duplicate tokens.
- Update `.claude/.codebase-info/` and `CLAUDE.md` with the component layer rules.

## Rules for rebuilt pages

- Use a `components/ui/` component wherever one exists. Never use a banned MUI component. If a page hand-styles something the design covers, a primitive is missing, so add it there with stories.
- No hex colors or pixel sizes in pages. Use theme values or tokens.
- Numbers, times and durations use `MonoText`.
- Every page works in both densities and both schemes before merge.
- Views take data as props. Fetching stays in the route or a thin wrapper.

## Related plans

- `plans/mrt-replacement.md` builds the table this plan uses. Its "Density toggle: drop" decision now means tables follow the app-wide setting.
- `plans/channels-lineup-lazy-loading.md` changes lineup loading and saving under Phase 6.
- `plans/frontend-audit-plan.md` covers state-ownership defects. Rebuilt pages should not copy the patterns it lists, such as syncing state through `useEffect`.

## Risks

| Risk                                                       | Mitigation                                                                                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rebuilt and old pages look mismatched for several releases | Theme and shell land first and restyle every page. Ship page types in quick succession.                                                                      |
| Stories drift from real usage                              | Stories run as tests in CI, and the ban list keeps pages on the same components                                                                              |
| The canvas mocks are HTML and drift from code              | Once a pattern exists in Storybook, Storybook is the source of truth and the mock is retired                                                                 |
| Scope creep into behavior changes                          | Rebuild PRs change layout, components, and the view/data split. They keep query hooks, keys and invalidation unchanged. Behavior changes go in separate PRs. |
| MUI 9 upgrade lands mid-redesign                           | The wrapper layer uses only MUI 9-safe APIs (`slotProps`, `sx`), as `plans/mrt-replacement.md` requires                                                      |

## Open questions

- None open. Settings placement was settled as a gear icon (10/19/2026).
