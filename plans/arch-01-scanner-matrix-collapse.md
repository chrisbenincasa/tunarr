# Architecture Plan 01: Collapse the 20-Module Media Scanner Matrix

> **Status (12/07/2026):** Draft, ready to grill.

**Brief:** [`plans/architecture-review-2026-12-07.html`](./architecture-review-2026-12-07.html#candidate-1)
**Category:** `ports & adapters` · **Strength:** `Strong`

---

## 1. Problem & Deletion Test

Twenty shallow pass-through modules (~2,121 lines) exist solely to bridge a 3×6 matrix (`Plex | Jellyfin | Emby` × `Movie | TvShow | Music | OtherVideo | MusicVideo | Collection` + 3 `*ScanUtil` modules). Zero production modules and zero tests import any of them directly — `ServicesModule.ts` is the sole reference (~115 lines of named DI bindings and switch factories).

They exist only because four small operations were left off the `MediaSourceApiClient` seam:

1. Polymorphic client resolution by `mediaSource.type`
2. Library item count (`getLibrarySize`)
3. Subtitle fetching (`fetchSubtitles`)
4. Other-video, music-video, and collection queries

Copy-paste drift has already landed: both `JellyfinMediaSourceMusicScanner` and `EmbyMediaSourceMusicScanner` are missing `@injectable()`, and `JellyfinMediaSourceMovieScanner.scanMovie` throws on failure/missing item while `PlexMediaSourceMovieScanner` returns a `Result`.

---

## 2. Target Seam & Module Changes

### A. Complete `MediaSourceApiClient` (`server/src/external/MediaSourceApiClient.ts`)

Add the missing operations to the abstract seam implemented by the three real adapters (`PlexApiClient`, `JellyfinApiClient`, `EmbyApiClient`):

| Method                         | Signature                                                                             | Adapter behavior                                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supportsLibraryType`          | `(type: MediaLibraryType) => boolean`                                                 | Default `true`; `PlexApiClient` returns `type !== 'music_videos'`.                                                                                                                                                     |
| `getLibrarySize`               | `(libraryKey: string, libraryType: MediaLibraryType) => Promise<QueryResult<number>>` | Plex → `getLibraryCount(libraryKey)`; Jellyfin/Emby → `getChildItemCount(libraryKey, mapLibraryType(libraryType))`.                                                                                                    |
| `fetchSubtitles`               | `(req: GetSubtitlesRequest) => Promise<QueryResult<string>>`                          | Plex → `getSubtitles(req.key)`; Jellyfin/Emby → if `isNonEmptyString(req.key)` call `getSubtitlesByPath(req.key)`, else `getSubtitles(externalItemId, externalMediaItemId ?? externalItemId, streamIndex, extension)`. |
| `getOtherVideoLibraryContents` | `(libraryId: string, pageSize?: number) => AsyncIterable<OtherVideo>`                 | Implemented on Plex, Jellyfin, Emby (unifying Plex's `getOtherVideosLibraryContents` plural typo).                                                                                                                     |
| `getOtherVideo`                | `(externalKey: string) => Promise<QueryResult<OtherVideo>>`                           | Plex → `getVideo(externalKey)`; Jellyfin/Emby → `getItem(externalKey, 'Video')` with `item.type === 'other_video'` guard returning `Result.failure` when missing or mismatched.                                        |
| `getMusicVideoLibraryContents` | `(libraryId: string, pageSize?: number) => AsyncIterable<MusicVideo>`                 | Default empty `AsyncIterable` on base class; implemented on Jellyfin and Emby.                                                                                                                                         |
| `getMusicVideo`                | `(externalKey: string) => Promise<QueryResult<MusicVideo>>`                           | Default `Result.failure(Unsupported)` on base class; implemented on Jellyfin and Emby with `item.type === 'music_video'` guard.                                                                                        |
| `getAllLibraryCollections`     | `(libraryExternalKey: string) => AsyncIterable<Collection>`                           | Implemented on Plex, Jellyfin, Emby.                                                                                                                                                                                   |
| `getCollectionItems`           | `(libraryId: string, collectionId: string) => AsyncIterable<ProgramOrFolder>`         | Plex uses `(libraryId, collectionId)`; Jellyfin/Emby ignore `libraryId` and use `collectionId`.                                                                                                                        |

Also make `pageSize?: number` optional on `getMusicLibraryContents`, `getArtistAlbums`, and `getAlbumTracks` so each adapter owns its default page size.

### B. Add polymorphic lookup on `MediaSourceApiFactory` (`server/src/external/MediaSourceApiFactory.ts`)

Add:

```ts
getApiClientForMediaSource(
  mediaSource: MediaSourceWithRelations,
): Promise<MediaSourceApiClient>
```

Switches once on `mediaSource.type` (`plex` / `jellyfin` / `emby`) and delegates to the existing `getPlexApiClientForMediaSource`, `getJellyfinApiClientForMediaSource`, and `getEmbyApiClientForMediaSource` helpers. Keep the typed helpers intact for non-scanner callers (`stream/`, `api/`, `tasks/`).

### C. Make the 6 base scanners concrete `@injectable()` modules

- `MediaSourceScanner`: inject `MediaSourceApiFactory`, implement `getApiClient()` once via `getApiClientForMediaSource`, implement `getSubtitles()` once via `context.apiClient.fetchSubtitles(req)`, drop `abstract readonly mediaSourceType`, and drop per-source generics (`MediaSourceTypeT`, `ApiClientTypeT`).
- Make concrete (`@injectable()`):
  1. `MediaSourceMovieLibraryScanner`
  2. `MediaSourceTvShowLibraryScanner` (replace subclass `isShowT`/`isSeasonT` with `grouping.type === 'show'` / `'season'`)
  3. `MediaSourceMusicArtistScanner`
  4. `MediaSourceOtherVideoScanner`
  5. `MediaSourceMusicVideoScanner`
  6. `ExternalCollectionScanner` (read `sourceType` from `library.mediaSource.type` after validating it is a `RemoteSourceType`, i.e. not `'local'`)

### D. Simplify DI wiring & coordinator

- `server/src/services/ServicesModule.ts`: replace the ~115 lines of named bindings + `(sourceType, libraryType)` switch factory with 6 direct **transient** bindings (5 media-type scanners + `ExternalCollectionScanner`).
- `server/src/services/scanner/MediaSourceScanCoordinator.ts`: dispatch scanner lookup by `library.mediaType` alone; before running a scan (or inside `MediaSourceScanner.scan`), check `apiClient.supportsLibraryType(library.mediaType)` and log/skip cleanly if unsupported (matching today's behavior for Plex + `music_videos`).

### E. Delete 20 shallow pass-through modules (~2,121 lines)

- `server/src/services/scanner/{Plex,Jellyfin,Emby}MediaSourceMovieScanner.ts` (3)
- `server/src/services/scanner/{Plex,Jellyfin,Emby}MediaSourceTvShowScanner.ts` (3)
- `server/src/services/scanner/{Plex,Jellyfin,Emby}MediaSourceMusicScanner.ts` (3)
- `server/src/services/scanner/{Plex,Jellyfin,Emby}MediaSourceOtherVideoScanner.ts` (3)
- `server/src/services/scanner/{Jellyfin,Emby}MediaSourceMusicVideoScanner.ts` (2)
- `server/src/services/scanner/{Plex,Jellyfin,Emby}CollectionScanner.ts` (3)
- `server/src/services/scanner/{Plex,Jellyfin,Emby}ScanUtil.ts` (3)

---

## 3. Regression-Avoidance & Behavioral Parity Matrix

Every subtle difference observed across the 20 deleted files must be explicitly preserved or consciously standardized:

| Area                                                                                   | Current behavior across adapters                                                                                                                                                                                                            | Risk if missed                                                                                               | Mitigation                                                                                                                                                                                |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Music pagination size**                                                              | Jellyfin & Emby pass `pageSize = 50` to `getMusicLibraryContents`, `getArtistAlbums`, `getAlbumTracks`; Plex uses its own default.                                                                                                          | Requesting wrong page size on Jellyfin/Emby or Plex.                                                         | Make `pageSize?: number` optional on `MediaSourceApiClient`; default to `50` inside `JellyfinApiClient` / `EmbyApiClient` music methods.                                                  |
| **Nullable item fetches (`getMovie`, `getEpisode`, `getOtherVideo`, `getMusicVideo`)** | Jellyfin/Emby `getEpisode` and `getMovie` can resolve `Result.success(undefined)` when an item disappears mid-scan; subclasses check `isNil(...)`. `JellyfinMediaSourceMovieScanner.scanMovie` threw instead of returning `Result.failure`. | `undefined` leaking into upsert/minter if the nil-check is dropped; or unhandled exception aborting a scan.  | Enforce non-null `QueryResult<T>` at the adapter seam (`JellyfinApiClient` / `EmbyApiClient`): return `Result.failure(WrappedError)` whenever an item is missing or has the wrong `type`. |
| **`getLibrarySize` item type for `music_videos`**                                      | `JellyfinMediaSourceMusicVideoScanner:77` and `EmbyMediaSourceMusicVideoScanner` call `getChildItemCount(libraryKey, 'Video')` (not `'MusicVideo'`).                                                                                        | Progress bar total becomes `0` or wrong if changed to `'MusicVideo'` without verifying against real servers. | Preserve `'Video'` in `mapLibraryType('music_videos')` (do not silently change it in this refactor).                                                                                      |
| **Emby `userId` backfill**                                                             | `MediaSourceApiFactory.getEmbyApiClient` backfills missing `userId` via `findAdminUser` and persists it to `MediaSourceDB`.                                                                                                                 | Emby scans break if polymorphic factory bypasses `getEmbyApiClient`.                                         | `getApiClientForMediaSource` delegates to `getEmbyApiClientForMediaSource`, never `embyApiClientFactory` directly.                                                                        |
| **External subtitle path vs stream index**                                             | Jellyfin/Emby fetch external subtitle files by `req.key` (`getSubtitlesByPath`) and only fall back to `streamIndex` for embedded streams.                                                                                                   | Downloading the wrong subtitle stream for external `.srt`/`.ass` files.                                      | Move the exact `JellyfinScanUtil` / `EmbyScanUtil` branching into `fetchSubtitles` on both clients and unit-test both branches.                                                           |
| **Non-scanner `getSubtitles` caller**                                                  | `SubtitleExtractorTask.ts:392` calls `PlexApiClient.getSubtitles(key)` directly.                                                                                                                                                            | Breaking subtitle extraction task.                                                                           | Keep existing `getSubtitles(...)` methods untouched; add `fetchSubtitles(req: GetSubtitlesRequest)` as the unified seam method.                                                           |
| **DI transient lifetime**                                                              | All scanner bindings in `ServicesModule.ts` are transient (fresh `#state` map and fresh `ProgramDaoMinter` per scan).                                                                                                                       | Cross-scan `#state` pollution or shared minter state if accidentally bound `.inSingletonScope()`.            | Keep all 6 concrete scanner bindings transient.                                                                                                                                           |
| **Unsupported Plex `music_videos`**                                                    | `scannerFactory('plex', 'music_videos')` currently throws inside Inversify (caught by `Result.attempt` in `MediaSourceScanCoordinator`).                                                                                                    | Silent no-op vs explicit error log.                                                                          | Check `supportsLibraryType(library.mediaType)` before queuing/running and log the same clear error.                                                                                       |

---

## 4. Incremental Execution & Verification Strategy

1. **Characterization tests first (before deleting any subclass)**:
   - Add unit tests for `JellyfinApiClient.fetchSubtitles` and `EmbyApiClient.fetchSubtitles` (both `req.key` external-file path and `streamIndex` fallback).
   - Add unit tests for `PlexApiClient.supportsLibraryType('music_videos') === false` and `getLibrarySize` mapping on Plex/Jellyfin/Emby.
   - Add unit tests verifying missing/mismatched `getMovie` / `getEpisode` / `getOtherVideo` / `getMusicVideo` return `Result.failure` (never `undefined`, never throw).
2. **Step 1 — Extend seam & adapters (additive, zero breakage)**:
   - Add the new methods to `MediaSourceApiClient`, implement them on `PlexApiClient`, `JellyfinApiClient`, `EmbyApiClient`, and add `MediaSourceApiFactory.getApiClientForMediaSource`.
   - Run full scanner & external client test suites.
3. **Step 2 — Concrete scanners & DI cutover**:
   - Make the 6 base scanners concrete, update `ServicesModule.ts` and `MediaSourceScanCoordinator.ts`, and update base-scanner test suites (`MediaSourceScanner.test.ts`, `MediaSourceTvShowLibraryScanner.test.ts`, `MediaSourceMusicArtistScanner.test.ts`, `MediaSourceOtherVideoScanner.test.ts`, `ExternalCollectionScanner.test.ts`, `MediaSourceScanCoordinator.test.ts`) to construct the concrete scanners directly with a fake `MediaSourceApiClient`.
4. **Step 3 — Delete the 20 shallow modules**:
   - Delete all 20 files, verify zero dangling imports or DI keys.
5. **Final verification**:
   - `pnpm --filter @tunarr/server test` (specifically scanner + external + DI container boot tests)
   - `pnpm typecheck` and `pnpm lint` across all packages.
   - Smoke-verify DI container resolution for all `(RemoteMediaSourceType, MediaLibraryType)` pairs in a unit test against `ServicesModule` (catching missing `@injectable()` bugs like the existing Emby/Jellyfin music scanner bug).

---

## 5. Open Questions to Grill

1. **Scope of `MediaSourceApiClient` generics (`ProgramTypeMap`)**: `MediaSourceApiClient` currently has `ProgramTypes extends ProgramTypeMap = ProgramTypeMap`. Should we keep `ProgramTypeMap` on `MediaSourceApiClient` (since `PlexApiClient` / `JellyfinApiClient` / `EmbyApiClient` already return narrowed types for non-scanner callers) and simply have the concrete scanners type `context.apiClient` as `MediaSourceApiClient` (default `ProgramTypeMap`)?
2. **`MediaSourceScanCoordinator` vs `MediaSourceScanner` for `supportsLibraryType`**: Should `MediaSourceScanCoordinator` reject unsupported `(mediaSource, libraryType)` before acquiring the lock/queuing (fast fail), or inside `MediaSourceScanner.scan()`, or both?
3. **One PR or two?**: Keeping Step 1 (seam extension + characterization tests) and Step 2–3 (concrete scanners + 20-file deletion) as two commits in one PR, or two separate PRs? (Note: net diff will be heavily negative — ~2,100 lines deleted, ~300–400 added.)
