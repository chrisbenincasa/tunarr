import dayjs from '@/util/dayjs.js';
import constants from '@tunarr/shared/constants';
import type {
  CondensedChannelProgram,
  FillerProgram,
  FlexProgram,
} from '@tunarr/types';
import { isFlexProgram } from '@tunarr/types';
import type {
  TimeSlotSchedule,
  TimeSlotScheduleResult,
} from '@tunarr/types/api';
import duration from 'dayjs/plugin/duration.js';
import relativeTime from 'dayjs/plugin/relativeTime.js';
import tz from 'dayjs/plugin/timezone.js';
import utc from 'dayjs/plugin/utc.js';
import {
  first,
  forEach,
  isNull,
  last,
  map,
  nth,
  sortBy,
  sumBy,
  uniqBy,
} from 'lodash-es';
import { createEntropy, MersenneTwister19937, Random } from 'random-js';
import type { NonEmptyArray } from 'ts-essentials';
import type { Nilable } from '../../types/util.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import type {
  PaddedProgram,
  SlotSchedulerProgram,
} from './slotSchedulerUtil.js';
import {
  addHeadAndTailFillerToSlot,
  applyMidRollBreaks,
  createFillerIterators,
  createPaddedProgram,
  createProgramMap,
  createSlotIterators,
  createSlotProgramIterator,
  deduplicatePrograms,
  partitionSchedulablePrograms,
  deduplicateSlotIds,
  distributeFlex,
  getFillerIteratorsForSlot,
  getProgramTypesById,
  maybeAddPrePostFiller,
} from './slotSchedulerUtil.js';
import type { SlotCheckpoint } from './slotCheckpoints.ts';
import { SlotCheckpointRecorder } from './slotCheckpoints.ts';
import type {
  SlotCycleOptions,
  SlotIteratorState,
} from './slotIteratorState.ts';
import { TimeSlotImpl } from './TimeSlotImpl.js';

dayjs.extend(duration);
dayjs.extend(relativeTime);
// dayjs.extend(mod);
dayjs.extend(utc);
dayjs.extend(tz);

const OneHourMillis = 1000 * 60 * 60;

// Adds flex time to the end of a programs array.
// If the final program is flex itself, just extends it
// Returns amount to increment the cursor
// Mutates the lineup array
function pushOrExtendFlex(
  lineup: CondensedChannelProgram[],
  flexDurationMs: number,
): number {
  if (flexDurationMs <= 0) {
    return 0;
  }

  const lastLineupItem = last(lineup);
  if (lastLineupItem && isFlexProgram(lastLineupItem)) {
    const newDuration = lastLineupItem.duration + flexDurationMs;
    const newItem: FlexProgram = {
      type: 'flex',
      duration: newDuration,
    };
    lineup[lineup.length - 1] = newItem;
    return flexDurationMs;
  }

  const newItem: FlexProgram = {
    type: 'flex',
    duration: flexDurationMs,
  };

  lineup.push(newItem);
  return flexDurationMs;
}

export type TimeSlotCycleResult = TimeSlotScheduleResult & {
  iteratorState: SlotIteratorState;
  checkpoints?: SlotCheckpoint[];
};

// eslint-disable-next-line @typescript-eslint/require-await
export async function scheduleTimeSlots(
  schedule: TimeSlotSchedule,
  programs: SlotSchedulerProgram[],
  seed: number[] = createEntropy(),
  discardCount: number = 0,
  startTime: dayjs.Dayjs = dayjs.tz(),
  cycle: SlotCycleOptions = {},
): Promise<TimeSlotCycleResult> {
  const mt = MersenneTwister19937.seedWithArray(seed).discard(discardCount);
  const random = new Random(mt);

  // Ensure every slot has a unique ID. The UI can produce duplicate IDs
  // when expanding a daily schedule into a weekly one.
  deduplicateSlotIds(schedule.slots);

  // Load programs
  // TODO: include redirects and custom programs!
  const { schedulable: allPrograms, unschedulable } =
    partitionSchedulablePrograms(deduplicatePrograms(programs));
  if (unschedulable.length > 0) {
    LoggerFactory.child({
      caller: import.meta,
      className: 'TimeSlotService',
    }).warn(
      'Skipping %d program(s) without a positive duration while generating a time slot schedule: %j',
      unschedulable.length,
      unschedulable.map((program) => program.uuid),
    );
  }
  const programMap = createProgramMap(
    allPrograms,
    cycle.missingRedirectChannelIds,
  );
  const programTypesById = getProgramTypesById(allPrograms);
  const fillerIterators = createFillerIterators(
    schedule.slots,
    programMap,
    random,
  );
  const {
    iterators: slotIterators,
    resetPeriodCallbacks,
    snapshotIterators,
  } = createSlotIterators(
    schedule.slots,
    programMap,
    random,
    cycle.iteratorState,
    { stable: cycle.stableShuffle },
  );

  const periodDuration = dayjs.duration(1, schedule.period);
  const periodMs = dayjs.duration(1, schedule.period).asMilliseconds();

  // A slot's startTime is an offset into the period, but nothing enforces that:
  // the editor can emit a daily slot that still carries a day multiplier. The
  // cursor below is already reduced mod the period, so an unreduced slot never
  // satisfies `slot.startTime <= currOffset` -- the schedule either throws
  // outright or collapses into a single multi-period flex block. Reduce here so
  // schedules already stored with such a value keep working.
  const normalizeStartTime = (startTime: number) =>
    ((startTime % periodMs) + periodMs) % periodMs;

  // Normalizing can land two slots on the same offset (05:50 and 29:50 both
  // become 05:50). Equal startTimes give the earlier one a zero-width window
  // below, so it would air nothing and which of the two died would depend on
  // array order. Collapse them here instead, keeping the first -- the same rule
  // the editor uses when converting a weekly schedule to a daily one -- so what
  // airs matches what the editor shows.
  const normalizedSlots = uniqBy(
    map(schedule.slots, (slot) => ({
      ...slot,
      startTime: normalizeStartTime(slot.startTime),
    })),
    (slot) => slot.startTime,
  );

  const seenLinkGroups = new Set<string>();
  const sortedSlots = map(
    sortBy(normalizedSlots, (slot) => slot.startTime),
    (slot) =>
      new TimeSlotImpl(
        slot,
        ('id' in slot ? slotIterators.get(slot.id) : undefined) ??
          createSlotProgramIterator(slot, programMap, random),
        random,
        getFillerIteratorsForSlot(slot, fillerIterators, seenLinkGroups),
      ),
  );

  const channelPrograms: CondensedChannelProgram[] = [];

  let t0 = startTime;
  const startOfYear = t0.startOf('year'); // Used to detect DST shifts.
  const startOfCurrentPeriod = t0.startOf(schedule.period);

  // Slot offsets count from the period start, so the DST baseline is the
  // period start too. A build that starts mid-period, after a DST change,
  // would otherwise place every slot an hour off for the rest of the period.
  const startedinDst =
    startOfCurrentPeriod.utcOffset() !== startOfYear.utcOffset();

  if (schedule.startTomorrow && cycle.endTime === undefined) {
    t0 = t0.add(1, 'day');
  }

  const upperLimit = cycle.endTime ?? t0.add(schedule.maxDays + 1, 'day');

  let timeCursor = t0;

  const pushFlex = (flexDurationMs: number) => {
    const inc = pushOrExtendFlex(channelPrograms, flexDurationMs);
    timeCursor = timeCursor.add(inc);
  };

  const pushProgram = (program: Nilable<CondensedChannelProgram>) => {
    if (!program) {
      return;
    }

    channelPrograms.push(program);
    timeCursor = timeCursor.add(program.duration);
  };

  // Each pass of the loop starts from state the scheduler can be restarted
  // with: the clock, the RNG position and the iterators.
  const checkpoints = cycle.checkpoints
    ? new SlotCheckpointRecorder(cycle.iteratorState)
    : undefined;

  // A build that resumes mid-period keeps the restored rerun recordings. One
  // that starts on a period boundary starts the period over, as a build
  // running through that boundary would.
  let lastPeriodIndex: number | undefined;
  let dstActive = timeCursor.utcOffset() !== startOfYear.utcOffset();
  while (timeCursor.isBefore(upperLimit)) {
    checkpoints?.record(
      +timeCursor - +t0,
      mt.getUseCount(),
      snapshotIterators(),
    );

    const inDst = timeCursor.utcOffset() !== startOfYear.utcOffset();
    if (!dstActive && inDst) {
      // We just entered
      dstActive = true;
    } else if (dstActive && !inDst) {
      dstActive = false;
    }

    let dstOffset = 0;
    if (!startedinDst && dstActive) {
      dstOffset = OneHourMillis;
    } else if (startedinDst && !dstActive) {
      dstOffset = -OneHourMillis;
    }
    const totalOffsetMs = timeCursor.diff(startOfCurrentPeriod) + dstOffset;
    let currOffset = totalOffsetMs % periodMs;

    const currentPeriodIndex = Math.floor(totalOffsetMs / periodMs);
    const periodChanged =
      lastPeriodIndex === undefined
        ? currOffset === 0
        : currentPeriodIndex !== lastPeriodIndex;
    if (periodChanged) {
      for (const cb of resetPeriodCallbacks) cb();
    }
    lastPeriodIndex = currentPeriodIndex;

    let currSlot: TimeSlotImpl<CondensedChannelProgram> | null = null;
    let lateMillis: number | null = null;
    let slotDuration = 0;

    // Pad to the local wall clock, the same clock slot start times use.
    const m = +timeCursor.mod(schedule.padMs, true);
    if (m > constants.SLACK && schedule.padMs - m > constants.SLACK) {
      pushFlex(schedule.padMs - m);
      continue;
    }

    for (let i = 0; i < sortedSlots.length; i++) {
      const slot = sortedSlots[i]!;
      let endTime: number;
      if (i === sortedSlots.length - 1) {
        endTime = first(sortedSlots)!.startTime + periodMs;
      } else {
        endTime = nth(sortedSlots, i + 1)!.startTime;
      }

      if (slot.startTime <= currOffset && currOffset < endTime) {
        currSlot = slot;
        slotDuration = endTime - currOffset;
        lateMillis = currOffset - slot.startTime;
        break;
      }

      const nextPeriodOffset = dayjs
        .duration(currOffset)
        .add(periodDuration)
        .asMilliseconds();
      if (slot.startTime <= nextPeriodOffset && nextPeriodOffset < endTime) {
        currSlot = slot;
        currOffset = nextPeriodOffset;
        slotDuration = endTime - currOffset;
        lateMillis =
          currOffset + periodDuration.asMilliseconds() - slot.startTime;
        break;
      }
    }

    if (isNull(currSlot)) {
      throw new Error('Could not find a suitable slot');
    }

    let program = currSlot.getNextProgram({
      timeCursor: +timeCursor,
      slotDuration: slotDuration,
    });

    const effectiveLateness = currSlot.latenessMs ?? schedule.latenessMs;
    if (
      !isNull(lateMillis) &&
      lateMillis >= effectiveLateness + constants.SLACK
    ) {
      pushFlex(slotDuration);
      continue;
    }

    if (isNull(program) || isFlexProgram(program)) {
      pushFlex(slotDuration);
      continue;
    }

    // Push the redirect program for the length of the whole slot
    // and then continue. There will be no filler or padding,
    // it really isn't necessary.
    if (program.type === 'redirect') {
      program = { ...program, duration: slotDuration };
      channelPrograms.push(program);
      currSlot.advanceIterator();
      timeCursor = timeCursor.add(program.duration);
      continue;
    }

    // Program longer than we have left? Add it and move on...
    if (program.duration > slotDuration) {
      channelPrograms.push(program);
      currSlot.advanceIterator();
      timeCursor = timeCursor.add(program.duration);
      continue;
    }

    const slotPadMs = currSlot.padMs ?? schedule.padMs;
    const paddedProgram = createPaddedProgram(program, slotPadMs);
    currSlot.advanceIterator();
    const paddedPrograms: NonEmptyArray<PaddedProgram> = [paddedProgram];
    maybeAddPrePostFiller(
      currSlot,
      paddedProgram,
      slotDuration - paddedProgram.totalDuration,
      +timeCursor,
    );
    let totalAddedDuration = paddedProgram.totalDuration;

    const effectiveOverflow = currSlot.overflow ??
      schedule.overflow ?? { type: 'duration', maxMs: 0 };

    for (;;) {
      const nextProgram = currSlot.getNextProgram({
        timeCursor: +timeCursor + totalAddedDuration,
        slotDuration: slotDuration,
      });
      if (isNull(nextProgram)) break;

      if (effectiveOverflow.type === 'oneExtra') {
        if (totalAddedDuration >= slotDuration) break;
      } else if (
        totalAddedDuration + nextProgram.duration >
        slotDuration + effectiveOverflow.maxMs
      ) {
        break;
      }

      const nextPadded = createPaddedProgram(nextProgram, slotPadMs);
      paddedPrograms.push(nextPadded);
      currSlot.advanceIterator();
      maybeAddPrePostFiller(
        currSlot,
        nextPadded,
        slotDuration - totalAddedDuration - nextPadded.totalDuration,
        +timeCursor + totalAddedDuration,
      );
      totalAddedDuration += nextPadded.totalDuration;
    }

    let remainingTimeInSlot = Math.max(0, slotDuration - totalAddedDuration);
    if (currSlot.hasAnyFillerSettings()) {
      remainingTimeInSlot = addHeadAndTailFillerToSlot(
        remainingTimeInSlot,
        currSlot,
        paddedPrograms,
        +timeCursor,
      );
    }

    // Mid-roll breaks spend the slot's spare time, meaning the unallocated
    // remainder plus every program's padding. They never run the slot past
    // its end, because that would make the next slot late.
    let breakBudgetMs = Math.max(
      0,
      slotDuration - sumBy(paddedPrograms, (pp) => pp.totalDuration - pp.padMs),
    );
    let midRollOffset = 0;
    const finalPrograms: PaddedProgram[] = [];
    for (const pp of paddedPrograms) {
      const unsplitDuration = pp.totalDuration;
      const segments = applyMidRollBreaks(
        pp,
        currSlot,
        currSlot.midRollConfig,
        programTypesById,
        random,
        +timeCursor + midRollOffset,
        breakBudgetMs,
        cycle.chaptersByProgramId,
      );
      const breakMs = sumBy(segments, (s) => s.totalDuration) - unsplitDuration;
      breakBudgetMs -= breakMs;

      // A program's breaks come out of its own padding first. That keeps the
      // programs after it on the pad grid.
      const lastSegment = last(segments);
      if (lastSegment) {
        const fromPad = Math.min(breakMs, lastSegment.padMs);
        lastSegment.padMs -= fromPad;
        remainingTimeInSlot -= breakMs - fromPad;
      }

      finalPrograms.push(...segments);
      midRollOffset += unsplitDuration;
    }

    // Breaks that outgrew their own program's padding take the rest from other
    // programs' padding, starting at the end of the slot.
    if (remainingTimeInSlot < 0) {
      let deficit = -remainingTimeInSlot;
      for (const pp of [...finalPrograms].reverse()) {
        const taken = Math.min(deficit, pp.padMs);
        pp.padMs -= taken;
        deficit -= taken;
        if (deficit <= 0) break;
      }

      // The break budget never exceeds the slot's padding, so a leftover
      // deficit means that invariant broke and the slot overruns its end.
      remainingTimeInSlot = -deficit;
      if (deficit > 0) {
        LoggerFactory.child({
          caller: import.meta,
          className: 'TimeSlotService',
        }).warn(
          'Mid-roll breaks overran the time slot at %s by %d ms',
          timeCursor.toISOString(),
          deficit,
        );
      }
    }

    // We have two options here if there is remaining time in the slot
    // If we want to be "greedy", we can keep attempting to look for items
    // to fill the time for this slot. This works mainly if we're doing a
    // "shuffle" ordering, it won't work for "in order" shows in slots.
    // TODO: Implement greedy filling.
    if (
      schedule.flexPreference === 'distribute' &&
      currSlot.type !== 'filler'
    ) {
      distributeFlex(
        finalPrograms,
        slotPadMs,
        Math.max(
          0,
          slotDuration - sumBy(finalPrograms, (p) => p.totalDuration),
        ),
      );
    } else {
      const lastProgram = last(finalPrograms);
      if (lastProgram) {
        lastProgram.padMs += Math.max(0, remainingTimeInSlot);
      }
    }

    forEach(finalPrograms, ({ program, padMs, filler }) => {
      pushProgram(filler.head);
      pushProgram(filler.pre);
      pushProgram(program);
      pushProgram(filler.post);
      pushProgram(filler.tail);

      // Special handling for fallback.
      if (padMs > 0) {
        let filler = currSlot.getFillerOfType('fallback', {
          slotDuration: -Infinity, // Pick anything
          timeCursor: +timeCursor,
        });

        if (filler) {
          // Expand / reduce fallback filler to the necessary duration
          filler = {
            ...filler,
            duration: padMs,
            fillerType: 'fallback',
          } satisfies FillerProgram;
          pushProgram(filler);
        } else {
          pushFlex(padMs);
        }
      } else {
        pushFlex(padMs);
      }
    });
  }

  return {
    lineup: channelPrograms,
    // programs: contentProgramsById,
    startTime: +t0,
    seed,
    discardCount: mt.getUseCount(),
    iteratorState: snapshotIterators(),
    ...(checkpoints ? { checkpoints: checkpoints.checkpoints } : {}),
  };
}
