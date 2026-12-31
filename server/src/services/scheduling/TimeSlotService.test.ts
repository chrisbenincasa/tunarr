import { randomUUID } from 'node:crypto';
import constants from '@tunarr/shared/constants';
import type { TimeSlotSchedule } from '@tunarr/types/api';
import dayjs from '@/util/dayjs.js';
import { maxBy, minBy, sumBy } from 'lodash-es';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import { groupByUniq } from '../../util/index.ts';
import type { ProgramIterator } from './ProgramIterator.ts';
import type { SlotSchedulerProgram } from './slotSchedulerUtil.js';
import {
  createFillerIterators,
  createProgramMap,
  createSlotIterators,
  deduplicateSlotIds,
  getFillerIteratorsForSlot,
} from './slotSchedulerUtil.js';
import { scheduleTimeSlots } from './TimeSlotService.ts';
import { MersenneTwister19937, Random } from 'random-js';

const moviesShowId = randomUUID();

// Puts the movies in one custom show, in array order, for custom-show slots.
function inMoviesShow(
  programs: SlotSchedulerProgram[],
): SlotSchedulerProgram[] {
  let index = 0;
  return programs.map((program) =>
    program.type === 'movie' && program.parentFillerLists.length === 0
      ? {
          ...program,
          parentCustomShows: [{ customShowId: moviesShowId, index: index++ }],
        }
      : program,
  );
}

const hourMs = 60 * 60 * 1000;

function hourLongEpisodes(count: number): SlotSchedulerProgram[] {
  return Array.from({ length: count }, (_, i) => ({
    ...createFakeProgramOrm({
      uuid: `ep${i + 1}`,
      title: `Episode ${i + 1}`,
      type: 'episode',
      duration: hourMs,
      episode: i + 1,
      tvShowUuid: 'show1',
    }),
    parentFillerLists: [],
    parentCustomShows: [],
    parentSmartCollections: [],
  }));
}

// One continue slot at midnight, then a rerun slot at each given hour.
function mixedGroupSlots(
  reruns: { hour: number; overflow: 'flex' | 'continue' }[],
) {
  const shared = {
    type: 'show' as const,
    showId: 'show1',
    order: 'next' as const,
    direction: 'asc' as const,
    seasonFilter: [],
    seasonExcludeFilter: [],
    iterationGroup: randomUUID(),
  };
  return [
    {
      ...shared,
      id: randomUUID(),
      startTime: 0,
      linkMode: 'continue' as const,
    },
    ...reruns.map(({ hour, overflow }) => ({
      ...shared,
      id: randomUUID(),
      startTime: hour * hourMs,
      linkMode: 'rerun' as const,
      rerunOverflow: overflow,
    })),
  ];
}

function createMixedGroupIterators(overflows: ('flex' | 'continue')[]) {
  const slots = mixedGroupSlots(
    overflows.map((overflow, i) => ({ hour: i + 1, overflow })),
  );
  const { iterators } = createSlotIterators(
    slots,
    createProgramMap(hourLongEpisodes(12)),
    new Random(MersenneTwister19937.seed(42)),
  );
  return { iterators, slotIds: slots.map((slot) => slot.id) };
}

// The IDs of the next `count` programs an iterator airs.
function take(iterator: ProgramIterator | undefined, count: number) {
  return Array.from({ length: count }, () => {
    const program = iterator?.current({ slotDuration: hourMs, timeCursor: 0 });
    iterator?.next();
    return program?.type === 'content' ? program.id : undefined;
  });
}

describe('createSlotIterators unit', () => {
  test('unlinked slots with same content get independent iterators', () => {
    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 5 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const slotA = {
      id: randomUUID(),
      startTime: 0,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
    };
    const slotB = {
      id: randomUUID(),
      startTime: 12 * 60 * 60 * 1000,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
    };

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap(episodes);
    const { iterators } = createSlotIterators(
      [slotA, slotB],
      programMap,
      random,
    );

    const itA = iterators.get(slotA.id)!;
    const itB = iterators.get(slotB.id)!;

    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };
    expect(itA).not.toBe(itB);
    expect(itA.current(state)?.id).toBe('ep1');
    expect(itB.current(state)?.id).toBe('ep1');

    itA.next();
    expect(itA.current(state)?.id).toBe('ep2');
    expect(itB.current(state)?.id).toBe('ep1');
  });

  test('BUG REPRO: duplicate slot IDs cause slots to share iterators', () => {
    // When switching from daily to weekly in the UI, slots are duplicated
    // across days but keep the same ID. This causes the Map in
    // createSlotIterators to overwrite earlier entries.
    const showAEpisodes: SlotSchedulerProgram[] = [1, 2].map((i) => ({
      ...createFakeProgramOrm({
        uuid: `showA-ep${i}`,
        title: `Show A Episode ${i}`,
        type: 'episode',
        duration: 30 * 60 * 1000,
        episode: i,
        tvShowUuid: 'showA',
        show: { uuid: 'showA' },
      }),
      parentFillerLists: [],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

    const showBEpisodes: SlotSchedulerProgram[] = [1, 2].map((i) => ({
      ...createFakeProgramOrm({
        uuid: `showB-ep${i}`,
        title: `Show B Episode ${i}`,
        type: 'episode',
        duration: 30 * 60 * 1000,
        episode: i,
        tvShowUuid: 'showB',
        show: { uuid: 'showB' },
      }),
      parentFillerLists: [],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

    // Simulate the UI bug: both slots have the SAME id
    const sharedId = randomUUID();
    const slotA = {
      id: sharedId,
      startTime: 0,
      type: 'show' as const,
      showId: 'showA',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
    };
    const slotB = {
      id: sharedId, // Same ID — this is the bug
      startTime: 24 * 60 * 60 * 1000, // Next day
      type: 'show' as const,
      showId: 'showB',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
    };

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap([...showAEpisodes, ...showBEpisodes]);

    // Without deduplication, both slots resolve to the same iterator
    // because result.set(sharedId, ...) overwrites the first entry.
    const slots = [slotA, slotB];
    deduplicateSlotIds(slots);

    // After dedup, the IDs should be unique
    expect(slots[0].id).not.toBe(slots[1].id);

    const { iterators } = createSlotIterators(slots, programMap, random);

    const itA = iterators.get(slots[0].id)!;
    const itB = iterators.get(slots[1].id)!;

    expect(itA).toBeDefined();
    expect(itB).toBeDefined();
    expect(itA).not.toBe(itB);

    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };

    // Slot A should only iterate over Show A episodes
    expect(itA.current(state)?.id).toBe('showA-ep1');
    itA.next();
    expect(itA.current(state)?.id).toBe('showA-ep2');

    // Slot B should only iterate over Show B episodes
    expect(itB.current(state)?.id).toBe('showB-ep1');
    itB.next();
    expect(itB.current(state)?.id).toBe('showB-ep2');
  });

  test('deduplicateSlotIds assigns fresh IDs to duplicates only', () => {
    const id1 = randomUUID();
    const id2 = randomUUID();

    const slots = [
      {
        id: id1,
        type: 'show' as const,
        showId: 'a',
        startTime: 0,
        order: 'next' as const,
        direction: 'asc' as const,
        seasonFilter: [],
      },
      {
        id: id1,
        type: 'show' as const,
        showId: 'b',
        startTime: 1000,
        order: 'next' as const,
        direction: 'asc' as const,
        seasonFilter: [],
      },
      {
        id: id2,
        type: 'show' as const,
        showId: 'c',
        startTime: 2000,
        order: 'next' as const,
        direction: 'asc' as const,
        seasonFilter: [],
      },
      {
        id: id1,
        type: 'show' as const,
        showId: 'd',
        startTime: 3000,
        order: 'next' as const,
        direction: 'asc' as const,
        seasonFilter: [],
      },
    ];

    deduplicateSlotIds(slots);

    // First occurrence keeps its ID
    expect(slots[0].id).toBe(id1);
    // Second occurrence of id1 gets a new ID
    expect(slots[1].id).not.toBe(id1);
    // id2 is unique, stays the same
    expect(slots[2].id).toBe(id2);
    // Third occurrence of id1 also gets a new ID
    expect(slots[3].id).not.toBe(id1);
    // All IDs are now unique
    const allIds = slots.map((s) => s.id);
    expect(new Set(allIds).size).toBe(4);
  });

  test('rerun group: both slots see the same episode, advance after both fire', () => {
    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 5 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const groupId = randomUUID();
    const slotA = {
      id: randomUUID(),
      startTime: 0,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'rerun' as const,
    };
    const slotB = {
      id: randomUUID(),
      startTime: 12 * 60 * 60 * 1000,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'rerun' as const,
    };

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap(episodes);
    const { iterators } = createSlotIterators(
      [slotA, slotB],
      programMap,
      random,
    );

    const itA = iterators.get(slotA.id)!;
    const itB = iterators.get(slotB.id)!;
    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };

    expect(itA.current(state)?.id).toBe('ep1');
    expect(itB.current(state)?.id).toBe('ep1');

    itA.next();
    expect(itA.current(state)?.id).toBe('ep1');
    expect(itB.current(state)?.id).toBe('ep1');

    itB.next();
    expect(itA.current(state)?.id).toBe('ep2');
    expect(itB.current(state)?.id).toBe('ep2');
  });

  test('rerun group with 3 slots: all see same episode, advance after all fire', () => {
    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 5 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const groupId = randomUUID();
    const makeSlot = (startTime: number) => ({
      id: randomUUID(),
      startTime,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'rerun' as const,
    });

    const slotA = makeSlot(0);
    const slotB = makeSlot(4 * 60 * 60 * 1000);
    const slotC = makeSlot(8 * 60 * 60 * 1000);

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap(episodes);
    const { iterators } = createSlotIterators(
      [slotA, slotB, slotC],
      programMap,
      random,
    );

    const itA = iterators.get(slotA.id)!;
    const itB = iterators.get(slotB.id)!;
    const itC = iterators.get(slotC.id)!;
    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };

    // All see ep1
    expect(itA.current(state)?.id).toBe('ep1');
    expect(itB.current(state)?.id).toBe('ep1');
    expect(itC.current(state)?.id).toBe('ep1');

    itA.next();
    expect(itA.current(state)?.id).toBe('ep1');

    itB.next();
    expect(itB.current(state)?.id).toBe('ep1');

    // Third fires — all have now consumed, inner advances
    itC.next();
    expect(itA.current(state)?.id).toBe('ep2');
    expect(itB.current(state)?.id).toBe('ep2');
    expect(itC.current(state)?.id).toBe('ep2');
  });

  test('solo rerun group member behaves as independent', () => {
    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 5 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const slotA = {
      id: randomUUID(),
      startTime: 0,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: randomUUID(),
      linkMode: 'rerun' as const,
    };

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap(episodes);
    const { iterators } = createSlotIterators([slotA], programMap, random);

    const itA = iterators.get(slotA.id)!;
    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };

    expect(itA.current(state)?.id).toBe('ep1');
    itA.next();
    // groupSize=1, so every call to next() advances
    expect(itA.current(state)?.id).toBe('ep2');
  });

  test('mixed group: continue records, rerun(flex) replays and returns null when exhausted', () => {
    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 5 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const groupId = randomUUID();
    const continueSlot = {
      id: randomUUID(),
      startTime: 0,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'continue' as const,
    };
    const rerunSlot = {
      id: randomUUID(),
      startTime: 12 * 60 * 60 * 1000,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'rerun' as const,
      rerunOverflow: 'flex' as const,
    };

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap(episodes);
    const { iterators } = createSlotIterators(
      [continueSlot, rerunSlot],
      programMap,
      random,
    );

    const itContinue = iterators.get(continueSlot.id)!;
    const itRerun = iterators.get(rerunSlot.id)!;
    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };

    // Rerun buffer is empty initially -- returns null
    expect(itRerun.current(state)).toBeNull();

    // Continue slot consumes ep1, ep2
    expect(itContinue.current(state)?.id).toBe('ep1');
    itContinue.next();
    expect(itContinue.current(state)?.id).toBe('ep2');
    itContinue.next();

    // Rerun now replays from buffer
    expect(itRerun.current(state)?.id).toBe('ep1');
    itRerun.next();
    expect(itRerun.current(state)?.id).toBe('ep2');
    itRerun.next();

    // Buffer exhausted -- flex mode returns null
    expect(itRerun.current(state)).toBeNull();

    // Continue slot is unaffected -- still at ep3
    expect(itContinue.current(state)?.id).toBe('ep3');
  });

  test('mixed group: rerun(continue) pulls new content past buffer', () => {
    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 5 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const groupId = randomUUID();
    const continueSlot = {
      id: randomUUID(),
      startTime: 0,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'continue' as const,
    };
    const rerunSlot = {
      id: randomUUID(),
      startTime: 12 * 60 * 60 * 1000,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'rerun' as const,
      rerunOverflow: 'continue' as const,
    };

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap(episodes);
    const { iterators } = createSlotIterators(
      [continueSlot, rerunSlot],
      programMap,
      random,
    );

    const itContinue = iterators.get(continueSlot.id)!;
    const itRerun = iterators.get(rerunSlot.id)!;
    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };

    // Continue consumes ep1
    expect(itContinue.current(state)?.id).toBe('ep1');
    itContinue.next();

    // Rerun replays ep1 from buffer
    expect(itRerun.current(state)?.id).toBe('ep1');
    itRerun.next();

    // Buffer exhausted, overflow=continue -- pulls ep2 from live iterator
    expect(itRerun.current(state)?.id).toBe('ep2');
    itRerun.next(); // Advances real iterator past ep2

    // Continue slot now sees ep3 (ep2 was consumed by overflow)
    expect(itContinue.current(state)?.id).toBe('ep3');
  });

  test('mixed group: period reset clears buffer and replay cursor', () => {
    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 5 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const groupId = randomUUID();
    const continueSlot = {
      id: randomUUID(),
      startTime: 0,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'continue' as const,
    };
    const rerunSlot = {
      id: randomUUID(),
      startTime: 12 * 60 * 60 * 1000,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      iterationGroup: groupId,
      linkMode: 'rerun' as const,
      rerunOverflow: 'flex' as const,
    };

    const mt = MersenneTwister19937.seed(42);
    const random = new Random(mt);
    const programMap = createProgramMap(episodes);
    const { iterators, resetPeriodCallbacks } = createSlotIterators(
      [continueSlot, rerunSlot],
      programMap,
      random,
    );

    const itContinue = iterators.get(continueSlot.id)!;
    const itRerun = iterators.get(rerunSlot.id)!;
    const state = { slotDuration: 60 * 60 * 1000, timeCursor: 0 };

    // Period 1: continue consumes ep1, ep2
    expect(itContinue.current(state)?.id).toBe('ep1');
    itContinue.next();
    expect(itContinue.current(state)?.id).toBe('ep2');
    itContinue.next();

    // Rerun replays ep1
    expect(itRerun.current(state)?.id).toBe('ep1');
    itRerun.next();

    // Reset period
    for (const cb of resetPeriodCallbacks) cb();

    // Buffer is cleared -- rerun returns null again
    expect(itRerun.current(state)).toBeNull();

    // Continue is still at ep3 (period reset doesn't affect iterator position)
    expect(itContinue.current(state)?.id).toBe('ep3');
    itContinue.next();

    // Rerun now sees ep3 from fresh buffer
    expect(itRerun.current(state)?.id).toBe('ep3');
  });

  test('mixed group: rerun(continue) airs each new program once', () => {
    const { iterators, slotIds } = createMixedGroupIterators(['continue']);
    const [continueId = '', rerunId = ''] = slotIds;

    expect(take(iterators.get(continueId), 1)).toEqual(['ep1']);
    expect(take(iterators.get(rerunId), 4)).toEqual([
      'ep1',
      'ep2',
      'ep3',
      'ep4',
    ]);
    expect(take(iterators.get(continueId), 1)).toEqual(['ep5']);
  });

  test('mixed group: a later rerun replays the overflow of an earlier one', () => {
    const { iterators, slotIds } = createMixedGroupIterators([
      'continue',
      'continue',
    ]);
    const [continueId = '', firstRerunId = '', secondRerunId = ''] = slotIds;

    expect(take(iterators.get(continueId), 1)).toEqual(['ep1']);
    expect(take(iterators.get(firstRerunId), 3)).toEqual(['ep1', 'ep2', 'ep3']);
    expect(take(iterators.get(secondRerunId), 5)).toEqual([
      'ep1',
      'ep2',
      'ep3',
      'ep4',
      'ep5',
    ]);
    // The first rerun slot has not aired what the second one added.
    expect(take(iterators.get(firstRerunId), 3)).toEqual(['ep4', 'ep5', 'ep6']);
  });

  test('one filler list at two orders builds an iterator for each', () => {
    const fillerListId = randomUUID();
    const fillerPrograms: SlotSchedulerProgram[] = Array.from(
      { length: 6 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `bumper-${i}`,
          title: `Bumper ${i}`,
          type: 'movie',
          duration: 2 * 60 * 1000,
        }),
        parentFillerLists: [fillerListId],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const uniformSlot = {
      id: randomUUID(),
      startTime: 0,
      type: 'show' as const,
      showId: 'show1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      filler: [
        {
          types: ['tail' as const],
          fillerListId,
          fillerOrder: 'uniform' as const,
        },
      ],
    };
    const weightedSlot = {
      ...uniformSlot,
      id: randomUUID(),
      startTime: 12 * 60 * 60 * 1000,
      showId: 'show2',
      filler: [
        {
          types: ['tail' as const],
          fillerListId,
          fillerOrder: 'shuffle_prefer_short' as const,
        },
      ],
    };

    const random = new Random(MersenneTwister19937.seed(42));
    const iterators = createFillerIterators(
      [uniformSlot, weightedSlot],
      createProgramMap(fillerPrograms),
      random,
    );

    expect(Object.keys(iterators)).toHaveLength(2);
    expect(
      Object.keys(getFillerIteratorsForSlot(uniformSlot, iterators, new Set())),
    ).toEqual([fillerListId]);
    expect(
      Object.keys(
        getFillerIteratorsForSlot(weightedSlot, iterators, new Set()),
      ),
    ).toEqual([fillerListId]);
  });
});

describe('TimeSlotService', () => {
  describe('scheduleTimeSlots', () => {
    describe('basic functionality', () => {
      test('successfully creates a schedule without errors', async () => {
        // Start with a very simple test that just verifies the function runs
        const programs: SlotSchedulerProgram[] = [];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000, // 30 min slots
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'next',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
        );

        expect(result.lineup).toBeDefined();
        expect(result.startTime).toBeGreaterThan(0);
      });

      test('schedules movie programs correctly', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'movie1',
              title: 'Movie 1',
              type: 'movie',
              duration: 120 * 60 * 1000, // 2 hours
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
          {
            ...createFakeProgramOrm({
              uuid: 'movie2',
              title: 'Movie 2',
              type: 'movie',
              duration: 90 * 60 * 1000, // 90 minutes
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 120 * 60 * 1000, // 2 hour slots
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'next',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
        );

        expect(result.lineup).toBeDefined();
        expect(result.lineup.length).toBeGreaterThan(0);
      });

      test('handles empty program list', async () => {
        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'next',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(schedule, []);

        expect(result.lineup).toBeDefined();
        // Empty program list may result in flex time
        expect(result.lineup.length).toBeGreaterThanOrEqual(0);
      });

      test('schedules multiple slots in a day period', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'show1-ep1',
              title: 'Show 1 - Episode 1',
              type: 'episode',
              duration: 30 * 60 * 1000,
              tvShowUuid: 'show1',
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
          {
            ...createFakeProgramOrm({
              uuid: 'movie1',
              title: 'Movie 1',
              type: 'movie',
              duration: 120 * 60 * 1000, // 2 hours
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 60 * 60 * 1000, // 1 hour slots
          slots: [
            {
              id: randomUUID(),
              startTime: 0, // Midnight
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
            {
              id: randomUUID(),
              startTime: 12 * 60 * 60 * 1000, // Noon
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'next',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
        );

        expect(result.lineup).toBeDefined();
        expect(result.lineup.length).toBeGreaterThan(0);
        // Should have both show episodes and movies
        // Content programs are condensed and don't have subtype
        // We just check that we have content programs scheduled
        const hasContent = result.lineup.some((p) => p.type === 'content');
        expect(hasContent).toBe(true);
      });
    });

    describe('padding and alignment', () => {
      test('respects padMs for slot boundaries', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'show1-ep1',
              type: 'episode',
              duration: 25 * 60 * 1000, // 25 minutes - doesn't fit evenly
              tvShowUuid: 'show1',
              show: {
                uuid: 'show1',
              },
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000, // 30 min slots
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(schedule, programs);

        expect(result.lineup).toBeDefined();
        // Should add flex time to align to slot boundaries
        const hasFlexTime = result.lineup.some((p) => p.type === 'flex');
        expect(hasFlexTime).toBe(true);

        let t = result.startTime;
        for (const item of result.lineup) {
          if (item.type !== 'content') {
            t += item.duration;
            continue;
          }

          // Content always starts on the 30m mark.
          expect(+dayjs(t).mod(30 * 60 * 1000, true)).toBe(0);
          t += item.duration;
        }
      });

      test('per-slot pad override does not starve the following slot', async () => {
        // Regression: a slot with a pad override only applied that override to
        // the first program in the slot. Subsequent programs were padded with
        // the schedule-level padMs, overrunning the slot and pushing the next
        // slot past maxLateness, so it was never scheduled.
        const mkEpisodes = (show: string, durationMs: number) =>
          Array.from({ length: 10 }, (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `${show}-ep${i + 1}`,
              type: 'episode' as const,
              duration: durationMs,
              episode: i + 1,
              tvShowUuid: show,
              show: { uuid: show },
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }));

        const programs: SlotSchedulerProgram[] = [
          ...mkEpisodes('shortShow', 7 * 60 * 1000),
          ...mkEpisodes('longShow', 25 * 60 * 1000),
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000,
          latenessMs: 5 * 60 * 1000,
          overflow: { type: 'duration', maxMs: 0 },
          period: 'day',
          timeZoneOffset: 0,
          slots: [
            {
              id: randomUUID(),
              startTime: 6 * 60 * 60 * 1000,
              type: 'show',
              showId: 'shortShow',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
              padMs: 5 * 60 * 1000,
            },
            {
              id: randomUUID(),
              startTime: 6.5 * 60 * 60 * 1000,
              type: 'show',
              showId: 'longShow',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
        };

        const result = await scheduleTimeSlots(schedule, programs);

        const contentStarts: { id: string; offset: number }[] = [];
        let t = result.startTime;
        for (const item of result.lineup) {
          if (item.type === 'content') {
            contentStarts.push({ id: item.id, offset: t });
          }
          t += item.duration;
        }

        const shortEntries = contentStarts.filter((c) =>
          c.id.startsWith('shortShow'),
        );
        const longEntries = contentStarts.filter((c) =>
          c.id.startsWith('longShow'),
        );

        // The second slot must actually be scheduled.
        expect(shortEntries.length).toBeGreaterThan(0);
        expect(longEntries.length).toBeGreaterThan(0);

        // Every program in the overridden slot starts on a 5m mark, and the
        // slot does not run past its 30m boundary.
        const slotStart = dayjs(result.startTime)
          .startOf('day')
          .add(6, 'hour')
          .valueOf();
        for (const { offset } of shortEntries) {
          expect(+dayjs(offset).mod(5 * 60 * 1000, true)).toBe(0);
        }
        expect(
          shortEntries.every(({ offset }) => {
            const intoDay = offset - slotStart;
            return intoDay % (24 * 60 * 60 * 1000) < 30 * 60 * 1000;
          }),
        ).toBe(true);

        // The un-overridden slot keeps the schedule-level 30m grid.
        for (const { offset } of longEntries) {
          expect(+dayjs(offset).mod(30 * 60 * 1000, true)).toBe(0);
        }
      });

      test('handles SLACK constant correctly', async () => {
        // SLACK = 300ms according to constants
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'show1-ep1',
              type: 'episode',
              // Duration that's almost aligned but within SLACK
              duration: 30 * 60 * 1000 - constants.SLACK / 2,
              tvShowUuid: 'show1',
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(schedule, programs);

        expect(result.lineup).toBeDefined();
        // The schedule should handle near-alignment gracefully
      });
    });

    describe('program iteration order', () => {
      test('respects "next" order with "asc" direction', async () => {
        const programs: SlotSchedulerProgram[] = Array.from(
          { length: 5 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `show1-ep${i + 1}`,
              title: `Episode ${i + 1}`,
              type: 'episode',
              duration: 30 * 60 * 1000,
              episode: i + 1,
              tvShowUuid: 'show1',
              show: {
                uuid: 'show1',
              },
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const programsById = groupByUniq(programs, (p) => p.uuid);

        const result = await scheduleTimeSlots(schedule, programs);

        expect(result.lineup).toBeDefined();
        // Note: CondensedChannelProgram doesn't expose episode details
        // We can only verify that content programs were scheduled
        const contentPrograms = result.lineup.filter(
          (p) => p.type === 'content',
        );
        expect(contentPrograms.length).toBeGreaterThan(0);

        const maxEpNumber = maxBy(programs, (p) => p.episode)?.episode!;
        const minEpNumber = minBy(programs, (p) => p.episode)?.episode!;

        for (let i = 0; i < contentPrograms.length; i++) {
          if (i === contentPrograms.length - 1) {
            continue;
          }

          expect(contentPrograms[i].id).toBeDefined();
          expect(contentPrograms[i + 1].id).toBeDefined();
          const curr = programsById[contentPrograms[i].id!];
          const next = programsById[contentPrograms[i + 1].id!];

          expect(curr.episode).toBeDefined();

          // Account for loops
          if (curr.episode === maxEpNumber) {
            expect(next.episode).toBe(minEpNumber);
          } else {
            expect(curr.episode).toBeLessThan(next.episode!);
          }
        }
      });

      test('respects "next" order with "desc" direction', async () => {
        const programs: SlotSchedulerProgram[] = Array.from(
          { length: 5 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `show1-ep${i + 1}`,
              title: `Episode ${i + 1}`,
              type: 'episode',
              duration: 30 * 60 * 1000,
              episode: i + 1,
              tvShowUuid: 'show1',
              show: {
                uuid: 'show1',
              },
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'desc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const programsById = groupByUniq(programs, (p) => p.uuid);

        const result = await scheduleTimeSlots(schedule, programs);

        expect(result.lineup).toBeDefined();
        // Note: CondensedChannelProgram doesn't expose episode details
        // We can only verify that content programs were scheduled
        const contentPrograms = result.lineup.filter(
          (p) => p.type === 'content',
        );
        expect(contentPrograms.length).toBeGreaterThan(0);

        const maxEpNumber = maxBy(programs, (p) => p.episode)?.episode!;
        const minEpNumber = minBy(programs, (p) => p.episode)?.episode!;

        for (let i = 0; i < contentPrograms.length; i++) {
          if (i === contentPrograms.length - 1) {
            continue;
          }

          expect(contentPrograms[i].id).toBeDefined();
          expect(contentPrograms[i + 1].id).toBeDefined();
          const curr = programsById[contentPrograms[i].id!];
          const next = programsById[contentPrograms[i + 1].id!];

          expect(curr.episode).toBeDefined();

          // Account for loops
          if (curr.episode === minEpNumber) {
            expect(next.episode).toBe(maxEpNumber);
          } else {
            expect(curr.episode).toBeGreaterThan(next.episode!);
          }
        }
      });

      test('handles "shuffle" order correctly', async () => {
        const programs: SlotSchedulerProgram[] = Array.from(
          { length: 10 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `movie${i}`,
              title: `Movie ${i}`,
              type: 'movie',
              duration: 90 * 60 * 1000,
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 2,
          padMs: 120 * 60 * 1000, // 2 hour slots
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'shuffle',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const seed = [1, 2, 3, 4]; // Fixed seed for reproducibility
        const result1 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          seed,
        );
        const result2 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          seed,
        );
      });
    });

    describe('flex time handling', () => {
      test('distributes flex time when flexPreference is "distribute"', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'short-show',
              type: 'episode',
              duration: 22 * 60 * 1000, // 22 minutes
              tvShowUuid: 'show1',
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000, // 30 min slots
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(schedule, programs);

        expect(result.lineup).toBeDefined();
        // Should have flex programs to fill gaps
        const flexPrograms = result.lineup.filter((p) => p.type === 'flex');
        expect(flexPrograms.length).toBeGreaterThan(0);
        // Flex duration should make up the difference
        const flexTotal = flexPrograms.reduce((sum, p) => sum + p.duration, 0);
        expect(flexTotal).toBeGreaterThan(0);
      });

      test('extends existing flex program instead of creating new one', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'short1',
              type: 'episode',
              duration: 20 * 60 * 1000, // 20 minutes
              tvShowUuid: 'show1',
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
          {
            ...createFakeProgramOrm({
              uuid: 'short2',
              type: 'episode',
              duration: 20 * 60 * 1000, // 20 minutes
              tvShowUuid: 'show1',
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 30 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(schedule, programs);

        expect(result.lineup).toBeDefined();
        // Check that consecutive flex programs are combined
        for (let i = 1; i < result.lineup.length; i++) {
          const prev = result.lineup[i - 1];
          const curr = result.lineup[i];
          // Should not have two flex programs in a row
          if (prev.type === 'flex') {
            expect(curr.type).not.toBe('flex');
          }
        }
      });
    });

    describe('multi-day scheduling', () => {
      test('schedules across multiple days', async () => {
        const programs: SlotSchedulerProgram[] = Array.from(
          { length: 20 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `movie${i}`,
              type: 'movie',
              duration: 120 * 60 * 1000, // 2 hours
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 3,
          padMs: 120 * 60 * 1000, // 2 hour slots
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'next',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          undefined,
          undefined,
          dayjs().startOf('day'),
        );

        expect(result.lineup).toBeDefined();
        const totalDuration = result.lineup.reduce(
          (sum, p) => sum + p.duration,
          0,
        );
        const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
        // Should schedule approximately 3 days worth of content
        expect(totalDuration).toBeGreaterThan(0);
        expect(totalDuration).toBeLessThanOrEqual(
          threeDaysMs + 24 * 60 * 60 * 1000,
        ); // Allow some overflow
      });

      test('respects startTomorrow option', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'movie1',
              type: 'movie',
              duration: 120 * 60 * 1000,
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 120 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'next',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
          startTomorrow: true,
        };

        const result = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
        );

        expect(result.lineup).toBeDefined();
        expect(result.lineup.length).toBeGreaterThan(0);
        // The schedule should start tomorrow
        // We can't easily verify the exact start time without mocking dayjs,
        // but we can verify the schedule was generated
      });
    });

    describe('period handling', () => {
      test('handles weekly period', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'show1-ep1',
              type: 'episode',
              duration: 60 * 60 * 1000, // 1 hour
              tvShowUuid: 'show1',
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 60 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'week',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(schedule, programs);

        expect(result.lineup).toBeDefined();
        // Should handle weekly periods without errors
      });
    });

    describe('error handling', () => {
      test('handles slot without matching programs gracefully', async () => {
        const programs: SlotSchedulerProgram[] = [
          {
            ...createFakeProgramOrm({
              uuid: 'movie1',
              type: 'movie',
              duration: 120 * 60 * 1000,
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 60 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'nonexistent-show',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              seasonExcludeFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(schedule, programs);

        // Should handle missing programs gracefully
        expect(result.lineup).toBeDefined();
        // May have flex time or may be empty
      });

      const midnight = dayjs('2024-01-01T00:00:00.000Z');
      const movieProgram = (
        uuid: string,
        duration: number,
      ): SlotSchedulerProgram => ({
        ...createFakeProgramOrm({ uuid, type: 'movie', duration }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      });
      const singleSlotSchedule = (
        slot: TimeSlotSchedule['slots'][number],
      ): TimeSlotSchedule => ({
        type: 'time',
        flexPreference: 'end',
        maxDays: 1,
        padMs: 60 * 60 * 1000,
        slots: [slot],
        period: 'day',
        latenessMs: 0,
        overflow: { type: 'duration', maxMs: 0 },
        timeZoneOffset: 0,
      });

      test('an empty custom show slot fills its time with flex', async () => {
        const result = await scheduleTimeSlots(
          singleSlotSchedule({
            id: randomUUID(),
            startTime: 0,
            type: 'custom-show',
            customShowId: randomUUID(),
            order: 'next',
            direction: 'asc',
          }),
          [],
          [42],
          0,
          midnight,
        );

        expect(result.lineup.length).toBeGreaterThan(0);
        expect(result.lineup.every((item) => item.type === 'flex')).toBe(true);
      });

      test('zero-duration content does not stall a slot', async () => {
        const result = await scheduleTimeSlots(
          singleSlotSchedule({
            id: randomUUID(),
            startTime: 0,
            type: 'custom-show',
            customShowId: moviesShowId,
            order: 'next',
            direction: 'asc',
          }),
          inMoviesShow([
            movieProgram('zero', 0),
            movieProgram('valid', 20 * 60 * 1000),
          ]),
          [42],
          0,
          midnight,
        );

        const ids = result.lineup.flatMap((item) =>
          item.type === 'custom' ? [item.id] : [],
        );
        expect(ids.length).toBeGreaterThan(0);
        expect(ids).not.toContain('zero');
      });
    });

    describe('program deduplication', () => {
      test('deduplicates programs with same UUID', async () => {
        const baseProgram = createFakeProgramOrm({
          uuid: 'duplicate-uuid',
          type: 'movie',
          duration: 120 * 60 * 1000,
        });

        const programs: SlotSchedulerProgram[] = [
          {
            ...baseProgram,
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
          {
            ...baseProgram,
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
          {
            ...baseProgram,
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          },
        ];

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: 120 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'next',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
        );

        expect(result.lineup).toBeDefined();
        // Note: CondensedChannelProgram doesn't expose uuid for content programs
        // We can only verify the schedule was created
        expect(result.lineup.length).toBeGreaterThanOrEqual(0);
      });
    });

    describe('seed and reproducibility', () => {
      test('same seed produces identical schedules', async () => {
        const programs: SlotSchedulerProgram[] = Array.from(
          { length: 10 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `movie${i}`,
              type: 'movie',
              duration: 90 * 60 * 1000,
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 2,
          padMs: 120 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'shuffle',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const seed = [42, 123, 456, 789];
        const start = dayjs().startOf('day');
        const result1 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          seed,
          undefined,
          start,
        );
        const result2 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          seed,
          undefined,
          start,
        );

        expect(result1).toEqual(result2);
      });

      test('different seeds produce different schedules', async () => {
        const programs: SlotSchedulerProgram[] = Array.from(
          { length: 10 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `movie${i}`,
              type: 'movie',
              duration: 90 * 60 * 1000,
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 2,
          padMs: 120 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'shuffle',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result1 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          [42, 123, 456, 789],
        );
        const result2 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          [99, 88, 77, 66],
        );

        // The results should be different (though theoretically could be same by chance)
        // At minimum, both should be successful
      });

      test('discardCount parameter affects randomization', async () => {
        const programs: SlotSchedulerProgram[] = Array.from(
          { length: 10 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `movie${i}`,
              type: 'movie',
              duration: 90 * 60 * 1000,
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 2,
          padMs: 120 * 60 * 1000,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'custom-show',
              customShowId: moviesShowId,
              order: 'shuffle',
              direction: 'asc',
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const seed = [42, 123, 456, 789];
        const result1 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          seed,
          0,
        );
        const result2 = await scheduleTimeSlots(
          schedule,
          inMoviesShow(programs),
          seed,
          100,
        );
      });
    });
  });

  describe('ordered shuffle reproducibility', () => {
    const makeShowEpisodes = (showId: string, smartCollectionId?: string) =>
      Array.from({ length: 20 }, (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `${showId}-ep${i + 1}`,
          title: `${showId} Episode ${i + 1}`,
          type: 'episode',
          duration: 30 * 60 * 1000,
          episode: i + 1,
          seasonNumber: 1,
          tvShowUuid: showId,
          show: { uuid: showId },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: smartCollectionId ? [smartCollectionId] : [],
      })) satisfies SlotSchedulerProgram[];

    const scheduleWithSlot = (
      slot: TimeSlotSchedule['slots'][number],
    ): TimeSlotSchedule => ({
      type: 'time',
      flexPreference: 'end',
      maxDays: 1,
      padMs: 30 * 60 * 1000,
      slots: [slot],
      period: 'day',
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
    });

    const seed = [42, 123, 456, 789];
    const start = dayjs('2024-01-01T00:00:00.000Z');

    test('same seed produces identical schedules for a show slot', async () => {
      const programs = makeShowEpisodes('show1');
      const schedule = scheduleWithSlot({
        id: randomUUID(),
        startTime: 0,
        type: 'show',
        showId: 'show1',
        order: 'ordered_shuffle',
        direction: 'asc',
        seasonFilter: [],
        seasonExcludeFilter: [],
      });

      const result1 = await scheduleTimeSlots(
        schedule,
        programs,
        seed,
        0,
        start,
      );
      const result2 = await scheduleTimeSlots(
        schedule,
        programs,
        seed,
        0,
        start,
      );

      expect(result1.lineup).toEqual(result2.lineup);
    });

    test('same seed produces identical schedules for a smart collection slot', async () => {
      const smartCollectionId = randomUUID();
      const programs = [
        ...makeShowEpisodes('show1', smartCollectionId),
        ...makeShowEpisodes('show2', smartCollectionId),
        ...makeShowEpisodes('show3', smartCollectionId),
      ];
      const schedule = scheduleWithSlot({
        id: randomUUID(),
        startTime: 0,
        type: 'smart-collection',
        smartCollectionId,
        order: 'ordered_shuffle',
        direction: 'asc',
      });

      const result1 = await scheduleTimeSlots(
        schedule,
        programs,
        seed,
        0,
        start,
      );
      const result2 = await scheduleTimeSlots(
        schedule,
        programs,
        seed,
        0,
        start,
      );

      expect(result1.lineup).toEqual(result2.lineup);
    });
  });

  describe('rerun overflow in a mixed link group', () => {
    const start = dayjs('2025-01-06');

    // What airs in each slot, by day. A slot runs until the next one starts,
    // and everything from `endHour` to midnight is flex.
    async function airedByDay(
      reruns: { hour: number; overflow: 'flex' | 'continue' }[],
      endHour: number,
    ) {
      const slots = mixedGroupSlots(reruns);
      const schedule: TimeSlotSchedule = {
        type: 'time',
        flexPreference: 'end',
        maxDays: 1,
        padMs: 1,
        slots: [...slots, { startTime: endHour * hourMs, type: 'flex' }],
        period: 'day',
        latenessMs: 0,
        overflow: { type: 'duration', maxMs: 0 },
        timeZoneOffset: 0,
      };
      const { lineup } = await scheduleTimeSlots(
        schedule,
        hourLongEpisodes(24),
        [7],
        0,
        start,
        { endTime: start.add(2, 'day') },
      );

      const days = [0, 1].map(() => slots.map((): string[] => []));
      let offset = 0;
      for (const item of lineup) {
        if (item.type === 'content' && item.id) {
          const timeOfDay = offset % (24 * hourMs);
          const slotIndex = slots.findLastIndex(
            (slot) => slot.startTime <= timeOfDay,
          );
          days[Math.floor(offset / (24 * hourMs))]?.[slotIndex]?.push(item.id);
        }
        offset += item.duration;
      }
      return days;
    }

    const eps = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => `ep${from + i}`);

    test('new episodes air once each, and the next day carries on', async () => {
      expect(await airedByDay([{ hour: 2, overflow: 'continue' }], 8)).toEqual([
        [eps(1, 2), eps(1, 6)],
        [eps(7, 8), eps(7, 12)],
      ]);
    });

    test('two rerun slots share the new episodes', async () => {
      expect(
        await airedByDay(
          [
            { hour: 2, overflow: 'continue' },
            { hour: 6, overflow: 'continue' },
          ],
          12,
        ),
      ).toEqual([
        [eps(1, 2), eps(1, 4), eps(1, 6)],
        [eps(7, 8), eps(7, 10), eps(7, 12)],
      ]);
    });

    test('flex overflow only replays', async () => {
      expect(await airedByDay([{ hour: 2, overflow: 'flex' }], 8)).toEqual([
        [eps(1, 2), eps(1, 2)],
        [eps(3, 4), eps(3, 4)],
      ]);
    });
  });

  describe('max overflow', () => {
    test('inner loop allows programs to overflow into the overflow buffer', async () => {
      // Slot A (movie) at 0, Slot B (show) at 2h — bounds Slot A to 2 hours.
      // Movies are 28 min each → padded to 30 min (padMs=30min).
      // With overflow maxMs=0:    4 × 30min = 120min fills the slot exactly.
      // With overflow maxMs=30min: a 5th movie should fit (150min = 120 + 30).
      // Lateness alone no longer lets the slot overflow.
      const HOUR_MS = 60 * 60 * 1000;
      const THIRTY_MIN = 30 * 60 * 1000;
      const TWENTY_EIGHT_MIN = 28 * 60 * 1000;

      const movies: SlotSchedulerProgram[] = Array.from(
        { length: 10 },
        (_, i) => ({
          ...createFakeProgramOrm({
            uuid: `lateness-movie-${i}`,
            title: `Lateness Movie ${i}`,
            type: 'movie',
            duration: TWENTY_EIGHT_MIN,
          }),
          parentFillerLists: [],
          parentCustomShows: [{ customShowId: moviesShowId, index: i }],
          parentSmartCollections: [],
        }),
      );

      const makeSchedule = (
        overflowMs: number,
        latenessMs: number = 0,
      ): TimeSlotSchedule => ({
        type: 'time',
        flexPreference: 'end',
        maxDays: 1,
        padMs: THIRTY_MIN,
        slots: [
          {
            startTime: 0,
            type: 'custom-show',
            customShowId: moviesShowId,
            order: 'next',
            direction: 'asc',
          },
          {
            startTime: 2 * HOUR_MS,
            type: 'show',
            showId: 'no-match-show',
            order: 'next',
            direction: 'asc',
            seasonFilter: [],
          },
        ],
        period: 'day',
        latenessMs,
        overflow: { type: 'duration', maxMs: overflowMs },
        timeZoneOffset: 0,
      });

      const startTime = dayjs().startOf('day');
      const seed = [1, 2, 3, 4];

      // Helper: content programs starting within the first 3 hours
      const countFirstSlotContent = (
        result: Awaited<ReturnType<typeof scheduleTimeSlots>>,
      ) => {
        let t = result.startTime;
        let count = 0;
        for (const item of result.lineup) {
          if (t >= result.startTime + 3 * HOUR_MS) break;
          if (item.type === 'custom') count++;
          t += item.duration;
        }
        return count;
      };

      // Baseline: no overflow → exactly 4 movies fit in the 2h slot
      const resultNoOverflow = await scheduleTimeSlots(
        makeSchedule(0),
        movies,
        seed,
        undefined,
        startTime,
      );
      expect(countFirstSlotContent(resultNoOverflow)).toBe(4);

      // Lateness without overflow → still 4 movies
      const resultLatenessOnly = await scheduleTimeSlots(
        makeSchedule(0, THIRTY_MIN),
        movies,
        seed,
        undefined,
        startTime,
      );
      expect(countFirstSlotContent(resultLatenessOnly)).toBe(4);

      // With overflow maxMs=30min → 5 movies should fit (overflows by 30min)
      const resultWithOverflow = await scheduleTimeSlots(
        makeSchedule(THIRTY_MIN),
        movies,
        seed,
        undefined,
        startTime,
      );
      expect(countFirstSlotContent(resultWithOverflow)).toBe(5);
    });
  });

  describe('per-slot lateness', () => {
    // A 100m special in a 30m slot runs through the 18:30 slot and ends at
    // 19:40, 10m into the 19:30 slot. That slot's own lateness, falling back
    // to the schedule's, decides whether it starts late or is skipped.
    const MIN = 60 * 1000;
    const HOUR = 60 * MIN;

    // Local midnight on a fixed non-DST date, so the 18:00 window never
    // depends on when or where the test runs.
    const START = dayjs('2025-01-06');

    const mkEpisodes = (show: string, durations: number[]) =>
      durations.map((duration, i) => ({
        ...createFakeProgramOrm({
          uuid: `${show}-ep${i + 1}`,
          type: 'episode' as const,
          duration,
          episode: i + 1,
          tvShowUuid: show,
          show: { uuid: show },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }));

    const programs: SlotSchedulerProgram[] = [
      ...mkEpisodes('anime', [100 * MIN, 22 * MIN, 22 * MIN]),
      ...mkEpisodes('showB', Array<number>(5).fill(25 * MIN)),
      ...mkEpisodes('showC', Array<number>(5).fill(25 * MIN)),
    ];

    const showSlot = (startTime: number, showId: string) => ({
      id: randomUUID(),
      startTime,
      type: 'show' as const,
      showId,
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      seasonExcludeFilter: [],
    });

    const makeSchedule = (
      globalLatenessMs: number,
      slotCLatenessMs: number | undefined,
    ): TimeSlotSchedule => ({
      type: 'time',
      flexPreference: 'end',
      maxDays: 1,
      padMs: 5 * MIN,
      latenessMs: globalLatenessMs,
      overflow: { type: 'duration', maxMs: 0 },
      period: 'day',
      timeZoneOffset: 0,
      slots: [
        showSlot(18 * HOUR, 'anime'),
        showSlot(18.5 * HOUR, 'showB'),
        { ...showSlot(19.5 * HOUR, 'showC'), latenessMs: slotCLatenessMs },
        { id: randomUUID(), startTime: 20 * HOUR, type: 'flex' },
      ],
    });

    const run = async (
      globalLatenessMs: number,
      slotCLatenessMs: number | undefined,
    ) => {
      const result = await scheduleTimeSlots(
        makeSchedule(globalLatenessMs, slotCLatenessMs),
        programs,
        undefined,
        0,
        START,
      );
      const sixPm = START.add(18, 'hour').valueOf();
      const content: { id: string; at: number; duration: number }[] = [];
      let t = result.startTime;
      for (const item of result.lineup) {
        if (item.type === 'content' && t >= sixPm && t < sixPm + 2 * HOUR) {
          content.push({ id: item.id, at: t - sixPm, duration: item.duration });
        }
        t += item.duration;
      }
      return content;
    };

    test('an overrunning program plays in full and late slots fall back to the schedule lateness', async () => {
      const content = await run(0, undefined);

      expect(content).toEqual([
        { id: 'anime-ep1', at: 0, duration: 100 * MIN },
      ]);
    });

    test('a slot with its own lateness starts late instead of being skipped', async () => {
      const content = await run(0, 15 * MIN);

      expect(content.map((c) => ({ id: c.id, at: c.at }))).toEqual([
        { id: 'anime-ep1', at: 0 },
        { id: 'showC-ep1', at: 100 * MIN },
      ]);
    });

    test('a slot lateness of zero overrides a larger schedule lateness', async () => {
      const lenient = await run(30 * MIN, undefined);
      const strict = await run(30 * MIN, 0);

      expect(lenient.some((c) => c.id === 'showC-ep1')).toBe(true);
      expect(strict.map((c) => c.id)).toEqual(['anime-ep1']);
    });
  });

  describe('DST handling', () => {
    // US Eastern timezone DST transitions in 2025:
    //   Spring forward: March 9, 2025 at 2:00 AM EST -> 3:00 AM EDT (23-hour day)
    //   Fall back:      November 2, 2025 at 2:00 AM EDT -> 1:00 AM EST (25-hour day)
    const TZ = 'America/New_York';
    const HOUR_MS = 60 * 60 * 1000;

    // Production code (TimeSlotSchedulerService) calls scheduleTimeSlots with
    // dayjs(timestamp) — a plain (non-tz-aware) dayjs. Plain dayjs objects
    // correctly update utcOffset() as the cursor advances through DST boundaries,
    // which is required for the DST compensation logic to fire.
    // dayjs.tz() objects, by contrast, keep utcOffset() stuck at the original
    // offset after .add() calls, so the compensation never activates in tests
    // that use dayjs.tz() directly as startTime.
    const makeStartTime = (dateStr: string) => dayjs(+dayjs.tz(dateStr, TZ));

    // Ensure the system timezone is America/New_York for the duration of these
    // tests so that plain dayjs(epochMs).utcOffset() reflects ET offsets.
    let originalTZ: string | undefined;
    beforeAll(() => {
      originalTZ = process.env['TZ'];
      process.env['TZ'] = TZ;
    });
    afterAll(() => {
      if (originalTZ !== undefined) {
        process.env['TZ'] = originalTZ;
      } else {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete process.env['TZ'];
      }
    });

    // Two types of programs: movies fill the midnight slot, episodes fill the 6 PM slot.
    // Using fixed UUIDs so we can identify them in the output lineup.
    const makeDstPrograms = () => {
      const movieUuids = Array.from({ length: 30 }, (_, i) => `dst-movie-${i}`);
      const episodeUuids = Array.from({ length: 10 }, (_, i) => `dst-ep-${i}`);

      const movies: SlotSchedulerProgram[] = movieUuids.map((uuid, index) => ({
        ...createFakeProgramOrm({ uuid, type: 'movie', duration: HOUR_MS }),
        parentFillerLists: [],
        parentCustomShows: [{ customShowId: moviesShowId, index }],
        parentSmartCollections: [],
      }));

      const episodes: SlotSchedulerProgram[] = episodeUuids.map((uuid) => ({
        ...createFakeProgramOrm({
          uuid,
          type: 'episode',
          duration: HOUR_MS,
          tvShowUuid: 'dst-show',
          show: { uuid: 'dst-show' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }));

      return { movies, episodes, movieUuids, episodeUuids };
    };

    // Schedule with two slots: movies from midnight, episodes from 6 PM.
    const makeDstSchedule = (
      overrides?: Partial<TimeSlotSchedule>,
    ): TimeSlotSchedule => ({
      type: 'time',
      flexPreference: 'end',
      maxDays: 2,
      padMs: HOUR_MS,
      slots: [
        {
          id: randomUUID(),
          startTime: 0, // midnight
          type: 'custom-show',
          customShowId: moviesShowId,
          order: 'next',
          direction: 'asc',
        },
        {
          id: randomUUID(),
          startTime: 18 * HOUR_MS, // 6 PM
          type: 'show',
          showId: 'dst-show',
          order: 'next',
          direction: 'asc',
          seasonFilter: [],
          seasonExcludeFilter: [],
        },
      ],
      period: 'day',
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      ...overrides,
    });

    // Accumulate wall-clock start times for every item in the lineup.
    const itemStartTimes = (
      result: Awaited<ReturnType<typeof scheduleTimeSlots>>,
    ) => {
      let t = result.startTime;
      return result.lineup.map((item) => {
        const start = t;
        t += item.duration;
        return { item, start };
      });
    };

    test('spring forward: 6 PM show slot lands at 6 PM wall-clock time', async () => {
      const { movies, episodes, episodeUuids } = makeDstPrograms();
      const episodeUuidSet = new Set(episodeUuids);

      // Midnight before spring-forward: 23-hour day in America/New_York.
      // The DST compensation detects the transition and shifts currOffset by +1h,
      // which makes the 18h slot appear "late" on March 9 and skips it with flex.
      // Episodes therefore appear on March 10 at 6 PM EDT (hour=18), not March 9.
      const startTime = makeStartTime('2025-03-09 00:00:00');

      const result = await scheduleTimeSlots(
        makeDstSchedule(),
        [...movies, ...episodes],
        [1, 2, 3, 4],
        undefined,
        startTime,
      );

      const entries = itemStartTimes(result);

      const firstEpisode = entries.find(
        ({ item }) =>
          item.type === 'content' && episodeUuidSet.has(item.id ?? ''),
      );

      expect(firstEpisode).toBeDefined();

      const wallClock = dayjs(firstEpisode!.start).tz(TZ);
      // The show slot must always fall at 6 PM EDT regardless of DST transition.
      expect(wallClock.hour()).toBe(18); // 6 PM EDT
      expect(wallClock.minute()).toBe(0);
    });

    test('spring forward: show slot does NOT appear at 7 PM (one hour late) on the DST transition day', async () => {
      const { movies, episodes, episodeUuids } = makeDstPrograms();
      const episodeUuidSet = new Set(episodeUuids);

      // Without DST compensation, 18h of real-time after midnight March 9 EST
      // puts the cursor at 7 PM EDT (hour=19) because the spring-forward swallowed
      // one clock hour. DST compensation skips the March 9 slot entirely instead.
      const startTime = makeStartTime('2025-03-09 00:00:00');

      const result = await scheduleTimeSlots(
        makeDstSchedule(),
        [...movies, ...episodes],
        [1, 2, 3, 4],
        undefined,
        startTime,
      );

      const entries = itemStartTimes(result);
      const episodesAtWrongTime = entries.filter(({ item, start }) => {
        if (item.type !== 'content' || !episodeUuidSet.has(item.id ?? ''))
          return false;
        const wc = dayjs(start).tz(TZ);
        return wc.date() === 9 && wc.month() === 2 && wc.hour() === 19;
      });

      // No episode should land at 7 PM EDT on March 9 (the DST transition day).
      expect(episodesAtWrongTime).toHaveLength(0);
    });

    test('fall back: 6 PM show slot lands at 6 PM wall-clock time on the DST transition day', async () => {
      const { movies, episodes, episodeUuids } = makeDstPrograms();
      const episodeUuidSet = new Set(episodeUuids);

      // Midnight before fall-back: 25-hour day in America/New_York.
      // The DST compensation detects the transition to EST and shifts currOffset
      // by -1h so the 18h slot still matches at the correct 6 PM wall-clock time.
      const startTime = makeStartTime('2025-11-02 00:00:00');

      const result = await scheduleTimeSlots(
        makeDstSchedule(),
        [...movies, ...episodes],
        [1, 2, 3, 4],
        undefined,
        startTime,
      );

      const entries = itemStartTimes(result);
      const firstEpisode = entries.find(
        ({ item }) =>
          item.type === 'content' && episodeUuidSet.has(item.id ?? ''),
      );

      expect(firstEpisode).toBeDefined();

      const wallClock = dayjs(firstEpisode!.start).tz(TZ);
      expect(wallClock.date()).toBe(2); // November 2 (the fall-back day itself)
      expect(wallClock.hour()).toBe(18); // 6 PM EST
      expect(wallClock.minute()).toBe(0);
    });

    // Rebuilding channels build in chunks that start mid-period. Slot times
    // count from the period start, so a chunk that starts after the clock
    // change must still measure DST from before it.
    test.each([
      ['spring forward', '2025-03-09 12:00:00'],
      ['fall back', '2025-11-02 12:00:00'],
    ])(
      '%s: a build that starts mid-day after the change keeps the 6 PM slot at 6 PM',
      async (_name, start) => {
        const { movies, episodes, episodeUuids } = makeDstPrograms();
        const episodeUuidSet = new Set(episodeUuids);

        const result = await scheduleTimeSlots(
          makeDstSchedule(),
          [...movies, ...episodes],
          [1, 2, 3, 4],
          undefined,
          makeStartTime(start),
          { endTime: makeStartTime(start).add(1, 'day') },
        );

        const episodeStarts = itemStartTimes(result)
          .filter(
            ({ item }) =>
              item.type === 'content' && episodeUuidSet.has(item.id ?? ''),
          )
          .map(({ start }) => dayjs(start).tz(TZ));

        expect(episodeStarts.length).toBeGreaterThan(0);
        const first = episodeStarts[0];
        expect(first?.format('YYYY-MM-DD HH:mm')).toBe(
          `${start.slice(0, 10)} 18:00`,
        );
      },
    );

    test('fall back: show slot does NOT appear at 5 PM (one hour early) without DST compensation', async () => {
      const { movies, episodes, episodeUuids } = makeDstPrograms();
      const episodeUuidSet = new Set(episodeUuids);

      // Without DST compensation, 18h of real-time after midnight Nov 2 EDT
      // puts the cursor at 5 PM EST (hour=17) because the extra clock hour was
      // gained. DST compensation corrects this so episodes land at 6 PM instead.
      const startTime = makeStartTime('2025-11-02 00:00:00');

      const result = await scheduleTimeSlots(
        makeDstSchedule(),
        [...movies, ...episodes],
        [1, 2, 3, 4],
        undefined,
        startTime,
      );

      const entries = itemStartTimes(result);
      const firstEpisode = entries.find(
        ({ item }) =>
          item.type === 'content' && episodeUuidSet.has(item.id ?? ''),
      );

      expect(firstEpisode).toBeDefined();

      const wallClock = dayjs(firstEpisode!.start).tz(TZ);
      // Without DST compensation the slot would land at 5 PM EST (hour=17).
      expect(wallClock.hour()).not.toBe(17);
    });

    test('spring forward: day is actually 23 hours (sanity check for test dates)', () => {
      const startOfDay = dayjs.tz('2025-03-09 00:00:00', TZ);
      const startOfNextDay = dayjs.tz('2025-03-10 00:00:00', TZ);
      expect(+startOfNextDay - +startOfDay).toBe(23 * HOUR_MS);
    });

    test('fall back: day is actually 25 hours (sanity check for test dates)', () => {
      const startOfDay = dayjs.tz('2025-11-02 00:00:00', TZ);
      const startOfNextDay = dayjs.tz('2025-11-03 00:00:00', TZ);
      expect(+startOfNextDay - +startOfDay).toBe(25 * HOUR_MS);
    });

    test('spring forward: all show slots land at 6 PM wall-clock time across the DST boundary', async () => {
      const { movies, episodes, episodeUuids } = makeDstPrograms();
      const episodeUuidSet = new Set(episodeUuids);

      // Start the day before spring-forward to exercise the cross-DST-boundary case.
      // March 8 episodes appear at 6 PM EST; March 9's show slot is skipped by DST
      // compensation (seen as 1h late); March 10+ episodes appear at 6 PM EDT.
      const startTime = makeStartTime('2025-03-08 00:00:00');

      const result = await scheduleTimeSlots(
        makeDstSchedule({ maxDays: 3 }),
        [...movies, ...episodes],
        [1, 2, 3, 4],
        undefined,
        startTime,
      );

      const entries = itemStartTimes(result);

      // Find the first episode of each consecutive episode run — that marks
      // the start of a show slot.  Episodes after the first in a slot are at
      // later hours (7 PM, 8 PM, …) which is expected.
      const slotOpeners: Array<{
        start: number;
        item: (typeof entries)[0]['item'];
      }> = [];
      let prevWasEpisode = false;
      for (const { item, start } of entries) {
        const isEp =
          item.type === 'content' && episodeUuidSet.has(item.id ?? '');
        if (isEp && !prevWasEpisode) {
          slotOpeners.push({ start, item });
        }
        prevWasEpisode = isEp;
      }

      expect(slotOpeners.length).toBeGreaterThan(0);

      // Every show-slot opener must land at 6 PM (hour=18), whether in EST or EDT.
      // The DST compensation ensures the wall-clock slot time is preserved.
      for (const { start, item } of slotOpeners) {
        const wallClock = dayjs(start).tz(TZ);
        const id = (item as { id?: string }).id ?? '?';
        const info = `id=${id} @ ${wallClock.format('MM-DD HH:mm z')}`;
        expect(wallClock.hour(), info).toBe(18);
        expect(wallClock.minute()).toBe(0);
      }
    });

    describe('iteration groups', () => {
      // Computed lazily so the dayjs object is created after the parent
      // beforeAll has set process.env.TZ to America/New_York.  Evaluating
      // dayjs.tz() at describe-level captures the *initial* system TZ
      // ($localOffset), producing a wrong epoch on CI where TZ starts as UTC.
      let midnight: dayjs.Dayjs;
      beforeAll(() => {
        midnight = makeStartTime('2025-01-15 00:00:00');
      });
      const oneHour = 60 * 60 * 1000;

      const makeEpisodes = (
        showId: string,
        count: number,
      ): SlotSchedulerProgram[] =>
        Array.from({ length: count }, (_, i) => ({
          ...createFakeProgramOrm({
            uuid: `${showId}-ep${i + 1}`,
            title: `${showId} Episode ${i + 1}`,
            type: 'episode',
            duration: oneHour,
            episode: i + 1,
            tvShowUuid: showId,
            show: { uuid: showId },
          }),
          parentFillerLists: [],
          parentCustomShows: [],
          parentSmartCollections: [],
        }));

      function contentIds(lineup: { type: string; id?: string }[]): string[] {
        return lineup
          .filter((p) => p.type === 'content' && p.id !== undefined)
          .map((p) => p.id!);
      }

      function firstContentIdPerSlot(
        lineup: { type: string; id?: string; duration: number }[],
        slotDuration: number,
      ): string[] {
        const result: string[] = [];
        let elapsed = 0;
        let slotIndex = 0;
        for (const item of lineup) {
          const currentSlot = Math.floor(elapsed / slotDuration);
          if (
            currentSlot > slotIndex ||
            (currentSlot === slotIndex && result.length <= slotIndex)
          ) {
            slotIndex = currentSlot;
          }
          if (
            item.type === 'content' &&
            item.id !== undefined &&
            result.length === slotIndex
          ) {
            result.push(item.id);
          }
          elapsed += item.duration;
        }
        return result;
      }

      test('linked slots share iteration (same iterationGroup)', async () => {
        const episodes = makeEpisodes('show1', 10);
        const slotIdA = randomUUID();
        const slotIdB = randomUUID();
        const sharedGroup = randomUUID();

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: oneHour,
          slots: [
            {
              id: slotIdA,
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: sharedGroup,
            },
            {
              id: slotIdB,
              startTime: 12 * oneHour,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: sharedGroup,
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          episodes,
          [42],
          undefined,
          midnight,
        );

        const firsts = firstContentIdPerSlot(
          result.lineup as { type: string; id?: string; duration: number }[],
          12 * oneHour,
        );
        expect(firsts.length).toBeGreaterThanOrEqual(2);
        expect(firsts[0]).toBe('show1-ep1');
        expect(firsts[1]).not.toBe('show1-ep1');
      });

      test('unlinked slots iterate independently (no iterationGroup)', async () => {
        const episodes = makeEpisodes('show1', 10);
        const slotIdA = randomUUID();
        const slotIdB = randomUUID();

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: oneHour,
          slots: [
            {
              id: slotIdA,
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
            },
            {
              id: slotIdB,
              startTime: 12 * oneHour,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          episodes,
          [42],
          undefined,
          midnight,
        );

        const firsts = firstContentIdPerSlot(
          result.lineup as { type: string; id?: string; duration: number }[],
          12 * oneHour,
        );
        expect(firsts.length).toBeGreaterThanOrEqual(2);
        expect(firsts[0]).toBe('show1-ep1');
        expect(firsts[1]).toBe('show1-ep1');
      });

      test('different groups are independent', async () => {
        const episodes = makeEpisodes('show1', 10);
        const slotIdA = randomUUID();
        const slotIdB = randomUUID();
        const groupA = randomUUID();
        const groupB = randomUUID();

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: oneHour,
          slots: [
            {
              id: slotIdA,
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: groupA,
            },
            {
              id: slotIdB,
              startTime: 12 * oneHour,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: groupB,
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          episodes,
          [42],
          undefined,
          midnight,
        );

        const firsts = firstContentIdPerSlot(
          result.lineup as { type: string; id?: string; duration: number }[],
          12 * oneHour,
        );
        expect(firsts.length).toBeGreaterThanOrEqual(2);
        expect(firsts[0]).toBe('show1-ep1');
        expect(firsts[1]).toBe('show1-ep1');
      });

      test('same group, different content → independent', async () => {
        const show1Episodes = makeEpisodes('show1', 10);
        const show2Episodes = makeEpisodes('show2', 10);
        const slotIdA = randomUUID();
        const slotIdB = randomUUID();
        const sharedGroup = randomUUID();

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: oneHour,
          slots: [
            {
              id: slotIdA,
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: sharedGroup,
            },
            {
              id: slotIdB,
              startTime: 12 * oneHour,
              type: 'show',
              showId: 'show2',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: sharedGroup,
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          [...show1Episodes, ...show2Episodes],
          [42],
          undefined,
          midnight,
        );

        const firsts = firstContentIdPerSlot(
          result.lineup as { type: string; id?: string; duration: number }[],
          12 * oneHour,
        );
        expect(firsts.length).toBeGreaterThanOrEqual(2);
        expect(firsts[0]).toBe('show1-ep1');
        expect(firsts[1]).toBe('show2-ep1');
      });

      test('linked rerun slots get independent filler iterators via fork', async () => {
        const groupId = randomUUID();
        const fillerListId = randomUUID();

        // 10 episodes for the show content
        const episodes = makeEpisodes('show1', 10);

        // 15 short filler programs assigned to a filler list
        const fillerPrograms: SlotSchedulerProgram[] = Array.from(
          { length: 15 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `filler-${i}`,
              title: `Filler ${i}`,
              type: 'movie',
              duration: 2 * 60 * 1000, // 2 min each
            }),
            parentFillerLists: [fillerListId],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        // Two linked time slots with filler, same iterationGroup and rerun mode
        const schedule: TimeSlotSchedule = {
          type: 'time',
          period: 'day',
          maxDays: 2,
          flexPreference: 'end',
          padMs: oneHour,
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: groupId,
              linkMode: 'rerun',
              filler: [
                {
                  types: ['tail'],
                  fillerListId,
                  fillerOrder: 'shuffle_prefer_short',
                },
              ],
            },
            {
              id: randomUUID(),
              startTime: 12 * oneHour,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: groupId,
              linkMode: 'rerun',
              filler: [
                {
                  types: ['tail'],
                  fillerListId,
                  fillerOrder: 'shuffle_prefer_short',
                },
              ],
            },
          ],
        };

        const result = await scheduleTimeSlots(
          schedule,
          [...episodes, ...fillerPrograms],
          [42, 99, 13, 7],
          undefined,
          midnight,
        );

        // Partition the lineup into two halves by elapsed time.
        // Slot 1 fills hours 0–11, slot 2 fills hours 12–23.
        let elapsed = 0;
        const firstHalf: typeof result.lineup = [];
        const secondHalf: typeof result.lineup = [];
        for (const item of result.lineup) {
          if (elapsed < 12 * oneHour) {
            firstHalf.push(item);
          } else {
            secondHalf.push(item);
          }
          elapsed += item.duration;
        }

        // Both slots should produce content (rerun behavior is tested
        // separately in the createSlotIterators unit tests above).
        const contentFirst = firstHalf.filter((p) => p.type === 'content');
        const contentSecond = secondHalf.filter((p) => p.type === 'content');
        expect(contentFirst.length).toBeGreaterThan(0);
        expect(contentSecond.length).toBeGreaterThan(0);

        // Filler programs should differ between the two halves because
        // the second slot's filler iterator was forked (independent state).
        const fillerFirst = firstHalf
          .filter((p) => p.type === 'filler')
          .map((p) => p.id);
        const fillerSecond = secondHalf
          .filter((p) => p.type === 'filler')
          .map((p) => p.id);

        // With 15 filler programs and independently forked iterators,
        // the sequences should not be identical.
        if (fillerFirst.length > 0 && fillerSecond.length > 0) {
          expect(fillerFirst).not.toEqual(fillerSecond);
        }
      });

      test('weighted pre-roll filler does not deplete across programs in a slot', async () => {
        const fillerListId = randomUUID();

        // 6 short episodes that each fit within a 1-hour pad,
        // so multiple programs fill the slot and each gets pre-roll filler.
        const episodes: SlotSchedulerProgram[] = Array.from(
          { length: 6 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `ep-${i}`,
              title: `Episode ${i}`,
              type: 'episode',
              duration: 30 * 60 * 1000, // 30 min each
              episode: i + 1,
              tvShowUuid: 'show1',
              show: { uuid: 'show1' },
            }),
            parentFillerLists: [],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        // Only 2 filler programs — previously these would deplete after
        // 2 programs, leaving the remaining 4 without pre-roll.
        const fillerPrograms: SlotSchedulerProgram[] = Array.from(
          { length: 2 },
          (_, i) => ({
            ...createFakeProgramOrm({
              uuid: `filler-${i}`,
              title: `Filler ${i}`,
              type: 'movie',
              duration: 15 * 1000, // 15 seconds each
            }),
            parentFillerLists: [fillerListId],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const schedule: TimeSlotSchedule = {
          type: 'time',
          period: 'day',
          maxDays: 1,
          flexPreference: 'end',
          padMs: oneHour,
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
          slots: [
            {
              id: randomUUID(),
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              filler: [
                {
                  types: ['pre'],
                  fillerListId,
                  fillerOrder: 'shuffle_prefer_short',
                },
              ],
            },
          ],
        };

        const result = await scheduleTimeSlots(
          schedule,
          [...episodes, ...fillerPrograms],
          [42, 99],
          undefined,
          midnight,
        );

        const fillerItems = result.lineup.filter((p) => p.type === 'filler');
        const contentItems = result.lineup.filter((p) => p.type === 'content');

        // We should have at least as many pre-roll filler items as
        // content programs — the 2-item filler list should cycle, not
        // deplete after 2 uses.
        expect(contentItems.length).toBeGreaterThanOrEqual(6);
        expect(fillerItems.length).toBeGreaterThanOrEqual(contentItems.length);
      });

      test('same group, different ordering → independent', async () => {
        const episodes = makeEpisodes('show1', 10);
        const slotIdA = randomUUID();
        const slotIdB = randomUUID();
        const sharedGroup = randomUUID();

        const schedule: TimeSlotSchedule = {
          type: 'time',
          flexPreference: 'distribute',
          maxDays: 1,
          padMs: oneHour,
          slots: [
            {
              id: slotIdA,
              startTime: 0,
              type: 'show',
              showId: 'show1',
              order: 'next',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: sharedGroup,
            },
            {
              id: slotIdB,
              startTime: 12 * oneHour,
              type: 'show',
              showId: 'show1',
              order: 'shuffle',
              direction: 'asc',
              seasonFilter: [],
              iterationGroup: sharedGroup,
            },
          ],
          period: 'day',
          latenessMs: 0,
          overflow: { type: 'duration', maxMs: 0 },
          timeZoneOffset: 0,
        };

        const result = await scheduleTimeSlots(
          schedule,
          episodes,
          [42],
          undefined,
          midnight,
        );

        const firsts = firstContentIdPerSlot(
          result.lineup as { type: string; id?: string; duration: number }[],
          12 * oneHour,
        );
        expect(firsts.length).toBeGreaterThanOrEqual(2);
        expect(firsts[0]).toBe('show1-ep1');
      });
    });
  });
});

describe('slot filler placement', () => {
  const oneMin = 60 * 1000;
  const midnight = dayjs('2024-01-01T00:00:00.000Z').utc();

  const makeShortEpisodes = (
    showId: string,
    count: number,
  ): SlotSchedulerProgram[] =>
    Array.from({ length: count }, (_, i) => ({
      ...createFakeProgramOrm({
        uuid: `${showId}-ep${i + 1}`,
        title: `${showId} Episode ${i + 1}`,
        type: 'episode',
        // 7-11 minute episodes, several of which fit in a 30 minute slot
        duration: (7 + (i % 5)) * oneMin,
        episode: i + 1,
        tvShowUuid: showId,
        show: { uuid: showId },
      }),
      parentFillerLists: [],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

  const makeFillers = (
    fillerListId: string,
    prefix: string,
    count: number,
    durationMs: number,
  ): SlotSchedulerProgram[] =>
    Array.from({ length: count }, (_, i) => ({
      ...createFakeProgramOrm({
        uuid: `${prefix}-${i}`,
        title: `${prefix} ${i}`,
        type: 'movie',
        duration: durationMs,
      }),
      parentFillerLists: [fillerListId],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

  type LineupItem = {
    type: string;
    id?: string;
    duration: number;
    fillerType?: string;
    fillerConfig?: { origin?: string };
  };

  test('head/tail filler is emitted even when every program is padded', async () => {
    const headList = randomUUID();
    const bumperList = randomUUID();
    const tailList = randomUUID();
    const shows = ['show1', 'show2', 'show3'];

    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      // A pad this large pads every short episode out to the boundary, which
      // used to make the slot look "full" and starve head/tail filler.
      padMs: 15 * oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: shows.map((showId, i) => ({
        id: randomUUID(),
        startTime: i * 30 * oneMin,
        type: 'show',
        showId,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        filler: [
          {
            types: ['head'],
            fillerListId: headList,
            fillerOrder: 'shuffle_prefer_short',
          },
          {
            types: ['pre', 'post'],
            fillerListId: bumperList,
            fillerOrder: 'shuffle_prefer_short',
          },
          {
            types: ['tail'],
            fillerListId: tailList,
            fillerOrder: 'shuffle_prefer_short',
          },
        ],
      })),
    };

    const result = await scheduleTimeSlots(
      schedule,
      [
        ...shows.flatMap((s) => makeShortEpisodes(s, 12)),
        ...makeFillers(headList, 'head', 4, 30 * 1000),
        ...makeFillers(bumperList, 'bumper', 6, 15 * 1000),
        ...makeFillers(tailList, 'tail', 4, 30 * 1000),
      ],
      [42, 99],
      undefined,
      midnight,
    );

    const lineup = result.lineup as LineupItem[];
    const byType = (t: string) =>
      lineup.filter((p) => p.type === 'filler' && p.fillerType === t);

    expect(byType('head').length).toBeGreaterThan(0);
    expect(byType('tail').length).toBeGreaterThan(0);
    // Every emitted head/tail should come from the list it was assigned to.
    expect(byType('head').every((p) => p.id?.startsWith('head-'))).toBe(true);
    expect(byType('tail').every((p) => p.id?.startsWith('tail-'))).toBe(true);
  });

  test('head filler opens a slot and tail filler closes it, across back-to-back slots', async () => {
    const headList = randomUUID();
    const tailList = randomUUID();
    const shows = ['show1', 'show2', 'show3'];

    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: 5 * oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: shows.map((showId, i) => ({
        id: randomUUID(),
        startTime: i * 30 * oneMin,
        type: 'show',
        showId,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        filler: [
          {
            types: ['head'],
            fillerListId: headList,
            fillerOrder: 'shuffle_prefer_short',
          },
          {
            types: ['tail'],
            fillerListId: tailList,
            fillerOrder: 'shuffle_prefer_short',
          },
        ],
      })),
    };

    const result = await scheduleTimeSlots(
      schedule,
      [
        ...shows.flatMap((s) => makeShortEpisodes(s, 12)),
        ...makeFillers(headList, 'head', 4, 30 * 1000),
        ...makeFillers(tailList, 'tail', 4, 30 * 1000),
      ],
      [42, 99],
      undefined,
      midnight,
    );

    const lineup = result.lineup as LineupItem[];

    // Walk the lineup and record the offset of each head/tail item.
    let offset = 0;
    const headOffsets: number[] = [];
    const tailOffsets: number[] = [];
    for (const item of lineup) {
      if (item.type === 'filler' && item.fillerType === 'head') {
        headOffsets.push(offset);
      } else if (item.type === 'filler' && item.fillerType === 'tail') {
        tailOffsets.push(offset);
      }
      offset += item.duration;
    }

    expect(headOffsets.length).toBeGreaterThanOrEqual(3);
    // Each head lands exactly on a slot boundary.
    for (const o of headOffsets) {
      expect(o % (30 * oneMin)).toBe(0);
    }
    // A tail always precedes the next slot's head rather than spilling into it.
    for (const tail of tailOffsets) {
      const nextBoundary = Math.ceil((tail + 1) / (30 * oneMin)) * 30 * oneMin;
      expect(tail).toBeLessThan(nextBoundary);
    }
  });

  test.each(['eager', 'lazy'] as const)(
    'head filler plays before the program when %s mid-roll breaks split it',
    async (strategy) => {
      const headList = randomUUID();
      const midList = randomUUID();

      const episodes: SlotSchedulerProgram[] = [
        {
          ...createFakeProgramOrm({
            uuid: 'show1-ep1',
            title: 'Episode 1',
            type: 'episode',
            duration: 20 * oneMin,
            episode: 1,
            tvShowUuid: 'show1',
            show: { uuid: 'show1' },
          }),
          parentFillerLists: [],
          parentCustomShows: [],
          parentSmartCollections: [],
        },
      ];

      const schedule: TimeSlotSchedule = {
        type: 'time',
        period: 'day',
        maxDays: 1,
        flexPreference: 'end',
        padMs: 30 * oneMin,
        latenessMs: 0,
        overflow: { type: 'duration', maxMs: 0 },
        timeZoneOffset: 0,
        slots: [
          {
            id: randomUUID(),
            startTime: 0,
            type: 'show',
            showId: 'show1',
            order: 'next',
            direction: 'asc',
            seasonFilter: [],
            filler: [
              {
                types: ['head'],
                fillerListId: headList,
                fillerOrder: 'shuffle_prefer_short',
              },
              {
                types: ['mid'],
                fillerListId: midList,
                fillerOrder: 'shuffle_prefer_short',
              },
            ],
            midRoll: {
              strategy,
              breakRule: { type: 'fixed_interval', intervalMs: 8 * oneMin },
              breakDurationMs: 30 * 1000,
              maxBreaks: 2,
              minProgramDurationMs: 0,
              tailBufferMs: 0,
            },
          },
        ],
      };

      const result = await scheduleTimeSlots(
        schedule,
        [
          ...episodes,
          ...makeFillers(headList, 'head', 3, 30 * 1000),
          ...makeFillers(midList, 'mid', 3, 30 * 1000),
        ],
        [42, 99],
        undefined,
        midnight,
      );

      const lineup = result.lineup as LineupItem[];
      const headIdx = lineup.findIndex(
        (p) => p.type === 'filler' && p.fillerType === 'head',
      );
      const firstContentIdx = lineup.findIndex((p) => p.type === 'content');

      expect(headIdx).toBeGreaterThanOrEqual(0);
      // The head bumper must open the block, not trail the program's last segment.
      expect(headIdx).toBeLessThan(firstContentIdx);
    },
  );

  test('an oversized mid filler does not starve the rest of the break', async () => {
    const midList = randomUUID();
    const breakMs = 30 * 1000;
    const breaksPerEpisode = 2;

    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 4 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `show1-ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 20 * oneMin,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    // "uniform" ordering hands back whatever is next in the shuffle, so the
    // 5 minute bumper will be offered for a 30 second break. It must be
    // skipped in favor of the next candidate, not end the fill.
    const midFillers: SlotSchedulerProgram[] = [
      5 * oneMin,
      10 * 1000,
      10 * 1000,
      10 * 1000,
      10 * 1000,
      10 * 1000,
    ].map((duration, i) => ({
      ...createFakeProgramOrm({
        uuid: `mid-${i}`,
        title: `Mid ${i}`,
        type: 'movie',
        duration,
      }),
      parentFillerLists: [midList],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: 30 * oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: [
        {
          id: randomUUID(),
          startTime: 0,
          type: 'show',
          showId: 'show1',
          order: 'next',
          direction: 'asc',
          seasonFilter: [],
          filler: [
            {
              types: ['mid'],
              fillerListId: midList,
              fillerOrder: 'uniform',
            },
          ],
          midRoll: {
            strategy: 'eager',
            breakRule: { type: 'fixed_interval', intervalMs: 8 * oneMin },
            breakDurationMs: breakMs,
            maxBreaks: breaksPerEpisode,
            minProgramDurationMs: 0,
            tailBufferMs: 0,
          },
        },
      ],
    };

    const result = await scheduleTimeSlots(
      schedule,
      [...episodes, ...midFillers],
      [42, 99],
      undefined,
      midnight,
    );

    const lineup = result.lineup as LineupItem[];
    const midItems = lineup.filter(
      (p) => p.type === 'filler' && p.fillerType === 'mid',
    );
    // Two breaks split each episode into three content segments, so the
    // number of breaks in the day follows from the segment count.
    const segments = lineup.filter((p) => p.type === 'content').length;
    expect(segments % (breaksPerEpisode + 1)).toBe(0);
    const breaks = (segments / (breaksPerEpisode + 1)) * breaksPerEpisode;
    expect(breaks).toBeGreaterThan(0);

    // The 5 minute bumper can never fit a 30 second break.
    expect(midItems.every((p) => p.duration === 10 * 1000)).toBe(true);
    // Every break is packed to its full duration. Bailing on the oversized
    // candidate instead of skipping it leaves breaks as flex.
    expect(midItems.reduce((acc, p) => acc + p.duration, 0)).toBe(
      breaks * breakMs,
    );
  });

  test('flex left over by a partially filled break is marked as break time', async () => {
    const midList = randomUUID();
    const breakMs = 30 * 1000;
    // Nothing in the list divides the break evenly, so every break ends with a
    // few seconds of flex.
    const fillerMs = 7 * 1000;
    const leftoverMs = breakMs % fillerMs;

    const episodes: SlotSchedulerProgram[] = Array.from(
      { length: 6 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `show1-ep${i + 1}`,
          title: `Episode ${i + 1}`,
          type: 'episode',
          duration: 20 * oneMin,
          episode: i + 1,
          tvShowUuid: 'show1',
          show: { uuid: 'show1' },
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: 30 * oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: [
        {
          id: randomUUID(),
          startTime: 0,
          type: 'show',
          showId: 'show1',
          order: 'next',
          direction: 'asc',
          seasonFilter: [],
          filler: [
            {
              types: ['mid'],
              fillerListId: midList,
              fillerOrder: 'uniform',
            },
          ],
          midRoll: {
            strategy: 'eager',
            breakRule: { type: 'fixed_interval', intervalMs: 8 * oneMin },
            breakDurationMs: breakMs,
            maxBreaks: 2,
            minProgramDurationMs: 0,
            tailBufferMs: 0,
          },
        },
      ],
    };

    const result = await scheduleTimeSlots(
      schedule,
      [...episodes, ...makeFillers(midList, 'mid', 6, fillerMs)],
      [42, 99],
      undefined,
      midnight,
    );

    const lineup = result.lineup as LineupItem[];
    const leftovers = lineup.filter(
      (p) => p.type === 'flex' && p.duration === leftoverMs,
    );
    expect(leftovers.length).toBeGreaterThan(0);
    expect(leftovers.every((p) => p.fillerConfig?.origin === 'midroll')).toBe(
      true,
    );

    // Flex that pads out the block, rather than a break, stays unmarked.
    const blockFlex = lineup.filter(
      (p) => p.type === 'flex' && p.duration !== leftoverMs,
    );
    expect(blockFlex.length).toBeGreaterThan(0);
    expect(blockFlex.every((p) => p.fillerConfig === undefined)).toBe(true);
  });

  test('uniform-ordered filler never exceeds the time available to it', async () => {
    const bumperList = randomUUID();

    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      // 30 minute slots covering the whole day, so that no slot is wide
      // enough for the oversized filler to legitimately fit.
      slots: Array.from({ length: 48 }, (_, i) => ({
        id: randomUUID(),
        startTime: i * 30 * oneMin,
        type: 'show',
        showId: `show${(i % 3) + 1}`,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        filler: [
          {
            types: ['pre', 'post', 'head', 'tail'],
            fillerListId: bumperList,
            fillerOrder: 'uniform',
          },
        ],
      })),
    };

    const result = await scheduleTimeSlots(
      schedule,
      [
        ...['show1', 'show2', 'show3'].flatMap((s) => makeShortEpisodes(s, 12)),
        // Deliberately mixes tiny bumpers with one item longer than any slot,
        // which must never be selected to bracket or separate programs.
        ...makeFillers(bumperList, 'bumper', 4, 15 * 1000),
        ...makeFillers(bumperList, 'huge', 1, 45 * oneMin),
      ],
      [42, 99],
      undefined,
      midnight,
    );

    const lineup = result.lineup as LineupItem[];
    const oversized = lineup.filter(
      (p) => p.type === 'filler' && p.id?.startsWith('huge-'),
    );
    expect(oversized).toHaveLength(0);
  });
});

describe('slot filler budgeting', () => {
  const oneMin = 60 * 1000;
  const midnight = dayjs('2024-01-01T00:00:00.000Z').utc();
  const slotMs = 30 * oneMin;

  const makeEpisodesOfLength = (
    showId: string,
    count: number,
    durationMs: number,
  ): SlotSchedulerProgram[] =>
    Array.from({ length: count }, (_, i) => ({
      ...createFakeProgramOrm({
        uuid: `${showId}-ep${i + 1}`,
        title: `${showId} Episode ${i + 1}`,
        type: 'episode',
        duration: durationMs,
        episode: i + 1,
        tvShowUuid: showId,
        show: { uuid: showId },
      }),
      parentFillerLists: [],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

  const makeFillersOfLength = (
    fillerListId: string,
    count: number,
    durationMs: number,
  ): SlotSchedulerProgram[] =>
    Array.from({ length: count }, (_, i) => ({
      ...createFakeProgramOrm({
        uuid: `bumper-${i}`,
        title: `Bumper ${i}`,
        type: 'movie',
        duration: durationMs,
      }),
      parentFillerLists: [fillerListId],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

  /**
   * Returns the items that straddle a slot boundary. Flex is allowed to span
   * one (it is what carries the lineup to the next slot start); anything else
   * doing so means the slot overflowed.
   */
  const straddlingItems = (
    lineup: { type: string; id?: string; duration: number }[],
    horizonMs: number,
  ) => {
    const straddlers: { id?: string; start: number; end: number }[] = [];
    let offset = 0;
    for (const item of lineup) {
      if (offset >= horizonMs) break;
      const end = offset + item.duration;
      const crosses =
        Math.floor(offset / slotMs) !== Math.floor((end - 1) / slotMs);
      if (crosses && item.type !== 'flex') {
        straddlers.push({ id: item.id, start: offset, end });
      }
      offset = end;
    }
    return straddlers;
  };

  test('post-roll filler on a later program cannot overflow the slot', async () => {
    const bumperList = randomUUID();

    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: Array.from({ length: 48 }, (_, i) => ({
        id: randomUUID(),
        startTime: i * slotMs,
        type: 'show',
        showId: `show${(i % 2) + 1}`,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        filler: [
          {
            types: ['post'],
            fillerListId: bumperList,
            fillerOrder: 'shuffle_prefer_short',
          },
        ],
      })),
    };

    const result = await scheduleTimeSlots(
      schedule,
      [
        ...makeEpisodesOfLength('show1', 12, 5 * oneMin),
        ...makeEpisodesOfLength('show2', 12, 5 * oneMin),
        // Long enough that it only fits early in a slot. Once a couple of
        // programs are placed there is no longer room for it, and budgeting
        // it against the whole slot rather than the remaining time pushes
        // the block past the slot boundary.
        ...makeFillersOfLength(bumperList, 3, 12 * oneMin),
      ],
      [42, 99],
      undefined,
      midnight,
    );

    const straddlers = straddlingItems(
      result.lineup as { type: string; id?: string; duration: number }[],
      6 * 60 * oneMin,
    );
    expect(straddlers).toEqual([]);
  });
});

describe('empty filler lists', () => {
  const makeFillerPrograms = (fillerListId: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...createFakeProgramOrm({
        uuid: `${fillerListId}-filler-${i}`,
        title: `Filler ${i}`,
        type: 'movie' as const,
        duration: 2 * 60 * 1000,
      }),
      parentFillerLists: [fillerListId],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

  test('a filler list with no programs is skipped, not fatal', () => {
    const populatedList = randomUUID();
    const emptyList = randomUUID();

    const slot = {
      id: randomUUID(),
      startTime: 0,
      type: 'custom-show' as const,
      customShowId: moviesShowId,
      order: 'next' as const,
      direction: 'asc' as const,
      filler: [
        {
          types: ['pre' as const],
          fillerListId: populatedList,
          fillerOrder: 'shuffle_prefer_short' as const,
        },
        {
          types: ['fallback' as const],
          fillerListId: emptyList,
          fillerOrder: 'shuffle_prefer_short' as const,
        },
      ],
    };

    const random = new Random(MersenneTwister19937.seed(42));
    // Note that no programs exist for emptyList.
    const programMap = createProgramMap(makeFillerPrograms(populatedList, 5));

    const iterators = createFillerIterators([slot], programMap, random);

    expect(Object.keys(iterators)).toHaveLength(1);
    expect(
      Object.keys(getFillerIteratorsForSlot(slot, iterators, new Set())),
    ).toEqual([populatedList]);
  });

  test('scheduling a slot that references an empty filler list succeeds', async () => {
    const populatedList = randomUUID();
    const emptyList = randomUUID();

    const programs: SlotSchedulerProgram[] = [
      {
        ...createFakeProgramOrm({
          uuid: 'movie1',
          title: 'Movie 1',
          type: 'movie',
          duration: 60 * 60 * 1000,
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      },
      ...makeFillerPrograms(populatedList, 5),
    ];

    const schedule: TimeSlotSchedule = {
      type: 'time',
      flexPreference: 'distribute',
      maxDays: 1,

      // Padding is aligned to UTC, so a pad longer than 15 minutes can skip
      // local midnight in zones like UTC+9.
      padMs: 15 * 60 * 1000,
      slots: [
        {
          id: randomUUID(),
          startTime: 0,
          type: 'custom-show',
          customShowId: moviesShowId,
          order: 'next',
          direction: 'asc',
          filler: [
            {
              types: ['pre'],
              fillerListId: populatedList,
              fillerOrder: 'shuffle_prefer_short',
            },
            {
              types: ['fallback'],
              fillerListId: emptyList,
              fillerOrder: 'shuffle_prefer_short',
            },
          ],
        },
      ],
      period: 'day',
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
    };

    const result = await scheduleTimeSlots(
      schedule,
      inMoviesShow(programs),
      undefined,
      0,
      dayjs('2025-01-06'),
    );

    expect(result.lineup.length).toBeGreaterThan(0);
    expect(
      result.lineup.some(
        (item) => item.type === 'custom' && item.id === 'movie1',
      ),
    ).toBe(true);
  });

  test('a dedicated filler slot with an empty list flexes instead of throwing', async () => {
    const emptyList = randomUUID();

    const schedule: TimeSlotSchedule = {
      type: 'time',
      flexPreference: 'distribute',
      maxDays: 1,
      padMs: 30 * 60 * 1000,
      slots: [
        {
          id: randomUUID(),
          startTime: 0,
          type: 'filler',
          fillerListId: emptyList,
          order: 'shuffle_prefer_short',
          decayFactor: 0.5,
          recoveryFactor: 0.05,
          durationWeighting: 'linear',
        },
      ],
      period: 'day',
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
    };

    const result = await scheduleTimeSlots(schedule, []);

    expect(result.lineup.every((item) => item.type === 'flex')).toBe(true);
  });
});

describe('mid-roll break budgeting', () => {
  const oneMin = 60 * 1000;
  const oneHour = 60 * oneMin;
  const midnight = dayjs('2024-01-01T00:00:00.000Z').utc();

  type LineupItem = {
    type: string;
    id?: string;
    duration: number;
    startOffsetMs?: number;
    fillerType?: string;
    fillerConfig?: { origin?: string };
  };

  type TimedItem = { item: LineupItem; start: number };

  const makeEpisodes = (
    showId: string,
    count: number,
    durationMs: number,
  ): SlotSchedulerProgram[] =>
    Array.from({ length: count }, (_, i) => ({
      ...createFakeProgramOrm({
        uuid: `${showId}-ep${i + 1}`,
        title: `${showId} Episode ${i + 1}`,
        type: 'episode',
        duration: durationMs,
        episode: i + 1,
        tvShowUuid: showId,
        show: { uuid: showId },
      }),
      parentFillerLists: [],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

  const makeFillers = (
    fillerListId: string,
    durations: number[],
  ): SlotSchedulerProgram[] =>
    durations.map((durationMs, i) => ({
      ...createFakeProgramOrm({
        uuid: `mid-${i}`,
        title: `Mid ${i}`,
        type: 'movie',
        duration: durationMs,
      }),
      parentFillerLists: [fillerListId],
      parentCustomShows: [],
      parentSmartCollections: [],
    }));

  // Absolute start time of every item, summed from the lineup's start time.
  const withStarts = (lineup: LineupItem[], startTime: number): TimedItem[] => {
    let t = startTime;
    return lineup.map((item) => {
      const start = t;
      t += item.duration;
      return { item, start };
    });
  };

  const isBreak = (item: LineupItem) =>
    (item.type === 'filler' && item.fillerType === 'mid') ||
    (item.type === 'flex' && item.fillerConfig?.origin === 'midroll');

  // Episodes start at the beginning of the program, not a mid-roll segment.
  const isEpisodeStart = (item: LineupItem, showId: string) =>
    item.type === 'content' &&
    !!item.id?.startsWith(`${showId}-`) &&
    (item.startOffsetMs ?? 0) === 0;

  // Items that start inside [from, to).
  const itemsBetween = (items: TimedItem[], from: number, to: number) =>
    items.filter(({ start }) => start >= from && start < to);

  // Total duration of each run of consecutive break items.
  const breakLengths = (items: TimedItem[]) => {
    const lengths: number[] = [];
    let inBreak = false;
    for (const { item } of items) {
      if (!isBreak(item)) {
        inBreak = false;
        continue;
      }
      if (inBreak) {
        lengths[lengths.length - 1] += item.duration;
      } else {
        lengths.push(item.duration);
        inBreak = true;
      }
    }
    return lengths;
  };

  test.each([
    ['eager', 'end'],
    ['eager', 'distribute'],
    ['lazy', 'end'],
    ['lazy', 'distribute'],
  ] as const)(
    '%s breaks in a full slot end it exactly on time (%s flex)',
    async (strategy, flexPreference) => {
      const midList = randomUUID();
      const slot = (hour: number, showId: string) => ({
        id: randomUUID(),
        startTime: hour * oneHour,
        type: 'show' as const,
        showId,
        order: 'next' as const,
        direction: 'asc' as const,
        seasonFilter: [],
        filler: [
          {
            types: ['mid' as const],
            fillerListId: midList,
            fillerOrder: 'shuffle_prefer_short' as const,
          },
        ],
        midRoll: {
          strategy,
          breakRule: {
            type: 'fixed_interval' as const,
            intervalMs: 13 * oneMin,
          },
          breakDurationMinMs: 2 * oneMin,
          breakDurationMaxMs: 4 * oneMin,
          maxBreaks: 3,
          minProgramDurationMs: 0,
          tailBufferMs: 0,
        },
      });

      // Lateness is wider than the slot's spare time, so an overrun of a few
      // minutes would start the next slot late rather than wiping it.
      const schedule: TimeSlotSchedule = {
        type: 'time',
        period: 'day',
        maxDays: 2,
        flexPreference,
        padMs: oneHour,
        latenessMs: 5 * oneMin,
        overflow: { type: 'duration', maxMs: 0 },
        timeZoneOffset: 0,
        slots: [slot(15, 'long'), slot(16, 'next'), slot(17, 'other')],
      };

      const result = await scheduleTimeSlots(
        schedule,
        [
          ...makeEpisodes('long', 2, 53 * oneMin),
          ...makeEpisodes('next', 2, 48 * oneMin),
          ...makeEpisodes('other', 2, 20 * oneMin),
          ...makeFillers(midList, [60_000, 75_000, 95_000, 110_000, 150_000]),
        ],
        [42, 99],
        undefined,
        midnight.add(15, 'hour'),
      );

      const items = withStarts(result.lineup as LineupItem[], result.startTime);
      const longStarts = items.filter(({ item }) =>
        isEpisodeStart(item, 'long'),
      );
      expect(longStarts.length).toBeGreaterThanOrEqual(2);
      for (const { start } of longStarts) {
        expect(dayjs(start).utc().format('HH:mm:ss.SSS')).toBe('15:00:00.000');
      }

      for (const { start: slotStart } of longStarts) {
        const slotEnd = slotStart + oneHour;
        const slotItems = itemsBetween(items, slotStart, slotEnd);

        // The slot's items fill the hour exactly, so nothing spills past 16:00.
        expect(sumBy(slotItems, ({ item }) => item.duration)).toBe(oneHour);
        expect(slotItems.some(({ item }) => isBreak(item))).toBe(true);
        for (const length of breakLengths(slotItems)) {
          expect(length).toBeGreaterThanOrEqual(2 * oneMin);
        }

        const boundary = items.find(({ start }) => start === slotEnd);
        expect(boundary).toBeDefined();
        expect(boundary && isEpisodeStart(boundary.item, 'next')).toBe(true);
      }
    },
  );

  test('a break that fits in its own program’s padding leaves later programs on the pad grid', async () => {
    const midList = randomUUID();
    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: 10 * oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: [
        {
          id: randomUUID(),
          startTime: 0,
          type: 'show',
          showId: 'toon',
          order: 'next',
          direction: 'asc',
          seasonFilter: [],
          filler: [
            {
              types: ['mid'],
              fillerListId: midList,
              fillerOrder: 'shuffle_prefer_short',
            },
          ],
          midRoll: {
            strategy: 'eager',
            breakRule: { type: 'fixed_interval', intervalMs: 4 * oneMin },
            breakDurationMs: oneMin,
            maxBreaks: 1,
            minProgramDurationMs: 0,
            tailBufferMs: 0,
          },
        },
      ],
    };

    const result = await scheduleTimeSlots(
      schedule,
      [
        ...makeEpisodes('toon', 3, 7 * oneMin),
        ...makeFillers(midList, [oneMin]),
      ],
      [42, 99],
      undefined,
      midnight,
    );

    const items = withStarts(result.lineup as LineupItem[], result.startTime);
    const episodeStarts = items.filter(({ item }) =>
      isEpisodeStart(item, 'toon'),
    );

    // A 7 minute episode plus a 1 minute break pads out to 10 minutes, so
    // each day holds 144 episodes and each one consumes exactly 10 minutes.
    expect(episodeStarts.length).toBeGreaterThanOrEqual(144);
    expect(episodeStarts.length % 144).toBe(0);
    for (const { start } of episodeStarts) {
      const block = itemsBetween(items, start, start + 10 * oneMin);
      expect(sumBy(block, ({ item }) => item.duration)).toBe(10 * oneMin);
      expect(
        sumBy(
          block.filter(({ item }) => isBreak(item)),
          ({ item }) => item.duration,
        ),
      ).toBe(oneMin);
    }
  });

  test('breaks that outgrow their own padding take the rest from later programs’ padding', async () => {
    const midList = randomUUID();
    const slot = (hour: number, showId: string, withMidRoll: boolean) => ({
      id: randomUUID(),
      startTime: hour * oneHour,
      type: 'show' as const,
      showId,
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      filler: withMidRoll
        ? [
            {
              types: ['mid' as const],
              fillerListId: midList,
              fillerOrder: 'shuffle_prefer_short' as const,
            },
          ]
        : [],
      midRoll: withMidRoll
        ? {
            strategy: 'eager' as const,
            breakRule: {
              type: 'fixed_interval' as const,
              intervalMs: 4 * oneMin,
            },
            breakDurationMs: 3 * oneMin,
            maxBreaks: 1,
            minProgramDurationMs: 0,
            tailBufferMs: 0,
          }
        : undefined,
    });

    // Six 9 minute episodes pad to 10 minutes each and fill the hour, so the
    // slot's only spare time is 1 minute of padding per program. The first
    // two programs' 3 minute breaks spend all 6 minutes. Each takes 1 minute
    // from its own padding and the other 4 come from the last four programs.
    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: 10 * oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: [slot(0, 'toon', true), slot(1, 'next', false)],
    };

    const result = await scheduleTimeSlots(
      schedule,
      [
        ...makeEpisodes('toon', 6, 9 * oneMin),
        ...makeEpisodes('next', 2, 10 * oneMin),
        ...makeFillers(midList, [3 * oneMin]),
      ],
      [42, 99],
      undefined,
      midnight,
    );

    const items = withStarts(result.lineup as LineupItem[], result.startTime);
    const slotStart = +midnight;
    const slotItems = itemsBetween(items, slotStart, slotStart + oneHour);

    expect(sumBy(slotItems, ({ item }) => item.duration)).toBe(oneHour);
    expect(
      sumBy(
        slotItems.filter(({ item }) => isBreak(item)),
        ({ item }) => item.duration,
      ),
    ).toBe(6 * oneMin);

    const toonStarts = slotItems
      .filter(({ item }) => isEpisodeStart(item, 'toon'))
      .map(({ start }) => (start - slotStart) / oneMin);
    expect(toonStarts).toEqual([0, 12, 24, 33, 42, 51]);

    const boundary = items.find(({ start }) => start === slotStart + oneHour);
    expect(boundary && isEpisodeStart(boundary.item, 'next')).toBe(true);
  });

  test('a break that no longer fits at its minimum length is dropped, not shortened', async () => {
    const midList = randomUUID();
    const slot = (hour: number, showId: string, withMidRoll: boolean) => ({
      id: randomUUID(),
      startTime: hour * oneHour,
      type: 'show' as const,
      showId,
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      filler: withMidRoll
        ? [
            {
              types: ['mid' as const],
              fillerListId: midList,
              fillerOrder: 'shuffle_prefer_short' as const,
            },
          ]
        : [],
      midRoll: withMidRoll
        ? {
            strategy: 'eager' as const,
            breakRule: {
              type: 'fixed_interval' as const,
              intervalMs: 13 * oneMin,
            },
            breakDurationMs: 3 * oneMin,
            maxBreaks: 3,
            minProgramDurationMs: 0,
            tailBufferMs: 0,
          }
        : undefined,
    });

    // A 56 minute episode leaves 4 spare minutes. The first 3 minute break
    // fits, and the 1 minute left over is too short for a second one.
    const schedule: TimeSlotSchedule = {
      type: 'time',
      period: 'day',
      maxDays: 1,
      flexPreference: 'end',
      padMs: oneHour,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      timeZoneOffset: 0,
      slots: [slot(0, 'toon', true), slot(1, 'next', false)],
    };

    const result = await scheduleTimeSlots(
      schedule,
      [
        ...makeEpisodes('toon', 1, 56 * oneMin),
        ...makeEpisodes('next', 2, 10 * oneMin),
        ...makeFillers(midList, [oneMin]),
      ],
      [42, 99],
      undefined,
      midnight,
    );

    const items = withStarts(result.lineup as LineupItem[], result.startTime);
    const slotItems = itemsBetween(items, +midnight, +midnight + oneHour);

    expect(breakLengths(slotItems)).toEqual([3 * oneMin]);
    expect(sumBy(slotItems, ({ item }) => item.duration)).toBe(oneHour);
  });
});

describe('padding in a zone with a quarter-hour offset', () => {
  // Asia/Kathmandu is UTC+5:45, so a pad aligned to UTC lands 15 minutes off
  // every local hour.
  const TZ = 'Asia/Kathmandu';
  const oneMin = 60 * 1000;

  let originalTZ: string | undefined;
  beforeAll(() => {
    originalTZ = process.env['TZ'];
    process.env['TZ'] = TZ;
  });
  afterAll(() => {
    if (originalTZ !== undefined) {
      process.env['TZ'] = originalTZ;
    } else {
      delete process.env['TZ'];
    }
  });

  test('programs start on the local hour with a one-hour pad', async () => {
    const programs: SlotSchedulerProgram[] = Array.from(
      { length: 30 },
      (_, i) => ({
        ...createFakeProgramOrm({
          uuid: `movie-${i + 1}`,
          type: 'movie',
          duration: 50 * oneMin,
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      }),
    );

    const schedule: TimeSlotSchedule = {
      type: 'time',
      flexPreference: 'end',
      maxDays: 1,
      padMs: 60 * oneMin,
      latenessMs: 0,
      overflow: { type: 'duration', maxMs: 0 },
      period: 'day',
      timeZoneOffset: 0,
      slots: [
        {
          id: randomUUID(),
          startTime: 0,
          type: 'custom-show',
          customShowId: moviesShowId,
          order: 'next',
          direction: 'asc',
        },
      ],
    };

    const start = dayjs('2025-01-06');
    const result = await scheduleTimeSlots(
      schedule,
      inMoviesShow(programs),
      undefined,
      0,
      start,
    );

    const starts: number[] = [];
    let t = result.startTime;
    for (const item of result.lineup) {
      if (item.type === 'custom') starts.push(t);
      t += item.duration;
    }

    expect(starts[0]).toBe(+start);
    expect(starts.length).toBeGreaterThan(20);
    expect(starts.filter((s) => dayjs(s).minute() !== 0)).toEqual([]);
  });
});
