# Plex

Tunarr can source content from Plex servers. All metadata is provided from the Plex server.

## Connect

Connect Tunarr to Plex servers from **Settings > Sources**. Open Settings with the gear icon in the top bar. Click **Add**, then choose **Plex (Auto)** or **Plex (Manual)**.

![The Add menu on the Sources settings page](../../assets/media_sources_add_dropdown.png)

### Auto

Automatic connection launches a Plex sign in pop-up. After successful sign-in, Tunarr will use Plex APIs to discover all available Plex servers for your Plex user and subsequently add reachable ones to Tunarr.

### Manual

If you do not want to, or can't, use automatic server discovery, Plex server details can be manually added to Tunarr. You will need to obtain a Plex token by following [these instructions](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/).

## Synchronization

Tunarr will periodically synchronize chosen Plex libraries. Synchronizing is a one-way import of Plex metadata into Tunarr. Tunarr **never** mutates Plex data. Importing metadata from Plex allows for a richer search and scheduling experience.

Tunarr only syncs libraries you enable, and a new Plex server starts with none enabled. After you connect the server, Tunarr opens the library list so you can choose. To change your choice later, click the **enabled** badge on the server's card, such as **2 of 5 enabled**, or click the **Edit Libraries** button:

<figure markdown="span">
    ![A media source card with the Edit Libraries button](../../assets/media_sources_edit_libraries.png)
</figure>

You will be presented with the Plex libraries that Tunarr is able to sync:

<figure markdown="span">
    ![The Manage Libraries dialog](../../assets/media_sources_enable_libraries.png)
</figure>

Upon selecting libraries, they will be queued for synchronization. You can also turn libraries on and off from the Libraries page, which lists disabled libraries grayed out with a **Sync** switch. Tunarr will only sync one library per-source at a time. By default, Media Source libraries are all synchronized once every 6 hours. This period can be configured on the Media Source settings page.

Tunarr checks the Plex library list every hour. If Plex stops reporting a library, Tunarr marks it **Unavailable** instead of deleting it. The library's programs and channel schedules are kept, and Tunarr skips the library during scans. When Plex reports the library again, Tunarr marks it available and resumes scanning. Your choice to enable or disable the library does not change. See [Library shows as Unavailable](../../misc/common-issues.md#library-shows-as-unavailable) for common causes.

## Stream from Disk

When using external Media Sources, it is recommended to ensure Tunarr has access to the underlying media files, which can greatly improve streaming performance and stability while reducing network activity. There are 2 ways to achieve this:

1. Ensure that Tunarr has access to the media file paths as seen by Plex. Depending on your deployment, this could mean creating the same bind mounts to a Docker container or ensuring that Tunarr has access to the same shares, etc. that Plex does.
2. Configure "path replacements" for the Plex server to "transform" Tunarr-visible paths to ones reported by Plex.

Option 1 is simpler and requires no additional configuration within Tunarr. 

### Configuring Path Replacements

To configure path replacements (Option 2), click **Edit** on the server's card. From here, you can add one or more path replace patterns to potentially apply to incoming media.

<figure markdown="span">
    ![A path replacement mapping /data/media to /media](../../assets/media_source_path_replace.png)
</figure>