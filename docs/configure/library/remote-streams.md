# Remote Streams

Remote Streams let you add external video URLs, online VODs, and live streams to your Tunarr library and schedule them on channels alongside your Plex, Jellyfin, Emby, and local media.

!!! info "Requires ErsatzTV next backend"

    Remote streams are played by the [ErsatzTV next streaming backend](../ffmpeg/ersatztv-next.md). Channels using Tunarr's built-in FFmpeg pipeline cannot play remote streams. Enable **Use ErsatzTV next Backend** on the channel's **Streaming** tab (or globally under **Settings → Features**) and use an eligible stream mode (**HLS**, **HLS Direct v2**, or **MPEG-TS**).

## Supported Providers

Each remote stream uses one of three providers, depending on the kind of source:

| Provider | Best For | Duration Behavior | External Tool Required |
| -------- | -------- | ----------------- | ---------------------- |
| **Raw** | Direct HTTP, HLS (`.m3u8`), DASH (`.mpd`), or RTSP streams | **Finite** or **Live** | None |
| **yt-dlp** | Online VODs (e.g. YouTube videos) | **Finite** only | `yt-dlp` |
| **Streamlink** | Live streams (e.g. Twitch, YouTube Live) | **Live** only | `streamlink` |

!!! note "RTMP is not supported yet"

    Tunarr rejects `rtmp://` URLs, because the ErsatzTV next backend cannot open RTMP streams yet. If the server also offers the stream over HTTP, HLS, or RTSP, use that URL instead.

### Duration Behavior

- **Finite (known duration):** For videos with a fixed length. You can enter the duration manually in seconds or use **Probe Stream** after saving to detect it automatically.
- **Live (indefinite stream):** For live broadcasts without a fixed end. Set **Scheduled play duration (seconds)** to control how long the live stream occupies a channel slot before Tunarr moves to the next item (for example, `1800` for 30 minutes).

## Creating and Managing Remote Streams

Go to **Library → Remote Streams** and click **New Remote Stream**.

1. **Stream URL:** Enter the `http://`, `https://`, or `rtsp://` URL. Click **Validate URL** to check that the URL is well-formed and reachable (and that the selected provider's tool is available on the server).
2. **Provider:** Choose **Raw**, **yt-dlp**, or **Streamlink**. If `yt-dlp` or `streamlink` is not detected on the server, its option is disabled until the tool is installed or configured.
3. **Duration Behavior & Duration:** Choose **Finite** or **Live** (when using Raw) and set the duration in seconds.
4. **Metadata:** Set a **Title** (required), plus optional **Description** and **Thumbnail URL** for the EPG and UI.
5. **Quality / Format (optional):**
    - For **Streamlink**, pick a **Quality Preference** such as `best`, `1080p60`, `1080p`, `720p60`, `720p`, `480p`, or `worst` (defaults to `best`).
    - For **yt-dlp**, enter a **yt-dlp Format Selector** passed to `yt-dlp -f` (defaults to `bv*[height<=1080]+ba/b`).

### Probing a Stream

After creating a remote stream, you can probe it from the **Remote Streams** table (the **Probe stream** icon) or by clicking **Probe Stream** on its edit page:

- Probing from the **Remote Streams** table inspects the stream, caches the detected video/audio codec, resolution, and pixel format as a probe hint (allowing the ErsatzTV next worker to start playback faster without an extra probe at tune time), and updates the **Last Probed** timestamp.
- Clicking **Probe Stream** on the edit page runs the same probe and also fills in any empty title, description, or thumbnail fields — and updates the duration for **Finite** streams — in the form so you can review and save them.

## Adding Remote Streams to a Channel

1. Open a channel and make sure **Use ErsatzTV next Backend** is enabled on its **Streaming** tab (or enabled globally).
2. Go to the channel's **Programming** tab and click **Add Media**.
3. Switch the media selector to **Remote Streams**, select the remote streams you want to schedule, and save the channel.

## Configuring `streamlink` and `yt-dlp`

Raw HTTP/HLS/DASH/RTSP streams work out of the box with no extra tools. To use the **Streamlink** or **yt-dlp** providers, the corresponding binary must be available to the Tunarr server.

By default, Tunarr searches your system `PATH` at startup for `streamlink` and `yt-dlp`.

### Custom Executable Paths (Non-Docker Installs)

If `streamlink` or `yt-dlp` is installed outside your default `PATH` (for example, inside a Python virtualenv, `pipx` bin directory, Homebrew prefix, or custom Windows location), you can point Tunarr directly at the executable in either of two ways:

1. **Web UI (**Settings → FFmpeg → Remote Stream Tools**):**
    - View the current availability, detected version, and resolved path for both **Streamlink** and **yt-dlp**.
    - Enter a custom **Streamlink Executable Path** and/or **yt-dlp Executable Path** and click **Save**. Tunarr immediately verifies the executable with `--version` and updates its status—no server restart required.
    - Leave a field empty to revert to auto-detection from `PATH`, or click **Re-detect** after installing a tool on `PATH`.
2. **Environment variables:**
    - Set `TUNARR_STREAMLINK_PATH` and/or `TUNARR_YT_DLP_PATH` to the full path of the executable (see [Environment Variables](../../getting-started/run.md#streaming)).
    - Environment variables take precedence over the UI settings. When set, the corresponding field in **Settings → FFmpeg → Remote Stream Tools** is shown as overridden.

!!! note "Template syntax restriction"

    The ErsatzTV next worker expands `{{NAME}}` template tokens in script commands and arguments. Streamlink URLs, quality preferences, and executable paths containing `{{` are rejected by Tunarr.
