<p align="center">
  <img src="./design/tunarr-guide.png" alt="Tunarr 电视指南">
</p>

<h1 align="center">Tunarr</h1>

<p align="center">用 Plex、Jellyfin、Emby 或本地文件中的媒体，创建你自己的直播电视频道。</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/chrisbenincasa/tunarr/releases"><img src="https://img.shields.io/github/v/release/chrisbenincasa/tunarr?style=flat&logo=github&color=lightseagreen" alt="GitHub 发布版本"></a>
  <a href="https://hub.docker.com/r/chrisbenincasa/tunarr"><img src="https://img.shields.io/docker/pulls/chrisbenincasa/tunarr?style=flat&logo=docker&color=lightseagreen" alt="Docker 拉取量"></a>
  <a href="https://github.com/chrisbenincasa/tunarr/stargazers"><img src="https://img.shields.io/github/stars/chrisbenincasa/tunarr?style=flat&logo=github&color=lightseagreen" alt="GitHub 星标"></a>
  <a href="https://discord.gg/7tUjBbDxag"><img src="https://img.shields.io/discord/1254564006123802805?style=flat&logo=discord&logoColor=white&label=Discord" alt="Discord"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Zlib-lightseagreen?style=flat" alt="许可证"></a>
</p>

---

## Tunarr 是什么？

Tunarr 让你用现有的媒体库——电影、电视剧集、音乐视频或本地文件——搭建自定义的直播电视频道，并像真实广播频道一样推流播放。

在 Plex、Jellyfin 或 Emby 中添加 Tunarr 伪造的 HDHomeRun 调谐器即可收看，也可以把 M3U 地址交给任意 IPTV 播放器，例如 [Tivimate](https://tivimate.com/) 或 [UHF](https://www.uhfapp.com/)。

## 功能

**媒体来源**

- 连接 Plex、Jellyfin、Emby 或本地文件库
- 跨所有已连接的媒体库进行高级搜索、筛选和排序

**频道管理**

- 拖放式节目编排编辑器
- 节目之间的填充内容（广告、音乐视频、片头、品牌宣传）
- 每个频道独立的台标，以及自动配置备份

**排期**

- 时间槽和随机槽排期工具
- 基于 Web 的电视指南，查看频道节目表

**播放与集成**

- 为 Plex、Jellyfin 和 Emby 提供伪造的 [HDHR](https://www.silicondust.com/hdhomerun/) 调谐器
- 为 [Dispatcharr](https://github.com/Dispatcharr/Dispatcharr)、[Threadfin](https://github.com/Threadfin/Threadfin)、[xTeVe](https://github.com/xteve-project/xTeVe) 或任意 IPTV 客户端提供 M3U/IPTV 输出
- 直接在浏览器中播放频道
- 每个频道独立的音频语言和字幕偏好

**转码**

- 硬件加速转码：Nvidia NVENC、VAAPI、Intel QuickSync、macOS VideoToolbox
- 多种转码配置，可按频道设置

## 截图

<table>
  <tr>
    <td align="center"><img src="./design/tunarr-channels.png" alt="频道管理"><br><em>频道管理</em></td>
    <td align="center"><img src="./docs/assets/channel-properties.png" alt="频道配置"><br><em>频道配置</em></td>
  </tr>
</table>

## 快速开始

运行 Tunarr 最简单的方式是使用 Docker Compose。创建一个 `docker-compose.yml`：

```yaml
services:
  tunarr:
    image: chrisbenincasa/tunarr:latest
    container_name: tunarr
    ports:
      - 8000:8000
    environment:
      - TZ=America/New_York
    volumes:
      - ./tunarr-data:/config/tunarr
    restart: unless-stopped
```

然后运行：

```bash
docker compose up -d
```

Tunarr 将在 `http://localhost:8000` 提供访问。

**其他安装方式：**

| 平台                    | 安装方式                                                                 |
| ----------------------- | ------------------------------------------------------------------------ |
| Linux / macOS / Windows | [独立二进制文件](https://github.com/chrisbenincasa/tunarr/releases)      |
| Unraid                  | 社区应用商店                                                             |
| Proxmox                 | [LXC 辅助脚本](https://tunarr.com/getting-started/installation/#proxmox) |
| ARM（树莓派等）         | Docker 镜像（`linux/arm64`）                                             |

硬件加速转码的配置见[转码文档](https://tunarr.com/getting-started/run/)。

## 文档

- [安装指南](https://tunarr.com/getting-started/installation/)
- [创建频道](https://tunarr.com/configure/channels/)
- [排期工具](https://tunarr.com/configure/scheduling/)
- [转码配置](https://tunarr.com/configure/ffmpeg/transcode_config/)
- [完整文档](https://tunarr.com/)

## 开发

```bash
pnpm i
pnpm turbo dev  # 后端 :8000，前端 :5173/web
```

完整开发指南见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 社区

- [Discord](https://discord.gg/7tUjBbDxag) — 聊天、求助和公告
- [GitHub Issues](https://github.com/chrisbenincasa/tunarr/issues) — Bug 报告和功能请求
- [GitHub Discussions](https://github.com/chrisbenincasa/tunarr/discussions) — 提问和一般讨论

## 许可证

Tunarr 基于 [Zlib 许可证](LICENSE) 发布。
