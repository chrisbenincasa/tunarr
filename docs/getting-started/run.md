# Run

This page describes how to get Tunarr running with various methods and installation methods.

## Docker

```
docker run \
    -v "$(pwd)"/tunarr:/config/tunarr \
    -e "TZ=America/New_York" \
    -p 8000:8000 \
    chrisbenincasa/tunarr
```

Or if using `docker compose`...

```yaml title="docker-compose.yml"
version: '3.8'
services:
  tunarr:
    image: chrisbenincasa/tunarr:latest
    container_name: tunarr
    ports:
      - ${TUNARR_SERVER_PORT:-8000}:8000
    environment:
      - LOG_LEVEL=${TUNARR_LOG_LEVEL:-INFO}
      # Replace this with your timezone to ensure accurate guide
      # data and scheduling.
      - TZ=America/New_York
    volumes:
      # Choose a path on your host to map to /config/tunarr. This ensures
      # that restarting the container will not delete your settings or DB.
      - /path/to/tunarr/data:/config/tunarr
```

### Running as a Non-Root User

The Tunarr Docker image includes a built-in `tunarr` user (UID/GID `1000:1000`). By default, the container starts as `root` and the entrypoint script automatically drops privileges to this user before launching Tunarr. This means Tunarr itself never runs as `root`.

#### Matching host file ownership with `PUID` / `PGID`

If the data directory on your host is owned by a user other than UID `1000`, set the `PUID` and `PGID` environment variables to match. The entrypoint script will adjust the container user's UID/GID and fix ownership of the config directory at startup.

```
docker run \
    -v "$(pwd)"/tunarr:/config/tunarr \
    -e PUID=1001 \
    -e PGID=1001 \
    -e "TZ=America/New_York" \
    -p 8000:8000 \
    chrisbenincasa/tunarr
```

Or in `docker compose`:

```yaml title="docker-compose.yml"
services:
  tunarr:
    image: chrisbenincasa/tunarr:latest
    environment:
      - PUID=1001
      - PGID=1001
      - TZ=America/New_York
    volumes:
      - /path/to/tunarr/data:/config/tunarr
    # ...
```

!!! tip
    To find the UID and GID of the user that owns your data directory, run `ls -nd /path/to/tunarr/data` and use the third and fourth columns.

#### Hardware acceleration (`/dev/dri` and other GPU devices)

When you mount `/dev/dri` (or AMD `/dev/kfd` and Rockchip `/dev/mpp_service`, `/dev/rga`, `/dev/dma_heap` devices) for hardware transcoding, the entrypoint script automatically detects the device group ownership and adds the Tunarr user to the appropriate groups. No extra configuration is needed — just mount the device as usual:

```
docker run \
    --device /dev/dri:/dev/dri \
    -v "$(pwd)"/tunarr:/config/tunarr \
    -e "TZ=America/New_York" \
    -p 8000:8000 \
    chrisbenincasa/tunarr
```

#### Upgrading from older versions

Previous versions of Tunarr ran as `root` inside the container, so your data directory may be owned by `root` (UID `0`). The entrypoint script handles this automatically. At startup it changes the owner of any file under `/config/tunarr` (or `TUNARR_DATABASE_PATH`, if set) that isn't owned by `PUID:PGID`. No manual `chown` is required.

If you prefer to fix ownership yourself ahead of time:

```bash
sudo chown -R 1000:1000 /path/to/tunarr/data
```

A few setups need extra attention when upgrading:

- **Writable mounts outside `/config/tunarr`**: The automatic `chown` only touches Tunarr's data directory. If you mount separate directories for transcoding, backups, logs (`LOG_DIRECTORY`), or XMLTV output, make sure they are writable by `PUID:PGID` (default `1000:1000`).
- **Local media mounts**: Previously, running as `root` could read any host directory regardless of permissions. If your mounted media directories have restrictive permissions (such as `750` or `700` on Unraid `99:100` or TrueNAS `568:568`), set `PUID` and `PGID` to match the owner or group of those files.
- **Network mounts (NFS/SMB)**: Some mounts refuse `chown`, such as NFS with root squashing or SMB/CIFS shares with fixed mount ownership. Tunarr logs a warning and starts anyway, or you can set `TUNARR_SKIP_CHOWN=true`, but it can only write there if `PUID`/`PGID` already have write access.

#### Keeping Tunarr running as `root`

Set `PUID=0` and `PGID=0` to keep the old behavior (skips user remapping, `chown`, and `gosu`).

#### Running with `docker run --user`

If you start the container with `--user`, the entrypoint skips all user setup. It ignores `PUID`/`PGID`, doesn't change file ownership, and doesn't add `/dev/dri` groups. The mounted data directory must already be writable by that user, and you must pass device groups yourself with `--group-add`.

#### Read-only root filesystem

Running with `--read-only` is not supported.

#### HDHR auto-discovery note

If the SSDP server for HDHR auto-discovery can't bind UDP port 1900, Tunarr logs a warning and keeps running. Only automatic HDHR device discovery is affected. Clients can still connect by entering the address manually.

### Docker Desktop

If using Docker Desktop, before running the Tunarr container, you have to use the GUI to configure some of the options mentioned above. This can be done by clicking on the "Optional settings" button. This will show the UI below, where, at the very least, you should configure a volume bind mount (so that your configurations don't get deleted if the container restarts / Tunarr is upgraded). Set the "Container path" to `/config/tunarr` and the Host path to the path on your system where you want to save Tunarr data. Additionally, expose the port of your choice to access Tunarr, by setting "Host port" to the port of your choice.

![Docker Desktop Setup](../assets/docker-desktop.webp)

## Configuration

Tunarr has various command line / environment variables for configuration. These are listed below.

### Server

| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_DATABASE_PATH` | `--database` | `''` | Sets the path where Tunarr will write its data to. **NOTE** Do not set this if using Docker; use a bind mount pointed to `/config/tunarr` instead. |
| `TUNARR_SERVER_PORT` | `--port`/`-p` | `8000` | Sets the port that the Tunarr server will listen on. **NOTE** When using Docker, prefer using a port mapping instead of setting this. |
| `TUNARR_BIND_ADDR` | N/A | `0.0.0.0` | Sets the interface that Tunarr will bind to. By default, Tunarr listens on all network interfaces. **NOTE** This generally does not have to be changed. |
| `TUNARR_SERVER_TRUST_PROXY` | `--trust_proxy` | `false` | Trusts `X-Forwarded-*` headers from a reverse proxy. Set it to the proxy's IP or CIDR (comma-separated for several), or `true` to trust any proxy. `1` and `0` mean `true` and `false`. Hop counts such as `2` are not supported and trust no proxy. |
| `TUNARR_CORS_ORIGINS` | N/A | (same-origin) | Comma-separated list of browser origins allowed to call the Tunarr API cross-origin, e.g. `https://tunarr.example.com`. By default Tunarr sends no CORS headers, so browsers permit same-origin requests only. Set this only if you serve the web UI from a different origin than the API. |

### Logging

| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_LOG_LEVEL` | N/A | `info` | Sets the log level. Valid values: `trace`, `debug`, `info`, `warn`, `error`, `fatal`, `silent`. Overrides the UI setting. |
| `TUNARR_SLOW_QUERY_THRESHOLD_MS` | N/A | `500` | Logs a warning for each database query that runs at least this many milliseconds, with its SQL and the code that ran it. Queries block the server while they run, so these warnings explain freezes and stalls. Set to `0` to turn them off. |
| `LOG_DIRECTORY` | N/A | (data dir) | Sets a custom directory for log files. |
| `TUNARR_EVENT_LOOP_STALL_THRESHOLD_MS` | N/A | `1000` | Logs a warning each time the server is blocked for this many milliseconds or longer, with the tasks and scans that ran during the block. The check runs every 100 ms, so a block less than 100 ms over the threshold may not be logged. Streams and requests wait while the server is blocked, so these warnings explain freezes and stalls. Set to `0` to turn them off. |

### Streaming
| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_SESSION_CLEANUP_DELAY_SECONDS` | N/A | `15` | How long to wait before cleaning up a transcode session after the last disconnect |
| `TUNARR_SESSION_STALENESS_MS` | N/A | `60000` | How long, in milliseconds, an HLS viewer can go without requesting a playlist or segment before Tunarr treats it as disconnected. Raise this if a client drops out during long pauses in the stream. Does not apply to the ErsatzTV next pipeline. |
| `TUNARR_STREAMLINK_PATH` | N/A | (auto-detected on `PATH`) | Path to the `streamlink` executable used for Streamlink [Remote Streams](../configure/library/remote-streams.md). Overrides the path set in **Settings → FFmpeg → Remote Stream Tools**. |
| `TUNARR_YT_DLP_PATH` | N/A | (auto-detected on `PATH`) | Path to the `yt-dlp` executable used for `yt-dlp` [Remote Streams](../configure/library/remote-streams.md). Overrides the path set in **Settings → FFmpeg → Remote Stream Tools**. |

### Search (Meilisearch)

| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_MEILISEARCH_PATH` | N/A | (auto-detected) | Path to the Meilisearch binary. Tunarr will search common locations if not set. |
| `TUNARR_SEARCH_PORT` | N/A | (random available) | Port for the embedded Meilisearch instance. |
| `TUNARR_SEARCH_MAX_MEMORY` | N/A | (unlimited) | Maximum memory for Meilisearch indexing (e.g., `1024Mb`, `2Gb`). See [Meilisearch docs](https://www.meilisearch.com/docs/learn/self_hosted/configure_meilisearch_at_launch#max-indexing-memory). |
| `TUNARR_SEARCH_MAX_INDEXING_THREADS` | N/A | (all cores) | Maximum threads for Meilisearch indexing. Useful for limiting CPU usage. |
| `TUNARR_SEARCH_REDUCE_INDEXER_MEMORY_USAGE` | N/A | `true` | Reduces Meilisearch memory usage during indexing. See [Meilisearch docs](https://www.meilisearch.com/docs/learn/self_hosted/configure_meilisearch_at_launch#reduce-indexing-memory-usage). May [impact file storage](https://github.com/chrisbenincasa/tunarr/issues/1558). Not available on Windows. |
| `TUNARR_DISABLE_SEARCH_SNAPSHOT_IN_BACKUP` | N/A | `false` | When set to `true`, excludes Meilisearch snapshots from backups. The search index will be rebuilt on restore. |

### Artwork

| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_PROXY_ARTWORK` | N/A | `false` | When set to `true`, Tunarr proxies artwork requests through itself rather than redirecting clients directly to the media server URL. Useful when clients cannot reach your media server directly (e.g., behind a firewall or on a different network segment). |

### Transcoding

| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_TONEMAP_ENABLED` | N/A | `false` | Enable experimental HDR tonemapping. When set to `true`, Tunarr will apply HDR-to-SDR tonemapping when HDR source content is detected. See [HDR Tonemapping](../configure/ffmpeg/transcode_config.md#hdr-tonemapping). |
| `TUNARR_DISABLE_VULKAN` | N/A | `false` | Disable Vulkan-based tonemapping in the CUDA pipeline. Use if Vulkan is not available on your system or is causing stream failures; Tunarr will fall back to software tonemapping. |
| `TUNARR_DISABLE_VAAPI_PAD` | N/A | `false` | Disable hardware pad filters (`pad_vaapi`/`pad_opencl`) for VAAPI and fall back to software padding. Use if hardware padding causes artifacts or stream errors on your hardware. |
| `TUNARR_ERSATZTV_NEXT_ENABLED` | N/A | `false` | Enable the experimental ErsatzTV next streaming backend. When set to `true`, channels using the HLS, HLS Direct v2 and MPEG-TS stream modes are served by an `ersatztv-channel` worker instead of Tunarr's own pipeline. See [ErsatzTV next backend](../configure/channels/transcoding.md#ersatztv-next-backend-experimental). |
| `TUNARR_ERSATZTV_NEXT_PATH` | N/A | (unset) | Where to find the `ersatztv-channel` binary, either the binary itself or the directory holding it. Without it, Tunarr looks in `bin/` next to the server and in the working directory. |

### Performance

| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_USE_WORKER_POOL` | N/A | `true` | Runs background tasks, such as slot schedule generation, in a pool of worker threads. A worker that misses a task's deadline is terminated and replaced, and its queued tasks fail. Set to `false` to run these tasks on the main thread. |
| `TUNARR_WORKER_POOL_SIZE` | N/A | (CPU count, max 4) | Number of worker threads in the pool. Each worker adds memory use. Set to `0` to turn the pool off and run these tasks on the main thread, the same as `TUNARR_USE_WORKER_POOL=false`. Negative values are ignored. Recommended: no more than the number of CPUs on the host. |

### Debug

| Environment Variable | Command Line Flag | Default | Description |
| -------------------- | ----------------- | ------- | ----------- |
| `TUNARR_SERVER_PRINT_ROUTES` | `--print_routes` | `false` | Prints all server routes at startup. Useful for debugging. |

## Hardware Transcoding

### Nvidia

There are many ways to enable usage of an Nvidia GPU in a Docker container. The latest, and arguably simplest, method is to install and configure the [Nvidia Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

#### Docker CLI example with Nvidia

```
docker run \
    --runtime nvidia \
    -v "$(pwd)"/tunarr:/config/tunarr \
    -e "TZ=America/New_York" \
    -p 8000:8000 \
    chrisbenincasa/tunarr
```

#### Docker Compose example with Nvidia

```yaml title="docker-compose-nvidia.yml"
version: '3.8'
services:
  tunarr:
    image: chrisbenincasa/tunarr:latest
    container_name: tunarr
    ports:
      - ${TUNARR_SERVER_PORT:-8000}:8000
    environment:
      - TUNARR_LOG_LEVEL=${TUNARR_LOG_LEVEL:-INFO}
      - NVIDIA_VISIBLE_DEVICES=all
      - TZ=America/New_York
    volumes:
      # Choose a path on your host to map to /config/tunarr. This ensures
      # that restarting the container will not delete your settings or DB.
      - /path/to/tunarr/data:/config/tunarr
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu, video, utility]
```

### QSV (Intel) / VA-API (Video Acceleration API)

For QSV compatability in Docker, you must mount `/dev/dri` the container:

#### Docker CLI Example

```
docker run \
  -v "$(pwd)"/tunarr:/config/tunarr \
  --device /dev/dri:/dev/dri \
  -e "TZ=America/New_York" \
  -p 8000:8000 \
  chrisbenincasa/tunarr:latest
```

#### Docker Compose Example

```yaml title="docker-compose-vaapi.yml"
version: '3.8'
services:
  tunarr:
    image: chrisbenincasa/tunarr:latest
    container_name: tunarr
    ports:
      - ${TUNARR_SERVER_PORT:-8000}:8000
    environment:
      - TUNARR_LOG_LEVEL=${TUNARR_LOG_LEVEL:-INFO}
      - TZ=America/New_York
    # Pass all render devices to container
    devices:
      - /dev/dri:/dev/dri
    volumes:
      # Choose a path on your host to map to /config/tunarr. This ensures
      # that restarting the container will not delete your settings or DB.
      - /path/to/tunarr/data:/config/tunarr
```

## Standalone binaries

### \*nix Setup

Each release archive extracts to one folder named for the release, such as `tunarr-v2026.11.1-linux-x64/`. The folder holds the `tunarr` executable (`tunarr.exe` on Windows) and the binaries it runs beside it. The executable's name stays the same across releases, so service definitions and shortcuts keep working after an upgrade.

If the executable lost its permissions after extracting, re-add them. In Linux or macOS, run

```
chmod +x ./tunarr-v2026.11.1-linux-x64/tunarr
```

Replace the folder name with the one from the release you downloaded.

### Meilisearch Binary

!!! warning "Important"
    Tunarr releases include a packaged Meilisearch binary (`meilisearch` or `meilisearch.exe` on Windows) alongside the main Tunarr executable. **You must keep the Meilisearch binary in the same directory as the Tunarr binary.** Tunarr will not start properly if it cannot locate this file.

    When moving or installing Tunarr, always ensure both binaries are kept together.

### Run as a service

It's recommended to run Tunarr as a service / background task. Below are examples depending on your host OS.

#### systemd (Linux)

Below is a sample systemd service definition that can be used as a starting point to running Tunarr via systemd on Linux.

Setup:

1. In terminal, execute `sudo mkdir /opt/tunarr/`
2. Execute `sudo mkdir /opt/tunarr/streams`
3. Execute `sudo mv tunarr-v2026.11.1-linux-x64/* /opt/tunarr/` (replace the folder name with the one from the release you downloaded)
  1. **NOTE**: On each update, replace every file in this directory with the files from the new release's folder.
4. Execute `sudo nano /etc/systemd/system/tunarr.service`
5. Copy and paste the service definition below:

```systemd
[Unit]
Description=Tunarr
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/tunarr
ExecStart=/opt/tunarr/tunarr
ExecReload=pkill -INT tunarr
ExecStop=pkill -INT tunarr
KillMode=process
Restart=always
RestartSec=15

# Replace these values!
User=YOUR_USER
Group=YOUR_GROUP

StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

6. Execute a `ctrl+o`, on the keyboard. When prompted to save the buffer, press Enter to save and exit.
7. Execute `sudo systemctl daemon-reload`
8. In terminal, execute `sudo systemctl enable tunarr.service`
9. Execute `sudo systemctl start tunarr`

#### launchd (macOS)

Save the following launchd configuration to `~/Library/LaunchAgents/tunarr.xml`. Replace `/Path/to/tunarr` with the directory path in which you installed Tunarr. We recommend moving this to somewhere stable (i.e. out of your Downloads folder) like `$HOME/.local/bin`

```xml
<?xml version=“1.0” encoding=“UTF-8”?>
<!DOCTYPE plist PUBLIC “-//Apple//DTD PLIST 1.0//EN” “http://www.apple.com/DTDs/PropertyList-1.0.dtd”>
<plist version=“1.0”>
<dict>
    <key>Label</key>
    <string>com.tunarr.server.app</string>
    <key>Program</key>
    <string>/Path/to/tunarr/tunarr</string>
    <key>WorkingDirectory</key>
    <string>/Path/to/tunarr</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardErrorPath</key>
    <string>/Path/to/tunarr/error.log</string>
    <key>StandardOutPath</key>
    <string>/Path/to/tunarr/output.log</string>
    <key>UserName</key>
    <string>USER_TO_RUN_TUNARR_AS</string>
    <key>HOME</key>
    <string>/Path/to/home</string>
</dict>
</plist>
```

#### NSSM (Windows)

[NSSM](https://nssm.cc/) is the recommended way to run Tunarr as a background task in Windows. It is recommended to configure NSSM to run Tunarr as the currently logged in user.

1. [Download NSSM](https://nssm.cc/ci/nssm-2.24-101-g897c7ad.zip) from its website. The latest version is recommended because it is more compatible with the latest versions of Windows.
2. Once unzipped, you will obtain the `nssm.exe` file (inside `win64` folder). Create a folder called `nssm` and place the `nssm.exe` file inside it. Then move this folder to the `Program Files` folder. The final path for NSSM will be: `C:\Program Files\nssm\nssm.exe`
3. Insert the NSSM file into the Windows environment variables. If you already know how to do this, skip directly to step 6.
4. Open the start menu and type “Path.” At this point, “edit system environment variables” will appear in the search. Click on it and a new window will open with the words “environment variables...” at the bottom. Click on it.
5. Another window will open and in the upper section we will need to select “Path” and then click on “Edit.” In this last window that opens, we will click on “New” and enter this path: `C:\Program Files\nssm`. Now we can click on OK and close all the other windows that were previously open by clicking on OK again.
6. Open "Command Prompt" as administrator, type `nssm install`, and press enter. The nssm configuration window will open. What we are interested in for now is filling in some fields in the ‘Application’ and “Details” tabs.
7. The first field to fill in is the service name at the bottom, in our example the name entered will simply be “Tunarr”.
8. Assuming you've placed our `tunarr.exe` in the following path: `C:\Program files\tunarr\tunarr.exe`, in the “Application” tab, simply copy and paste the entire path, including .exe, into the “Path” field. If you have Tunarr in a different location, use that path instead.
9. In the “startup folder” field, enter only the path to the folder, so in our example it will be `C:\Program files\tunarr` (without quotation marks). The “arguments” field can be left blank, but if you need a different port at this stage that you have not yet changed within Tunarr, you can add `--port 8001` to change the port to 8001, or one of your choice (useful when using a program, such as dizqueTV, that has already occupied port 8000).
10. Now go to the “Details” tab. Everything here is less important. Just enter “Tunarr” in the “Display name” field and something of your choice in the ‘Description’ field. Leave the startup type set to “Automatic.”
11. Click on “Install service” and Tunarr will finally be installed as a service

##### Updating Tunarr within NSSM

From now on, to update tunarr, we will first have to stop the service. 
1. Click on the start menu and search for “services”. Click on the result.
2. On the next screen with the list of all services, right-click on Tunarr and click on “stop.” 
3. Replace the files in the Tunarr folder with the files from the new release's folder, return to the services screen, right-click on Tunarr, and select “start”

##### Converting Tunarr to an NSSM service

If you are converting from a previously used Tunarr, please note that the main Tunarr folder will now be moved to another location, so the new Tunarr that starts will actually behave as if it were a new installation. To restore the entire configuration, you will need to copy the contents of the Tunarr folder in the path usually used by the program `%appdata%\ tunarr` and paste it into the following location: `C:\Windows\System32\config\systemprofile\AppData\Roaming\tunarr`
This will be the new location for the database, channels, and everything else (obviously, this must be done after stopping the tunarr service and then restarting it as explained above).
