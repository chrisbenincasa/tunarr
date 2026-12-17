---
date: 2026-12-17
categories:
  - Releases
slug: "2026.12.1"
---

# Tunarr 2026.12.1: Filler Audio Levels

Commercials and bumpers are often mastered louder than the shows around them. Transcode configs now let you set separate audio levels for filler content—either a custom volume percentage, separate EBU R128 loudness normalization targets, or both—so filler transitions don't blast over your programming.

This is mostly a bug-fix and security release—it includes several dependency vulnerability fixes alongside streaming, subtitle, guide, and external collection sync fixes—and also rebuilds the **XMLTV**, **HDHR**, and **Features** settings pages with the new form layout and sticky save bar.

<!-- more -->

## Filler audio levels

Open a transcode config under **Profiles > Transcode Configs** and switch to the **Audio** tab to find the new **Filler Audio** section.

![The Filler Audio section of a transcode config showing custom volume and loudness normalization settings](filler-audio.png)

- **Filler Audio Levels** defaults to **Default**, which plays filler with the config's main **Audio Volume** and **Audio Loudness Normalization** settings.
- Switch to **Custom** to configure **Filler Audio Volume** (%) and **Filler Loudness Normalization** (**Default** or **Custom (loudnorm)** with separate **Filler Loudness Target**, **Filler Loudness Range Target**, and **Filler Max True Peak** fields).
- Each filler setting replaces its main counterpart for filler items rather than combining—a main volume of 80% and a filler volume of 50% plays filler at 50%. Setting **Filler Loudness Normalization** to **Custom (loudnorm)** turns normalization on for filler even when the channel's main loudness normalization is off.
- Filler levels apply to items from filler lists and fallback clips, not the offline fallback image and soundtrack. When loudness normalization applies to filler, **Filler Audio Volume** has no effect—lower **Filler Loudness Target** instead. Filler cannot turn loudness normalization off while main loudness normalization is on.
- Channels using the [ErsatzTV next](../../../configure/ffmpeg/ersatztv-next.md) backend currently ignore filler audio levels because that backend does not support per-item audio controls yet.

Read the full guide in [Filler Audio](../../../configure/ffmpeg/transcode_config.md#filler-audio).

## Rebuilt XMLTV, HDHR, and Features settings

Following the rebuilt **Settings > General** page in 2026.12.0, three more settings pages now use the unified form layout, sticky save bar, and unsaved-changes guard:

![Settings > XMLTV showing the copyable Guide URL, read-only Guide File path, and form controls](settings-xmltv.png)

- **Settings > XMLTV** adds a copyable **Guide URL** row, displays the **Guide File** path as a read-only field, and adds a **Restore defaults** action in the header (staged as unsaved changes so **Reset** still undoes it).
- **Settings > HDHR** groups tuner options under **HDHomeRun tuner**, marks **Network Discovery (SSDP)** with a **Restart required** tag (and reminds you in the save bar when changed), and adds **Restore defaults**.
- **Settings > Features** splits flags into **Experimental** and **Escape hatches** sections and marks environment-controlled flags with a **Set by environment variable** tag and disabled switch.

## Smaller changes

- **Watermark conflict warning.** When **Enable Watermark** is turned on for a channel (on non-HLS Direct stream modes) while its selected transcode config has **Disable Watermarks** enabled, the channel's **Streaming** tab now shows a warning naming that config with a direct link to edit it. See [Watermarks](../../../configure/channels/watermarks.md).
- **Broader localization and Italian translations.** All strings added in 2026.12.0 are now translated in Italian, and previously hardcoded English text in the time slot and random slot editors (weekday names, ordering, padding, lateness, and mid-roll options), search field menu, channel Now Playing cards, smart collection and media source notifications, Troubleshoot page, and the Auto Create channel wizard page is now translatable. Block start times in Auto Create also follow your saved language and 12- or 24-hour clock setting.

## Notable fixes

- Raw `rtsp://` remote streams now play through the ErsatzTV next backend instead of showing the fallback card.
- Adding or editing a remote stream with an `rtmp://` URL now returns a clear validation error instead of silently playing the fallback card, because the ErsatzTV next backend does not support RTMP yet. See [Remote Streams](../../../configure/library/remote-streams.md).
- On Tunarr's built-in pipeline with Intel Quick Sync (QSV), image-based subtitles (such as Blu-ray PGS) now burn into the video instead of being omitted.
- Offline cards (both built-in and uploaded PNGs) on software-transcoded channels now encode as 4:2:0 (`yuv420p`) instead of H.264 High 4:4:4 Predictive, fixing decoder errors on players that expect 4:2:0.
- Standard HLS channels with subtitles enabled now start playback right away when viewers tune in before the first subtitle cue or after the last cue, instead of stalling or failing while waiting for a subtitle playlist.
- External collection syncs now track collection membership incrementally, untag items removed from a collection or deleted collections, use new database indexes to avoid full-table scans on large libraries, prevent overlapping sync runs, and isolate per-library errors so one failing library doesn't stall the rest. Stale collection tags left from items removed before upgrading aren't cleaned up automatically.
- Library scans now persist the `forced` flag on media streams so forced-subtitle stream selection rules match embedded forced tracks. Run **Force Scan** on existing libraries to populate the flag for previously scanned items.
- In Time Slots and Random Slots, custom shows with repeated programs (such as playlists built with Block Shuffle's **Loop Short Programs** or **Perfect Sync**) now play each occurrence in its true playlist position instead of clumping repeated items back-to-back.
- Cached guide recalculations on channels with **Rebuild each cycle** enabled no longer shrink the guide window on each pass or leave a leading flex gap over already-aired programs.
- Tunarr now writes `xmltv.xml` to a temporary file and swaps it into place atomically (falling back to streaming writes when rename isn't supported, such as single-file Docker bind mounts), so clients fetching `/api/xmltv.xml` during a refresh don't receive truncated or spliced XML.
- Opening the web UI with a saved non-English language or 24-hour clock now formats dates in that locale immediately on load instead of staying in English until a later re-render.
- Updated server and web dependencies to resolve several upstream security vulnerabilities, including denial-of-service issues when parsing malformed audio files, NFO files, or uploads, HTTP body-validation bypasses, and cross-domain redirect header leaks.

## Breaking change for reverse proxy setups

Numeric hop counts of `2` or higher in `TUNARR_SERVER_TRUST_PROXY` (or `--trust_proxy`) are no longer honored—Tunarr logs a warning at startup and trusts no proxy, because hop counts allow clients to spoof `X-Forwarded-*` headers. Set `TUNARR_SERVER_TRUST_PROXY` to your reverse proxy's IP address or CIDR (comma-separated for multiple), or `true` to trust any proxy. See [Server configuration](../../../getting-started/run.md#server).
