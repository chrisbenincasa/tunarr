# Slots Editor

Slots Editor allows you to schedule programming in "slots". This tool is powerful and flexible and allows building various schedule types.

To use Slots Editor for your channel programming, click **Tools**, then **Slots Editor...** on the Programming page.

![The Tools menu with Slots Editor](../../assets/scheduling-tools-random_slots.png)

## Slot Configuration

Each slot is configured with a few parameters.

![The Edit Slot dialog](../../assets/slot-editor-dialog.png)

When creating a programming slot, you choose between "Fixed" and "Dynamic" length.

* **Fixed** length slots run for an absolute duration (e.g. 30 mins)
* **Dynamic** length slots run for an absolute _count_ of programs (e.g. 3 episodes)

The **Cooldown** parameter sets the minimum amount of time that must pass before the same slot can be scheduled again. Once a slot places programming, it becomes ineligible until its cooldown has elapsed. If no slot is eligible at a given point, the scheduler fills the gap with Flex until the next one becomes available, so a long cooldown on every slot will produce Flex rather than repeats.

Cooldown only applies to the "random" slot choice modes (uniform and weighted), which pick slots at random during schedule generation. Sequential ("none") mode walks the slots in order and ignores cooldown. A cooldown of 0 places no restriction.

Some programming types also allow configuration of the **order** in which their constituents are scheduled. This controls the playback order; for example, if using "Next" ordering for a TV Show, episodes will be iterated over in episode order during scheduling.

### Slot Requirements

- **Fixed** slots need a duration greater than zero.
- **Dynamic** slots need a whole-number program count of at least 1.
- A schedule needs at least one slot.
- Flex and Redirect slots always use a fixed duration.
- Every filler list, show, smart collection, and channel a slot references must exist.
- Programs with no duration are skipped, because they cannot advance the schedule.

Tunarr checks these rules when you save or preview a schedule, and rejects a schedule that breaks one with HTTP 400. Schedules saved before these checks existed still regenerate. A fixed slot with no duration produces nothing, and the scheduler moves on to the other slots. A Redirect slot whose channel was deleted also produces nothing when a saved schedule regenerates.

### Empty or Deleted Playlists

A playlist with no programs cannot fill a slot.

- The editor does not offer empty playlists for new slots.
- A saved slot whose playlist later becomes empty, or is deleted, keeps its selection and shows a warning. Choose another playlist or remove the slot. Saving is blocked until every slot is fixed.
- The API rejects a new schedule or preview that references an empty or unknown playlist with HTTP 400, and leaves the channel's lineup unchanged.
- When Tunarr regenerates an already saved schedule, an empty slot produces Flex and the scheduler moves on to the other slots.

## Scheduling Configuration

### Slot Choice

The options for how slots are chosen during schedule generation is part of what makes Slot Editor quite powerful. There are two main ways the scheduler can choose slots during schedule generation: **random** and **sequential**.

* **Random** choice chooses slots randomly. This slot choice has two subtypes: uniform and weighted.
    * **Uniform** random slot choice assigns equal weight to all slots. As scheduling progresses, each slot has an equal chance of being chosen for playback
    * **Weighted** slot choice allows you to modify the weights of each slot relative to one another
* **Sequential** (or **None**) chooses slots in the _order they are defined in the editor itself_. This allows for creation of finely tuned sequences of programming, airing in a particular order

### Schedule Options

#### Pad Times

Padding slots ensures that slots will always finish on a set of particular end times (e.g. :00 and :30). To achieve this, the scheduler will add ["flex" time](/configure/library/filler/#filler) to round each slot to the selected time pad.

#### Pad Style

Configure how "pad times" is applied. 

* **Pad Slot**: Align slot start times to the specified pad time.
* **Pad Episode**: Align episode start times (within a slot) to the specified pad time. NOTE: Depending on slot length and the chosen pad time, this could potentially create a lot of flex.

#### Flex Style

Determines how flex is added to a slot to fill in leftover time, either due to being a "fixed" duration slot or due to a pad times setting.

* **Between**: Flex time is added between videos within a slot, if there are multiple
* **End**: Flex time is added at the end of the slot

#### Days to Precalculate

This option determines how far into the future the schedule will be calculated before saving the lineup for playback. With [Rebuild each cycle](concepts.md#rebuild-each-cycle) on, it only sets how far the editor previews, because Tunarr keeps building new programming as the channel airs.

## Season Exclusion

When creating a Show slot, you can filter which seasons are included or excluded from scheduling. After selecting a show, two autocomplete fields appear:

- **Include Seasons** -- Only schedule episodes from the selected seasons. Leave empty to include all seasons.
- **Exclude Seasons** -- Exclude episodes from the selected seasons. This is useful for skipping a particular season (e.g. a weak first season) without having to enumerate every other season in the include list.

Include and exclude are mutually exclusive per-season: a season cannot appear in both lists. When a slot is linked to a group, season filters are shared across all linked slots.

## Slot Linking

By default, each slot is isolated and maintains its own position in its program list. If you have multiple slots for the same show, they will independently iterate through episodes, which can result in duplicates.

To coordinate episode progression across slots, use [Slot Linking](slot-linking.md). Linked slots share a single iterator and support two modes: **continue** (each slot picks up where the last left off) and **rerun** (all slots play the same episode before advancing).

## Presets

The Slot Editor also comes with some preset configurations based on the content of the channel.

### Cyclic Shuffle

This is an implementation of the original "cyclic shuffle" dizqueTV programming tool. By default, this preset schedules 1 block per program group, with a dynamic duration of 1 program per block. 

## Example

In this example, we want "The Beverly Hillbillies" and "The Lone Ranger" to air in 30 minute blocks. We have Pad Times set to 0:00 and 0:30, so the episodes will always try to air right at those times by using [Flex](/configure/channels/flex) to fill the empty time.

![Two fixed 30 minute slots with uniform distribution](../../assets/scheduling-tools-random_slots_example.png)

Below is a generated schedule with this configuration. Each episode runs 25 minutes, so Flex fills the last few minutes of every block, and the next episode starts on the hour or half hour.

<figure markdown="span">
  ![The generated schedule, alternating the two shows at random](../../assets/scheduling-tools-random_slots_preview.png)
  <figcaption>Example generated schedule</figcaption>
</figure>

By default, the Distribution is Uniform, so each slot has an equal chance to be picked. If we instead wanted "The Beverly Hillbillies" to air 70% of the time, and "The Lone Ranger" to air 30% of the time, we would set Distribution to **Weighted** and click **Adjust Weights** to set each slot's share.

![The same slots with weighted distribution](../../assets/scheduling-tools-random_slots_example_weighted.png)

See below for an example of our schedule now that "The Beverly Hillbillies" is weighted to air 70% of the time.

![The generated schedule, with The Beverly Hillbillies picked more often](../../assets/scheduling-tools-random_slots_preview_weighted.png)
