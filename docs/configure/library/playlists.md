# Playlists

!!! info
    Playlists were called "Custom Shows" before this release. The API still uses the old name, at `/api/custom-shows`.

A playlist is an ordered list of programs that scheduling tools treat as a single show. Ordering operations in the scheduling tools follow the playlist's order. Slot editors can schedule a playlist as if it were a "regular" show. Programs in a playlist are grouped by the playlist, not by their _actual_ show. This lets you build more complex groupings of content for your channels.

A playlist can be created empty, but slot editors only offer it once it has programs with a duration greater than zero. Programs with no duration cannot be scheduled, so a playlist made only of them counts as empty. See [Time Slots](../scheduling/time-slots.md#empty-or-deleted-playlists) and the [Slots Editor](../scheduling/random-slots.md#empty-or-deleted-playlists).

By default, Tunarr lists playlists by name, ignoring case, on **Library → Playlists**, in **Add Media**, and in the slot editors.

## Updating Content Through the API

`PUT /api/custom-shows/{id}` treats the `programs` field as follows.

| `programs` value | Result |
|------------------|--------|
| Omitted | Content is unchanged |
| Empty array | All content is removed |
| Non-empty array | Content is replaced, in the given order |
| Contains an unknown program ID | HTTP 400; name and content are unchanged |

## External Sync

A playlist can be linked to a playlist on a connected media source. When synced, Tunarr keeps the playlist's content in step with the upstream playlist.

### Supported Sources

| Source   | Playlist Type             | Not Listed               |
|----------|---------------------------|--------------------------|
| Plex     | Video and audio playlists | Photo playlists          |
| Jellyfin | Video and audio playlists | Photo and book playlists |
| Emby     | Video and audio playlists | Photo and book playlists |

Jellyfin and Emby playlists belong to a user, so Tunarr sees the playlists of the user it is connected as. A Jellyfin media source that was added with only an API key has no user and cannot sync playlists. Reconnect it with a username and password.

### Setting Up Sync

When creating or editing a playlist:

1. Enable the **Sync with external playlist** toggle.
2. Select a Plex, Jellyfin, or Emby **Media Source**.
3. Select the **Playlist** from that media source to sync with.
4. Save the playlist.

An initial sync runs immediately when a synced playlist is first created. After that, syncs run automatically on the library scan schedule, set in **Settings → Scanner**. See [Scheduled Scans](../media_sources/index.md#scheduled-scans). If scheduled scans are off, playlists sync only when you sync them by hand.

### Manual Sync

On an existing synced playlist, click **Sync Now** to trigger an immediate sync. The last sync time is displayed next to the button.

### Behavior

- While a playlist is linked to an upstream playlist, its content is **read-only** — the "Add Media" button and drag-to-reorder controls are hidden.
- To manage content manually, disable the sync toggle and save.
- If the upstream playlist is empty at sync time, Tunarr empties the playlist to match and logs a warning. Slots that use the playlist then show an empty-playlist warning.
- Items must belong to a library that Tunarr has for the media source. Tunarr skips items from any other library, and logs a warning for Jellyfin and Emby.
- Saving a synced playlist from the editor does not change its content. Only a sync does.
- Deleting the linked media source from Tunarr sets the sync reference to `null`; the playlist keeps its last-synced content.
