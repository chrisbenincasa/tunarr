# Pre-cached Fast-Start Segments (#1610)

> **Status (12/19/2026):** Draft design, not started. Scope and open decisions settled 12/19/2026 (ErsatzTV next backend only, per-transcode-config opt-in content-addressed cache, continuous loopable 2s warm-up segments, `ready_segment_count: 2`, atomic splicer handoff, pre-ready failure cooldown, HLS + MPEG-TS via `etv_next_concat` together in Phase 1). Next step is Phase 1.

Issue: https://github.com/chrisbenincasa/tunarr/issues/1610
Related: https://github.com/chrisbenincasa/tunarr/issues/1948 (merged in PR #2515 — keeps slow HLS starts alive while FFmpeg waits on waking NAS disks; fast-start complements it by sending bytes to the client immediately during that wait).

## Problem

When a viewer cold-tunes a transcoded channel on the ErsatzTV next (`etv_next`) backend:

1. `GET /stream/channels/:id.m3u8` (`server/src/api/streamApi.ts`) calls `SessionManager.getOrCreateEtvNextSession`, which blocks inside `EtvNextSession.waitForStreamReady()` until `ersatztv-channel` finishes spawning, calling back `/api/etv/playout-item`, probing the source, encoding 3 segments (`ready_segment_count: 3`), and writing `out/.ready`.
2. `GET /stream/channels/:id.ts` — used by HDHomeRun / Plex Live TV (`server/src/api/hdhrApi.ts`) and MPEG-TS clients — spawns `ConcatSession` (`etv_next_concat`) running `hlsWrap` against `/stream/channels/:id.m3u8?mode=etv_next&variant=true`. Because `.m3u8` blocks until `.ready`, `.ts` also sends zero bytes until the worker finishes its first 3 segments.
3. On typical setups this takes 3–8 seconds; on waking NAS disks or slow remote sources it takes 10–20+ seconds. Strict clients (especially Plex Live TV) time out waiting for the first bytes and report a tuner error.

## Decisions

| Question                     | Decision                                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend scope                | **ErsatzTV next (`etv_next`) only.** Matches recent plans (#1031, #1292); Tunarr's built-in FFmpeg pipeline is slated for removal.                                                                                                                                                                            |
| Stream modes                 | **HLS and MPEG-TS (`etv_next_concat` / HDHomeRun / Plex) together in Phase 1**, verified with `stream-repro`. Both funnel through `EtvNextSession`'s HLS playlists.                                                                                                                                           |
| Cache scope & content        | **Per `TranscodeConfig`.** Phase 1 generates a silent black warm-up clip (zero external asset dependencies, ~420 KB per config). Phase 2 layers optional custom image/video/audio warm-up media onto the same cache pipeline.                                                                                 |
| Segment length & slow starts | **Continuous 30s pre-cached clip split into 15 × 2s segments**, served 3 immediately (6s initial buffer) and extended on wall-clock time while the worker starts; wraps with a discontinuity only if startup exceeds 30s, and switches to live via a single `#EXT-X-DISCONTINUITY` as soon as `.ready` lands. |
| Format matching              | **Encode with `ersatztv-channel run --troubleshoot`** using `toChannelConfig`, then stream-copy re-segment to 2s with `ffmpeg -c copy`. Guarantees identical codec, profile/level, pixel format, bit depth, resolution, audio layout, sample rate, `-muxdelay 0 -muxpreload 0`, and MPEG-TS PIDs/PMT.         |
| Worker readiness threshold   | **Default `session.ready_segment_count` to `2` when fast-start is active** (8s live buffer instead of upstream's default 3 / 12s, cutting black-screen time ~33%), configurable via session options/env.                                                                                                      |
| Schedule position            | **Start the worker at `now` (no seek-ahead).** Startup duration is unknown upfront (3s SSD vs. 15s NAS spin-up), and 6s of warm-up is already within normal HLS live latency.                                                                                                                                 |
| Configuration & default      | **Opt-in boolean on `TranscodeConfig`** (`fastStartEnabled`, default `false`). Only builds caches for configs that opt in and are `etv_next`-compatible (and skips startup builds silently when `ersatztv-channel` is absent or no `etv_next` flag/channel is active).                                        |
| Target branch                | `main`. Medium feature with one small additive migration.                                                                                                                                                                                                                                                     |

## Architecture

### Overview

```
Client (.m3u8 or .ts via etv_next_concat/hlsWrap)
  │
  ▼
GET /stream/channels/:id.m3u8
  └─ SessionManager.getOrCreateEtvNextSession()
       └─ EtvNextSession.start()
            ├─ checks EtvNextFastStartCache.acquireReadyClip(transcodeConfig) (skipped if channel is in pre-ready failure cooldown)
            ├─ spawns ersatztv-channel in background (with ready_segment_count: 2 when a clip was acquired)
            │    ├─ hit  ──► attaches EtvNextWarmupSplicer, returns immediately (<50ms)
            │    │           background readiness monitor watches out/.ready (up to 60s)
            │    │           and freezes splice offsets atomically from live.m3u8 once ready
            │    └─ miss ──► current blocking waitForStreamReady() fallback
            └─ returns multivariant playlist immediately

Client polls /stream/channels/:id/etv_next/live.m3u8 (and live_sub.m3u8)
  └─ EtvNextSession.getMediaPlaylist() / getSubtitlePlaylist()
       └─ EtvNextWarmupSplicer
            ├─ warming: serves 3..N cached 2s segments (warmup000000.ts ..)
            └─ spliced: appends #EXT-X-DISCONTINUITY + worker's live.m3u8 segments,
                        maintaining monotonic MEDIA-SEQUENCE and DISCONTINUITY-SEQUENCE
```

If a viewer joins an **already-running** `EtvNextSession` after warm-up segments have rolled off the sliding window (`firstSeq >= N`), they get only live segments directly (with the session's shifted `MEDIA-SEQUENCE`/`DISCONTINUITY-SEQUENCE`).

### 1. Pre-cached Warm-up Clip Generation (`EtvNextFastStartCache`)

New singleton service in `server/src/stream/etv/EtvNextFastStartCache.ts`, bound in `StreamModule.ts`.

#### Why `ersatztv-channel` + 2s continuous re-segmentation

Verified locally against `ersatztv-channel` and `ffmpeg`:

- `ersatztv-channel` has fixed `segment_seconds: 4` and `keyframe_seconds: 2` (`schema/example-describe.json`).
- Running `ersatztv-channel run --troubleshoot` on a single 30-second synthetic playout item:
  - `video`: `lavfi` `color=c=black:s=<width>x<height>:r=24`
  - `audio`: `lavfi` `anullsrc=r=<sampleRateHz>:cl=<channelLayout>`
    with `audioLoudnormConfig` stripped (no `loudnorm` filter over pure `-inf LUFS` silence in Phase 1) produces continuous 4s `.ts` segments (`ffmpeg.m3u8`) with IDR keyframes every 2s, using the exact same encoder, hardware acceleration, bit depth, scaling, bitrate, audio encoder, sample rate, channel layout, `-muxdelay 0 -muxpreload 0`, and MPEG-TS PIDs as live channels.
- Re-segmenting `ffmpeg.m3u8` to 2s with a single stream-copy pass:
  ```
  ffmpeg -nostdin -hide_banner -loglevel error \
    -i <tmpOut>/ffmpeg.m3u8 -map 0 -c copy \
    -muxdelay 0 -muxpreload 0 \
    -f hls -hls_time 2 -hls_list_size 0 -hls_segment_type mpegts \
    -hls_flags independent_segments \
    -hls_segment_filename <tmpSplit>/w%03d.ts \
    <tmpSplit>/warmup.m3u8
  ```
  takes ~10ms, does zero re-encoding, preserves continuous monotonic PTS across all 15 segments (`w000.ts .. w014.ts`, ~28 KB each, ~420 KB total), and avoids repeated discontinuity boundaries during normal (<30s) cold starts.
- Under `#EXT-X-TARGETDURATION:4` (matching `ersatztv-channel`'s `live.m3u8`), 2.0s segments are strictly RFC 8216 compliant (`EXTINF <= TARGETDURATION`). Serving 3 segments immediately satisfies strict 3-segment-minimum HLS players (AVPlayer, Plex/ffmpeg) with only **6 seconds** of warm-up instead of 12s.
- Verified with `hlsWrap`'s exact flags (`-fflags +genpts+discardcorrupt -dts_delta_threshold 1000 -map 0 -c copy -f mpegts`): splicing `w000..w002` + `#EXT-X-DISCONTINUITY` + `live000000..live000001` produces a single clean `timestamp discontinuity` adjustment with **0 non-monotonic DTS packets** across video and audio.

#### Storage & Fingerprint

- Directory: **content-addressed flat layout** at `<databaseDirectory>/cache/fast-start/<fingerprint>/`
  - Add `FastStartCacheFolderName = 'fast-start'` in `server/src/util/constants.ts` and ensure `[CacheFolderName, FastStartCacheFolderName]` is created in `server/src/bootstrap.ts`.
  - Stored under `<databaseDirectory>/cache/` rather than `transcodeDirectory` so it persists across restarts (users frequently mount `transcodeDirectory` on tmpfs) and is untouched by `ClearStreamDirectoriesStartupTask`.
  - Keying directories by `<fingerprint>` makes each published clip immutable (so editing a `TranscodeConfig` never causes 404s or mixed bitstreams for an in-flight warming session), allows a true atomic POSIX `fs.rename()` from `.tmp_<fingerprint>_<runId>` (ignoring `EEXIST`/`ENOTEMPTY` if another build published the same fingerprint first), and automatically deduplicates copied or identical configs.
- Files inside `<fingerprint>/`:
  - `manifest.json`:
    ```ts
    type FastStartManifest = {
      version: 1;
      fingerprint: string;
      workerVersion: string;
      ffmpegVersion: string;
      segments: { file: string; durationSec: number }[];
    };
    ```
  - `w000.ts` .. `w014.ts` (parsed from `warmup.m3u8` so exact `EXTINF` durations are recorded).
- **Fingerprint** (SHA-256 hex) — only bitstream-affecting inputs so non-bitstream edits (renames, watermarks, `deinterlace`, `scalingAlgorithm`, `audioLoudnormConfig` in Phase 1, `subtitleMode`) do not trigger pointless rebuilds:
  - Bitstream-relevant `normalization.video` fields (`format`, `width`, `height`, `bit_depth`, `bitrate_kbps`, `buffer_kbps`, `accel`, `vaapi_device`, `vaapi_driver`, `amf_device`, `frame_rate`).
  - Bitstream-relevant `normalization.audio` fields (`format`, `channels`, `sample_rate_hz`, `bitrate_kbps`, `buffer_kbps`).
  - Resolved `ersatztv-channel` binary version/commit (from `EtvNextBinaryResolver`), so upgrading the worker automatically rebuilds stale clips.
  - Resolved `ffmpeg` executable path + version (from `FfmpegInfo`), so in-place FFmpeg upgrades (e.g., Docker image bumps where `/usr/bin/ffmpeg` is unchanged) rebuild stale clips.
  - Content descriptor (`{ kind: 'blank', durationSec: 30, segmentSec: 2, fps: 24 }` in Phase 1; extended with custom media path + mtime/size + loudness settings in Phase 2).
- **Atomic builds, pinning & deduplication**:
  - Builds run in an isolated temp workspace under `<cacheRoot>/.tmp_<fingerprint>_<runId>` with a per-build timeout (e.g., 60s) and publish via atomic `fs.rename` into `<cacheRoot>/<fingerprint>` after verifying all segments exist and are non-empty. Temp directories are always cleaned up on exit (and pruned on startup).
  - One in-flight build per `fingerprint` (tracked in a `Map<string, Promise<void>>`).
  - Active warming sessions pin/lease their `fingerprint` (ref-counted in `EtvNextFastStartCache`) until the session stops or warm-up rolls off, so background pruning never deletes a clip still being served.
  - Incompatible configs (`findUnsupportedSettings(config).length > 0`) are skipped cleanly without error.

#### Cache Lifecycle & Invalidation

- **Startup:** New `WarmFastStartCacheStartupTask` (following `SeedFfmpegInfoCache.ts` — kicks off asynchronously in `getPromise()` so server listen is never delayed). Checks whether `ersatztv-channel` is installed/valid AND either `ersatzTvNextEnabled` is on or at least one channel has `useEtvNext: true`; if not, silently skips building. Otherwise scans `TranscodeConfigDB.getAll()`, computes active opted-in fingerprints, prunes `.tmp_*` leftovers and any `<fingerprint>` folders not matched by an active opted-in config (and not pinned), skips matching fingerprints already on disk, and builds missing ones sequentially (concurrency 1). Registered in `server/src/container.ts`.
- **Config & channel mutations:**
  - `server/src/api/ffmpegSettingsApi.ts`:
    - `POST /transcode_configs`, `PUT /transcode_configs/:id` (re-fetching the persisted `TranscodeConfigOrm` via `getById`), `POST /transcode_configs/:id/copy`: call `fastStartCache.reconcileConfig(config)` (fire-and-forget; no-op when fingerprint matches; triggers unreferenced fingerprint pruning if `fastStartEnabled` was turned off or fingerprint changed).
    - `DELETE /transcode_configs/:id`: call `fastStartCache.pruneUnreferenced()` (fire-and-forget; only removes a fingerprint directory if no other opted-in config references it and no session pins it).
    - `PUT /ffmpeg-settings`, `POST /ffmpeg-settings`: trigger `fastStartCache.reconcileAll()` in the background if `ffmpegExecutablePath` changed.
  - `server/src/api/channelsApi.ts`: when a channel enables `useEtvNext: true` (or switches to a `fastStartEnabled` config while `useEtvNext` is true), trigger `fastStartCache.reconcileConfig(config)` in the background.
- **On-tune lookup (`acquireReadyClip`):** fast in-memory + manifest check (never spawns a build synchronously on the request path). Returns a ref-counted/pinned clip handle on a hit. On a miss for an opted-in config, returns `undefined` (falling back to blocking startup) and triggers a background `reconcileConfig(config)` so subsequent tunes are instant.

### 2. HLS Playlist Splicer (`EtvNextWarmupSplicer`)

Pure, unit-testable state machine in `server/src/stream/etv/EtvNextWarmupSplicer.ts` (zero filesystem or process dependencies).

Constants:

- `InitialWarmupSegments = 3` (6s immediate playable buffer)
- `MaxWarmupWindowSegments = 4` (8s sliding window during `warming` — keeps ≥3 segments while preventing wrap-around windows from holding multiple discontinuities and letting warm-up drain cleanly)
- `MaxSplicedWindowSegments = 6` (sliding window cap while warm-up segments drain out — ensures warm-up segments finish rolling off before `ersatztv-channel`'s own live window advances `workerMediaSequence` from `0` to `1`)
- `TargetDurationSec = 4` (matches `ersatztv-channel`'s `segment_seconds: 4`)

Let the cached clip contain `L` segments (`w000.ts .. w(L-1).ts`, `L = 15`, ~2.0s each).

#### Virtual Segment Addressing

- Warm-up segment at virtual index `k >= 0`:
  - Playlist URI: `warmup${pad6(k)}.ts` (subtitle URI: `warmup${pad6(k)}.vtt`)
  - Backing cached file: `clip.segments[k % L]`
  - Absolute discontinuity index: `warmupDisc(k) = Math.floor(k / L)` (0 for the first 30s; increments by 1 only if a >30s startup wraps around).
  - Program date-time: `sessionStartMs + sum of durations before k`.

#### Phase A: `warming` (before worker publishes `.ready`)

- On each `renderMediaPlaylist(nowMs)` call:
  - Compute target emitted count from elapsed wall-clock time:
    ```ts
    const elapsedSegments = Math.floor((nowMs - startedAtMs) / avgSegmentMs);
    emittedCount = Math.max(
      emittedCount,
      InitialWarmupSegments + elapsedSegments,
    );
    ```
    (`emittedCount` is strictly monotonic; capped at a safety ceiling corresponding to the readiness timeout so a stalled clock cannot grow unbounded).
  - Window: `[firstSeq .. emittedCount - 1]` where `firstSeq = Math.max(0, emittedCount - MaxWarmupWindowSegments)`.
  - Emit RFC 8216 v6 playlist:
    - `#EXT-X-VERSION:6`
    - `#EXT-X-TARGETDURATION:4`
    - `#EXT-X-MEDIA-SEQUENCE:${firstSeq}`
    - `#EXT-X-DISCONTINUITY-SEQUENCE:${warmupDisc(firstSeq)}`
    - `#EXT-X-INDEPENDENT-SEGMENTS`
    - Segments `firstSeq .. emittedCount - 1`, inserting `#EXT-X-DISCONTINUITY` only before `k` when `k > firstSeq && warmupDisc(k) > warmupDisc(k - 1)` (never a leading discontinuity before the first segment in the window).

#### Phase B: `spliced` (once worker `.ready` exists and `live.m3u8` has segments)

- **Atomic handoff (`freezeOnWorkerReady(workerPlaylistText)`):**
  - Called once inside `EtvNextSession.#monitorWorkerReadiness()` the moment `.ready` lands (reading `live.m3u8` before flipping `#workerReady = true`), so both `live.m3u8` and `live_sub.m3u8` transition atomically with identical sequence and discontinuity offsets — eliminating any video-vs-subtitle poll race at the boundary.
  - Parses the worker's `live.m3u8` into `{ mediaSequence, discontinuitySequence, targetDuration, segments: { extInf, programDateTime?, uri, absDisc }[] }` where each segment's `absDisc` is `discontinuitySequence + countOfDiscTagsBeforeItInWorkerPlaylist`.
  - Freezes `N = emittedCount` (no more warm-up segments are ever emitted).
  - Records `initialWorkerFirstSegDisc = parsed.segments[0].absDisc` (note: `ersatztv-channel` emits a leading `#EXT-X-DISCONTINUITY` before `live000000.ts`, so `initialWorkerFirstSegDisc` is typically `1`; computing it dynamically coalesces that leading tag into the single warm-up → live discontinuity regardless of upstream changes).
  - Computes live segment offsets for the lifetime of the session:
    - `liveSeqOffset = N`
    - `liveDiscOffset = (warmupDisc(N - 1) + 1) - initialWorkerFirstSegDisc`
    - So live segment at worker index `j` has:
      - `splicedSeq = j + liveSeqOffset`
      - `splicedDisc = workerAbsDisc + liveDiscOffset`
    - In particular, `live000000.ts` (`j = 0`) sits at sequence `N` and discontinuity `warmupDisc(N - 1) + 1` — **exactly one** `#EXT-X-DISCONTINUITY` after `warmup(N-1).ts`.
- Window sliding during handoff (`spliceMediaPlaylist(workerPlaylistText)`):
  - Maintain `lastFirstSeq` (never decreases) and `lastDiscSeq` (never jumps by >1 in a single poll, matching the Kodi `inputstream.adaptive` guard in `HlsPlaylistMutator.ts`).
  - While `workerMediaSequence === 0` (worker still holds `live000000.ts`), combine trailing warm-up segments `[firstWarmupSeq .. N - 1]` + all worker segments, keeping `firstSeq = Math.max(lastFirstSeq, totalEndSeq - MaxSplicedWindowSegments)` so warm-up segments drain smoothly as live segments accumulate from `2` → `6` (finishing before `workerMediaSequence` advances to `1`).
  - Once `firstSeq >= N` (or as a defensive fallback if a slow-polling client first arrives after `workerMediaSequence > 0`), all warm-up segments have rolled off the window: the splicer emits the worker's segments with `#EXT-X-MEDIA-SEQUENCE` shifted by `+liveSeqOffset` and `#EXT-X-DISCONTINUITY-SEQUENCE` shifted by `+liveDiscOffset` (folding any leading `#EXT-X-DISCONTINUITY` into `DISCONTINUITY-SEQUENCE` and clamping per-poll `DISCONTINUITY-SEQUENCE` progression to ≤1).
  - The splicer stays attached for the entire lifetime of the session so `MEDIA-SEQUENCE` and `DISCONTINUITY-SEQUENCE` remain monotonic for all viewers.

#### Subtitle Playlist Alignment (`live_sub.m3u8` / `warmupNNNNNN.vtt`)

When `webvttSidecarEnabled` is true, `EtvNextSession.getMasterPlaylist()` advertises `live_sub.m3u8`. `ersatztv-channel` already mirrors `live.m3u8` 1-to-1 in `live_sub.m3u8` (writing empty WebVTT stubs with `X-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0`).

- During `warming`: `renderSubtitlePlaylist(nowMs)` mirrors `renderMediaPlaylist(nowMs)` segment-for-segment, replacing `warmupNNNNNN.ts` with `warmupNNNNNN.vtt`.
- During `spliced`: because `freezeOnWorkerReady()` already locked `frozenWarmupCount`, `liveSeqOffset`, and `liveDiscOffset` before `#workerReady` flipped to `true`, `spliceSubtitlePlaylist(workerSubPlaylistText)` applies the exact same offsets and sliding window rules so video and subtitle playlists stay locked 1-to-1 across the discontinuity regardless of which playlist the client polls first.
- Requests for `warmupNNNNNN.vtt` return the static empty WebVTT stub:
  ```
  WEBVTT
  X-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0
  ```

### 3. `EtvNextSession` and `streamApi` Integration

#### `server/src/stream/etv/EtvNextSession.ts`

- Inject `EtvNextFastStartCache` via `StreamModule.ts` factory.
- Add optional `disableFastStart?: boolean` and `fastStartReadySegmentCount?: number` (defaults to `2`, optionally overridable via env var) to `EtvNextSessionOptions`.
- In `startInternal()`:
  - Before writing `channel.json`, check whether fast-start can activate (`!disableFastStart`, channel is not in pre-ready failure cooldown, and `fastStartCache.acquireReadyClip(this.channel.transcodeConfig)` returns a pinned clip handle).
  - If a clip is acquired:
    - Pass `readySegmentCount: this.sessionOptions.fastStartReadySegmentCount ?? DefaultFastStartReadySegmentCount` (`2`) into `toChannelConfig` → `config.session = { ready_segment_count }`.
    - Create `this.#warmupSplicer = new EtvNextWarmupSplicer(clip, Date.now())`.
  - Spawn the worker and start the window refresh & resolver watchdog as usual.
- In `waitForStreamReady()`:
  - If `this.#warmupSplicer` is set:
    - Launch `this.#monitorWorkerReadiness()` in the background (not awaited) and immediately return `Result.success(void 0)`.
    - `#monitorWorkerReadiness()` awaits `this.#workspace.waitForReady(() => this.#isProcessAlive(), FastStartReadyTimeoutMs)` (60s, aligned with `BaseHlsSession.StartWaitCapMs` from #1948 so waking NAS disks succeed while warm-up plays).
    - On ready (guarded against `#stopping`):
      - Read `live.m3u8` and call `this.#warmupSplicer.freezeOnWorkerReady(livePlaylistText)`.
      - Clear any fast-start failure cooldown for `this.channel.uuid`.
      - Set `this.#workerReady = true`.
    - On failure/timeout/early worker exit before ready: route through a single unified `#failBeforeReady(err)` helper (called from both `#monitorWorkerReadiness()` and `#onWorkerExit()` when `!this.#workerReady && !this.#stopping`, guarded so it fires at most once):
      - Records a 60s per-channel fast-start cooldown in `EtvNextFastStartCache` (so an auto-retrying client falls back to blocking startup and receives a real HTTP `500` instead of looping black warm-ups).
      - Logs the error, sets `this.state = 'error'` / `this.error = err`, and emits `'error'` (triggering `SessionManager` to call `stop()` and tear down this session and its `etv_next_concat` child session).
  - If `this.#warmupSplicer` is unset: keep existing blocking `this.#workspace.waitForReady(...)` (and clear any cooldown on success).
- Add three serving methods on `EtvNextSession`:
  - `getMediaPlaylist(): Promise<Maybe<string>>` — reads `live.m3u8` if `#workerReady` (splicing through `#warmupSplicer` if present, or returning raw `live.m3u8` if fast-start wasn't active), or returns `#warmupSplicer.renderMediaPlaylist(Date.now())` while warming.
  - `getSubtitlePlaylist(): Promise<Maybe<string>>` — same for `live_sub.m3u8`.
  - `resolveWarmupAsset(filename: string): { type: 'ts'; path: string } | { type: 'vtt'; body: string } | undefined` — matches `/^warmup(\d{6})\.(ts|vtt)$/` against `#warmupSplicer`.
- Note on `stopInternal()`: set `#stopping = true` before kill (stopping any late `#failBeforeReady` emission) and release the pinned clip handle in `EtvNextFastStartCache`.

#### `server/src/api/streamApi.ts`

In `/stream/channels/:id/:sessionType/:file` under `if (req.params.sessionType === 'etv_next')`:

1. If `req.params.file === EtvNextOutputFiles.MediaPlaylist` (`live.m3u8`): call `etvSession.getMediaPlaylist()`, return `404` if undefined, else `application/vnd.apple.mpegurl`.
2. If `req.params.file === EtvNextOutputFiles.SubtitlePlaylist` (`live_sub.m3u8`): call `etvSession.getSubtitlePlaylist()`, return `404` if undefined, else `application/vnd.apple.mpegurl`.
3. Check `etvSession.resolveWarmupAsset(req.params.file)`:
   - `{ type: 'ts', path }`: serve with `res.sendFile(basename(path), dirname(path))` (or `fs.createReadStream` with `Content-Type: video/mp2t`).
   - `{ type: 'vtt', body }`: return `res.type('text/vtt').send(body)`.
4. Otherwise fall through to existing `workingDirectory` file serving unchanged.

#### MPEG-TS (`etv_next_concat` / HDHomeRun / Plex)

No route changes required:

- `GET /stream/channels/:id.ts` creates `ConcatSession` (`etv_next_concat`) → `ConcatStream` spawns `hlsWrap` against `/stream/channels/:id.m3u8?mode=etv_next&variant=true`.
- Because `EtvNextSession.start()` returns immediately and serves 3 × 2s warm-up segments in `live.m3u8`, `hlsWrap` receives segments and writes MPEG-TS bytes to the HTTP response in `<200ms`.
- When `.ready` lands, `hlsWrap` reads `#EXT-X-DISCONTINUITY` + `live000000.ts`, resets its internal timestamp offset cleanly across the discontinuity, and continues remuxing live MPEG-TS with zero interruption.
- One thing to verify explicitly with `stream-repro` in Phase 1: check A/V sync on `etv_next_concat` across the warm-up → live transition using a real synthetic clip with audible tone/beeps (ensuring the ~190ms audio tail delta observed at the end of a 2s split in our quick probe does not cause any A/V offset on the live program after the discontinuity; if needed, pad or trim the last AAC frame in the warm-up clip or adjust `hlsWrap` flags).

### 4. Database Schema, Types, and Web UI

#### Database & Schema

- **`server/src/db/schema/TranscodeConfig.ts`**:
  - Add column to `transcode_config`:
    ```ts
    fastStartEnabled: integer({ mode: 'boolean' }).default(false).notNull(),
    ```
  - Add `'fastStartEnabled'` to `TranscodeConfigColumns`.
  - Set `fastStartEnabled: false` in `defaultTranscodeConfig` and `defaultTranscodeConfigLegacy`.
- **Migration** via `/new-migration`:
  - `ALTER TABLE transcode_config ADD COLUMN fast_start_enabled integer DEFAULT 0 NOT NULL;`
- **`server/src/db/converters/transcodeConfigConverters.ts`**:
  - Verify `transcodeConfigOrmToDto` passes `fastStartEnabled` through cleanly.
- **`types/src/schemas/transcodeConfigSchemas.ts`**:
  - Add `fastStartEnabled: z.boolean().default(false)` to `TranscodeConfigSchema`.
- **Regenerate OpenAPI & web client** via `/regen-api`.

#### Web UI

- **`web/src/components/settings/ffmpeg/defaultNewTranscodeConfig.ts`**:
  - Add `fastStartEnabled: false`.
- **`web/src/components/settings/ffmpeg/TranscodeConfigSettingsForm.tsx`**:
  - Add a **Fast Start (Pre-cached Warm-up)** checkbox (`fastStartEnabled`) in the **General** section (or a small dedicated Fast Start block — **not** `TranscodeConfigAdvancedOptions.tsx`, which is hidden for software configs and when Advanced Settings is off).
  - Gate visibility identically to `EtvNextCompatibilityNotice`: show when `ersatzTvNextEnabled` is enabled globally OR any channel assigned to this config has `useEtvNext: true` (and on new configs when the global flag is on).
  - Disable the checkbox with explanatory helper text when the config's current form settings are unsupported by `etv_next` (matching `findUnsupportedSettings`: unsupported `videoFormat`, `audioFormat`, or `hardwareAccelerationMode`), so the user gets immediate feedback even before saving.

#### Docs

- `docs/configure/ffmpeg/transcode_config.md`: document the Fast Start option and cache behavior.
- `docs/configure/ffmpeg/ersatztv-next.md`: note Fast Start support and that it works for both HLS and MPEG-TS (`etv_next_concat`).

## Phases

| Phase          | Contents                                                                                                                                                                                                                                                                                                                                                                                                           | Ships alone? |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| **1**          | Schema + migration (`fastStartEnabled`), `EtvNextFastStartCache` (silent black 30s → 15 × 2s segments via `ersatztv-channel --troubleshoot`), `EtvNextWarmupSplicer` (video + WebVTT subtitle alignment), `EtvNextSession` non-blocking startup + background readiness monitor, `streamApi` routing, startup warming + config mutation hooks, web checkbox, unit tests + `stream-repro` HLS & MPEG-TS verification | Yes          |
| **2 (Future)** | Custom warm-up media per `TranscodeConfig` (static image, looping video, or custom audio, reusing #1292's media resolver and upload endpoints) and optional cache rebuild status/button in the transcode config UI                                                                                                                                                                                                 | Yes          |
| **3 (Future)** | Optional per-channel warm-up override (e.g., channel's offline image/soundtrack or branded card) with lazy/queued per-channel cache builds                                                                                                                                                                                                                                                                         | Yes          |

## Verification & Tests

### Unit Tests

1. **`EtvNextWarmupSplicer.test.ts`**:
   - Initial `warming` playlist has 3 × 2s segments, `TARGETDURATION:4`, `MEDIA-SEQUENCE:0`, `DISCONTINUITY-SEQUENCE:0`, no leading `#EXT-X-DISCONTINUITY`.
   - Wall-clock advancement appends 1 segment per 2s and slides the 4-segment window monotonically without ever shrinking `MEDIA-SEQUENCE`.
   - Wrap-around past 30s (`k >= 15`) emits exactly one `#EXT-X-DISCONTINUITY` and advances `DISCONTINUITY-SEQUENCE` by 1 when that boundary rolls off.
   - `freezeOnWorkerReady()` freezes warm-up count, coalesces `ersatztv-channel`'s leading `#EXT-X-DISCONTINUITY` into a single discontinuity between warm-up and `live000000.ts`, drains warm-up within the 6-segment spliced window before `workerMediaSequence` reaches `1`, shifts `MEDIA-SEQUENCE` and `DISCONTINUITY-SEQUENCE` consistently as worker segments advance past `workerMediaSeq > 0`, and never jumps `DISCONTINUITY-SEQUENCE` by >1 per poll.
   - Subtitle playlist (`live_sub.m3u8`) stays 1-to-1 aligned with video playlist across `warming` → `spliced` → steady-state, even if `live_sub.m3u8` is polled before `live.m3u8` immediately after `.ready`.
2. **`EtvNextFastStartCache.test.ts`**:
   - Fingerprint stability (unchanged on rename, watermarks, deinterlace, scalingAlgorithm, loudnorm, subtitleMode; changes on codec/resolution/audio/accel/worker-version/ffmpeg-version change).
   - Content-addressed atomic publish (`<cacheRoot>/<fingerprint>/`), temp directory cleanup, deduplicated concurrent builds across identical configs, active-session pinning prevents pruning a clip in use.
   - Unsupported transcode config skipped cleanly; missing/corrupted manifest falls back to `undefined`.
   - Startup reconciliation skips silently when worker binary is absent or `etv_next` is inactive, prunes unreferenced `<fingerprint>` folders, and skips matching fingerprints.
   - Per-channel pre-ready failure cooldown blocks fast-start for 60s and clears on success.
3. **`EtvNextSession.test.ts` & `streamApiHlsConnections.test.ts`**:
   - With a cached clip: writes `session.ready_segment_count: 2` (or configured override) to `channel.json`, `start()` resolves immediately without waiting for `.ready`, `live.m3u8` serves warm-up segments, `warmup000000.ts` and `warmup000000.vtt` return 200, and once `.ready` + `live.m3u8` appear, playlists splice atomically across video and subtitles.
   - Second viewer joining after warm-up rolls off gets live segments directly with consistent shifted sequences.
   - Worker crash or readiness timeout before `.ready` fires the unified failure path once (no race between `#onWorkerExit` and `#monitorWorkerReadiness`), transitions the session to `error`, removes it from `SessionManager`, tears down child `etv_next_concat` sessions, and puts the channel in fast-start cooldown so the immediate retry falls back to blocking startup.
   - Without a cached clip (or `fastStartEnabled: false` or during cooldown): preserves existing blocking `waitForStreamReady()` behavior and default `ready_segment_count`.
4. **Schema & Web**:
   - `TranscodeConfig` DB round-trip and Zod schema default (`fastStartEnabled: false`).
   - Web transcode config form renders and submits `fastStartEnabled`.

### End-to-End Stream Verification (`stream-repro`)

Run `stream-repro` against a throwaway server with `--backend etv_next` and `fastStartEnabled: true`:

1. **HLS capture**: measure time to first playlist/segment (<200ms), verify 3 initial warm-up segments → single `#EXT-X-DISCONTINUITY` → live program segments, matching video codec/resolution/audio parameters across the boundary, and zero segment errors.
2. **MPEG-TS (`etv_next_concat`) capture**: capture `.ts` output across the warm-up → live switch (including an artificially delayed first program / slow start) and verify monotonic PTS/DTS, no packet drops, and clean A/V start offset alignment on the live program after the switch.
3. **WebVTT sidecar capture**: with `webvttSidecarEnabled`, verify `live_sub.m3u8` returns 200 during warm-up and cues land at the right timestamps once live playback starts.

## Risks & Edge Cases

- **A/V alignment across the warm-up → live discontinuity in `hlsWrap`:** Our initial 2s split probe showed the warm-up segment's AAC stream ending ~190ms earlier than video at the cut point; verify with `stream-repro` on a real live program whether `hlsWrap` keeps live audio and video synchronized after the discontinuity (and if there is any drift, adjust the warm-up audio duration or `hlsWrap` timestamp handling in Phase 1).
- **Hardware encoder contention / failure during cache build:** If a hardware encoder (VAAPI/NVENC/QSV) is misconfigured or busy at startup, `EtvNextFastStartCache` logs a warning, leaves no broken cache behind, and sessions gracefully fall back to normal blocking startup.
- **Future `copy` video/audio mode on `etv_next`:** `toChannelConfig` always transcodes video and audio today (`aac`/`ac3`). If `etv_next` later adds video/audio passthrough (`mode: 'copy'`), fast-start should either skip passthrough configs or warn that source codecs may differ across the discontinuity.
- **Kodi / strict DASH-style HLS period parsers:** Keeping a 30s continuous warm-up clip ensures there is only one discontinuity in normal startups, and capping `DISCONTINUITY-SEQUENCE` progression to ≤1 per poll prevents empty-period errors when warm-up segments roll off.
- **Worker crash during warm-up & broken-channel retry loops:** Because `start()` returns before `.ready`, a broken channel/config fails asynchronously once `#failBeforeReady()` detects worker exit or timeout. Ending the session immediately causes the client's next playlist poll to get `404`, and the 60s per-channel fast-start cooldown ensures an auto-retrying client falls back to blocking startup and gets a synchronous HTTP `500` rather than looping black warm-up clips indefinitely.

## Out of Scope

- Legacy Tunarr FFmpeg HLS pipeline (`HlsSession`, `HlsSlowerSession`) and raw `mpegts_concat`.
- Passthrough modes (`hls_direct`, legacy `hls_direct_v2`) where output codecs vary per program.
- Custom warm-up images/videos/audio (Phase 2) and per-channel warm-up branding/overrides (Phase 3).
- Seeking the live schedule ahead by warm-up duration.
