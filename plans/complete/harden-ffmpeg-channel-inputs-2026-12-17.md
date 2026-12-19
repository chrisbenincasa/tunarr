# Harden Channel Asset Inputs to FFmpeg and ErsatzTV Next

> **Status (12/17/2026):** Implemented — PR opened on private advisory fork for GHSA-25jc-rmhg-7wg8. Public report #2710 closed per `SECURITY.md`. Follow-up enhancement for user-configurable extra trusted roots filed at #2714.

## Problem

Channel asset fields (`offline.picture`, `offline.soundtrack`, `watermark.url`, and `icon.path` when used as a watermark fallback) accept arbitrary strings (`z.string().optional()`). At playback time, several paths hand those strings directly to FFmpeg, `ffprobe`, or the ErsatzTV next worker without going through `outboundRequestGuard` or restricting schemes/paths:

1. `channel.offline.picture` passes verbatim to FFmpeg `-i` (`FfmpegStreamFactory.createOfflineSession`) and to ErsatzTV next (`EtvNextPlayoutItemMapper`).
2. `channel.offline.soundtrack` passes verbatim to `ffprobe` (`FfmpegInfo.probeFile`), FFmpeg `-i` (`FfmpegStreamFactory.createOfflineSoundtrackInput`), and ErsatzTV next `amovie` (`EtvNextPlayoutItemMapper`).
3. `channel.watermark.url` skips `CacheImageService` when `parsed.host.includes('localhost')` (`WatermarkResolver`), which is bypassable via `file://localhost/...` or `http://localhost.attacker.com/...`.
4. `channel.icon.path` (when `watermark.enabled` is true and `watermark.url` is empty) returns verbatim from `resolveIconUrl` and bypasses `CacheImageService`.
5. The built-in FFmpeg pipeline sets no global `-protocol_whitelist` (only `ConcatInputFormatOption` sets one for concat inputs).

An unauthenticated API caller can therefore bypass `outboundRequestGuard` (reaching cloud metadata endpoints like `169.254.169.254`), pass arbitrary local media paths, or invoke arbitrary FFmpeg protocols.

## Design

### 1. Input classification and trusted local roots (`server/src/util/channelAssetUtil.ts`)

- Classify every non-empty channel asset string into:
  - `http`: `http:` or `https:` URL
  - `local`: bare filesystem path (no URL scheme, preserving Windows drive letters like `C:\...`)
  - `invalid`: any other URL scheme (`file:`, `concat:`, `subfile:`, `rtsp:`, `tcp:`, etc.) or malformed value
- Restrict `local` paths via `path.resolve` + `fs.realpath` containment against Tunarr-managed trusted roots (not API-mutable DB rows):
  - `<databaseDirectory>/images/` for image assets (built-in images and `/images/uploads/`)
  - `<databaseDirectory>/uploads/audio/` for soundtrack assets (`POST /upload/audio`)
  - Runtime resolution also permits already-cached paths under `<databaseDirectory>/cache/{images,media}/` so `WatermarkResolver` -> `FfmpegStreamFactory` handoffs work cleanly while API writes still reject cache paths.
- Match Tunarr's own local image URLs strictly by origin (protocol `http:`/`https:`, exact host matching loopback or `boundInterfaceHost()`, exact server port, and pathname under `/images/` with no traversal segments) rather than `parsed.host.includes('localhost')`.

### 2. Guarded file caching (`CacheImageService` + `downloadUrlToFile`)

- Generalize `downloadImageToFile` to `downloadUrlToFile(url, path, maxBytes)` using `checkOutboundUrl`, `outboundRequestGuard`, streaming byte-cap enforcement, and atomic write-then-rename.
- Keep `CacheImageService.getOrDownloadImageUrl` (10 MiB cap, `cache/images/<hash>`) for images (`watermark.url`, `icon.path` fallback, `offline.picture`).
- Add `CacheImageService.getOrDownloadMediaUrl` (50 MiB cap, `cache/media/<hash>`) for non-image media (`offline.soundtrack`) without polluting the `cached_image` table or `/cache/images/` route.

### 3. Shared resolver (`ChannelAssetResolver`) for both streaming backends + API write validation

- **API write boundary** (`POST /api/channels`, `PUT /api/channels/:id`): validate `offline.picture`, `offline.soundtrack`, `watermark.url`, and `icon.path` via `ChannelAssetResolver.validateChannelAssets(...)` (scheme check, `checkOutboundUrl` for HTTP(S), trusted-root check for local paths), returning `400` on invalid input.
- **Runtime resolution** (defense-in-depth for pre-existing DB rows, shared across both backends):
  - `WatermarkResolver` resolves both `watermark.url` and the `channel.icon` fallback through `ChannelAssetResolver.resolveImageAsset`.
  - `FfmpegStreamFactory` resolves `watermark.url` (defense-in-depth for direct callers such as `TroubleshootService`), `channel.offline.picture` via `resolveImageAsset`, and `channel.offline.soundtrack` via `resolveSoundtrackAsset` before calling `ffprobe` or building FFmpeg inputs.
  - `EtvNextPlayoutWriter` resolves `offlinePicture` and `offlineSoundtrack` via `ChannelAssetResolver` when building `ScreenOptions`.

### 4. Per-input `-protocol_whitelist` on built-in FFmpeg pipeline

- In `FfmpegCommandGenerator.generateArgs`, prepend `-protocol_whitelist file,http,https,tcp,tls,crypto,pipe` before every `-i` input (video, audio, watermark, subtitle, concat) unless the input already provides its own `-protocol_whitelist` (such as `ConcatInputFormatOption`), since FFmpeg applies `-protocol_whitelist` per input.

## Verification

- Unit tests for `channelAssetUtil` (schemes, Windows drive paths, symlink/traversal containment, own-origin matching).
- Unit tests for `ChannelAssetResolver`, `WatermarkResolver`, `FfmpegStreamFactory`, and `EtvNextPlayoutWriter` (including `file://localhost/...`, `http://localhost.evil.com/...`, `channel.icon` fallback, blocked metadata URLs, uploaded image/audio roots, soundtrack caching, troubleshoot watermark defense-in-depth, and offline fallback wiring).
- Route-level tests in `channelsApi.assetValidation.test.ts` for `400` responses on `POST /channels` and `PUT /channels/:id`.
- Unit tests in `FfmpegCommandGenerator.test.ts` asserting `-protocol_whitelist` precedes every `-i` input without duplicating on concat inputs.
- Run `pnpm --dir server typecheck`, `pnpm lint-changed`, `pnpm exec prettier --write`, and Vitest suites.

## Follow-ups

- [#2714](https://github.com/chrisbenincasa/tunarr/issues/2714): Allow users to configure additional trusted local root directories for channel assets.
- `GHSA-wrpm-mpj6-ppmp` (separate advisory/PR): Harden `extractLocalUploadFilename()` in `server/src/util/iconUtil.ts` against Windows backslash traversal.
