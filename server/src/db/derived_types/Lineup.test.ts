import { describe, expect, it } from 'vitest';
import {
  advanceCycles,
  type CycleState,
  rebuildAfterAiring,
} from '../../services/scheduling/slotCycles.ts';
import { LineupRepository } from '../channel/LineupRepository.ts';
import {
  CurrentLineupSchemaVersion,
  type Lineup,
  LineupSchema,
  sanitizeLineup,
} from './Lineup.ts';

function baseLineup(overrides: Partial<Lineup> = {}): Lineup {
  return {
    version: CurrentLineupSchemaVersion,
    lastUpdated: 1_700_000_000_000,
    items: [],
    startTimeOffsets: [],
    ...overrides,
  };
}

describe('LineupSchema / sanitizeLineup whole-millisecond normalization', () => {
  it('returns the original object reference when all fields are already integers', () => {
    const clean = baseLineup({
      items: [
        { type: 'content', id: 'p1', durationMs: 60_000 },
        { type: 'offline', durationMs: 30_000 },
      ],
      startTimeOffsets: [0, 60_000, 90_000],
      cycles: [
        {
          itemCount: 2,
          durationMs: 90_000,
          snapshot: {
            discardCount: 1,
            iteratorState: {
              iterators: {},
              slotLastPlayedMs: { '0': 1_700_000_000_000 },
            },
          },
          checkpoints: [{ offsetMs: 60_000, discardCount: 1 }],
        },
      ],
      onDemandConfig: {
        state: 'paused',
        cursor: 15_000,
      },
    });

    expect(sanitizeLineup(clean)).toBe(clean);
  });

  it('floors fractional item durations, clamps sub-1ms to 1, and recomputes startTimeOffsets', () => {
    const parsed = LineupSchema.parse({
      version: CurrentLineupSchemaVersion,
      lastUpdated: 1_700_000_000_000.8,
      items: [
        {
          type: 'content',
          id: 'p1',
          durationMs: 1_478_125.733,
          startOffsetMs: 120.9,
        },
        { type: 'offline', durationMs: 21_874.267 },
        {
          type: 'redirect',
          channel: '11111111-1111-4111-8111-111111111111',
          durationMs: 0.4,
        },
      ],
      startTimeOffsets: [0, 1_478_125.733, 1_500_000, 1_500_000.4],
      onDemandConfig: {
        state: 'paused',
        cursor: 5_432.89,
        lastPaused: 1_700_000_000_000.5,
      },
    });

    expect(parsed.lastUpdated).toBe(1_700_000_000_000);
    expect(parsed.items).toEqual([
      { type: 'content', id: 'p1', durationMs: 1_478_125, startOffsetMs: 120 },
      { type: 'offline', durationMs: 21_874 },
      {
        type: 'redirect',
        channel: '11111111-1111-4111-8111-111111111111',
        durationMs: 1,
      },
    ]);
    expect(parsed.startTimeOffsets).toEqual([
      0, 1_478_125, 1_499_999, 1_500_000,
    ]);
    expect(parsed.onDemandConfig).toEqual({
      state: 'paused',
      cursor: 5_432,
      lastPaused: 1_700_000_000_000,
    });
  });

  it('recomputes cycle durationMs from floored items and drops checkpoints only on dirty cycles', () => {
    // Cycle 0 has two fractional items whose unfloored sum is 2_958_237.877
    // (floor = 2_958_237), while the sum of floored items is 2_958_237 (Wait:
    // .733 + .944 = 1.677, so floor(sum) = 2_958_238 vs sum(floor) = 2_958_237).
    const parsed = LineupSchema.parse({
      version: CurrentLineupSchemaVersion,
      lastUpdated: 1_700_000_000_000,
      items: [
        { type: 'content', id: 'p1', durationMs: 1_478_125.733 },
        { type: 'content', id: 'p2', durationMs: 1_480_112.944 },
        { type: 'content', id: 'p3', durationMs: 1_500_000 },
      ],
      startTimeOffsets: [0, 1_478_125.733, 2_958_238.677, 4_458_238.677],
      cycles: [
        {
          itemCount: 2,
          durationMs: 2_958_238.677,
          snapshot: {
            discardCount: 0,
            iteratorState: {
              iterators: {},
              slotLastPlayedMs: { '0': 1_700_000_000_000.733 },
            },
          },
          checkpoints: [{ offsetMs: 1_478_125, discardCount: 1 }],
        },
        {
          itemCount: 1,
          durationMs: 1_500_000,
          snapshot: {
            discardCount: 2,
            iteratorState: { iterators: {} },
          },
          checkpoints: [{ offsetMs: 1_500_000, discardCount: 3 }],
        },
      ],
      nextCycleSnapshot: {
        discardCount: 3,
        iteratorState: {
          iterators: {},
          slotLastPlayedMs: { '0': 1_700_004_458_238.677 },
        },
      },
    });

    // Cycle 0: durationMs is sum(floored items), NOT floor(2_958_238.677), and
    // stale checkpoints are stripped.
    expect(parsed.cycles?.[0]?.durationMs).toBe(1_478_125 + 1_480_112);
    expect(parsed.cycles?.[0]?.checkpoints).toBeUndefined();
    expect(parsed.cycles?.[0]?.snapshot.iteratorState.slotLastPlayedMs).toEqual(
      { '0': 1_700_000_000_000 },
    );

    // Cycle 1: already integer items -> checkpoints preserved.
    expect(parsed.cycles?.[1]?.durationMs).toBe(1_500_000);
    expect(parsed.cycles?.[1]?.checkpoints).toEqual([
      { offsetMs: 1_500_000, discardCount: 3 },
    ]);

    expect(parsed.nextCycleSnapshot?.iteratorState.slotLastPlayedMs).toEqual({
      '0': 1_700_004_458_238,
    });
  });

  it('allows advancing cycles and rebuilding after airing on a previously fractional lineup', async () => {
    const startTime = 1_700_000_000_000;
    // Simulate a legacy lineup JSON on disk with 3 fractional Jellyfin episodes
    // and drifted checkpoints (checkpoint offset lags item sum by > 1 ms).
    const parsed = LineupSchema.parse({
      version: CurrentLineupSchemaVersion,
      lastUpdated: startTime,
      rebuildEachCycle: true,
      items: [
        { type: 'content', id: 'ep-1', durationMs: 1_478_125.733 },
        { type: 'content', id: 'ep-2', durationMs: 1_480_112.844 },
        { type: 'content', id: 'ep-3', durationMs: 1_481_797.933 },
      ],
      startTimeOffsets: [0, 1_478_125.733, 2_958_238.577, 4_440_036.51],
      cycles: [
        {
          itemCount: 3,
          durationMs: 4_440_036.51,
          snapshot: { discardCount: 0, iteratorState: { iterators: {} } },
          checkpoints: [
            { offsetMs: 1_478_125, discardCount: 1 },
            { offsetMs: 2_958_237, discardCount: 2 },
          ],
        },
      ],
      nextCycleSnapshot: { discardCount: 3, iteratorState: { iterators: {} } },
    });

    const state: CycleState = {
      startTime,
      items: [...parsed.items],
      cycles: parsed.cycles ?? [],
      nextSnapshot: parsed.nextCycleSnapshot,
    };

    const requestedStarts: number[] = [];
    const build = async (cycleStart: number) => {
      requestedStarts.push(cycleStart);
      return {
        items: [
          { type: 'content' as const, id: 'ep-next', durationMs: 3_600_000 },
        ],
        durationMs: 3_600_000,
        endSnapshot: { discardCount: 4, iteratorState: { iterators: {} } },
      };
    };

    // Advancing passes an integer cycle start (so endTime = startTime + chunkMs
    // passes worker z.number().int() validation).
    const { state: advanced, changed } = await advanceCycles(state, startTime, {
      now: startTime + 1_000_000,
      horizonMs: 5_000_000,
      build,
    });
    expect(changed).toBe(true);
    expect(requestedStarts).toEqual([
      startTime + 1_478_125 + 1_480_112 + 1_481_797,
    ]);
    expect(Number.isInteger(requestedStarts[0])).toBe(true);
    expect(advanced.cycles).toHaveLength(2);

    // Rebuilding after airing does not throw "crosses a schedule checkpoint".
    const rebuilt = await rebuildAfterAiring(state, {
      now: startTime + 2_000_000,
      horizonMs: 5_000_000,
      build,
    });
    expect(rebuilt).toBeDefined();
    expect(
      rebuilt?.items.every((item) => Number.isInteger(item.durationMs)),
    ).toBe(true);
  });

  it('sanitizes fractional items written through LineupRepository.applyUpdateLineupRequest', () => {
    const data = baseLineup();
    LineupRepository.applyUpdateLineupRequest(
      {
        items: [
          { type: 'content', id: 'p1', durationMs: 1_478_125.733 },
          { type: 'offline', durationMs: 10_000.9 },
        ],
      },
      data,
    );

    expect(data.items).toEqual([
      { type: 'content', id: 'p1', durationMs: 1_478_125 },
      { type: 'offline', durationMs: 10_000 },
    ]);
    expect(data.startTimeOffsets).toEqual([0, 1_478_125, 1_488_125]);
  });
});

describe('ContentLineupItemSchema customShowIndex backwards compatibility', () => {
  const customShowId = '11111111-1111-4111-8111-111111111111';

  it('accepts legacy custom-show items without customShowIndex and preserves explicit indices', () => {
    const parsed = LineupSchema.parse(
      baseLineup({
        items: [
          {
            type: 'content',
            id: 'p1',
            customShowId,
            durationMs: 60_000,
          },
          {
            type: 'content',
            id: 'p1',
            customShowId,
            customShowIndex: 0,
            durationMs: 60_000,
          },
          {
            type: 'content',
            id: 'p1',
            customShowId,
            customShowIndex: 208,
            durationMs: 60_000,
          },
        ],
        startTimeOffsets: [0, 60_000, 120_000, 180_000],
      }),
    );

    expect(parsed.items).toEqual([
      {
        type: 'content',
        id: 'p1',
        customShowId,
        durationMs: 60_000,
      },
      {
        type: 'content',
        id: 'p1',
        customShowId,
        customShowIndex: 0,
        durationMs: 60_000,
      },
      {
        type: 'content',
        id: 'p1',
        customShowId,
        customShowIndex: 208,
        durationMs: 60_000,
      },
    ]);
  });
});
