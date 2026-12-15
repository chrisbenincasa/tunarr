---
date: 2026-12-14
categories:
  - Releases
slug: "2026.12.0"
---

# Tunarr 2026.12.0: Remote Stream Sources

You can now add external video URLs, online VODs, and live streams to your Tunarr library and schedule them on channels alongside your Plex, Jellyfin, Emby, and local media. **Remote Streams** supports direct HTTP, HLS, DASH, RTSP, and RTMP URLs out of the box, plus online VODs via `yt-dlp` and live streams via `streamlink`.

This release also adds selectable keyword search fields and a multi-line filter editor, rebuilds **Settings > General** with section tabs and a sticky save bar, runs the Docker container as a non-root user by default, and adds Italian localization.

<!-- more -->

## Remote streams

Manage remote streams under **Library > Remote Streams** and click **New Remote Stream** to add a URL. Each stream uses one of three providers:

- **Raw** plays direct HTTP, HLS (`.m3u8`), DASH (`.mpd`), RTSP, or RTMP URLs for either finite videos or live streams, with no extra tools.
- **yt-dlp** plays finite online VODs (such as YouTube videos) with an optional format selector.
- **Streamlink** plays live streams (such as Twitch or YouTube Live) with a configurable quality preference and scheduled play duration.

![The Remote Streams page showing configured streams and the New Remote Stream action](remote-streams.png)

Click **Validate URL** while creating a stream to check that the URL is reachable and the provider's tool is available. After saving, **Probe Stream** detects the duration and metadata for finite streams and caches codec and resolution hints so playback starts faster.

To schedule a remote stream, open a channel's **Programming** tab, click **Add Media**, and switch the selector to **Remote Streams**. Remote streams require the [ErsatzTV next streaming backend](../../../configure/ffmpeg/ersatztv-next.md) on an **HLS**, **HLS Direct v2**, or **MPEG-TS** channel; channels on Tunarr's built-in pipeline play an error screen instead.

The Docker image bundles `yt-dlp` and `streamlink`. On native installs, Tunarr checks `PATH` at startup, and you can set custom executable paths under **Settings > FFmpeg > Remote Stream Tools** or with `TUNARR_YT_DLP_PATH` and `TUNARR_STREAMLINK_PATH`.

Read the full guide in [Remote Streams](../../../configure/library/remote-streams.md).

## Keyword search fields and multi-line filters

Click the filter icon inside the **Keywords** search box to choose which text fields keyword search checks: **Title**, **Show / Artist**, **Season / Album**, **Cast & Crew**, **Tagline**, and **Summary**. **Summary** is off by default so plot descriptions don't drown out title matches, and internal IDs or stream metadata no longer match keyword searches.

When you save a search as a **Smart Collection**, Tunarr saves the active keyword fields alongside your keywords and filter. Existing smart collections keep searching all searchable fields. Structured filter queries also gain a `season_title` field (for example, `season_title:"Season 1"`).

![The search bar with the keyword search field menu and a formatted multi-line filter query](search-filters.png)

The **Filter** box now spans multiple lines everywhere it appears — search, library browsing, smart collections, the programming selector, and Auto Create. Press **Shift+Enter** to insert a line break while **Enter** still runs the search. Once a filter is longer than about 80 characters, a format button appears in the box to switch between an indented multi-line layout and a single line.

See [Keyword Search Fields](../../../configure/library/smart-collections.md#keyword-search-fields) and [Long Queries](../../../misc/search/index.md#long-queries).

## Rebuilt General settings

**Settings > General** has been rebuilt with underline section tabs — **Server**, **Logging**, **Backups**, and **This browser** — backed by a single form and a sticky save bar.

![Settings > General showing the Server, Logging, Backups, and This browser tabs](settings-general.png)

- Edits stay intact as you switch tabs, and colored dots mark tabs with unsaved changes or validation errors.
- The save bar appears only when something has changed, counts changes across tabs, supports **Ctrl+S** / **⌘S**, and warns before you leave the page with unsaved edits.
- Browser-local preferences under **This browser** (**Language**, **Time Format**, and **Density**) apply right away and don't require saving.

## Non-root Docker container

The Tunarr Docker image now drops privileges at startup and runs Tunarr as a built-in `tunarr` user (`1000:1000`) instead of `root`.

- Set `PUID` and `PGID` to match your host directory's ownership. At startup, the entrypoint updates ownership of files under `/config/tunarr` (or `TUNARR_DATABASE_PATH`, if set) that don't match `PUID:PGID`, so existing root-owned installs upgrade without a manual `chown` and without touching sibling directories under `/config`.
- When GPU devices (`/dev/dri`, `/dev/kfd`, `/dev/mpp_service`, `/dev/rga`, `/dev/dma_heap`) are mounted for hardware transcoding, the entrypoint automatically adds the `tunarr` user to their groups.
- **Upgrading with extra mounts:** Writable directories mounted outside `/config/tunarr` (such as custom transcode, backup, log, or XMLTV paths) aren't auto-chowned, so ensure they are writable by `PUID:PGID`. If you mount local media with restrictive host permissions (e.g., Unraid `99:100` or TrueNAS `568:568`), set `PUID`/`PGID` to match.
- Set `TUNARR_SKIP_CHOWN=true` to disable the startup ownership pass (for example on root-squashed NFS), or set `PUID=0` and `PGID=0` to keep running as `root`. Running with `docker run --user` is also supported.

See [Running as a Non-Root User](../../../getting-started/run.md#running-as-a-non-root-user).

## Smaller changes

- **Auto Create templates and continuous schedules.** Export an Auto Create setup to a `.tunarr-template.json` file from the review step with **Export template**, and load it on step 1 with **Import template** to build the same style of channel against your own libraries (Binge Channel export is disabled for now). New Auto Create channels also turn on **Rebuild each cycle** automatically so they keep building fresh programming and pick up newly matched items after library scans. See [Auto Create](../../../configure/channels/auto-create.md).
- **Reset a slot or schedule.** On slot channels with **Rebuild each cycle** turned on, each slot now has a **Start over** action to restart that slot (and any slots linked to it) from the beginning, and both slot editors and the channel programming banner have a **Reset schedule** button to start the whole schedule fresh after the program on air. See [Rebuild Each Cycle](../../../configure/scheduling/concepts.md#rebuild-each-cycle).
- **More hardware acceleration modes for ErsatzTV next.** Transcode configs now expose **AMD AMF** (with an optional **AMF Device** index), **Rockchip MPP**, and **Vulkan** for channels using the ErsatzTV next backend. Channels on Tunarr's built-in pipeline warn and fall back to software encoding if assigned one of these configs. See [ErsatzTV next backend](../../../configure/ffmpeg/ersatztv-next.md).
- **Automatic FFmpeg log cleanup.** Tunarr now prunes old FFmpeg report files (`ffmpeg-report-*.log`) and error logs (`ffmpeg-error-log-*.log`) hourly and at startup, keeping the 50 newest files by default. Configure the count with **FFMPEG Log Files to Keep** under **Settings > FFmpeg**. Reports for running FFmpeg processes and files modified in the last 10 minutes are never deleted. See [Log Files to Keep](../../../configure/ffmpeg/index.md#log-files-to-keep).
- **Italian UI and localized dates.** Italian (**Italiano**) is now available under **Settings > General > This browser**, and leftover English strings in the FFmpeg banner, slot tables, watermark settings, and program dialogs are now translatable. Date pickers and the TV guide header follow your chosen language's date order without conflicting with the 12- or 24-hour clock setting.
- **Faster large lineup saves.** Saving a large channel lineup is 11–15% faster with up to 39% shorter server stalls.

## Notable fixes

- In `hls` mode, audio and video no longer fall out of sync when a program's audio runs more than 10 seconds past its video, or drift behind audio after long sessions and error-screen transitions.
- MPEG-TS channels (including HDHomeRun endpoints and ErsatzTV next `mpegts` channels) no longer keep transcoding after Jellyfin or other clients that send `HEAD` requests stop watching.
- Text subtitle burn-in works again on channels using Intel Quick Sync (QSV), both at stream start and when tuning into a program already in progress.
- Wide HDR videos scaled to smaller channel resolutions with software HDR-to-SDR tone mapping (such as 3840×1600 in a 720p channel) no longer fail with an error screen from odd height dimensions.
- Animated GIF watermarks now keep looping in built-in pipeline streams instead of playing once and freezing.
- With **Update Play Status** enabled, each Tunarr install now reports to Plex as its own `Tunarr` device and keeps concurrent channels as separate Now Playing sessions instead of overwriting each other. After upgrading, the old shared Plex device entry goes stale and can be deleted manually.
- In stream selection rules, the audio **Languages** field is now an ordered priority list you can drag or reorder with arrows (and accepts typed language codes) instead of always sorting alphabetically, and **Audio language** and **Subtitle language** condition clauses now display the chosen language instead of looking blank.
- On channels with **Rebuild each cycle**, saving a schedule no longer moves unaired **Ordered Shuffle** slots to a different episode, and Jellyfin or Emby items with fractional millisecond durations no longer break cycle rebuilds or schedule edits.
- Redirect slots whose target channel was deleted now play flex during background schedule rebuilds instead of airing an error screen.
- Music library scans on Jellyfin 12.4.0 now import every artist instead of stopping after the first 50.
- Titles with emoji are now indexed in search (run **Force Scan** on existing libraries to add previously missed items), and a single invalid document no longer prevents up to 99 neighboring items in the same batch from being indexed.
- Local TV scans now recognize underscore season folders (`Season_01`) and `ytdl-sub` style episode filenames (such as `s2016.e100761` or episode-only `.E259.`), local music video scans fall back to `<year>` in NFO files when `<premiered>` is missing, rescanning a movie updates corrected provider IDs (such as IMDb IDs), and single-item remote rescans for synced playlists now import missing episodes and tracks.
- Duplicate studio entries are merged on upgrade and no longer created during concurrent scans.
- The channel **Now Playing** card now shows the flex image during long flex and redirects instead of a stuck loading skeleton, and updates automatically when programs change.
- Scheduled start and end times now appear in the mobile TV guide and in the program details modal.
- Changing the field in a search filter rule no longer blanks out the operator dropdown, and bulk filler assignment dialogs now warn when more than 1,000 channels are selected instead of failing with a 400 error.
- `tunarr settings view` and `tunarr settings update` CLI commands now exit cleanly instead of hanging.

## ErsatzTV next v0.2.11

This release updates the ErsatzTV next backend from v0.2.7 to v0.2.11 and updates the bundled [ErsatzTV-ffmpeg](https://github.com/ErsatzTV/ErsatzTV-ffmpeg/releases/tag/9.1-2) build in the Docker image from `8.1.2-9` to `9.1-2` (also recommended for native installs). The changes below apply to channels that use the ErsatzTV next backend.

- Audio no longer drifts out of sync over time at program transitions on MPEG-TS clients such as Plex Live TV and VLC.
- Channels no longer stop early on an idle timeout when the transcode folder lives on an exFAT/FAT32 drive or a filesystem with a skewed clock.
- HDR10 metadata no longer leaks into tone-mapped SDR output, and VAAPI HDR tone mapping no longer fails on PQ content without mastering display metadata.
- **NVIDIA (NVENC / CUDA):** Watermark and subtitle overlays now run in hardware for both 8-bit and 10-bit content (with corrected overlay color range on FFmpeg 9). NVENC detection works again on drivers older than 550 (driver 530.41+ on Linux, 531.61+ on Windows), and H.264 10-bit encodes in software so the minimum driver requirement stays at 530 instead of 570.
- **AMD (AMF / VAAPI):** Padding and overlays now run in hardware with AMF. AMF fixes 10-bit output, HDR tone mapping, overly bright 10-bit output on newer AMD drivers, and bit-depth conversion errors, and decodes VP9 in software to avoid hangs on GPUs such as Raven Ridge APUs. VAAPI H.264 streams on AMD `radeonsi` GPUs in Docker no longer hang.
- **Vulkan:** Padding, deinterlacing, and watermark/image-subtitle overlays now run in hardware. Fixes bit-depth conversion failures, distorted scaling on NVIDIA GPUs, and Dolby Vision profile 5 playback on GPUs that can't hardware-decode 10-bit HEVC with Vulkan.
- **Apple VideoToolbox:** Pixel format conversion, deinterlacing, rotation, padding, and overlays now run in hardware.

See the upstream release notes for [v0.2.8](https://github.com/ErsatzTV/next/releases/tag/v0.2.8), [v0.2.9](https://github.com/ErsatzTV/next/releases/tag/v0.2.9), [v0.2.10](https://github.com/ErsatzTV/next/releases/tag/v0.2.10), and [v0.2.11](https://github.com/ErsatzTV/next/releases/tag/v0.2.11).

## Breaking change for API clients

`GET` and `PUT /api/plex-settings` have been removed. The `plexStream` settings block was unused by both the server and the web UI. Existing `settings.json` files containing `plexStream` still load cleanly and drop the key on the next save.
