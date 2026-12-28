import {
  InfiniteFillerPlaybackMode,
  InfiniteSlotFiller,
  type InfiniteSlotFillerInput,
} from '@tunarr/types/api';
import { randomUUID } from 'node:crypto';
import { MersenneTwister19937, Random } from 'random-js';
import { describe, expect, test } from 'vitest';
import type { ProgramWithRelationsOrm } from '../../db/schema/derivedTypes.ts';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import { InfiniteSlotFillerHelper } from './InfiniteSlotFillerHelper.ts';
import { InfiniteFillerStateSchema } from './slotIteratorState.ts';

function makeFiller(uuid: string, duration: number): ProgramWithRelationsOrm {
  return createFakeProgramOrm({
    uuid,
    title: uuid,
    type: 'movie',
    duration,
  });
}

function makeRandom(seed = 42) {
  return new Random(MersenneTwister19937.seed(seed));
}

describe('InfiniteFillerPlaybackMode schema', () => {
  test('accepts relaxed, count, duration, and valid random_count modes', () => {
    expect(InfiniteFillerPlaybackMode.parse({ type: 'relaxed' })).toEqual({
      type: 'relaxed',
    });
    expect(
      InfiniteFillerPlaybackMode.parse({ type: 'count', count: 3 }),
    ).toEqual({ type: 'count', count: 3 });
    expect(
      InfiniteFillerPlaybackMode.parse({
        type: 'duration',
        durationMs: 60_000,
      }),
    ).toEqual({ type: 'duration', durationMs: 60_000 });
    expect(
      InfiniteFillerPlaybackMode.parse({
        type: 'random_count',
        min: 2,
        max: 2,
      }),
    ).toEqual({ type: 'random_count', min: 2, max: 2 });
    expect(
      InfiniteFillerPlaybackMode.parse({
        type: 'random_count',
        min: 1,
        max: 4,
      }),
    ).toEqual({ type: 'random_count', min: 1, max: 4 });
  });

  test('rejects random_count when max < min', () => {
    const result = InfiniteFillerPlaybackMode.safeParse({
      type: 'random_count',
      min: 5,
      max: 2,
    });
    expect(result.success).toBe(false);
  });

  test('InfiniteSlotFiller defaults fillerOrder and playbackMode', () => {
    const parsed = InfiniteSlotFiller.parse({
      type: 'pre',
      fillerListId: randomUUID(),
    });
    expect(parsed.fillerOrder).toBe('shuffle_prefer_short');
    expect(parsed.playbackMode).toEqual({ type: 'relaxed' });
  });
});

describe('InfiniteSlotFillerHelper', () => {
  test('relaxed mode emits at most 1 item fitting flexBudgetMs and respects maxDurationMs', () => {
    const listId = randomUUID();
    const programs = [
      makeFiller('short-10s', 10_000),
      makeFiller('long-60s', 60_000),
    ];
    const helper = new InfiniteSlotFillerHelper(
      [
        {
          type: 'pre',
          fillerListId: listId,
          fillerOrder: 'uniform',
          playbackMode: { type: 'relaxed' },
        },
      ],
      { [listId]: programs },
      makeRandom(1),
    );

    const res1 = helper.emitFillerItems('pre', 1000, { flexBudgetMs: 25_000 });
    expect(res1.items).toHaveLength(1);
    expect(res1.items[0]?.program.uuid).toBe('short-10s');
    expect(res1.timeConsumedMs).toBe(10_000);

    // Hard ceiling below shortest item emits nothing.
    const res2 = helper.emitFillerItems('pre', 2000, {
      flexBudgetMs: 60_000,
      maxDurationMs: 5_000,
    });
    expect(res2.items).toHaveLength(0);
    expect(res2.timeConsumedMs).toBe(0);
  });

  test('count and random_count modes respect maxDurationMs window ceiling', () => {
    const listId = randomUUID();
    const programs = [
      makeFiller('a', 15_000),
      makeFiller('b', 15_000),
      makeFiller('c', 15_000),
    ];

    const countHelper = new InfiniteSlotFillerHelper(
      [
        {
          type: 'post',
          fillerListId: listId,
          fillerOrder: 'uniform',
          playbackMode: { type: 'count', count: 5 },
        },
      ],
      { [listId]: programs },
      makeRandom(2),
    );
    const boundedCount = countHelper.emitFillerItems('post', 0, {
      flexBudgetMs: 0,
      maxDurationMs: 35_000,
    });
    expect(boundedCount.items).toHaveLength(2);
    expect(boundedCount.timeConsumedMs).toBe(30_000);

    const randomCountHelper = new InfiniteSlotFillerHelper(
      [
        {
          type: 'post',
          fillerListId: listId,
          fillerOrder: 'uniform',
          playbackMode: { type: 'random_count', min: 3, max: 3 },
        },
      ],
      { [listId]: programs },
      makeRandom(3),
    );
    const boundedRandom = randomCountHelper.emitFillerItems('post', 0, {
      flexBudgetMs: 0,
      maxDurationMs: 20_000,
    });
    expect(boundedRandom.items).toHaveLength(1);
    expect(boundedRandom.timeConsumedMs).toBe(15_000);
  });

  test('duration mode guards against zero-duration filler programs without infinite looping', () => {
    const listId = randomUUID();
    const onlyZero = [makeFiller('zero-1', 0), makeFiller('zero-2', 0)];
    const zeroHelper = new InfiniteSlotFillerHelper(
      [
        {
          type: 'pre',
          fillerListId: listId,
          fillerOrder: 'uniform',
          playbackMode: { type: 'duration', durationMs: 30_000 },
        },
      ],
      { [listId]: onlyZero },
      makeRandom(4),
    );
    const zeroRes = zeroHelper.emitFillerItems('pre', 0, { flexBudgetMs: 0 });
    expect(zeroRes.items).toEqual([]);
    expect(zeroRes.timeConsumedMs).toBe(0);

    // Mixed list: zero-duration items are filtered out, positive items still fill.
    const mixed = [makeFiller('zero', 0), makeFiller('valid-10s', 10_000)];
    const mixedHelper = new InfiniteSlotFillerHelper(
      [
        {
          type: 'pre',
          fillerListId: listId,
          fillerOrder: 'shuffle_prefer_short',
          playbackMode: { type: 'duration', durationMs: 25_000 },
        },
      ],
      { [listId]: mixed },
      makeRandom(4),
    );
    const mixedRes = mixedHelper.emitFillerItems('pre', 0, { flexBudgetMs: 0 });
    expect(mixedRes.items).toHaveLength(2);
    expect(mixedRes.items.every((i) => i.program.uuid === 'valid-10s')).toBe(
      true,
    );
    expect(mixedRes.timeConsumedMs).toBe(20_000);
  });

  test('honors distinct playback modes across multiple lists attached to the same filler type', () => {
    const listA = randomUUID();
    const listB = randomUUID();
    const defs: InfiniteSlotFillerInput[] = [
      {
        type: 'pre',
        fillerListId: listA,
        fillerOrder: 'uniform',
        playbackMode: { type: 'relaxed' },
      },
      {
        type: 'pre',
        fillerListId: listB,
        fillerOrder: 'uniform',
        playbackMode: { type: 'count', count: 2 },
      },
    ];
    const programsByListId = {
      [listA]: [makeFiller('a-1', 10_000)],
      [listB]: [makeFiller('b-1', 5_000), makeFiller('b-2', 5_000)],
    };

    const helper = new InfiniteSlotFillerHelper(
      defs,
      programsByListId,
      makeRandom(10),
    );

    expect(helper.getPlaybackModes('pre')).toEqual([
      { type: 'relaxed' },
      { type: 'count', count: 2 },
    ]);

    // Strict filter skips relaxed listA and emits listB's count: 2.
    const strictOnly = helper.emitFillerItems('pre', 0, {
      flexBudgetMs: 0,
      modeFilter: 'strict',
    });
    expect(strictOnly.items.map((i) => i.fillerListId)).toEqual([listB, listB]);
    expect(strictOnly.timeConsumedMs).toBe(10_000);

    // Relaxed filter runs only listA within flexBudgetMs.
    const relaxedOnly = helper.emitFillerItems('pre', 10_000, {
      flexBudgetMs: 15_000,
      modeFilter: 'relaxed',
    });
    expect(relaxedOnly.items.map((i) => i.fillerListId)).toEqual([listA]);
    expect(relaxedOnly.timeConsumedMs).toBe(10_000);
  });

  test('keys iterators by (fillerListId, fillerOrder) and honors weighted params', () => {
    const listId = randomUUID();
    const programs = [
      makeFiller('short-5s', 5_000),
      makeFiller('med-10s', 10_000),
      makeFiller('long-20s', 20_000),
    ];

    const helper = new InfiniteSlotFillerHelper(
      [
        {
          type: 'pre',
          fillerListId: listId,
          fillerOrder: 'uniform',
          playbackMode: { type: 'count', count: 1 },
        },
        {
          type: 'fallback',
          fillerListId: listId,
          fillerOrder: 'shuffle_prefer_long',
          playbackMode: { type: 'relaxed' },
          durationWeighting: 'log',
          decayFactor: 0.25,
          recoveryFactor: 0.1,
        },
      ],
      { [listId]: programs },
      makeRandom(15),
    );

    helper.emitFillerItems('pre', 1000, { flexBudgetMs: 0 });
    helper.select('fallback', 30_000, 1000);

    const state = InfiniteFillerStateSchema.parse(helper.getState());
    expect(Object.keys(state.iterators).sort()).toEqual([
      `filler_${listId}_shuffle_prefer_long`,
      `filler_${listId}_uniform`,
    ]);
    expect(state.iterators[`filler_${listId}_uniform`]?.type).toBe('shuffle');
    expect(state.iterators[`filler_${listId}_shuffle_prefer_long`]?.type).toBe(
      'weighted',
    );
  });

  test('persists and restores both uniform and weighted filler states cleanly', () => {
    const uniformList = randomUUID();
    const weightedList = randomUUID();
    const uniformPrograms = [
      makeFiller('u-1', 10_000),
      makeFiller('u-2', 10_000),
      makeFiller('u-3', 10_000),
      makeFiller('u-4', 10_000),
    ];
    const weightedPrograms = [
      makeFiller('w-1', 10_000),
      makeFiller('w-2', 15_000),
      makeFiller('w-3', 20_000),
    ];
    const defs: InfiniteSlotFillerInput[] = [
      {
        type: 'pre',
        fillerListId: uniformList,
        fillerOrder: 'uniform',
        playbackMode: { type: 'count', count: 1 },
      },
      {
        type: 'post',
        fillerListId: weightedList,
        fillerOrder: 'shuffle_prefer_short',
        playbackMode: { type: 'count', count: 1 },
        decayFactor: 0.4,
        recoveryFactor: 0.05,
      },
    ];
    const programsByListId = {
      [uniformList]: uniformPrograms,
      [weightedList]: weightedPrograms,
    };

    const seed = 777;
    const uninterruptedMt = MersenneTwister19937.seed(seed);
    const uninterrupted = new InfiniteSlotFillerHelper(
      defs,
      programsByListId,
      new Random(uninterruptedMt),
    );
    const expectedUniform: string[] = [];
    const expectedWeighted: string[] = [];
    for (let i = 0; i < 6; i++) {
      const pre = uninterrupted.emitFillerItems('pre', i * 100_000, {
        flexBudgetMs: 0,
      });
      expectedUniform.push(...pre.items.map((item) => item.program.uuid));
      const post = uninterrupted.emitFillerItems('post', i * 100_000, {
        flexBudgetMs: 0,
      });
      expectedWeighted.push(...post.items.map((item) => item.program.uuid));
    }

    // Split run after 2 iterations, serialize through Zod + JSON, and resume.
    const splitMt = MersenneTwister19937.seed(seed);
    const part1 = new InfiniteSlotFillerHelper(
      defs,
      programsByListId,
      new Random(splitMt),
    );
    const gotUniform: string[] = [];
    const gotWeighted: string[] = [];
    for (let i = 0; i < 2; i++) {
      const pre = part1.emitFillerItems('pre', i * 100_000, {
        flexBudgetMs: 0,
      });
      gotUniform.push(...pre.items.map((item) => item.program.uuid));
      const post = part1.emitFillerItems('post', i * 100_000, {
        flexBudgetMs: 0,
      });
      gotWeighted.push(...post.items.map((item) => item.program.uuid));
    }

    const useCount = splitMt.getUseCount();
    const persisted = InfiniteFillerStateSchema.parse(
      JSON.parse(JSON.stringify(part1.getState())),
    );

    const resumedMt = MersenneTwister19937.seed(seed).discard(useCount);
    const part2 = new InfiniteSlotFillerHelper(
      defs,
      programsByListId,
      new Random(resumedMt),
      persisted,
    );
    for (let i = 2; i < 6; i++) {
      const pre = part2.emitFillerItems('pre', i * 100_000, {
        flexBudgetMs: 0,
      });
      gotUniform.push(...pre.items.map((item) => item.program.uuid));
      const post = part2.emitFillerItems('post', i * 100_000, {
        flexBudgetMs: 0,
      });
      gotWeighted.push(...post.items.map((item) => item.program.uuid));
    }

    expect(gotUniform).toEqual(expectedUniform);
    expect(gotWeighted).toEqual(expectedWeighted);
  });
});
