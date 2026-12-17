# Issue #2707: XMLTV guide export produces truncated/spliced programme elements

> **Status (12/16/2026):** Fix open in PR #2708 (atomic rename including symlink targets + stream writes); waiting on reporter confirmation on #2707.

- **Issue:** https://github.com/chrisbenincasa/tunarr/issues/2707
- **Date:** 2026-12-16

## Summary

The reporter saw malformed XML from `GET /api/xmltv.xml` on `v2026.12.0` (Docker on a QNAP NAS, 457 channels, ~15,000 programmes): a `<desc>` element on channel `C1832` was cut off mid-word (`<desc>Stardat`) and immediately followed by the opening `<programme start="20261215191010 +0000" ... channel="C1837.211.tunarr.com">` of the next channel.

## Findings

1. **Not related to #2689 / PR #2692 (shrinking slot schedules).** PR #2692 only fixed guide horizon calculation in `TVGuideService.updateCachedChannel`.
2. **PR #2531 shipped in `v2026.11.3`, not `v2026.12.0`.** Between `v2026.11.3` and `v2026.12.0`, the only change in `XmlTvWriter.ts` was 3 lines adding `remote_stream` (PR #2615); `streams.ts`, `TvGuideService.ts`, `/api/xmltv.xml`, and the bundled Node version (`22.23.4`) were unchanged.
3. **Ruled out:**
   - `XmlTvWriter.serializeChunks()` + `@iptv/xmltv`: `writeXmltv` unconditionally closes `</desc>`, `</programme>`, and `</tv>`, and `serializeChunks` asserts `body.endsWith('</tv>')` before slicing. It cannot yield a chunk ending in `<desc>Stardat`.
   - `ReplaceAllTransform` (`server/src/util/streams.ts`): replaces `{{host}}` with a carry buffer of at most 7 characters and cannot drop bytes or splice channels.
   - `FileHandle.writeFile` in Node `22.23.4`: verified locally with >512 KiB and multi-byte UTF-8 chunks that sequential `file.writeFile(chunk)` calls append cleanly on local ext4.
4. **Real defects found in `writeChunksInPlace` (`server/src/services/XmlTvWriter.ts`):**
   - **In-place `copyFile(tempPath, outputPath)` races with streaming `GET /api/xmltv.xml`:** `copyFile` opens the destination with `O_TRUNC` on the same inode while `/api/xmltv.xml` streams that inode. Any overlapping read sees bytes `[0..N)` from the old file and `[N..end)` from the new file, producing truncated/spliced XML (PR #2531's review incorrectly assumed an overlapping read would still be well-formed).
   - **Kernel `copy_file_range(2)` via `copyFile` + `FileHandle.writeFile` loop:** On Linux Docker / overlayfs / NAS mounts, `fs.copyFile` uses `copy_file_range(2)`, which has known truncation/EOF quirks, and looping `file.writeFile(chunk)` on an open `FileHandle` bypasses standard Node stream backpressure.

## Fix (`fix/2707-xmltv-write`)

- Replaced `writeChunksInPlace` with `writeChunksAtomically` in `server/src/services/XmlTvWriter.ts`:
  - Resolves symlinked `outputPath` targets via `realpath` (or `readlink` for dangling symlinks) so both regular files and symlinks get atomic replacement.
  - Streams `serializeChunks()` to `${targetPath}.tmp` via `pipeline(Readable.from(chunks), createWriteStream(tempPath, { encoding: 'utf8' }))`, preserves permissions, and atomically replaces `targetPath` with `rename(tempPath, targetPath)`, so any in-flight `GET /api/xmltv.xml` reader finishes reading the old inode intact.
  - Falls back to staging `${outputPath}.tmp` + userspace stream copy (`pipeline(createReadStream(tempPath), createWriteStream(targetPath))`) when a symlink's target directory is not writable or when `rename` fails with `EBUSY` / `EXDEV` / `EPERM` / `EACCES` (e.g. Docker single-file bind mounts), avoiding `copy_file_range(2)`. (Those in-place fallbacks still truncate the live inode because the OS cannot atomically swap the directory entry there.)
- Added regression tests in `server/src/services/XmlTvWriter.test.ts` covering:
  - Concurrent open reader during a guide rewrite on both regular files and symlinks.
  - Permission preservation across atomic rename.
  - Dangling symlinks, cross-directory symlinks, and symlinks pointing into a non-writable target directory.
  - Rename-failure fallback (`EBUSY` / `EXDEV` / `EPERM` / `EACCES`) and non-fallback error propagation (`ENOSPC`).

## Follow-up posted on #2707

Asked the reporter to confirm whether the `xmltv.xml` file on disk itself contains the splice, whether `POST /api/xmltv/refresh` reproduces it at the exact same spot or moves/clears it, and whether `xmltv.xml` is at the default `/config` path or a custom `outputPath` / single-file bind mount on the QNAP NAS.
