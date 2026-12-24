# Filler

Filler lists are collections of content that are used by [Flex](/configure/channels/flex) to pad time between episodes. One reason to use Filler is to simulate traditional television by playing advertisements between episode airings. 

There are many places to source filler videos from. [DizqueTV's Wiki](https://github.com/vexorian/dizquetv/wiki) has plenty of filler repositories listed. Many of these are YouTube playlists, so you can use tools like MeTube to rip the playlist, and then add a new library to Plex with these filler videos, which can then be used by Tunarr's Filler lists. 

To get started, open **Library > Filler Lists** and click **New**.

![The Filler Lists page](/assets/library-filler.png)

Name your filler list, then click **Add Media**.

![A new filler list with a name and no programming](/assets/library-filler-new.png)

Select the library with your filler content, then select each item you'd like to include. The picker works the same way as [adding media to a channel](/configure/channels/programming). Click **Add Selected Media** when you are done.

![Two shorts selected in the media picker](/assets/library-filler-new-addmedia.png)

Back on the filler list, review the programs and click **Save**.

![The filler list with two programs, ready to save](/assets/library-filler-save.png)

To use a filler list with your channels, edit your channel and select the [Filler](/configure/channels/flex) tab.

For how Tunarr decides which clip to play at each break, see [How Filler Is Chosen](/configure/library/filler-selection).

## Filler Types

When using slot-based scheduling tools ([Slot Editor](/configure/scheduling/random-slots), [Time Slots](/configure/scheduling/time-slots)), filler lists can be assigned to specific positions within a slot:

| Type | When it plays |
|------|--------------|
| **Head** | At the beginning of each slot |
| **Pre** | Before each program within a slot |
| **Post** | After each program within a slot |
| **Tail** | At the end of each slot |
| **Mid** | During [mid-roll breaks](/configure/scheduling/mid-roll-breaks) inserted within a program |
| **Fallback** | During flex time in the slot |

!!! note
    These filler types are only available in slot-based schedulers. When adding filler directly to a channel via the Filler tab, the filler is used to fill flex time only.

For details on mid-roll breaks, see the [Mid-Roll Breaks](/configure/scheduling/mid-roll-breaks) scheduling guide.

## Bulk Filler Assignment

Tunarr provides two ways to assign filler lists to multiple channels at once, saving time when you have many channels that share the same filler content.

### Assign a Filler List to Multiple Channels

From the **Library > Fillers** page, click **Assign** on any filler list's card. In table view, click the **Assign to Channels** button (playlist icon) in the row actions instead. Either opens a dialog where you can:

1. Set the **relative weight** and **cooldown** for the filler list (defaults: 50 and 30 seconds)
2. Select which channels should receive the filler list (use **Select All** / **Deselect All** for quick selection)
3. Click **Apply** to add the filler list to all selected channels

This uses "add" mode. Existing filler assignments on those channels are kept, and the selected filler list is added alongside them. If a channel already has the filler list, its weight and cooldown are updated to the new values.

Weight is relative. Tunarr picks each of a channel's filler lists in proportion to its weight, compared with the channel's other lists. A list with weight 50 on a channel whose other lists total 50 plays about half the time.

### Assign Filler Lists to Selected Channels

On the **Channels** page in table view, use the row checkboxes to select one or more channels. The selection bar above the table shows an **Assign fillers** button. Clicking it opens a dialog where you can:

1. Toggle **Replace all existing fillers** to choose between:
      - **Add mode** (default): keeps existing filler assignments and adds the selected ones. Channels that already have a selected list get its new weight and cooldown.
      - **Replace mode**: removes all existing filler assignments on the selected channels and replaces them with the new selection. Tunarr asks for confirmation first.
2. Check the filler lists you want to assign
3. For each selected filler list, configure its **relative weight** (1–100) and **cooldown** (seconds)
4. Click **Apply** to save

After applying, a notification shows how many assignments were added and how many were updated.

Both dialogs apply to at most 1,000 channels at a time. With more selected, **Apply** stays disabled until you deselect enough channels.