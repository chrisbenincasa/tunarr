# Dated schedule overrides (#1785)

> **Status (12/24/2026):** Superseded by `plans/issue-1785-dated-schedule-overrides.md`. Decision D28 moved overrides to a slice after core infinite schedules, so the classic half will not be built. Kept for the classic design.

- **Source issues:** [#1785](https://github.com/chrisbenincasa/tunarr/issues/1785) (schedule different schedules for a channel), [#1552](https://github.com/chrisbenincasa/tunarr/issues/1552) (time slot override)
- **Engines covered:** classic time-slot and random-slot channels, and infinite schedules (`architecture/infinite-schedules/README.md`)

## Problem

- A slot-scheduled channel runs one schedule forever.
- To air a Halloween lineup on October 31, the user edits the schedule that day and edits it back the next day. Both edits must happen at the right time, by hand.
- #1785 asks for a schedule that takes over on a date and hands back when the date passes.
- #1785 also asks what happens to each show's place in its episode order across the swap.
- #1552 asks for the same thing at the scale of one slot.

## Goals

- An **override** replaces a channel's regular schedule for a date range.
- Ranges can be one-off or yearly.
- Shows keep their place across a swap by default. An override can start its shows fresh instead.
- The guide and the stream read one timeline. No reader changes.
- Classic and infinite channels share one user model, so the classic-to-infinite converter (slice 7b) can carry overrides over.

## Non-goals

- Overrides on manual lineups. They have no schedule to swap and no rolling build.
- Weekly or custom recurrence. Time slots already repeat by day or week.
- A shared holiday calendar that many channels subscribe to. In infinite, the override's schedule is shared, and only the dates are per channel.
- Classic overrides shared across channels. A classic override lives inside one channel's lineup file.
- Starting a show at a chosen episode. The existing reset action (`SlotCycleBoundaryService.resetSlot`) starts a show over.
- Periods longer than a week, which #1785 also asks for. That is a separate feature.
- Single-program slots, which #1785 also asks for. A one-item custom show already does this.

## Terms

| Term             | Meaning                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Regular schedule | The channel's own schedule. Classic: the lineup `schedule` field. Infinite: the assigned schedule |
| Override         | A schedule, a date rule and a priority, attached to one channel                                   |
| Occurrence       | One concrete range of an override. A yearly override has one per year                             |
| Boundary         | An instant where the active schedule changes                                                      |
| Segment          | The span between two boundaries, with one active schedule                                         |
| Place            | Where a show stands in its episode order (classic iterator state, infinite slot state)            |

## Choosing the active schedule

- Rule types:
  - `once`: start and end date-times
  - `yearly`: start and end month, day and time
- Times are wall-clock times. The build resolves them, so DST and leap years work out.
- A yearly range may cross the new year (Dec 24 18:00 → Jan 2 06:00).
- A yearly Feb 29 falls back to Feb 28 in other years.
- The end is exclusive. Time no override covers plays the regular schedule.
- Zone:
  - Classic uses the server zone, the same zone `cycleStartTime` (`slotCycles.ts`) uses today.
  - Infinite uses the regular schedule's IANA zone (D20).
- Overlaps are allowed. The override list is ordered, and the higher entry wins.
  - Example: "December" (Dec 1–31) sits below "Christmas Day" (Dec 25). Christmas Day airs on the 25th, and December resumes on the 26th.
- One pure function, `resolveScheduleSegments(regular, overrides, from, to, zone)`, lives in `@tunarr/shared`. Both engines and the web calendar call it.
- Validation:
  - The end comes after the start, by at least one minute.
  - Creating a `once` override that has already ended is rejected.
  - A yearly range is shorter than a year.

## Show places across a swap

Each override picks a place mode.

| Mode               | On entry                                                                                | On exit                                                                           |
| ------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `shared` (default) | Each show takes its latest place on this channel, from whichever schedule aired it last | The override's places carry back to the regular schedule and other overrides      |
| `fresh`            | Every show starts from the beginning                                                    | The override's places are dropped. The channel's places are as they were at entry |

- Examples:
  - The regular schedule airs The Simpsons. A `shared` Halloween override airs horror movies and no Simpsons. On November 1, The Simpsons resumes at the next episode.
  - A yearly `shared` override with a Christmas specials custom show picks up next year where this year stopped.
  - A `fresh` "May the 4th" override starts at Episode I every year and leaves the regular schedule's places alone.
- What counts as the same show:
  - Classic uses the slot identity `remapIteratorState` already matches on, which combines content key, direction and season filters. A shuffled show and an ordered copy of it count as different shows.
  - Infinite uses the same library slot (D7). A private slot never shares its place.
- Schedule-local state stays with its schedule. That covers the RNG position, random-slot cooldowns and next slot, and rerun counters. A schedule resumes them from where it last stopped.

## Boundaries

### Classic

- A boundary always ends a cycle. The cycle before it is built with a hard stop at the boundary.
- Time slots clip the window of the slot that contains the boundary. That slot fills up to the boundary under its normal overflow, padding and filler rules.
- Random slots clip a fixed-length slot to the time left. No pick starts at or after the boundary.
- A single program longer than the time left still plays to its end, as in classic today. The next schedule starts when it ends and applies its own lateness rules.
- Classic offers no boundary setting.

### Infinite

- A boundary is a window edge, like an anchor (D22).
- The override carries **Spill over** (D23), which limits how far the outgoing schedule's content may run past the boundary. Max start delay does not apply, because a boundary can't be skipped.
- The editor offers "Start after the current program" (unlimited, default) and "Start on time" (zero).
- A gap before the boundary follows the anchor rule. It plays the outgoing placement's fallback filler, then flex.

## Classic design

### Prerequisite

- Overrides need "rebuild each cycle", because a looping lineup can't change on a date.
- Adding the first override turns it on through the existing path (`BuildSlotCycleCommand.replayClassic`), which keeps each show's place.
- On-demand channels reject overrides, as they already reject rebuild each cycle.
- A manual save clears `overrides` along with `rebuildEachCycle` and `cycles`.

### Lineup file

All new fields are optional, so no `ChannelLineupMigrator` step is needed, matching how `cycles` shipped.

```ts
// Lineup root. Ordered: the first matching entry wins.
overrides?: Array<{
  id: string; // uuid, server-minted
  name: string;
  rule:
    | { type: 'once'; start: string; end: string } // '2026-10-31T00:00'
    | { type: 'yearly'; start: string; end: string }; // '10-31T00:00'
  placeMode: 'shared' | 'fresh';
  schedule: LineupSchedule; // time or random
  scheduleSeed: number[];
}>;

// CycleSnapshot additions
scheduleId?: string; // 'regular' when absent
parked?: Record<string, { discardCount: number; iteratorState: SlotIteratorState }>;
places?: Record<string, ProgramIteratorSnapshot>; // keyed by slot identity
```

- `parked` holds each inactive schedule's state from when it last stopped.
- `places` holds each show's latest place across all `shared` schedules.
- Both live on the snapshot, not the lineup root. A cut-over (`rebuildAfterAiring`) rewinds to an older snapshot, and it must rewind these too.
- Every cycle has exactly one schedule, so checkpoints inherit `scheduleId`, `parked` and `places` from their cycle's snapshot. Checkpoint storage does not change.

### Build loop

`slotCycles.ts` keeps its shape. The change sits in the `BuildCycleFn` that `SlotCycleBoundaryService.cycleOptions` creates.

1. Resolve the segment that contains the cycle start.
2. If the snapshot's `scheduleId` differs from the segment's schedule, switch (below).
3. Build with that segment's schedule and seed. Set `endTime = min(start + chunk, segment end)`, and set `stopAt` to the segment end when it falls inside the chunk.
4. Stamp the end snapshot with the schedule ID.

Switching from schedule P to schedule N:

1. If P is `shared`, write P's iterators into `places` by slot identity.
2. If P is `fresh`, drop its state. Otherwise park it under `parked[P]`.
3. Start N from `parked[N]`. Start it empty on its first run, or every time when N is `fresh`.
4. If N is `shared`, overwrite each of N's iterators whose identity has an entry in `places`.

- Downtime needs no special case. Catch-up runs the same loop, so a boundary passed while the server was off switches on the first build.
- `cycleStartTime` stays as is. A catch-up from the start of the day that crosses an 18:00 boundary builds the regular schedule up to 18:00 and switches there.

### Edits

- Saving the override list cuts over with `rebuildAfterAiring`, as a slot save does today in `applyScheduleEdit`. Everything before the first restart point after the program on air stays.
- The rebuild is skipped when no boundary moved inside built content (now to content end). Built content spans at most `programmingHours`, so an edit to a far-off override changes nothing until the build reaches it.
- Deleting an override that is on air switches back at the next restart point.
- Editing a schedule's slots remaps that schedule's state with `remapIteratorState`. That covers the active snapshot and `parked[id]` alike.
- The regular-schedule save path keeps `overrides` untouched.
- An override save validates its schedule with the strict schemas and `SlotSchedulerHelper.assertSlotReferences`, like a slot save.

### Scheduler change

- `scheduleTimeSlots` and `RandomSlotScheduler.generateSchedule` gain a `stopAt` option.
- `stopAt` is separate from `endTime`. A plain cycle end must keep filling the whole slot, as it does today.
- The change adds a row to `architecture/infinite-schedules/parity-checklist.md` (D15).

### API

- `GET /channels/:id/schedule` returns `overrides`.
- `PUT /channels/:id/schedule/overrides` replaces the ordered list.
  - The server mints IDs and seeds.
  - The reply carries the same schedule-edit outcome as a slot save.
- The web computes segments itself with `resolveScheduleSegments`, so no segments endpoint is needed.

### Web

- An "Overrides" tab sits beside the slot editors on the channel programming page.
- The tab lists overrides in priority order, with drag to reorder. Each row shows the name, range, place mode and schedule type.
- Editing an override opens the existing time-slot or random-slot editor (`web/src/routes/channels_/$channelId/programming/`) with an `override` search param. Saving writes to the override instead of the channel.
- A twelve-month strip shows which schedule airs when.
- Adding the first override to a channel without rebuild each cycle explains that it turns on.

## Infinite design

The infinite half adds rows to slices that have not started.

| Slice | Addition                                                                                                                                                                                                                                                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2     | Table `infinite_schedule_override`: id, channel_id, schedule_id, name, priority, rule type, start and end (wall-clock text), place mode, spill_over_ms. No cascades. Deleting a schedule an override uses is refused until the caller chooses (D12). The slot-state key gains a nullable `override_id` |
| 3a    | The planner takes a segment list and treats each boundary as a window edge with Spill over                                                                                                                                                                                                             |
| 4     | The generation service resolves segments for its build window. An override edit is a timeline edit. It takes effect from the end of the program airing at now + G (D10) and pushes an invalidation to ErsatzTV next                                                                                    |
| 6     | `/channels/:id/overrides` routes in the `/schedules` controller family                                                                                                                                                                                                                                 |
| 7     | Override list and calendar strip on the channel page, with a picker from the schedule library                                                                                                                                                                                                          |
| 7b    | The converter turns each classic override into an unassigned infinite schedule plus an override row. Slots whose identity appears in more than one of the channel's classic schedules become one library slot, so `shared` places survive conversion                                                   |

- `shared` needs no new state. D7 already keys state by `(channel, slot)`, so a library slot placed in both schedules continues.
- `fresh` keys state by `(channel, slot, override)` and clears it when an occurrence starts.
- Placement state, such as cooldowns and rerun counters, belongs to placements. Placements belong to schedules, so that state parks with its schedule without extra work.

## Open decisions

| #   | Question                                                                       | Recommendation                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | Build classic overrides at all, given phase 4 deletes classic slot schedulers? | Yes. No infinite slice has started (#2096–#2103 are open), so classic is the only route to this feature in 2027. The cost is one parity row, converter work in 7b, and a web tab that phase 4 deletes                            |
| O2  | Allow overlapping overrides with a priority order, or reject overlaps?         | Allow. Nested ranges, such as a day inside a season, are the common holiday case                                                                                                                                                 |
| O3  | Default boundary in infinite                                                   | "Start after the current program", which matches classic                                                                                                                                                                         |
| O4  | Ship `fresh` in v1?                                                            | Yes. #1785 asks for it, and it is one branch in the switch step                                                                                                                                                                  |
| O5  | Does this close #1552?                                                         | Yes, as covered. Overriding one slot means copying the regular schedule into an override and changing that slot. A per-slot override stays a possible follow-up if copies drifting from the regular schedule becomes a complaint |

## PR plan

| PR   | Contents                                                                                 | Size |
| ---- | ---------------------------------------------------------------------------------------- | ---- |
| C1   | `resolveScheduleSegments` in `@tunarr/shared`, with tests                                | S    |
| C2   | `stopAt` in both classic schedulers, tests, parity row                                   | S–M  |
| C3   | Lineup fields, switch step, edit cut-over, API, OpenAPI spec and web client regeneration | M–L  |
| C4   | Web overrides tab, editor override mode, calendar strip, e2e route entries               | M–L  |
| C5   | Docs: scheduling pages, `CONTEXT.md` entries for Override, Occurrence and Segment        | S    |
| I-\* | Infinite rows above, inside their slices                                                 | —    |

- C1 and C2 have no dependencies on each other. C3 needs both. C4 needs C3.

## Testing

- C1:
  - Yearly range across the new year
  - Feb 29 in a non-leap year
  - A boundary on a DST change day
  - Nested and adjacent overrides
- C2:
  - A slot that spans the boundary fills to it and respects its overflow setting.
  - A fixed-length random slot is clipped.
  - Builds without `stopAt` match today's output.
- C3:
  - Regular → `shared` override → regular resumes a show the override never aired.
  - A `fresh` override leaves the regular schedule's places unchanged.
  - Downtime across a boundary switches on catch-up.
  - An override edit keeps the program on air.
  - `rebuildAfterAiring` across a boundary restores `parked` and `places` from the older snapshot.
- Manual check: `stream-repro --schedule` reads the guide across a boundary.

## Rejected alternatives

- **Bake the override into the looping lineup.** A loop repeats on its own period, so a date can't sit in it without rewriting the loop.
- **Redirect to a holiday channel for the date range.** It still needs a dated switch, and it splits a show's place across two channels.
- **A classic schedule library table.** Phase 4 would delete it. Infinite schedules already have a library.
- **Places per schedule only**, which is what `remapIteratorState` gives today. A show the override lacks would lose its place on return.
- **iCalendar RRULE recurrence.** It gives far more than holidays need, and its UI would cost more than the feature.
