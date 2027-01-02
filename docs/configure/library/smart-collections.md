# Smart Collections

Smart Collections are saved searches. They are populated dynamically whenever their contents are queried, as opposed to other types of collections whose contents are static. Smart Collections are created by clicking the save button on the search input.

## Before saving a collection

Smart Collections search the media Tunarr has indexed. If a library is missing from your results, open **Sources** and click the **Libraries** badge for the server that contains it. Enable the library and wait for its first scan to finish, then try the search again under **Library → Smart Collections**.

If you use more than one server, repeat this for each library you want to search. See the [Plex](../media_sources/plex.md#synchronization) and [Jellyfin](../media_sources/jellyfin.md#synchronization) guides for the library controls.

## Using Smart Collections

Currently, the only way to utilize Smart Collections is to assign them to slots in either Slot Editor or Time Slot Editor. Smart Collection contents are queried at scheduled generation and are used to fill the slot.

By default, **Library → Smart Collections** and the slot editors list collections by name, ignoring case.

## Media Server Collections

Tunarr imports collections from Plex, Jellyfin, and Emby, including collections that plugins such as Jellyfin SmartLists maintain. Each collection becomes a tag with the collection's name, applied to every item in it. To schedule a collection, search for that tag and save the search as a Smart Collection.

| Collection holds | Search                        |
| ---------------- | ----------------------------- |
| Movies           | `tags:"Christmas Movies"`     |
| Episodes         | `tags:"Christmas Episodes"`   |
| Whole shows      | `show_tags:"Christmas Shows"` |

A collection of whole shows tags the shows, not their episodes. Search `show_tags` to get the episodes of those shows.

Collections sync on the [library scan schedule](../media_sources/index.md#scheduled-scans). When you add or remove items in your media server, the next scan updates the tags. The next schedule generation then picks up the change, so you only maintain the collection in one place.

!!! note
    Tags also include tags set on the item in your media server. If a media server tag has the same name as a collection, the search returns both.

## Keyword Search Fields

Use the filter icon inside the **Keywords** input to choose which text fields keyword search matches:

| Option         | Fields searched                 | Default |
| -------------- | ------------------------------- | ------- |
| Title          | `title`                         | On      |
| Show / Artist  | `show_title`                    | On      |
| Season / Album | `season_title`                  | On      |
| Cast & Crew    | `actor`, `director`, `writer`   | On      |
| Tagline        | `tagline`                       | On      |
| Summary        | `summary`, `plot`               | Off     |

- At least one option must stay selected. Use **Reset** to return to the defaults or **Select All** to search every option.
- When all available options are selected, keyword search also falls back to lower-ranked matches in genres, studios, and tags.
- Saving a search as a Smart Collection saves the active keyword search fields alongside the keywords and filter. Existing Smart Collections created before this change have no saved field restriction and continue to search all searchable fields.
- `season_title` can also be used directly in structured filter expressions (for example, `season_title:"Season 1"`).
