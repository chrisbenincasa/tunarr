import dayjs from '@/util/dayjs.js';
import type {
  RandomSlotSchedule,
  TimeSlot,
  TimeSlotSchedule,
} from '@tunarr/types/api';
import { MersenneTwister19937, Random } from 'random-js';
import { describe, expect, test } from 'vitest';
import {
  fixtureCustomShowPrograms,
  fixtureEpisodes,
  fixtureSlotId,
  fixtureSmartCollectionPrograms,
} from '../../testing/fakes/slotScheduleFixtures.ts';
import {
  WorkerRequest,
  WorkerSuccessReply,
} from '../../types/worker_schemas.ts';
import {
  ContentProgramChunkedShuffle,
  CustomProgramChunkedShuffle,
} from './ProgramChunkedShuffle.ts';
import { getProgramOrderer } from './ProgramIterator.ts';
import {
  ContentProgramOrderedIterator,
  CustomProgramOrderedIterator,
} from './ProgramOrdereredIterator.ts';
import { RandomSlotScheduler } from './RandomSlotsService.ts';
import {
  ContentProgramShuffleIterator,
  CustomProgramShuffleIterator,
} from './ShuffleProgramIterator.ts';
import type { SlotIteratorState } from './slotIteratorState.ts';
import type { SlotSchedulerProgram } from './slotSchedulerUtil.ts';
import { scheduleTimeSlots } from './TimeSlotService.ts';

const oneHour = 60 * 60 * 1000;
const oneDay = 24 * oneHour;
const day1 = dayjs.utc('2024-03-04T00:00:00.000Z');
const state = { slotDuration: oneHour, timeCursor: 0 };
const customShowId = '00000000-0000-4000-8000-0000000000c5';

function ids(programs: SlotSchedulerProgram[]) {
  return programs.map((program) => program.uuid);
}

function contentIds(lineup: { type: string; id?: string }[]) {
  return lineup.flatMap((item) =>
    item.type === 'content' && item.id ? [item.id] : [],
  );
}

function take(
  iterator: { current: (s: typeof state) => { id?: string } | null } & {
    next: () => void;
  },
  count: number,
) {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const curr = iterator.current(state);
    if (curr?.id) {
      out.push(curr.id);
    }
    iterator.next();
  }
  return out;
}

function random(seed = 7) {
  return new Random(MersenneTwister19937.seed(seed));
}

describe('ordered iterator resume', () => {
  test('continues after the last played program', () => {
    const episodes = fixtureEpisodes('show', 5, oneHour);
    const first = new ContentProgramOrderedIterator(
      episodes,
      getProgramOrderer('next'),
    );
    expect(take(first, 2)).toEqual(['show-ep1', 'show-ep2']);

    const resumed = new ContentProgramOrderedIterator(
      episodes,
      getProgramOrderer('next'),
      true,
      first.snapshot(),
    );
    expect(take(resumed, 4)).toEqual([
      'show-ep3',
      'show-ep4',
      'show-ep5',
      'show-ep1',
    ]);
  });

  test('starts over when the last played program is gone', () => {
    const resumed = new ContentProgramOrderedIterator(
      fixtureEpisodes('show', 5, oneHour),
      getProgramOrderer('next'),
      true,
      { type: 'ordered', lastProgramId: 'deleted' },
    );
    expect(take(resumed, 1)).toEqual(['show-ep1']);
  });

  test('keeps the incoming state when nothing plays', () => {
    const snapshot = { type: 'ordered', lastProgramId: 'show-ep2' } as const;
    const resumed = new ContentProgramOrderedIterator(
      fixtureEpisodes('show', 5, oneHour),
      getProgramOrderer('next'),
      true,
      snapshot,
    );
    expect(resumed.snapshot()).toEqual(snapshot);
  });

  test('descending order continues toward the first episode', () => {
    const resumed = new ContentProgramOrderedIterator(
      fixtureEpisodes('show', 5, oneHour),
      getProgramOrderer('next'),
      false,
      { type: 'ordered', lastProgramId: 'show-ep3' },
    );
    expect(take(resumed, 3)).toEqual(['show-ep2', 'show-ep1', 'show-ep5']);
  });

  test('a custom show continues in its listed order', () => {
    const resumed = new CustomProgramOrderedIterator(
      customShowId,
      fixtureCustomShowPrograms(customShowId, 5, oneHour),
      true,
      { type: 'ordered', lastProgramId: 'custom-4' },
    );
    expect(take(resumed, 2)).toEqual(['custom-5', 'custom-1']);
  });
});

describe('ordered_shuffle resume', () => {
  test('continues in sorted order after the last played program', () => {
    const episodes = fixtureEpisodes('show', 8, oneHour);
    const first = new ContentProgramChunkedShuffle(
      episodes,
      getProgramOrderer('next'),
      random(),
    );
    const played = take(first, 3);
    const lastIndex = ids(episodes).indexOf(played[2] ?? '');

    const resumed = new ContentProgramChunkedShuffle(
      episodes,
      getProgramOrderer('next'),
      random(99),
      true,
      first.snapshot(),
    );
    const expected = [1, 2, 3].map(
      (offset) => episodes[(lastIndex + offset) % episodes.length]?.uuid,
    );
    expect(take(resumed, 3)).toEqual(expected);
  });

  test('a custom show continues in its listed order', () => {
    const resumed = new CustomProgramChunkedShuffle(
      customShowId,
      fixtureCustomShowPrograms(customShowId, 6, oneHour),
      random(),
      true,
      { type: 'ordered', lastProgramId: 'custom-5' },
    );
    expect(take(resumed, 3)).toEqual(['custom-6', 'custom-1', 'custom-2']);
  });

  test('snapshots the starting position before any program has played', () => {
    const episodes = fixtureEpisodes('show', 8, oneHour);
    const first = new ContentProgramChunkedShuffle(
      episodes,
      getProgramOrderer('next'),
      random(7),
    );
    const beforePlay = first.snapshot();
    expect(beforePlay).toBeDefined();

    const resumed = new ContentProgramChunkedShuffle(
      episodes,
      getProgramOrderer('next'),
      random(99),
      true,
      beforePlay,
    );
    expect(take(resumed, 4)).toEqual(take(first, 4));

    const customPrograms = fixtureCustomShowPrograms(customShowId, 6, oneHour);
    const firstCustom = new CustomProgramChunkedShuffle(
      customShowId,
      customPrograms,
      random(7),
    );
    const resumedCustom = new CustomProgramChunkedShuffle(
      customShowId,
      customPrograms,
      random(99),
      true,
      firstCustom.snapshot(),
    );
    expect(take(resumedCustom, 4)).toEqual(take(firstCustom, 4));
  });

  test('handles empty and single-program lists before playing', () => {
    const empty = new ContentProgramChunkedShuffle(
      [],
      getProgramOrderer('next'),
      random(7),
    );
    expect(empty.snapshot()).toBeUndefined();

    const single = fixtureEpisodes('show', 1, oneHour);
    const first = new ContentProgramChunkedShuffle(
      single,
      getProgramOrderer('next'),
      random(7),
    );
    const resumed = new ContentProgramChunkedShuffle(
      single,
      getProgramOrderer('next'),
      random(99),
      true,
      first.snapshot(),
    );
    expect(take(resumed, 2)).toEqual(['show-ep1', 'show-ep1']);
  });
});

describe('shuffle resume', () => {
  test('plays the unplayed programs before any repeat', () => {
    const episodes = fixtureEpisodes('show', 10, oneHour);
    const first = new ContentProgramShuffleIterator([...episodes], random());
    const played = take(first, 4);

    const resumed = new ContentProgramShuffleIterator(
      [...episodes],
      random(99),
      first.snapshot(),
    );
    const rest = take(resumed, 6);
    expect(new Set([...played, ...rest])).toEqual(new Set(ids(episodes)));

    // The next pass covers the whole show again.
    expect(new Set(take(resumed, 10))).toEqual(new Set(ids(episodes)));
  });

  test('new programs join the pass and deleted ones drop out', () => {
    const episodes = fixtureEpisodes('show', 6, oneHour);
    const resumed = new ContentProgramShuffleIterator(
      [...episodes.slice(1), ...fixtureEpisodes('new', 1, oneHour)],
      random(),
      { type: 'shuffle', playedIds: ['show-ep1', 'show-ep2', 'show-ep3'] },
    );
    expect(new Set(take(resumed, 4))).toEqual(
      new Set(['show-ep4', 'show-ep5', 'show-ep6', 'new-ep1']),
    );
  });

  test('a custom show plays its unplayed programs first', () => {
    const resumed = new CustomProgramShuffleIterator(
      customShowId,
      fixtureCustomShowPrograms(customShowId, 5, oneHour),
      random(),
      { type: 'shuffle', playedIds: ['custom-1', 'custom-2'] },
    );
    expect(new Set(take(resumed, 3))).toEqual(
      new Set(['custom-3', 'custom-4', 'custom-5']),
    );
  });

  test('a finished pass leaves no state', () => {
    const iterator = new ContentProgramShuffleIterator(
      fixtureEpisodes('show', 3, oneHour),
      random(),
    );
    take(iterator, 3);
    expect(iterator.snapshot()).toBeUndefined();
  });
});

function showSlot(
  n: number,
  order: 'next' | 'shuffle' | 'ordered_shuffle',
  extra: Partial<TimeSlot> = {},
): TimeSlot {
  return {
    id: fixtureSlotId(n),
    startTime: 0,
    type: 'show',
    showId: 'show',
    order,
    direction: 'asc',
    seasonFilter: [],
    seasonExcludeFilter: [],
    ...extra,
  } as TimeSlot;
}

function daySchedule(slots: TimeSlot[]): TimeSlotSchedule {
  return {
    type: 'time',
    flexPreference: 'end',
    maxDays: 365,
    padMs: 1,
    period: 'day',
    latenessMs: 0,
    overflow: { type: 'duration', maxMs: 0 },
    timeZoneOffset: 0,
    slots,
  };
}

// Builds two consecutive day cycles. 24 hour-long episodes air per day.
async function twoTimeSlotCycles(
  slots: TimeSlot[],
  episodeCount: number,
  seed = [42],
) {
  const cycle1 = await scheduleTimeSlots(
    daySchedule(slots),
    fixtureEpisodes('show', episodeCount, oneHour),
    seed,
    0,
    day1,
    { endTime: day1.add(1, 'day') },
  );
  const cycle2 = await scheduleTimeSlots(
    daySchedule(slots),
    fixtureEpisodes('show', episodeCount, oneHour),
    seed,
    cycle1.discardCount,
    day1.add(1, 'day'),
    { endTime: day1.add(2, 'day'), iteratorState: cycle1.iteratorState },
  );
  return { cycle1, cycle2 };
}

describe('time slot cycles', () => {
  test('a cycle ends at its end time, not at maxDays', async () => {
    const { cycle1 } = await twoTimeSlotCycles([showSlot(1, 'next')], 30);
    const total = cycle1.lineup.reduce((sum, p) => sum + p.duration, 0);
    expect(total).toBe(oneDay);
  });

  test('an ordered show continues across cycles', async () => {
    const { cycle1, cycle2 } = await twoTimeSlotCycles(
      [showSlot(1, 'next')],
      30,
    );
    const all = ids(fixtureEpisodes('show', 30, oneHour));
    expect(contentIds(cycle1.lineup)).toEqual(all.slice(0, 24));
    expect(contentIds(cycle2.lineup).slice(0, 8)).toEqual([
      ...all.slice(24),
      ...all.slice(0, 2),
    ]);
  });

  test('a shuffled show finishes its pass before repeating', async () => {
    const { cycle1, cycle2 } = await twoTimeSlotCycles(
      [showSlot(1, 'shuffle')],
      30,
    );
    const all = ids(fixtureEpisodes('show', 30, oneHour));
    const firstPass = [
      ...contentIds(cycle1.lineup),
      ...contentIds(cycle2.lineup).slice(0, 6),
    ];
    expect(new Set(firstPass)).toEqual(new Set(all));
  });

  test('ordered_shuffle keeps its place across cycles', async () => {
    const { cycle1, cycle2 } = await twoTimeSlotCycles(
      [showSlot(1, 'ordered_shuffle')],
      30,
    );
    const all = ids(fixtureEpisodes('show', 30, oneHour));
    const last = contentIds(cycle1.lineup).at(-1) ?? '';
    const next = all[(all.indexOf(last) + 1) % all.length];
    expect(contentIds(cycle2.lineup)[0]).toBe(next);
  });

  test('a linked group continues across cycles', async () => {
    const group = '00000000-0000-4000-8000-0000000000a2';
    const slots = [
      showSlot(1, 'next', { iterationGroup: group, linkMode: 'continue' }),
      showSlot(2, 'next', {
        startTime: 12 * oneHour,
        iterationGroup: group,
        linkMode: 'continue',
      }),
    ];
    const { cycle1, cycle2 } = await twoTimeSlotCycles(slots, 30);
    const all = ids(fixtureEpisodes('show', 30, oneHour));
    expect(contentIds(cycle1.lineup)).toEqual(all.slice(0, 24));
    expect(contentIds(cycle2.lineup)[0]).toBe(all[24]);
  });

  test('a cycle runs to the end of the slot its end time falls in', async () => {
    const group = '00000000-0000-4000-8000-0000000000a2';
    const slots = [
      showSlot(1, 'next', { iterationGroup: group, linkMode: 'continue' }),
      showSlot(2, 'next', {
        startTime: 12 * oneHour,
        iterationGroup: group,
        linkMode: 'continue',
      }),
    ];
    const cycle1 = await scheduleTimeSlots(
      daySchedule(slots),
      fixtureEpisodes('show', 30, oneHour),
      [42],
      0,
      day1,
      { endTime: day1.add(2, 'hour') },
    );
    const total = cycle1.lineup.reduce((sum, p) => sum + p.duration, 0);
    expect(total).toBe(12 * oneHour);

    const cycle2 = await scheduleTimeSlots(
      daySchedule(slots),
      fixtureEpisodes('show', 30, oneHour),
      [42],
      cycle1.discardCount,
      day1.add(total),
      { endTime: day1.add(1, 'day'), iteratorState: cycle1.iteratorState },
    );
    const all = ids(fixtureEpisodes('show', 30, oneHour));
    expect(contentIds(cycle1.lineup)).toEqual(all.slice(0, 12));
    expect(contentIds(cycle2.lineup)).toEqual(all.slice(12, 24));
  });

  test('a smart collection continues across cycles', async () => {
    const collectionId = '00000000-0000-4000-8000-0000000000d1';
    const slot = {
      id: fixtureSlotId(1),
      startTime: 0,
      type: 'smart-collection',
      smartCollectionId: collectionId,
      order: 'next',
      direction: 'asc',
    } as TimeSlot;
    const build = (
      start: dayjs.Dayjs,
      discardCount: number,
      iteratorState?: SlotIteratorState,
    ) =>
      scheduleTimeSlots(
        daySchedule([slot]),
        fixtureSmartCollectionPrograms(collectionId, 30, oneHour),
        [42],
        discardCount,
        start,
        { endTime: start.add(1, 'day'), iteratorState },
      );
    const cycle1 = await build(day1, 0);
    const cycle2 = await build(
      day1.add(1, 'day'),
      cycle1.discardCount,
      cycle1.iteratorState,
    );
    expect(contentIds(cycle1.lineup).at(-1)).toBe('movie-24');
    expect(contentIds(cycle2.lineup)[0]).toBe('movie-25');
  });

  test('the same seed and state build the same cycles', async () => {
    const slots = [showSlot(1, 'shuffle')];
    const first = await twoTimeSlotCycles(slots, 30);
    const second = await twoTimeSlotCycles(slots, 30);
    expect(second.cycle2.lineup).toEqual(first.cycle2.lineup);
    expect(second.cycle2.iteratorState).toEqual(first.cycle2.iteratorState);
  });
});

describe('random slot cycles', () => {
  type RandomSlot = RandomSlotSchedule['slots'][number];

  const randomShowSlot = (
    n: number,
    showId: string,
    extra: Partial<RandomSlot> = {},
  ) =>
    ({
      id: fixtureSlotId(n),
      type: 'show',
      showId,
      order: 'next',
      direction: 'asc',
      seasonFilter: [],
      seasonExcludeFilter: [],
      weight: 1,
      cooldownMs: 0,
      durationSpec: { type: 'dynamic', programCount: 1 },
      ...extra,
    }) as RandomSlot;

  const schedule = (
    slots: RandomSlot[] = [randomShowSlot(1, 'a'), randomShowSlot(2, 'b')],
    extra: Partial<RandomSlotSchedule> = {},
  ): RandomSlotSchedule => ({
    type: 'random',
    flexPreference: 'end',
    maxDays: 365,
    padMs: 1,
    padStyle: 'slot',
    randomDistribution: 'none',
    lockWeights: false,
    slots,
    ...extra,
  });
  const programs = () => [
    ...fixtureEpisodes('a', 40, oneHour),
    ...fixtureEpisodes('b', 40, oneHour),
  ];

  test('sequential slots and ordered shows continue across cycles', () => {
    // 25 hours: slot a airs 13 times and slot b 12 times, so b is next.
    const end1 = day1.add(25, 'hour');
    const cycle1 = new RandomSlotScheduler(schedule()).generateSchedule(
      programs(),
      [42],
      0,
      day1,
      { endTime: end1 },
    );
    expect(contentIds(cycle1.lineup).at(-1)).toBe('a-ep13');

    const cycle2 = new RandomSlotScheduler(schedule()).generateSchedule(
      programs(),
      [42],
      cycle1.discardCount,
      end1,
      { endTime: end1.add(4, 'hour'), iteratorState: cycle1.iteratorState },
    );
    expect(contentIds(cycle2.lineup)).toEqual([
      'b-ep13',
      'a-ep14',
      'b-ep14',
      'a-ep15',
    ]);
  });

  // Builds a cycle ending mid-program, then the cycle that follows it.
  function crossingCycles(slots: RandomSlot[], endHours: number) {
    const cycle1 = new RandomSlotScheduler(schedule(slots)).generateSchedule(
      fixtureEpisodes('a', 40, oneHour),
      [42],
      0,
      day1,
      { endTime: day1.add(endHours * oneHour) },
    );
    const end1 = day1.add(
      cycle1.lineup.reduce((sum, p) => sum + p.duration, 0),
    );
    const cycle2 = new RandomSlotScheduler(schedule(slots)).generateSchedule(
      fixtureEpisodes('a', 40, oneHour),
      [42],
      cycle1.discardCount,
      end1,
      { endTime: end1.add(2, 'hour'), iteratorState: cycle1.iteratorState },
    );
    return { cycle1, cycle2 };
  }

  test('the program crossing the end time airs in the cycle', () => {
    const { cycle1, cycle2 } = crossingCycles([randomShowSlot(1, 'a')], 2.5);
    expect(contentIds(cycle1.lineup)).toEqual(['a-ep1', 'a-ep2', 'a-ep3']);
    expect(contentIds(cycle2.lineup)[0]).toBe('a-ep4');
  });

  test('a fixed slot crossing the end time airs its whole group', () => {
    const { cycle1, cycle2 } = crossingCycles(
      [
        randomShowSlot(1, 'a', {
          durationSpec: { type: 'fixed', durationMs: 3 * oneHour },
        }),
      ],
      4.5,
    );
    expect(contentIds(cycle1.lineup)).toEqual(
      ['1', '2', '3', '4', '5', '6'].map((n) => `a-ep${n}`),
    );
    expect(contentIds(cycle2.lineup)[0]).toBe('a-ep7');
  });

  test('an all-rerun group finishes a rerun pair across cycles', () => {
    const group = '00000000-0000-4000-8000-0000000000a2';
    const { cycle1, cycle2 } = crossingCycles(
      [
        randomShowSlot(1, 'a', { iterationGroup: group, linkMode: 'rerun' }),
        randomShowSlot(2, 'a', { iterationGroup: group, linkMode: 'rerun' }),
      ],
      3,
    );
    expect(contentIds(cycle1.lineup)).toEqual(['a-ep1', 'a-ep1', 'a-ep2']);
    expect(contentIds(cycle2.lineup)).toEqual(['a-ep2', 'a-ep3']);
  });

  test('weighted slots and their shows continue across cycles', () => {
    const slots = [
      randomShowSlot(1, 'a', { weight: 3 }),
      randomShowSlot(2, 'b', { weight: 1 }),
    ];
    const build = (
      start: dayjs.Dayjs,
      discardCount: number,
      iteratorState?: SlotIteratorState,
    ) =>
      new RandomSlotScheduler(
        schedule(slots, { randomDistribution: 'weighted' }),
      ).generateSchedule(programs(), [42], discardCount, start, {
        endTime: start.add(12, 'hour'),
        iteratorState,
      });
    const cycle1 = build(day1, 0);
    const cycle2 = build(
      day1.add(12, 'hour'),
      cycle1.discardCount,
      cycle1.iteratorState,
    );

    const episodes = [
      ...contentIds(cycle1.lineup),
      ...contentIds(cycle2.lineup),
    ];
    for (const show of ['a', 'b']) {
      const played = episodes.filter((id) => id.startsWith(`${show}-`));
      expect(played).toEqual(played.map((_, i) => `${show}-ep${i + 1}`));
    }
  });

  test('cooldowns carry across cycles', () => {
    const slots = [
      randomShowSlot(1, 'a', { cooldownMs: 10 * oneHour }),
      randomShowSlot(2, 'b'),
    ];
    const build = (iteratorState?: { iterators: Record<string, never> }) =>
      new RandomSlotScheduler(
        schedule(slots, { randomDistribution: 'uniform' }),
      ).generateSchedule(programs(), [42], 0, day1, {
        endTime: day1.add(4, 'hour'),
        iteratorState: iteratorState && {
          ...iteratorState,
          slotLastPlayedMs: { '0': +day1.subtract(1, 'hour') },
        },
      });

    expect(contentIds(build().lineup).some((id) => id.startsWith('a-'))).toBe(
      true,
    );
    expect(
      contentIds(build({ iterators: {} }).lineup).every((id) =>
        id.startsWith('b-'),
      ),
    ).toBe(true);
  });
});

describe('worker schemas', () => {
  const iteratorState = {
    iterators: { 'slot:0': { type: 'shuffle', playedIds: ['x'] } },
    rerunPlays: { 'group:g': 1 },
    nextSlotIndex: 1,
  } as const;

  test('requests keep the cycle fields', () => {
    const parsed = WorkerRequest.parse({
      requestId: '00000000-0000-4000-8000-000000000001',
      type: 'time-slots',
      request: {
        type: 'channel',
        channelId: 'c',
        schedule: daySchedule([showSlot(1, 'next')]),
        endTime: 123,
        iteratorState,
      },
    });
    expect(parsed.type === 'time-slots' && parsed.request).toMatchObject({
      endTime: 123,
      iteratorState,
    });
  });

  test('replies keep the iterator state', () => {
    const parsed = WorkerSuccessReply.parse({
      type: 'success',
      requestId: 'r',
      data: {
        type: 'schedule-slots',
        result: {
          startTime: 1,
          lineup: [],
          seed: [1],
          discardCount: 0,
          iteratorState,
        },
      },
    });
    expect(parsed.data).toMatchObject({ result: { iteratorState } });
  });
});
