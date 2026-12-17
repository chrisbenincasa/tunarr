import dayjs from '@/util/dayjs.js';
import type {
  CondensedChannelProgram,
  CondensedCustomProgram,
} from '@tunarr/types';
import type { RandomSlotSchedule, TimeSlotSchedule } from '@tunarr/types/api';
import { MersenneTwister19937, Random } from 'random-js';
import { describe, expect, test } from 'vitest';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import {
  fixtureEpisodes,
  fixtureSlotId,
} from '../../testing/fakes/slotScheduleFixtures.ts';
import {
  ContentProgramChunkedShuffle,
  CustomProgramChunkedShuffle,
} from './ProgramChunkedShuffle.ts';
import {
  getProgramOrderer,
  RecordingProgramIterator,
} from './ProgramIterator.ts';
import {
  ContentProgramOrderedIterator,
  CustomProgramOrderedIterator,
} from './ProgramOrdereredIterator.ts';
import { RandomSlotScheduler } from './RandomSlotsService.ts';
import {
  ContentProgramShuffleIterator,
  CustomProgramShuffleIterator,
} from './ShuffleProgramIterator.ts';
import {
  ProgramIteratorSnapshotSchema,
  type ProgramIteratorSnapshot,
} from './slotIteratorState.ts';
import {
  createProgramMap,
  type SlotSchedulerProgram,
} from './slotSchedulerUtil.ts';
import { scheduleTimeSlots } from './TimeSlotService.ts';

const oneHour = 60 * 60 * 1000;
const day1 = dayjs.utc('2024-03-04T00:00:00.000Z');
const customShowId = '00000000-0000-4000-8000-0000000000c5';

// Mirrors a Block Shuffle with Loop Short Programs across Show A (4 episodes)
// and Show B (2 episodes):
//   A1(0), B1(1), A2(2), B2(3), A3(4), B1(5), A4(6), B2(7)
// Deduplicated by program.uuid the way SlotSchedulerHelper.collectSlotProgramming
// builds SlotSchedulerProgram[].
const expectedPlaylist: ReadonlyArray<{ id: string; index: number }> = [
  { id: 'A1', index: 0 },
  { id: 'B1', index: 1 },
  { id: 'A2', index: 2 },
  { id: 'B2', index: 3 },
  { id: 'A3', index: 4 },
  { id: 'B1', index: 5 },
  { id: 'A4', index: 6 },
  { id: 'B2', index: 7 },
];

// The same playlist after a new episode N is inserted at the front, which
// shifts every other entry's index by one.
const editedPlaylist: ReadonlyArray<{ id: string; index: number }> = [
  { id: 'N', index: 0 },
  ...expectedPlaylist.map(({ id, index }) => ({ id, index: index + 1 })),
];

function makeRepeatedPlaylistPrograms(
  durationMs = oneHour,
  playlist: ReadonlyArray<{ id: string; index: number }> = expectedPlaylist,
): SlotSchedulerProgram[] {
  const byId = new Map<string, SlotSchedulerProgram>();
  for (const { id, index } of playlist) {
    const existing = byId.get(id);
    if (existing) {
      existing.parentCustomShows.push({ customShowId, index });
      continue;
    }
    byId.set(id, {
      ...createFakeProgramOrm({
        uuid: id,
        title: `Episode ${id}`,
        type: 'episode',
        duration: durationMs,
      }),
      parentFillerLists: [],
      parentCustomShows: [{ customShowId, index }],
      parentSmartCollections: [],
    });
  }
  return [...byId.values()];
}

function customEntries(
  lineup: CondensedChannelProgram[],
): { id: string; index: number }[] {
  return lineup
    .filter((item): item is CondensedCustomProgram => item.type === 'custom')
    .map(({ id, index }) => ({ id, index }));
}

function takeEntries(
  iterator: {
    current: () => CondensedCustomProgram | null;
    next: () => void;
  },
  count: number,
): { id: string; index: number }[] {
  const out: { id: string; index: number }[] = [];
  for (let i = 0; i < count; i++) {
    const curr = iterator.current();
    if (!curr) {
      throw new Error(`Expected program at step ${i}`);
    }
    out.push({ id: curr.id, index: curr.index });
    iterator.next();
  }
  return out;
}

function entryId({ id, index }: { id: string; index: number }): string {
  return `${id}@${index}`;
}

function countById(entries: { id: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { id } of entries) {
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

function random(seed = 42) {
  return new Random(MersenneTwister19937.seed(seed));
}

describe('slot scheduling with repeated programs in a playlist (#2642)', () => {
  test('Time Slot with order=next preserves playlist order and per-occurrence indices', async () => {
    const schedule: TimeSlotSchedule = {
      type: 'time',
      flexPreference: 'distribute',
      latenessMs: 0,
      maxDays: 1,
      padMs: 0,
      period: 'day',
      startTomorrow: false,
      timeZoneOffset: 0,
      slots: [
        {
          id: fixtureSlotId(1),
          startTime: 0,
          type: 'custom-show',
          customShowId,
          order: 'next',
          direction: 'asc',
        },
      ],
    };

    const result = await scheduleTimeSlots(
      schedule,
      makeRepeatedPlaylistPrograms(),
      [1],
      0,
      day1,
    );

    const entries = customEntries(result.lineup);
    expect(entries.slice(0, 8)).toEqual(expectedPlaylist);
    expect(entries.slice(8, 16)).toEqual(expectedPlaylist);
  });

  test('Random Slot with order=next preserves playlist order and per-occurrence indices', () => {
    const schedule: RandomSlotSchedule = {
      type: 'random',
      flexPreference: 'distribute',
      maxDays: 1,
      padMs: 0,
      padStyle: 'slot',
      randomDistribution: 'uniform',
      distribution: 'uniform',
      timeZoneOffset: 0,
      slots: [
        {
          id: fixtureSlotId(1),
          type: 'custom-show',
          customShowId,
          order: 'next',
          direction: 'asc',
          weight: 100,
          cooldownMs: 0,
          durationSpec: { type: 'fixed', durationMs: oneHour },
        },
      ],
    };

    const scheduler = new RandomSlotScheduler(schedule);
    const result = scheduler.generateSchedule(
      makeRepeatedPlaylistPrograms(),
      [1],
      0,
      day1,
    );

    const entries = customEntries(result.lineup);
    expect(entries.slice(0, 8)).toEqual(expectedPlaylist);
    expect(entries.slice(8, 16)).toEqual(expectedPlaylist);
  });

  test('Time Slot with order=ordered_shuffle rotates the true playlist order without clumping', async () => {
    const schedule: TimeSlotSchedule = {
      type: 'time',
      flexPreference: 'distribute',
      latenessMs: 0,
      maxDays: 1,
      padMs: 0,
      period: 'day',
      startTomorrow: false,
      timeZoneOffset: 0,
      slots: [
        {
          id: fixtureSlotId(1),
          startTime: 0,
          type: 'custom-show',
          customShowId,
          order: 'ordered_shuffle',
          direction: 'asc',
        },
      ],
    };

    const result = await scheduleTimeSlots(
      schedule,
      makeRepeatedPlaylistPrograms(),
      [13],
      0,
      day1,
    );

    const firstPass = customEntries(result.lineup).slice(0, 8);
    expect(firstPass).toHaveLength(8);
    const startIdx = expectedPlaylist.findIndex(
      (entry) =>
        entry.id === firstPass[0]?.id && entry.index === firstPass[0]?.index,
    );
    expect(startIdx).toBeGreaterThanOrEqual(0);
    const expectedRotation = [
      ...expectedPlaylist.slice(startIdx),
      ...expectedPlaylist.slice(0, startIdx),
    ];
    expect(firstPass).toEqual(expectedRotation);
  });

  test('CustomProgramShuffleIterator (stable: true) ranks repeated occurrences distinctly and resumes mid-pass without skipping later copies', () => {
    const pool =
      createProgramMap(makeRepeatedPlaylistPrograms()).custom[
        `custom-show.${customShowId}`
      ] ?? [];

    // Across multiple seeds, repeated occurrences must not always clump
    // adjacent to each other, and every pass must visit all 8 distinct
    // (id, index) entries.
    let sawNonAdjacentB1 = false;
    for (const seed of [1, 2, 3, 4, 5, 42]) {
      const iter = new CustomProgramShuffleIterator(
        customShowId,
        pool,
        random(seed),
        undefined,
        { stable: true },
      );
      const pass = takeEntries(iter, 8);
      const keys = pass.map(entryId);
      expect(new Set(keys).size).toBe(8);
      expect(new Set(keys)).toEqual(new Set(expectedPlaylist.map(entryId)));
      const firstB1 = pass.findIndex((e) => e.id === 'B1');
      const secondB1 = pass.findIndex((e, i) => i > firstB1 && e.id === 'B1');
      if (secondB1 - firstB1 > 1) {
        sawNonAdjacentB1 = true;
      }
    }
    expect(sawNonAdjacentB1).toBe(true);

    // Mid-pass resume: play up through the first occurrence of B1 in the
    // stable pass, snapshot, resume, and verify the second occurrence of B1
    // still plays in the exact remaining order.
    const baseline = takeEntries(
      new CustomProgramShuffleIterator(
        customShowId,
        pool,
        random(42),
        undefined,
        { stable: true },
      ),
      16,
    );
    const firstB1Pos = baseline.slice(0, 8).findIndex((e) => e.id === 'B1');
    const secondB1Pos = baseline
      .slice(0, 8)
      .findIndex((e, i) => i > firstB1Pos && e.id === 'B1');
    expect(firstB1Pos).toBeGreaterThanOrEqual(0);
    expect(secondB1Pos).toBeGreaterThan(firstB1Pos);

    const cutAt = firstB1Pos + 1;
    const firstHalf = new CustomProgramShuffleIterator(
      customShowId,
      pool,
      random(42),
      undefined,
      { stable: true },
    );
    expect(takeEntries(firstHalf, cutAt)).toEqual(baseline.slice(0, cutAt));
    const snapshot = firstHalf.snapshot();

    const resumed = new CustomProgramShuffleIterator(
      customShowId,
      pool,
      random(999),
      snapshot,
      { stable: true },
    );
    expect(takeEntries(resumed, 16 - cutAt)).toEqual(baseline.slice(cutAt));
  });

  test('CustomProgramShuffleIterator (standard) tracks repeated occurrences individually across mid-pass resume', () => {
    const programs = makeRepeatedPlaylistPrograms();
    const first = new CustomProgramShuffleIterator(
      customShowId,
      programs,
      random(7),
    );
    const played = takeEntries(first, 3);
    const resumed = new CustomProgramShuffleIterator(
      customShowId,
      programs,
      random(99),
      first.snapshot(),
    );
    const rest = takeEntries(resumed, 5);

    const combinedKeys = [...played, ...rest].map(entryId);
    expect(new Set(combinedKeys).size).toBe(8);
  });

  test('CustomProgramOrderedIterator resumes after the exact repeated occurrence (B1 at index 5 -> A4 at index 6)', () => {
    const programs = makeRepeatedPlaylistPrograms();
    const first = new CustomProgramOrderedIterator(customShowId, programs);
    const played = takeEntries(first, 6);
    expect(played[5]).toEqual({ id: 'B1', index: 5 });

    const snapshot = first.snapshot();
    expect(snapshot).toEqual({
      type: 'ordered',
      lastProgramId: 'B1:1',
    });

    const resumed = new CustomProgramOrderedIterator(
      customShowId,
      programs,
      true,
      snapshot,
    );
    expect(takeEntries(resumed, 3)).toEqual([
      { id: 'A4', index: 6 },
      { id: 'B2', index: 7 },
      { id: 'A1', index: 0 },
    ]);
  });

  test('CustomProgramChunkedShuffle resumes after the exact repeated occurrence (B1 at index 5 -> A4 at index 6)', () => {
    const programs = makeRepeatedPlaylistPrograms();
    const first = new CustomProgramChunkedShuffle(
      customShowId,
      programs,
      random(42),
    );
    const fullPass = takeEntries(first, 8);
    const b1At5Offset = fullPass.findIndex(
      (entry) => entry.id === 'B1' && entry.index === 5,
    );
    expect(b1At5Offset).toBeGreaterThanOrEqual(0);

    const replay = new CustomProgramChunkedShuffle(
      customShowId,
      programs,
      random(42),
    );
    takeEntries(replay, b1At5Offset + 1);
    const snapshot = replay.snapshot();
    expect(snapshot).toEqual({
      type: 'ordered',
      lastProgramId: 'B1:1',
    });

    const resumed = new CustomProgramChunkedShuffle(
      customShowId,
      programs,
      random(999),
      true,
      snapshot,
    );
    expect(takeEntries(resumed, 3)).toEqual([
      { id: 'A4', index: 6 },
      { id: 'B2', index: 7 },
      { id: 'A1', index: 0 },
    ]);
  });

  test('bare-UUID snapshots resolve to the first copy of a repeated program', () => {
    const programs = makeRepeatedPlaylistPrograms();

    const orderedLegacy: ProgramIteratorSnapshot =
      ProgramIteratorSnapshotSchema.parse({
        type: 'ordered',
        lastProgramId: 'B1',
      });
    const orderedResumed = new CustomProgramOrderedIterator(
      customShowId,
      programs,
      true,
      orderedLegacy,
    );
    expect(takeEntries(orderedResumed, 2)).toEqual([
      { id: 'A2', index: 2 },
      { id: 'B2', index: 3 },
    ]);

    const chunkedResumed = new CustomProgramChunkedShuffle(
      customShowId,
      programs,
      random(1),
      true,
      orderedLegacy,
    );
    expect(takeEntries(chunkedResumed, 2)).toEqual([
      { id: 'A2', index: 2 },
      { id: 'B2', index: 3 },
    ]);

    const shuffleLegacy: ProgramIteratorSnapshot =
      ProgramIteratorSnapshotSchema.parse({
        type: 'shuffle',
        playedIds: ['B1'],
        seed: 123,
        pass: 0,
      });
    const stableShuffleResumed = new CustomProgramShuffleIterator(
      customShowId,
      programs,
      random(1),
      shuffleLegacy,
      { stable: true },
    );
    const stableRemaining = takeEntries(stableShuffleResumed, 7);
    expect(stableRemaining).not.toContainEqual({ id: 'B1', index: 1 });
    expect(stableRemaining).toContainEqual({ id: 'B1', index: 5 });

    const stdShuffleResumed = new CustomProgramShuffleIterator(
      customShowId,
      programs,
      random(1),
      { type: 'shuffle', playedIds: ['B1'] },
    );
    const stdRemaining = takeEntries(stdShuffleResumed, 7);
    expect(stdRemaining).not.toContainEqual({ id: 'B1', index: 1 });
    expect(stdRemaining).toContainEqual({ id: 'B1', index: 5 });
  });

  test('RecordingProgramIterator.restorePeriod and mixed link groups preserve exact occurrence index', async () => {
    const programs = makeRepeatedPlaylistPrograms();
    const base = new CustomProgramOrderedIterator(customShowId, programs);
    const recorder = new RecordingProgramIterator(base);

    // The second copy's key restores B1 at index 5, and the bare UUID
    // restores the first copy at index 1.
    const positions = recorder.restorePeriod(['B1:1', 'B1']);
    expect(positions).toEqual([0, 1]);
    expect(recorder.periodBuffer).toMatchObject([
      { type: 'custom', id: 'B1', index: 5 },
      { type: 'custom', id: 'B1', index: 1 },
    ]);

    // End-to-end mixed link group across a cycle boundary:
    // Slot 0 (00:00-06:00, continue) plays A1(0)..B1(5);
    // Slot 1 (06:00-12:00, rerun) replays A1(0)..B1(5) in the second cycle.
    const schedule: TimeSlotSchedule = {
      type: 'time',
      flexPreference: 'distribute',
      latenessMs: 0,
      maxDays: 1,
      padMs: 0,
      period: 'day',
      startTomorrow: false,
      timeZoneOffset: 0,
      slots: [
        {
          id: fixtureSlotId(1),
          startTime: 0,
          type: 'custom-show',
          customShowId,
          order: 'next',
          direction: 'asc',
          iterationGroup: 'grp',
          linkMode: 'continue',
        },
        {
          id: fixtureSlotId(2),
          startTime: 6 * oneHour,
          type: 'custom-show',
          customShowId,
          order: 'next',
          direction: 'asc',
          iterationGroup: 'grp',
          linkMode: 'rerun',
        },
      ],
    };

    // Cycle 1 covers 00:00..06:00 (only the continue slot).
    const cycle1 = await scheduleTimeSlots(schedule, programs, [1], 0, day1, {
      endTime: day1.add(6, 'hour'),
    });
    expect(customEntries(cycle1.lineup)).toEqual(expectedPlaylist.slice(0, 6));
    expect(cycle1.iteratorState.periodPlays?.['group:grp']?.programIds).toEqual(
      ['A1', 'B1', 'A2', 'B2', 'A3', 'B1:1'],
    );

    // Cycle 2 resumes at 06:00 and runs the rerun slot, which must replay
    // A1(0)..B1(5) with exact indices including B1(5).
    const cycle2 = await scheduleTimeSlots(
      schedule,
      programs,
      [1],
      cycle1.discardCount,
      day1.add(6, 'hour'),
      {
        iteratorState: cycle1.iteratorState,
        endTime: day1.add(12, 'hour'),
      },
    );
    expect(customEntries(cycle2.lineup).slice(0, 6)).toEqual(
      expectedPlaylist.slice(0, 6),
    );
  });

  test('ordered snapshots survive a playlist edit that shifts indices', () => {
    const first = new CustomProgramOrderedIterator(
      customShowId,
      makeRepeatedPlaylistPrograms(),
    );
    takeEntries(first, 6);
    const snapshot = first.snapshot();

    const edited = makeRepeatedPlaylistPrograms(oneHour, editedPlaylist);
    const ordered = new CustomProgramOrderedIterator(
      customShowId,
      edited,
      true,
      snapshot,
    );
    expect(takeEntries(ordered, 2)).toEqual([
      { id: 'A4', index: 7 },
      { id: 'B2', index: 8 },
    ]);

    const chunked = new CustomProgramChunkedShuffle(
      customShowId,
      edited,
      random(999),
      true,
      snapshot,
    );
    expect(takeEntries(chunked, 2)).toEqual([
      { id: 'A4', index: 7 },
      { id: 'B2', index: 8 },
    ]);
  });

  test('stable shuffle resumes across a playlist edit without replaying or skipping copies', () => {
    for (const seed of [1, 2, 3, 4, 5, 42]) {
      const first = new CustomProgramShuffleIterator(
        customShowId,
        makeRepeatedPlaylistPrograms(),
        random(seed),
        undefined,
        { stable: true },
      );
      const played = takeEntries(first, 5);

      const resumed = new CustomProgramShuffleIterator(
        customShowId,
        makeRepeatedPlaylistPrograms(oneHour, editedPlaylist),
        random(999),
        first.snapshot(),
        { stable: true },
      );
      const rest = takeEntries(resumed, editedPlaylist.length - 5);

      expect(countById([...played, ...rest])).toEqual(
        countById([...editedPlaylist]),
      );
    }
  });

  test('a recorded period restores the same copy after a playlist edit', () => {
    const recorder = new RecordingProgramIterator(
      new CustomProgramOrderedIterator(
        customShowId,
        makeRepeatedPlaylistPrograms(oneHour, editedPlaylist),
      ),
    );
    recorder.restorePeriod(['B1', 'B1:1']);
    expect(recorder.periodBuffer).toMatchObject([
      { type: 'custom', id: 'B1', index: 2 },
      { type: 'custom', id: 'B1', index: 6 },
    ]);
  });

  test('a removed repeated copy falls back to the first copy', () => {
    const withoutSecondB1 = makeRepeatedPlaylistPrograms(
      oneHour,
      expectedPlaylist.filter(({ id, index }) => !(id === 'B1' && index === 5)),
    );
    const ordered = new CustomProgramOrderedIterator(
      customShowId,
      withoutSecondB1,
      true,
      { type: 'ordered', lastProgramId: 'B1:1' },
    );
    expect(takeEntries(ordered, 1)).toEqual([{ id: 'A2', index: 2 }]);
  });

  test('non-custom-show iterators keep bare UUID snapshot format', () => {
    const episodes = fixtureEpisodes('show', 4, oneHour);

    const ordered = new ContentProgramOrderedIterator(
      episodes,
      getProgramOrderer('next'),
    );
    ordered.next();
    expect(ordered.snapshot()).toEqual({
      type: 'ordered',
      lastProgramId: 'show-ep1',
    });

    const chunked = new ContentProgramChunkedShuffle(
      episodes,
      getProgramOrderer('next'),
      random(5),
    );
    const chunkedSnap = chunked.snapshot();
    expect(chunkedSnap?.type).toBe('ordered');
    if (chunkedSnap?.type === 'ordered') {
      expect(chunkedSnap.lastProgramId).not.toContain(':');
    }

    const shuffled = new ContentProgramShuffleIterator(
      [...episodes],
      random(5),
      undefined,
      { stable: true },
    );
    shuffled.next();
    const shuffleSnap = shuffled.snapshot();
    expect(shuffleSnap?.type).toBe('shuffle');
    if (shuffleSnap?.type === 'shuffle') {
      expect(shuffleSnap.playedIds).toHaveLength(1);
      expect(shuffleSnap.playedIds[0]).not.toContain(':');
    }
  });
});
