import type { CondensedChannelProgram } from '@tunarr/types';
import fc from 'fast-check';
import { MersenneTwister19937, Random } from 'random-js';
import { describe, expect, test } from 'vitest';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import {
  fixtureCustomShowPrograms,
  fixtureEpisodes,
} from '../../testing/fakes/slotScheduleFixtures.ts';
import {
  ContentProgramChunkedShuffle,
  CustomProgramChunkedShuffle,
} from './ProgramChunkedShuffle.ts';
import { getProgramOrderer, type ProgramIterator } from './ProgramIterator.ts';
import {
  ContentProgramOrderedIterator,
  CustomProgramOrderedIterator,
} from './ProgramOrdereredIterator.ts';
import {
  ContentProgramShuffleIterator,
  CustomProgramShuffleIterator,
  ProgramShuffleIteratorImpl,
} from './ShuffleProgramIterator.ts';
import {
  ProgramIteratorSnapshotSchema,
  WeightedFillerSnapshotSchema,
  type ProgramIteratorSnapshot,
} from './slotIteratorState.ts';
import type { SlotSchedulerProgram } from './slotSchedulerUtil.ts';
import {
  WeightedFillerProgramIterator,
  type WeightedFillerSlotDef,
} from './WeightedFillerProgramIterator.ts';

const oneHour = 60 * 60 * 1000;
const customShowId = '00000000-0000-4000-8000-0000000000c5';
const iterState = { slotDuration: oneHour, timeCursor: 0 };

function makeRepeatedCustomShow(
  uuids: readonly string[],
): SlotSchedulerProgram[] {
  const counts = new Map<string, number>();
  const byUuid = new Map<string, SlotSchedulerProgram>();
  const order: string[] = [];

  for (const uuid of uuids) {
    order.push(uuid);
    if (!byUuid.has(uuid)) {
      byUuid.set(uuid, {
        ...createFakeProgramOrm({
          uuid,
          title: uuid,
          type: 'movie',
          duration: oneHour,
        }),
        parentCustomShows: [],
        parentFillerLists: [],
        parentSmartCollections: [],
      });
    }
  }

  for (let idx = 0; idx < order.length; idx++) {
    const uuid = order[idx]!;
    const prog = byUuid.get(uuid)!;
    prog.parentCustomShows.push({ customShowId, index: idx });
    counts.set(uuid, (counts.get(uuid) ?? 0) + 1);
  }

  return [...byUuid.values()];
}

function roundTripSnapshot(
  snap: ProgramIteratorSnapshot | undefined,
): ProgramIteratorSnapshot | undefined {
  if (!snap) {
    return undefined;
  }
  return ProgramIteratorSnapshotSchema.parse(JSON.parse(JSON.stringify(snap)));
}

function token(
  iterator: ProgramIterator<CondensedChannelProgram>,
  program: CondensedChannelProgram,
): string {
  const key = iterator.programKey?.(program);
  if (key) {
    return key;
  }
  switch (program.type) {
    case 'content':
    case 'filler':
      return program.id;
    case 'custom':
      return `${program.id}@${program.index}`;
    case 'redirect':
      return `redirect:${program.channel}`;
    case 'flex':
      return `flex:${program.duration}`;
  }
}

function drain(
  iterator: ProgramIterator<CondensedChannelProgram>,
  count: number,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const curr = iterator.current(iterState);
    if (!curr) {
      throw new Error(`Expected program at step ${i}`);
    }
    out.push(token(iterator, curr));
    iterator.next();
  }
  return out;
}

describe('split-and-resume iterator properties', () => {
  test('ordered content and repeated custom-show iterators match uninterrupted runs at every split point', () => {
    const episodes = fixtureEpisodes('show', 5, oneHour);
    const customRepeated = makeRepeatedCustomShow([
      'a',
      'b',
      'a',
      'c',
      'b',
      'a',
    ]);

    const cases = [
      {
        name: 'content next asc',
        build: (resume?: ProgramIteratorSnapshot) =>
          new ContentProgramOrderedIterator(
            episodes,
            getProgramOrderer('next'),
            true,
            resume,
          ),
        length: 13,
      },
      {
        name: 'content next desc',
        build: (resume?: ProgramIteratorSnapshot) =>
          new ContentProgramOrderedIterator(
            episodes,
            getProgramOrderer('next'),
            false,
            resume,
          ),
        length: 13,
      },
      {
        name: 'custom repeated asc',
        build: (resume?: ProgramIteratorSnapshot) =>
          new CustomProgramOrderedIterator(
            customShowId,
            customRepeated,
            true,
            resume,
          ),
        length: 15,
      },
      {
        name: 'custom repeated desc',
        build: (resume?: ProgramIteratorSnapshot) =>
          new CustomProgramOrderedIterator(
            customShowId,
            customRepeated,
            false,
            resume,
          ),
        length: 15,
      },
    ];

    for (const c of cases) {
      const expected = drain(c.build(), c.length);
      for (let split = 0; split <= c.length; split++) {
        const first = c.build();
        const head = drain(first, split);
        const snap = roundTripSnapshot(first.snapshot());
        const resumed = c.build(snap);
        const tail = drain(resumed, c.length - split);
        expect([...head, ...tail], `${c.name} split=${split}`).toEqual(
          expected,
        );
      }
    }
  });

  test('chunked shuffle (ordered_shuffle) preserves sequence from pre-play split=0 through multi-pass', () => {
    const episodes = fixtureEpisodes('show', 6, oneHour);
    const customRepeated = makeRepeatedCustomShow(['x', 'y', 'x', 'z', 'x']);

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 15 }),
        (seedA, seedB, asc, split) => {
          const total = 15;
          const makeContent = (
            seed: number,
            resume?: ProgramIteratorSnapshot,
          ) =>
            new ContentProgramChunkedShuffle(
              episodes,
              getProgramOrderer('next'),
              new Random(MersenneTwister19937.seed(seed)),
              asc,
              resume,
            );

          const expectedContent = drain(makeContent(seedA), total);
          const firstContent = makeContent(seedA);
          const headContent = drain(firstContent, split);
          const snapContent = roundTripSnapshot(firstContent.snapshot());
          const tailContent = drain(
            makeContent(seedB, snapContent),
            total - split,
          );
          expect([...headContent, ...tailContent]).toEqual(expectedContent);

          const makeCustom = (seed: number, resume?: ProgramIteratorSnapshot) =>
            new CustomProgramChunkedShuffle(
              customShowId,
              customRepeated,
              new Random(MersenneTwister19937.seed(seed)),
              asc,
              resume,
            );

          const expectedCustom = drain(makeCustom(seedA), total);
          const firstCustom = makeCustom(seedA);
          const headCustom = drain(firstCustom, split);
          const snapCustom = roundTripSnapshot(firstCustom.snapshot());
          const tailCustom = drain(
            makeCustom(seedB, snapCustom),
            total - split,
          );
          expect([...headCustom, ...tailCustom]).toEqual(expectedCustom);
        },
      ),
      { seed: 20261219, numRuns: 40 },
    );
  });

  test('stable shuffle iterators (content, custom with repeats, and filler impl) match uninterrupted runs across arbitrary splits', () => {
    const episodes = fixtureEpisodes('show', 7, oneHour);
    const customRepeated = makeRepeatedCustomShow([
      'p1',
      'p2',
      'p1',
      'p3',
      'p4',
      'p1',
    ]);

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 0, max: 18 }),
        (seedA, seedB, split) => {
          const total = 18;
          const makeContent = (
            seed: number,
            resume?: ProgramIteratorSnapshot,
          ) =>
            new ContentProgramShuffleIterator(
              episodes,
              new Random(MersenneTwister19937.seed(seed)),
              resume,
              { stable: true },
            );

          const expectedContent = drain(makeContent(seedA), total);
          const firstContent = makeContent(seedA);
          const headContent = drain(firstContent, split);
          const tailContent = drain(
            makeContent(seedB, roundTripSnapshot(firstContent.snapshot())),
            total - split,
          );
          expect([...headContent, ...tailContent]).toEqual(expectedContent);

          const makeCustom = (seed: number, resume?: ProgramIteratorSnapshot) =>
            new CustomProgramShuffleIterator(
              customShowId,
              customRepeated,
              new Random(MersenneTwister19937.seed(seed)),
              resume,
              { stable: true },
            );

          const expectedCustom = drain(makeCustom(seedA), total);
          const firstCustom = makeCustom(seedA);
          const headCustom = drain(firstCustom, split);
          const tailCustom = drain(
            makeCustom(seedB, roundTripSnapshot(firstCustom.snapshot())),
            total - split,
          );
          expect([...headCustom, ...tailCustom]).toEqual(expectedCustom);

          const makeFillerImpl = (
            seed: number,
            resume?: ProgramIteratorSnapshot,
          ) =>
            new ProgramShuffleIteratorImpl(
              episodes,
              new Random(MersenneTwister19937.seed(seed)),
              (p) => ({
                type: 'filler',
                duration: p.duration,
                fillerListId: 'f1',
                id: p.uuid,
                persisted: true,
              }),
              resume,
              { stable: true },
            );

          const expectedImpl = drain(makeFillerImpl(seedA), total);
          const firstImpl = makeFillerImpl(seedA);
          const headImpl = drain(firstImpl, split);
          const tailImpl = drain(
            makeFillerImpl(seedB, roundTripSnapshot(firstImpl.snapshot())),
            total - split,
          );
          expect([...headImpl, ...tailImpl]).toEqual(expectedImpl);
        },
      ),
      { seed: 20261219, numRuns: 40 },
    );
  });

  test('stable shuffle handles mid-pass additions and removals without repeating played items', () => {
    const base = fixtureEpisodes('show', 8, oneHour);

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 1, max: 7 }),
        fc.integer({ min: 0, max: 7 }),
        (seed, playedCount, removeOffset) => {
          const it = new ContentProgramShuffleIterator(
            base,
            new Random(MersenneTwister19937.seed(seed)),
            undefined,
            { stable: true },
          );
          const head = drain(it, playedCount);
          const snap = roundTripSnapshot(it.snapshot());

          // Remove one item (could be played or unplayed) and add two new items.
          const removedId = base[removeOffset]!.uuid;
          const extras = fixtureEpisodes('extra', 2, oneHour);
          const mutated = [
            ...base.filter((p) => p.uuid !== removedId),
            ...extras,
          ];

          const resumed = new ContentProgramShuffleIterator(
            mutated,
            new Random(MersenneTwister19937.seed(seed + 1)),
            snap,
            { stable: true },
          );

          const expectedRemainingCount = mutated.filter(
            (p) => !head.includes(p.uuid),
          ).length;
          const tail = drain(resumed, expectedRemainingCount);

          // No item played in `head` repeats in `tail`, and every surviving
          // + newly added item plays before the next pass begins.
          for (const id of tail) {
            expect(head).not.toContain(id);
          }
          expect(new Set([...head, ...tail])).toEqual(
            new Set([...head, ...mutated.map((p) => p.uuid)]),
          );
        },
      ),
      { seed: 20261219, numRuns: 40 },
    );
  });

  test('WeightedFillerProgramIterator matches uninterrupted run across arbitrary split points and handles list changes', () => {
    const programs: SlotSchedulerProgram[] = [
      {
        ...createFakeProgramOrm({
          uuid: 'w0',
          duration: 10_000,
          type: 'movie',
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      },
      {
        ...createFakeProgramOrm({
          uuid: 'w1',
          duration: 20_000,
          type: 'movie',
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      },
      {
        ...createFakeProgramOrm({
          uuid: 'w2',
          duration: 30_000,
          type: 'movie',
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      },
      {
        ...createFakeProgramOrm({
          uuid: 'w3',
          duration: 40_000,
          type: 'movie',
        }),
        parentFillerLists: [],
        parentCustomShows: [],
        parentSmartCollections: [],
      },
    ];
    const slotDef: WeightedFillerSlotDef = {
      fillerListId: '00000000-0000-4000-8000-0000000000f1',
      order: 'shuffle_prefer_short',
      durationWeighting: 'linear',
      decayFactor: 0.5,
      recoveryFactor: 0.1,
    };

    const total = 12;
    const stepTimeMs = 25_000;
    const slotDuration = 40_000;

    for (const split of [0, 1, 3, 4, 5, 8, 12]) {
      const seed = 4242;
      const mtFull = MersenneTwister19937.seed(seed);
      const fullIt = new WeightedFillerProgramIterator(
        programs as [SlotSchedulerProgram, ...SlotSchedulerProgram[]],
        slotDef,
        new Random(mtFull),
      );
      const expected: (string | null)[] = [];
      for (let i = 0; i < total; i++) {
        const picked = fullIt.current({
          slotDuration,
          timeCursor: i * stepTimeMs,
        });
        expected.push(picked?.id ?? null);
        fullIt.next();
      }

      const mtPart1 = MersenneTwister19937.seed(seed);
      const part1It = new WeightedFillerProgramIterator(
        programs as [SlotSchedulerProgram, ...SlotSchedulerProgram[]],
        slotDef,
        new Random(mtPart1),
      );
      const actual: (string | null)[] = [];
      for (let i = 0; i < split; i++) {
        const picked = part1It.current({
          slotDuration,
          timeCursor: i * stepTimeMs,
        });
        actual.push(picked?.id ?? null);
        part1It.next();
      }

      const useCount = mtPart1.getUseCount();
      const snapshot = WeightedFillerSnapshotSchema.parse(
        JSON.parse(JSON.stringify(part1It.serializeState())),
      );

      const mtPart2 = MersenneTwister19937.seed(seed).discard(useCount);
      const part2It = new WeightedFillerProgramIterator(
        programs as [SlotSchedulerProgram, ...SlotSchedulerProgram[]],
        slotDef,
        new Random(mtPart2),
        undefined,
        undefined,
        undefined,
        snapshot,
      );
      for (let i = split; i < total; i++) {
        const picked = part2It.current({
          slotDuration,
          timeCursor: i * stepTimeMs,
        });
        actual.push(picked?.id ?? null);
        part2It.next();
      }

      expect(actual, `weighted split=${split}`).toEqual(expected);
    }

    // Also verify custom shows work seamlessly with multi-split step-by-step resume.
    const csPrograms = fixtureCustomShowPrograms(customShowId, 4, oneHour);
    const csSeed = 919;
    const csExpected = drain(
      new CustomProgramShuffleIterator(
        customShowId,
        csPrograms,
        new Random(MersenneTwister19937.seed(csSeed)),
        undefined,
        { stable: true },
      ),
      10,
    );
    const csStepped: string[] = [];
    let csSnap: ProgramIteratorSnapshot | undefined;
    for (let i = 0; i < 10; i++) {
      const stepIt = new CustomProgramShuffleIterator(
        customShowId,
        csPrograms,
        new Random(MersenneTwister19937.seed(csSeed + i)),
        csSnap,
        { stable: true },
      );
      csStepped.push(...drain(stepIt, 1));
      csSnap = roundTripSnapshot(stepIt.snapshot());
    }
    expect(csStepped).toEqual(csExpected);
  });
});
