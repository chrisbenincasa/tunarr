# 安装

Tunarr 提供两种形式：Docker 镜像和独立二进制文件。

## Docker

<a href="https://hub.docker.com/r/chrisbenincasa/tunarr"><img alt="Docker Pull Count" src="https://img.shields.io/docker/pulls/chrisbenincasa/tunarr" /></a>

Tunarr 可在 [Docker Hub](https://hub.docker.com/r/chrisbenincasa/tunarr) 和 [GHCR](https://github.com/chrisbenincasa/tunarr/pkgs/container/tunarr) 上获取。Docker 镜像已预装 `ffmpeg` 8.1.2（感谢 ErsatzTV 的 [@jasongdove](https://github.com/jasongdove)！）。

Tunarr 目前仍处于预发布阶段。可以选择以下几种发布节奏不同的标签：

- `x.x.x`（版本号）：稳定版构建。通常，一旦发布 `x.x.0`（例如 `1.1.0`），该发布线只会再发布 bug 修复（补丁版本）。只有出现不向后兼容的改动（尤其是数据库）时，才会提升主版本号。
- `latest`：指向最新的稳定版构建。
- `x.x.x-dev.x`：预发布构建。大多数新功能会先进入预发布版本，之后再合并回 `latest` 作为稳定版发布。
- `dev`：指向最新的预发布构建。该构建可能不稳定。**注意**：从版本号/`latest` 构建切换到 `dev` 构建时，建议先完整备份 Tunarr 数据目录。不支持从 `dev` 降级到旧版本；`dev` 构建可能包含不向后兼容的改动，例如数据库结构变更。

[Docker Hub](https://hub.docker.com/r/chrisbenincasa/tunarr/)：

- `chrisbenincasa/tunarr:latest`
- `chrisbenincasa/tunarr:dev`

[GHCR](https://github.com/chrisbenincasa/tunarr/pkgs/container/tunarr)：

- `ghcr.io/chrisbenincasa/tunarr:latest`
- `ghcr.io/chrisbenincasa/tunarr:dev`

目前 ARM 构建使用单独的标签发布。在上述任意标签后追加 `-arm64`，即可获得适用于 ARM 主机的 Docker 镜像。

### Unraid

Tunarr 已上架 Unraid 的 [Community Apps](https://unraid.net/community/apps) 商店。在 Unraid 机器上[安装 Community Apps 插件](https://forums.unraid.net/topic/38582-plug-in-community-applications/)后，搜索 "tunarr" 并选择搜索结果中的应用（由 grtgbln 的仓库提供）。

按照屏幕提示设置容器，包括映射 Web UI 端口。你可以选择传入 Nvidia GPU 或 Intel iGPU 以启用硬件转码（使用对应的 Docker 标签；启用 "Advanced View" 查看详情），也可以选择映射已有的 dizqueTV 配置目录以进行迁移（点击 "Show more settings..."）。

### Synology

待补充！如果你在 Synology 上运行 Tunarr，并愿意贡献一份 Tunarr 安装/设置指南，请联系我们。

## 二进制文件

Tunarr 为 Linux（x64/ARM）、Windows（x64）和 macOS（x64/ARM）提供预编译二进制文件。这些二进制文件目前不附带 FFmpeg，因此你需要自备可用的构建。我们推荐使用 [ErsatzTV](https://github.com/ErsatzTV/ErsatzTV-ffmpeg/releases/tag/8.1.2-9) 提供的预编译 FFmpeg 8.1.2 二进制文件。如果这些不可用，来自 [BtbN/FFmpegBuilds](https://github.com/BtbN/FFmpeg-Builds) 或 [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) 的构建通常也可以使用。如果你打算使用硬件加速，请确保所用 FFmpeg 构建已内置相应的库。

- [最新版本](http://github.com/chrisbenincasa/tunarr/releases/latest)
- [预发布版本](https://github.com/chrisbenincasa/tunarr/releases?q=-dev&expanded=true)
- [所有版本](https://github.com/chrisbenincasa/tunarr/releases)

## Proxmox

如果你使用 Proxmox，可以通过 [Tunarr Proxmox 辅助脚本](https://community-scripts.github.io/ProxmoxVE/scripts?id=tunarr) 轻松将 Tunarr 安装到 LXC 中。源代码见[这里](https://github.com/community-scripts/ProxmoxVE/blob/83f4085885a5645fe2df1040e058e2d1d984146b/install/tunarr-install.sh#L4)。
