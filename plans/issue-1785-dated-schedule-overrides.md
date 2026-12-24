# Alternate schedules (#1785)

> **Status (12/24/2026):** Draft design, not started. Waits for core infinite schedules (#2104) per decision D28. Next step is to settle the open decisions below.

- **Umbrella issue:** [#1785](https://github.com/chrisbenincasa/tunarr/issues/1785)
- **Folded in:** [#1552](https://github.com/chrisbenincasa/tunarr/issues/1552) (time slot override), [#1848](https://github.com/chrisbenincasa/tunarr/issues/1848) (schedules by month or season), [#968](https://github.com/chrisbenincasa/tunarr/issues/968) (channels on and off by date, covered only in part)
- **Tracked in:** [#2103](https://github.com/chrisbenincasa/tunarr/issues/2103) (slice 8, follow-on features)
- **Engine:** infinite schedules only (`architecture/infinite-schedules/README.md`). D-numbers below refer to its decision table.
- **Earlier draft:** `plans/obsolete/issue-1785-classic-schedule-overrides-2026-12-18.md` holds the classic slot-schedule design.

## Problem

- A channel runs one schedule forever.
- To air a Halloween lineup on October 31, the user edits the schedule that day and edits it back the next day.
- To air a movie every Friday at 7 PM on a daily schedule, the user switches to a weekly schedule and repeats the daily lineup seven times.
- #1785 also asks what happens to each show's place in its episode order across the swap.

## Goals

- An **override** replaces a channel's regular schedule for a range of time.
- Ranges can be one-off, weekly, monthly or yearly.
- Shows keep their place across a swap by default. An override can start its shows fresh instead.
- The guide and the stream read one timeline. No reader changes.

## Non-goals

- Overrides on classic time-slot, random-slot or manual lineups (D28).
- Turning a whole channel on and off by date, which #968 asks for. An override changes what a channel airs, not whether it is listed.
- Filler that changes by time of day ([#2015](https://github.com/chrisbenincasa/tunarr/issues/2015)).
- Time-shifted channels ([#1886](https://github.com/chrisbenincasa/tunarr/issues/1886)).
- Weights that shift gradually over the year, which #1848 suggests as one option.
- A shared holiday calendar that many channels subscribe to. The override's schedule is shared, and only the dates are per channel.
- Starting a show at a chosen episode.
- Schedules that repeat on a period longer than a week, which #1785 also asks for. That is a separate feature.
- Single-program slots, which #1785 also asks for. A one-item custom show already does this.

## Terms

| Term             | Meaning                                                               |
| ---------------- | --------------------------------------------------------------------- |
| Regular schedule | The infinite schedule assigned to the channel                         |
| Override         | A schedule, a date rule and a priority, attached to one channel       |
| Occurrence       | One concrete range of an override. A weekly override has one per week |
| Boundary         | An instant where the active schedule changes                          |
| Segment          | The span between two boundaries, with one active schedule             |
| Place            | Where a show stands in its episode order (infinite slot state)        |

## Choosing the active schedule

| Rule      | Start                                      | End                               | Example                                |
| --------- | ------------------------------------------ | --------------------------------- | -------------------------------------- |
| `once`    | Date and time                              | Date and time                     | Oct 31, 2027 00:00 → Nov 1, 2027 00:00 |
| `weekly`  | Weekday and time                           | Weekday and time                  | Friday 19:00 → Friday 21:00            |
| `monthly` | First to fourth or last weekday, with time | Days after the start day and time | First Friday 19:00 → same day 23:00    |
| `yearly`  | Month, day and time                        | Month, day and time               | Dec 24 18:00 → Jan 2 06:00             |

- Times are wall-clock times in the regular schedule's IANA zone (D20). The build resolves them, so DST and leap years work out.
- Weekly, monthly and yearly ranges may cross the end of their period.
- A yearly Feb 29 falls back to Feb 28 in other years.
- The end is exclusive. Time no override covers plays the regular schedule.
- An override's schedule needs content only for its own range. The Friday movie is a one-slot schedule, not a copy of the daily lineup.
- Overlaps are allowed. The override list is ordered, and the higher entry wins.
  - Example: "December" (Dec 1–31) sits below "Christmas Day" (Dec 25). Christmas Day airs on the 25th, and December resumes on the 26th.
- One pure function, `resolveScheduleSegments(regular, overrides, from, to, zone)`, lives in `@tunarr/shared`. The generation service and the web calendar call it.
- Validation:
  - The end comes at least one minute after the start.
  - Creating a `once` override that has already ended is rejected.
  - A range is shorter than its period: a week, 28 days for monthly, or a year.

## Show places across a swap

| Mode               | On entry                                         | On exit                                                                      |
| ------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------- |
| `shared` (default) | Each show takes its latest place on this channel | The override's places carry back to the regular schedule and other overrides |
| `fresh`            | Every show starts from the beginning             | The override's places are dropped. The channel's places are unchanged        |

- Examples:
  - A `shared` Halloween override airs horror movies and no Simpsons. On November 1, The Simpsons resumes at the next episode.
  - A weekly `shared` movie night airs the next movie each Friday. As `fresh`, it would air the same movie every week in ordered play.
  - A `fresh` "May the 4th" override starts at Episode I every year.
- Shows count as the same when both schedules use the same library slot (D7). A private slot never shares its place.
- `shared` needs no new state, because D7 already keys state by `(channel, slot)`.
- `fresh` keys state by `(channel, slot, override)` and clears it when an occurrence starts.
- Cooldowns and rerun counters belong to placements. Placements belong to schedules, so that state parks with its schedule.

## Boundaries

- A boundary is a window edge, like an anchor (D22).
- The override carries **Spill over** (D23), which limits how far the outgoing schedule's content may run past the boundary. Max start delay does not apply, because a boundary can't be skipped.
- The editor offers "Start after the current program" (unlimited, default) and "Start on time" (zero).
- A gap before the boundary follows the anchor rule. It plays the outgoing placement's fallback filler, then flex.

## Design

| Area       | Change                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema     | Follow-up migration adds `infinite_schedule_override`: id, channel_id, schedule_id, name, priority, rule (JSON), place mode, spill_over_ms. The slot-state key gains a nullable `override_id` (D28) |
| Deletes    | No cascades. Deleting a schedule an override uses is refused until the caller chooses (D12)                                                                                                         |
| Planner    | Takes a segment list and treats each boundary as a window edge with Spill over                                                                                                                      |
| Generation | Resolves segments for its build window. An override edit is a timeline edit. It takes effect from the end of the program airing at now + G (D10) and pushes an invalidation to ErsatzTV next        |
| API        | `/channels/:id/overrides` routes in the `/schedules` controller family                                                                                                                              |
| Web        | Override list in priority order on the channel page, with a schedule picker and a calendar that shows which schedule airs when                                                                      |

## Open decisions

| #   | Question                                                       | Recommendation                                                                                    |
| --- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| O1  | Allow overlapping overrides with a priority order, or reject?  | Allow. A day inside a season is the common holiday case                                           |
| O2  | Default boundary                                               | "Start after the current program", which avoids cutting programs off                              |
| O3  | Ship `fresh` in v1?                                            | Yes. #1785 asks for it                                                                            |
| O4  | Should monthly rules also take a day number, such as the 15th? | Not in v1. #1848 asks for the first Friday, and a day number adds rules for months without a 31st |

## Settled

- Classic slot schedules get no overrides. They arrive in a slice right after core infinite schedules (D28).
- Weekly and monthly rules are in scope (12/24/2026). #1552 needs weekly, and #1848 needs monthly.

## PR plan

| PR  | Contents                                                                       | Depends on  |
| --- | ------------------------------------------------------------------------------ | ----------- |
| 1   | `resolveScheduleSegments` in `@tunarr/shared`, with tests                      | —           |
| 2   | Migration and data layer                                                       | #2097       |
| 3   | Planner segments and boundaries, generation service, edit handling             | 1, 2, #2100 |
| 4   | API, OpenAPI spec and web client regeneration                                  | 3, #2099    |
| 5   | Web override list, editor and calendar, e2e route entries                      | 4, #2101    |
| 6   | Docs: scheduling pages, `CONTEXT.md` entries for Override, Occurrence, Segment | 5           |

## Testing

- Segment resolver:
  - Weekly range across the week's end, and yearly range across the new year
  - Last weekday of the month, and a first-Friday range that runs into the next day
  - Feb 29 in a non-leap year
  - A boundary on a DST change day
  - Nested and adjacent overrides
- Planner and generation:
  - Regular → `shared` override → regular resumes a show the override never aired.
  - A `fresh` override leaves the regular schedule's places unchanged.
  - A weekly one-slot override returns to the daily schedule each week.
  - Downtime across a boundary resumes on the right schedule.
  - An override edit keeps the program on air.

## Rejected alternatives

- **Classic overrides first.** D28 rejects this, because classic slot schedulers are being removed.
- **Redirect to a holiday channel for the date range.** It still needs a dated switch, and it splits a show's place across two channels.
- **iCalendar RRULE recurrence.** The four rule types cover the requests, and an RRULE editor would cost more than the feature.
