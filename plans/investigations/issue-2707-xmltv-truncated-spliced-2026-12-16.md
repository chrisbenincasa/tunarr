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
  - Streams `serializeChunks()` to `${outputPath}.tmp` via `pipeline(Readable.from(chunks), createWriteStream(tempPath, { encoding: 'utf8' }))`.
  - For regular files, preserves permissions and atomically replaces `outputPath` with `rename(tempPath, outputPath)`, so any in-flight `GET /api/xmltv.xml` reader finishes reading the old inode intact.
  - For symlinks, or when `rename` fails with `EBUSY` / `EXDEV` / `EPERM` / `EACCES` (e.g. Docker single-file bind mounts), falls back to a userspace stream copy (`pipeline(createReadStream(tempPath), createWriteStream(outputPath))`), avoiding `copy_file_range(2)`.
- Added regression tests in `server/src/services/XmlTvWriter.test.ts` covering:
  - Concurrent open reader during a guide rewrite (verifies the open reader receives the complete, parseable old document and new readers receive the new one).
  - Permission preservation across atomic rename.

## Draft reply for #2707

> Thanks for the detailed report and the raw XML snippet.
>
> We tracked down an atomic-replacement bug in `XmlTvWriter` introduced when XMLTV writes moved to chunked scratch writes + in-place `copyFile` (which also uses `copy_file_range` on Linux/Docker and truncates the live `xmltv.xml` inode in place while `/api/xmltv.xml` is streaming it). We're switching `XmlTvWriter` to stream chunks via `createWriteStream` and atomically `rename` the scratch file into place (falling back to a userspace stream copy only for symlinks / single-file bind mounts).
>
> Before we close this out, could you confirm one detail if you still have the broken output or can test the fix? Was the splice (`<desc>Stardat<programme ... channel="C1837.211.tunarr.com">`) present in the `xmltv.xml` file **on disk**, and did triggering a manual XMLTV refresh move/clear it or reproduce it at the exact same spot?
