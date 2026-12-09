# Jellyfin

Tunarr can source content from Jellyfin servers. All metadata is provided from the Jellyfin server.

## Connect

Connect Tunarr to Jellyfin servers from **Settings > Sources**. Open Settings with the gear icon in the top bar, then click **Add**. There are two methods of authentication that can be used to connect a Jellyfin server.

<figure markdown="span">
    ![The Add menu on the Sources settings page](../../assets/media_sources_add_dropdown.png)
</figure>

After clicking **Jellyfin** you will be presented with a dialog to configure the connection.

<figure markdown="span">
    ![The New Media Source dialog for Jellyfin](../../assets/add_jellyfin_media_source_dialog.png)
</figure>

### API Key

The simplest way to connect Jellyfin is to generate an API Key in the Jellyfin admin dashboard specifically for Tunarr. Navigate to the Jellyfin Admin Dashboard > API Keys and then click "New API Key"

<figure markdown="span">
    ![](../../assets/jellyfin_api_keys.png)
</figure>

Once you've generated a new API Key, you can copy + paste the key into the "Add Jellyfin Media Source" dialog launched from the Settings > Sources page in Tunarr.

### Username / Password

!!! info
    Tunarr does **NOT** persist your Jellyfin password anywhere. However, it does issue a request to the Jellyfin API to exchange the username / password combination for an API Key, which is then persisted to the Tunarr DB.

If you cannot (i.e. you are not an Admin), or would not like to, use an API Key, you can use your username and password to connect to Jellyfin. 

## Synchronization

Tunarr will periodically synchronize chosen Jellyfin libraries. Synchronizing is a one-way import of Jellyfin metadata into Tunarr. Tunarr **never** mutates Jellyfin data. Importing metadata from Jellyfin allows for a richer search and scheduling experience.

Tunarr only syncs libraries you enable, and a new Jellyfin server starts with none enabled. After you connect the server, Tunarr opens the library list so you can choose. To change your choice later, click the **enabled** badge on the server's card, such as **2 of 5 enabled**, or click the **Edit Libraries** button:

<figure markdown="span">
    ![A media source card with the Edit Libraries button](../../assets/media_sources_edit_libraries.png)
</figure>

You will be presented with the Jellyfin libraries that Tunarr is able to sync:

<figure markdown="span">
    ![The Manage Libraries dialog](../../assets/media_sources_enable_libraries.png)
</figure>

Upon selecting libraries, they will be queued for synchronization. You can also turn libraries on and off from the Libraries page, which lists disabled libraries grayed out with a **Sync** switch. Tunarr will only sync one library per-source at a time. By default, Media Source libraries are all synchronized once every 6 hours. This period can be configured on the Media Source settings page.

Tunarr checks the Jellyfin library list every hour. If Jellyfin stops reporting a library, Tunarr marks it **Unavailable** instead of deleting it. The library's programs and channel schedules are kept, and Tunarr skips the library during scans. When Jellyfin reports the library again, Tunarr marks it available and resumes scanning. Your choice to enable or disable the library does not change. See [Library shows as Unavailable](../../misc/common-issues.md#library-shows-as-unavailable) for common causes.

## Stream from Disk

When using external Media Sources, it is recommended to ensure Tunarr has access to the underlying media files, which can greatly improve streaming performance and stability while reducing network activity. There are 2 ways to achieve this:

1. Ensure that Tunarr has access to the media file paths as seen by Jellyfin. Depending on your deployment, this could mean creating the same bind mounts to a Docker container or ensuring that Tunarr has access to the same shares, etc. that Jellyfin does.
2. Configure "path replacements" for the Jellyfin server to "transform" Tunarr-visible paths to ones reported by Jellyfin.

Option 1 is simpler and requires no additional configuration within Tunarr. 

### Configuring Path Replacements

To configure path replacements (Option 2), click **Edit** on the server's card. From here, you can add one or more path replace patterns to potentially apply to incoming media.

<figure markdown="span">
    ![A path replacement mapping /data/media to /media](../../assets/media_source_path_replace.png)
</figure>
