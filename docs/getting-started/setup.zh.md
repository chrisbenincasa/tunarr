# 设置

## 初始设置

第一次打开 Tunarr 时，会显示一个带设置清单的欢迎页面。默认情况下，Tunarr 位于 http://localhost:8000。

每完成一步，对应项就会更新，并链接到本文档中的相应页面。你不必按清单操作。点击 **Skip Setup**（跳过设置）可直接进入指南，改为从菜单完成所有设置。跳过或完成后，Tunarr 不再显示该页面。从没有此清单的版本升级而来的安装不会看到它。

![欢迎清单](../assets/welcome-checklist.png)

### 连接媒体来源

Tunarr 支持 Plex、Jellyfin、Emby 和本地媒体作为媒体来源。你必须至少连接一个媒体来源，并启用其中至少一个媒体库，才能向频道添加节目。每个媒体来源既是节目元数据的来源，也可以作为串流来源。

有关配置媒体来源的更多信息，见[媒体来源](../configure/media_sources)页面！

### 扫描媒体库

Tunarr 会在后台扫描已启用的媒体库。首次扫描完成后，此步骤会自动勾选。频道只能使用已被 Tunarr 扫描过的节目。

### 检查 FFmpeg

!!! info
    Tunarr Docker 镜像已包含 FFmpeg。当 Tunarr 在容器中运行时，除非 FFmpeg 检查报告提示（info）、警告或错误，否则此步骤会隐藏。

Tunarr 需要 [FFmpeg](https://ffmpeg.org/)。FFmpeg 用于统一频道视频/音频流以实现无缝播放、插入 "flex" 内容等。Tunarr 默认在 `/usr/bin/ffmpeg` 查找 FFmpeg 可执行文件。如果找不到可执行文件，或版本过旧，此步骤会显示问题并链接到 FFmpeg 设置页面，你可以在那里修改路径。只有错误会阻止 **Finish**（完成）。提示信息（例如低于推荐版本的受支持版本，或 Tunarr 无法解析的版本字符串）或警告会在此显示，但不会阻止设置。已知支持的最低 FFmpeg 版本为 6.1，推荐版本为 9.1。推荐使用[这个 FFmpeg 构建](https://github.com/ErsatzTV/ErsatzTV-ffmpeg/releases/tag/9.1-2)，它与 Tunarr Docker 容器中附带的一致。

### 创建频道

点击 **New Channel**（新建频道）来[创建第一个频道](/configure/channels/properties)。

### 从客户端观看

此步骤列出要添加到 IPTV 客户端的 M3U 播放列表和 XMLTV 节目单链接。Jellyfin 和 Emby 既可以把 Tunarr 作为 M3U 来源，也可以作为 HDHomeRun 调谐器。Plex 可以把 Tunarr 添加为 HDHomeRun 调谐器。设置步骤见[客户端](../configure/clients/index.md)。此步骤可选。

所有必需步骤都勾选后，点击 **Finish**（完成）。

![完成的清单](../assets/welcome-checklist-done.png)
