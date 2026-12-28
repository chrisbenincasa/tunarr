import dayjs from '@/util/dayjs.js';
import { dayjsMod } from '@tunarr/shared';
import constants from '@tunarr/shared/constants';
import type { CondensedChannelProgram } from '@tunarr/types';
import { isFlexProgram, isRedirectProgram } from '@tunarr/types';
import type { RandomSlotSchedule, SlotScheduleResult } from '@tunarr/types/api';
import type { Duration } from 'dayjs/plugin/duration.js';
import duration from 'dayjs/plugin/duration.js';
import relativeTime from 'dayjs/plugin/relativeTime.js';
import utc from 'dayjs/plugin/utc.js';
import {
  find,
  forEach,
  isNil,
  isNull,
  isNumber,
  isUndefined,
  last,
  map,
  orderBy,
  sum,
} from 'lodash-es';
import { createEntropy, MersenneTwister19937, Random } from 'random-js';
import type { NonEmptyArray } from 'ts-essentials';
import { ScheduleValidationError } from '../../types/errors.ts';
import type { Nilable } from '../../types/util.ts';
import { isNonEmptyArray, zipWithIndex } from '../../util/index.ts';
import { type IterationState } from './ProgramIterator.ts';
import { RandomSlotImpl } from './RandomSlotImpl.ts';
import type { SlotCheckpoint } from './slotCheckpoints.ts';
import { SlotCheckpointRecorder } from './slotCheckpoints.ts';
import type {
  SlotCycleOptions,
  SlotIteratorState,
} from './slotIteratorState.ts';
import type {
  PaddedProgram,
  ProgramTypesById,
  SlotIteratorResult,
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
  deduplicateSlotIds,
  distributeFlex,
  getFillerIteratorsForSlot,
  getProgramTypesById,
  maybeAddPrePostFiller,
  partitionSchedulablePrograms,
  pushOrExtendFlex,
} from './slotSchedulerUtil.js';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';

dayjs.extend(duration);
dayjs.extend(relativeTime);
dayjs.extend(utc);
dayjs.extend(dayjsMod);

export type RandomSlotCycleResult = SlotScheduleResult & {
  iteratorState: SlotIteratorState;
  checkpoints?: SlotCheckpoint[];
};

class ScheduleContext {
  #startTime: dayjs.Dayjs;
  #timeCursor: dayjs.Dayjs;
  #workingLineup: CondensedChannelProgram[] = [];
  #sortedSlots: RandomSlotImpl[];
  #slotLastPlayed: Map<number, number> = new Map<number, number>();
  #currentSlotIndex = 0;
  #seed: number[];
  #random: Random;
  #engine: MersenneTwister19937;
  #unschedulablePrograms: SlotSchedulerProgram[];
  #snapshotIterators: SlotIteratorResult['snapshotIterators'];
  readonly programTypesById: ProgramTypesById;

  constructor(
    schedule: RandomSlotSchedule,
    programming: SlotSchedulerProgram[],
    startTime: dayjs.Dayjs,
    seed: number[] = createEntropy(),
    discardCount: number = 0,
    iteratorState?: SlotIteratorState,
    stableShuffle?: boolean,
    missingRedirectChannelIds?: ReadonlySet<string>,
  ) {
    this.#seed = seed;
    this.#engine = MersenneTwister19937.seedWithArray(this.#seed).discard(
      discardCount,
    );
    this.#random = new Random(this.#engine);
    deduplicateSlotIds(schedule.slots);
    const { schedulable, unschedulable } = partitionSchedulablePrograms(
      deduplicatePrograms(programming),
    );
    this.#unschedulablePrograms = unschedulable;
    const programMap = createProgramMap(schedulable, missingRedirectChannelIds);
    this.programTypesById = getProgramTypesById(schedulable);
    const fillerIterators = createFillerIterators(
      schedule.slots,
      programMap,
      this.#random,
    );
    const { iterators: slotIterators, snapshotIterators } = createSlotIterators(
      schedule.slots,
      programMap,
      this.#random,
      iteratorState,
      { stable: stableShuffle },
    );
    this.#snapshotIterators = snapshotIterators;
    this.#startTime = this.#timeCursor = startTime;
    const seenLinkGroups = new Set<string>();
    this.#sortedSlots = map(
      orderBy(schedule.slots, (slot, idx) => slot.index ?? idx, 'asc'),
      (slot) =>
        new RandomSlotImpl(
          slot,
          ('id' in slot ? slotIterators.get(slot.id) : undefined) ??
            createSlotProgramIterator(slot, programMap, this.#random),
          this.#random,
          getFillerIteratorsForSlot(slot, fillerIterators, seenLinkGroups),
        ),
    );

    const nextSlotIndex = iteratorState?.nextSlotIndex ?? 0;
    if (nextSlotIndex < this.#sortedSlots.length) {
      this.#currentSlotIndex = nextSlotIndex;
    }
    for (const [index, timeMs] of Object.entries(
      iteratorState?.slotLastPlayedMs ?? {},
    )) {
      this.#slotLastPlayed.set(Number(index), timeMs);
    }
  }

  get sortedSlots() {
    return this.#sortedSlots;
  }

  get random(): Random {
    return this.#random;
  }

  advanceTime(by: number | Duration) {
    this.#timeCursor = dayjs.isDuration(by)
      ? this.#timeCursor.add(by)
      : this.#timeCursor.add(by);
  }

  advanceIterator(slot: RandomSlotImpl) {
    slot.advanceIterator();
  }

  get timeCursor() {
    return this.#timeCursor;
  }

  getNextProgramForSlot(
    slot: RandomSlotImpl,
    state: IterationState = {
      slotDuration:
        slot.durationSpec.type === 'fixed' ? slot.durationSpec.durationMs : -1,
      timeCursor: +this.timeCursor,
    },
  ) {
    return slot.getNextProgram(state);
  }

  pushOrExtendFlex(dur: number | Duration) {
    pushOrExtendFlex(
      this.#workingLineup,
      isNumber(dur) ? dayjs.duration(dur) : dur,
    );
    this.advanceTime(dur);
  }

  pushProgram(program: Nilable<CondensedChannelProgram>) {
    if (!program) {
      return;
    }

    this.#workingLineup.push(program);
  }

  get lineup(): CondensedChannelProgram[] {
    return this.#workingLineup;
  }

  // Indexed into the sorted slots array
  getSlotLastPlayedTime(slotIndex: number) {
    return this.#slotLastPlayed.get(slotIndex);
  }

  // Indexed into the sorted slots array. Recorded when a slot actually places
  // programs, not when it is picked: a slot that yields nothing and is skipped
  // has not played, and must stay eligible.
  recordSlotPlayed(slotIndex: number, timeMs: number) {
    this.#slotLastPlayed.set(slotIndex, timeMs);
  }

  getNextSequentialSlot(
    excludedSlotIndexes: ReadonlySet<number>,
  ): { slot: RandomSlotImpl; index: number } | null {
    const slotCount = this.#sortedSlots.length;
    for (let offset = 0; offset < slotCount; offset++) {
      const index = (this.#currentSlotIndex + offset) % slotCount;
      const slot = this.#sortedSlots[index];
      if (!slot || excludedSlotIndexes.has(index)) {
        continue;
      }
      this.#currentSlotIndex = (index + 1) % slotCount;
      return { slot, index };
    }
    return null;
  }

  get unschedulablePrograms(): readonly SlotSchedulerProgram[] {
    return this.#unschedulablePrograms;
  }

  get discardCount(): number {
    return this.#engine.getUseCount();
  }

  get iteratorState(): SlotIteratorState {
    return {
      ...this.#snapshotIterators(),
      nextSlotIndex: this.#currentSlotIndex,
      slotLastPlayedMs: Object.fromEntries(this.#slotLastPlayed),
    };
  }

  get result(): RandomSlotCycleResult {
    return {
      lineup: this.lineup,
      seed: this.#seed,
      startTime: +this.#startTime,
      discardCount: this.discardCount,
      iteratorState: this.iteratorState,
    };
  }
}

export class RandomSlotScheduler {
  private logger = LoggerFactory.child({
    caller: import.meta,
    className: RandomSlotScheduler.name,
  });

  constructor(
    private schedule: RandomSlotSchedule,
    private options: { strictValidation: boolean } = {
      strictValidation: false,
    },
  ) {}

  generateSchedule(
    programming: SlotSchedulerProgram[],
    seed: number[] = createEntropy(),
    discardCount: number = 0,
    startTime: dayjs.Dayjs = dayjs.tz(),
    cycle: SlotCycleOptions = {},
  ): RandomSlotCycleResult {
    this.validateSchedule();

    const context = new ScheduleContext(
      this.schedule,
      programming,
      startTime,
      seed,
      discardCount,
      cycle.iteratorState,
      cycle.stableShuffle,
      cycle.missingRedirectChannelIds,
    );

    const { maxDays, padMs, padStyle, flexPreference, randomDistribution } =
      this.schedule;

    const t0 = startTime;
    const upperLimit = cycle.endTime ?? t0.add(maxDays + 1, 'day');

    if (context.unschedulablePrograms.length > 0) {
      this.logger.warn(
        'Skipping %d program(s) without a positive duration while generating a random slot schedule: %j',
        context.unschedulablePrograms.length,
        context.unschedulablePrograms.map((program) => program.uuid),
      );
    }

    // Slots that produced nothing at the current cursor. Every pass of the loop
    // either advances time or adds a slot here, so selection cannot spin.
    const emptySlotIndexes = new Set<number>();
    const reportedEmptySlotIndexes = new Set<number>();
    let emptySlotCursorMs = +context.timeCursor;

    // The first pass at each time starts from state the scheduler can be
    // restarted with. Later passes at the same time also carry the slots that
    // just came up empty, which a restart would not know about.
    const checkpoints = cycle.checkpoints
      ? new SlotCheckpointRecorder(cycle.iteratorState)
      : undefined;

    while (context.timeCursor.isBefore(upperLimit)) {
      if (+context.timeCursor !== emptySlotCursorMs) {
        emptySlotIndexes.clear();
        emptySlotCursorMs = +context.timeCursor;
      }

      checkpoints?.record(
        +context.timeCursor - +t0,
        context.discardCount,
        context.iteratorState,
      );

      // Pad to the local wall clock.
      const m = +context.timeCursor.mod(padMs, true);
      if (m > constants.SLACK && padMs - m > constants.SLACK) {
        context.pushOrExtendFlex(padMs - m);
        continue;
      }

      let selected: { slot: RandomSlotImpl; index: number } | null = null;
      let nextEligibleTime: dayjs.Dayjs | null = null;
      switch (randomDistribution) {
        case 'uniform':
        case 'weighted': {
          const result = this.getRandomSlot(context, emptySlotIndexes);
          selected = result.selected;
          nextEligibleTime = result.nextEligibleTime;
          break;
        }
        case 'none':
          selected = context.getNextSequentialSlot(emptySlotIndexes);
          break;
      }

      if (isNull(selected)) {
        // Nothing can play now. Wait for the earliest cooldown to end, or fill
        // the rest of the window when no slot is left to try.
        const flexEnd =
          nextEligibleTime?.isBefore(upperLimit) === true
            ? nextEligibleTime
            : upperLimit;
        context.pushOrExtendFlex(+flexEnd - +context.timeCursor);
        continue;
      }

      const { slot: currSlot, index: currSlotIndex } = selected;

      if (isUndefined(currSlot.durationSpec) && !isNil(currSlot.durationMs)) {
        currSlot.durationSpec = {
          type: 'fixed',
          durationMs: currSlot.durationMs,
        };
      } else if (isUndefined(currSlot.durationSpec)) {
        throw new Error('Invalid slot configuration - missing durationSpec');
      }

      const slotStartMs = +context.timeCursor;
      const maybePrograms =
        currSlot.durationSpec.type === 'fixed'
          ? this.handleFixedDurationSlot(currSlot, context)
          : this.handleDynamicDurationSlot(currSlot, context);

      if (!maybePrograms) {
        if (+context.timeCursor === slotStartMs) {
          emptySlotIndexes.add(currSlotIndex);
          if (!reportedEmptySlotIndexes.has(currSlotIndex)) {
            reportedEmptySlotIndexes.add(currSlotIndex);
            this.logger.warn(
              'Random slot %d (type = %s) has no schedulable content; trying other slots',
              currSlotIndex,
              currSlot.type,
            );
          }
        }
        continue;
      }

      const paddedPrograms: NonEmptyArray<PaddedProgram> = maybePrograms;

      // The slot has committed programs, so it counts as played from the point
      // the cursor is at now -- the slot's start, before its programs advance
      // it. getRandomSlot compares this against timeCursor to apply cooldownMs.
      // Only the random distributions consult it; 'none' walks the slots in
      // order and ignores cooldown entirely.
      if (randomDistribution !== 'none') {
        context.recordSlotPlayed(currSlotIndex, +context.timeCursor);
      }

      let midRollOffset = 0;
      const finalPrograms: PaddedProgram[] = [];
      for (const pp of paddedPrograms) {
        finalPrograms.push(
          ...applyMidRollBreaks(
            pp,
            currSlot,
            currSlot.midRollConfig,
            context.programTypesById,
            context.random,
            +context.timeCursor + midRollOffset,
            undefined,
            cycle.chaptersByProgramId,
          ),
        );
        midRollOffset += pp.totalDuration;
      }

      const totalDuration = sum(map(finalPrograms, (p) => p.totalDuration));
      let remainingTimeInSlot = 0;
      const nextBlockRem = +context.timeCursor
        .add(totalDuration)
        .mod(padMs, true);
      if (
        nextBlockRem >= constants.SLACK &&
        nextBlockRem < padMs - constants.SLACK
      ) {
        remainingTimeInSlot = padMs - nextBlockRem;
      }

      // We have two options here if there is remaining time in the slot
      // If we want to be "greedy", we can keep attempting to look for items
      // to fill the time for this slot. This works mainly if we're doing a
      // "shuffle" ordering, it won't work for "in order" shows in slots.
      // TODO: Implement greedy filling.
      if (flexPreference === 'distribute' && padStyle === 'episode') {
        distributeFlex(finalPrograms, this.schedule.padMs, remainingTimeInSlot);
      } else if (flexPreference === 'distribute') {
        // We pad the slot as a whole here. We must find the first content-type
        // program to add the padding to.
        const div = Math.floor(remainingTimeInSlot / finalPrograms.length);
        let totalAdded = 0;
        forEach(finalPrograms, (paddedProgram) => {
          if (paddedProgram.program.type === 'filler') {
            return;
          }
          paddedProgram.padMs += div;
          totalAdded += div;
        });
        const firstContent = find(
          finalPrograms,
          ({ program }) => program.type !== 'filler',
        );
        if (firstContent) {
          firstContent.padMs += remainingTimeInSlot - totalAdded;
        }
      } else {
        const lastProgram = last(finalPrograms);
        if (lastProgram) {
          lastProgram.padMs += remainingTimeInSlot;
        }
      }

      // A cycle places every program the slot collected, because their
      // iterators already advanced and the end state would otherwise count
      // dropped programs as played. The loop condition then ends the cycle.
      const dropCrossing = cycle.endTime === undefined;
      let done = false;
      for (const { program, padMs, totalDuration, filler } of finalPrograms) {
        if (
          dropCrossing &&
          +context.timeCursor + program.duration > +upperLimit
        ) {
          done = true;
          break;
        }

        context.pushProgram(filler.head);
        context.pushProgram(filler.pre);
        context.pushProgram(program);
        context.pushProgram(filler.post);
        context.pushProgram(filler.tail);
        context.advanceTime(totalDuration - padMs);

        if (dropCrossing && +context.timeCursor + padMs > +upperLimit) {
          done = true;
          break;
        }

        if (padMs > constants.SLACK) {
          const fallback = currSlot.getFillerOfType('fallback', {
            slotDuration: -1,
            timeCursor: +context.timeCursor,
          });
          // TODO: This kinda isn't right... for programs shorter than padMs, we need to make sure we loop this
          // for programs longer than padMs, we need to make sure we cut at duration.
          if (fallback) {
            context.pushProgram({
              ...fallback,
              duration: padMs,
            });
            // The fallback occupies the pad, so the cursor has to move past it
            // like it does for the flex below. Without this the pad boundary
            // check at the top of the loop still sees the cursor inside the pad
            // and covers the same span a second time.
            context.advanceTime(padMs);
          } else {
            context.pushOrExtendFlex(padMs);
          }
        }
      }

      if (done) {
        break;
      }

      if (+context.timeCursor <= slotStartMs) {
        throw new Error(
          `Random slot ${currSlotIndex} (type = ${currSlot.type}) placed programs without advancing the schedule at ${context.timeCursor.toISOString()}`,
        );
      }
    }

    const result = context.result;
    return checkpoints
      ? { ...result, checkpoints: checkpoints.checkpoints }
      : result;
  }

  private validateSchedule() {
    for (const [slot, index] of zipWithIndex(this.schedule.slots)) {
      if (isUndefined(slot.durationSpec)) {
        throw new Error(
          `Slot definition missing duration spec: ${JSON.stringify(slot)}`,
        );
      }

      const spec = slot.durationSpec;
      if (spec.type === 'dynamic') {
        switch (slot.type) {
          case 'flex':
          case 'redirect':
            throw new Error(
              `Cannot schedule slot of type ${slot.type} with dynamic duration`,
            );
          case 'show':
          case 'custom-show':
          case 'filler':
          case 'smart-collection':
            break;
        }
      }

      // Schedules saved before these checks existed may hold these values.
      // The generation loop skips slots that produce nothing, so regeneration
      // tolerates them and plays flex instead.
      if (!this.options.strictValidation) {
        continue;
      }

      if (spec.type === 'fixed') {
        if (!Number.isFinite(spec.durationMs) || spec.durationMs <= 0) {
          throw new ScheduleValidationError(
            `Slot ${index} (type = ${slot.type}) has fixed duration ${spec.durationMs}; it must be a positive number of milliseconds`,
          );
        }
      } else if (
        !Number.isInteger(spec.programCount) ||
        spec.programCount <= 0
      ) {
        throw new ScheduleValidationError(
          `Slot ${index} (type = ${slot.type}) has program count ${spec.programCount}; it must be a positive whole number`,
        );
      }
    }
  }

  private handleFixedDurationSlot(
    currSlot: RandomSlotImpl,
    context: ScheduleContext,
  ) {
    if (currSlot.durationSpec.type !== 'fixed') {
      throw new Error(
        'Invalid slot durationSpec type = ' + currSlot.durationSpec.type,
      );
    }

    const slotDuration = currSlot.durationSpec.durationMs;

    let program = context.getNextProgramForSlot(currSlot);

    if (isNull(program) || isFlexProgram(program)) {
      context.pushOrExtendFlex(slotDuration);
      return;
    }

    // HACK
    if (isRedirectProgram(program)) {
      program = { ...program, duration: slotDuration };
    }

    // Program longer than we have left? Add it and move on...
    if (program && program.duration > slotDuration) {
      context.pushProgram(program);
      context.advanceIterator(currSlot);
      context.advanceTime(program.duration);
      return;
    }

    const paddedProgram = this.createPaddedProgram(program);

    maybeAddPrePostFiller(
      currSlot,
      paddedProgram,
      slotDuration - paddedProgram.totalDuration,
      +context.timeCursor,
    );

    let totalDuration = paddedProgram.totalDuration;
    context.advanceIterator(currSlot);
    const paddedPrograms: NonEmptyArray<PaddedProgram> = [paddedProgram];

    for (;;) {
      const nextProgram = context.getNextProgramForSlot(currSlot);
      if (isNull(nextProgram)) break;
      if (totalDuration + nextProgram.duration > slotDuration) {
        break;
      }
      const nextPadded = this.createPaddedProgram(nextProgram);
      if (!(nextPadded.totalDuration > 0)) {
        throw new Error(
          `Cannot pack program ${'id' in nextProgram ? nextProgram.id : nextProgram.type} into a fixed slot: its duration is ${nextProgram.duration}`,
        );
      }
      paddedPrograms.push(nextPadded);
      context.advanceIterator(currSlot);
      maybeAddPrePostFiller(
        currSlot,
        nextPadded,
        slotDuration - totalDuration - nextPadded.totalDuration,
        +context.timeCursor + totalDuration,
      );
      totalDuration += nextPadded.totalDuration;
    }

    if (!currSlot.hasAnyFillerSettings()) {
      return paddedPrograms;
    }

    // There are a couple approaches to interleaving filler content within
    // a slot with a fixed duration. The approach we'll take here first attempts
    // to fill the slot with as much content as possible, since that's why we're
    // here in the first place. From there, we fan out by filler "importance"...
    // Right now, this means we prioritize pre/post filler, then head/tail.
    // Fallback filler gets added outside of this method after we've packed the
    // slot as much as possible.
    const remainingTime = currSlot.durationMs! - totalDuration;
    addHeadAndTailFillerToSlot(
      remainingTime,
      currSlot,
      paddedPrograms,
      +context.timeCursor,
    );
    return paddedPrograms;
  }

  private handleDynamicDurationSlot(
    currSlot: RandomSlotImpl,
    context: ScheduleContext,
  ): NonEmptyArray<PaddedProgram> | undefined {
    if (currSlot.durationSpec.type !== 'dynamic') {
      throw new Error('Illegal state');
    } else if (currSlot.durationSpec.programCount <= 0) {
      throw new Error('Cannot schedule a non-position program count');
    }

    const paddedPrograms: PaddedProgram[] = [];

    let idx = 0;
    do {
      const program = context.getNextProgramForSlot(currSlot);

      if (program) {
        const paddedProgram = this.createPaddedProgram(program);
        paddedPrograms.push(paddedProgram);

        const preFiller = currSlot.getFillerOfType('pre', {
          slotDuration: -1,
          timeCursor: +context.timeCursor,
        });

        if (preFiller) {
          paddedProgram.filler.pre = preFiller;
        }

        const postFilter = currSlot.getFillerOfType('post', {
          slotDuration: -1,
          timeCursor: +context.timeCursor,
        });

        if (postFilter) {
          paddedProgram.filler.post = postFilter;
        }

        currSlot.advanceIterator();
      }

      idx++;
    } while (idx < currSlot.durationSpec.programCount);

    if (isNonEmptyArray(paddedPrograms)) {
      const headFiller = currSlot.getFillerOfType('head', {
        slotDuration: -1,
        timeCursor: +context.timeCursor,
      });

      if (headFiller) {
        paddedPrograms[0].filler.head = headFiller;
      }

      const tailFilter = currSlot.getFillerOfType('tail', {
        slotDuration: -1,
        timeCursor: +context.timeCursor,
      });

      if (tailFilter) {
        paddedPrograms[paddedPrograms.length - 1]!.filler.tail = tailFilter;
      }

      return paddedPrograms;
    }

    return;
  }

  private createPaddedProgram(program: CondensedChannelProgram) {
    return createPaddedProgram(
      program,
      this.schedule.padStyle === 'slot' ? 1 : this.schedule.padMs,
    );
  }

  private getRandomSlot(
    context: ScheduleContext,
    excludedSlotIndexes: ReadonlySet<number>,
  ) {
    let n = 0;
    let selected: { slot: RandomSlotImpl; index: number } | null = null;
    // The earliest time a slot still in cooldown becomes eligible again.
    let nextEligibleTime: dayjs.Dayjs | null = null;
    for (const [slot, i] of zipWithIndex(context.sortedSlots)) {
      if (excludedSlotIndexes.has(i)) {
        continue;
      }

      const slotLastPlayed = context.getSlotLastPlayedTime(i);
      if (
        !isNil(slotLastPlayed) &&
        +dayjs.duration(context.timeCursor.diff(slotLastPlayed)) <
          slot.cooldownMs - constants.SLACK
      ) {
        const nextPlay = dayjs.tz(slotLastPlayed + slot.cooldownMs);
        if (isNull(nextEligibleTime) || nextPlay.isBefore(nextEligibleTime)) {
          nextEligibleTime = nextPlay;
        }
        continue;
      }

      n += slot.weight;

      if (context.random.bool(slot.weight, n)) {
        selected = { slot, index: i };
      }
    }

    return {
      selected,
      nextEligibleTime,
    };
  }
}
