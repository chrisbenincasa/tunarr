# Channels

Channels are the core of Tunarr. Each channel acts like a virtual TV station with its own programming schedule, stream settings, and EPG data.

![The Channels page](../../assets/channels-new.png)

Click **New Channel** to create your first channel, which will take you to the [Channel Properties](properties.md) page. To build a channel from a preset instead, use [Auto Create](auto-create.md).

<div class="grid cards" markdown>

-   **[Properties](properties.md)**

    ---

    Configure basic channel settings like name, number, icon, and group.

-   **[Programming](programming.md)**

    ---

    Add shows, movies, and other content to your channel's schedule.

-   **[Flex](flex.md)**

    ---

    Configure filler content to play during gaps in your schedule.

-   **[EPG](epg.md)**

    ---

    Customize how your channel appears in electronic program guides.

-   **[Transcoding](transcoding.md)**

    ---

    Configure stream modes and transcoding settings per channel.

-   **[Watermarks](watermarks.md)**

    ---

    Add logo overlays and watermarks to your channel's video output.

</div>

## Filtering

The filter at the top of the Channels page narrows the list:

- **All**: Every channel.
- **Visible**: Channels that don't have Stealth Mode turned on.
- **Streaming**: Channels someone is watching.
- **Stealth**: Channels with Stealth Mode turned on, which hides them from TV guides and M3U playlists. The setting is on the channel's **EPG** tab.

## Bulk Actions

In table view, the Channels page lets you select several channels with the row checkboxes. The selection bar above the table then shows bulk actions, including:

- **Assign fillers**: Add or replace [filler lists](/configure/library/filler#bulk-filler-assignment) across all selected channels in one operation.

## Getting Started

1. Create a new channel with [Properties](properties.md)
2. Add content via [Programming](programming.md)
3. Use [Scheduling Tools](../scheduling/index.md) to organize your lineup
4. Configure a [Client](../clients/index.md) to watch your channel
