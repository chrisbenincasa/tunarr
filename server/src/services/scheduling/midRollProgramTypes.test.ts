import type {
  MidRollConfig,
  RandomSlotSchedule,
  TimeSlotSchedule,
} from '@tunarr/types/api';
import dayjs from 'dayjs';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { ProgramType } from '../../db/schema/Program.ts';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import { RandomSlotScheduler } from './RandomSlotsService.ts';
import type { SlotSchedulerProgram } from './slotSchedulerUtil.ts';
import { scheduleTimeSlots } from './TimeSlotService.ts';

const oneMin = 60 * 1000;
const midnight = dayjs('2024-01-01T00:00:00.000Z');
const customShowId = randomUUID();
const smartCollectionId = randomUUID();
const fillerListId = randomUUID();

function program(
  uuid: string,
  type: ProgramType,
  durationMs: number,
  parents: Partial<SlotSchedulerProgram> = {},
): SlotSchedulerProgram {
  return {
    ...createFakeProgramOrm({ uuid, type, duration: durationMs }),
    parentFillerLists: [],
    parentCustomShows: [],
    parentSmartCollections: [],
    ...parents,
  };
}

// The movie and the episode share a playlist and a smart collection.
const programs: SlotSchedulerProgram[] = [
  program('movie', 'movie', 25 * oneMin, {
    parentCustomShows: [{ customShowId, index: 0 }],
    parentSmartCollections: [smartCollectionId],
  }),
  program('episode', 'episode', 25 * oneMin, {
    parentCustomShows: [{ customShowId, index: 1 }],
    parentSmartCollections: [smartCollectionId],
  }),
  program('ad', 'other_video', 30 * 1000, {
    parentFillerLists: [fillerListId],
  }),
];

const sources = {
  'custom show': { type: 'custom-show' as const, customShowId },
  'smart collection': { type: 'smart-collection' as const, smartCollectionId },
};

type Source = (typeof sources)[keyof typeof sources];

function slotFor(source: Source, programTypes: MidRollConfig['programTypes']) {
  return {
    id: randomUUID(),
    ...source,
    order: 'next' as const,
    direction: 'asc' as const,
    filler: [
      {
        types: ['mid' as const],
        fillerListId,
        fillerOrder: 'uniform' as const,
      },
    ],
    midRoll: {
      strategy: 'eager' as const,
      breakRule: { type: 'fixed_interval' as const, intervalMs: 10 * oneMin },
      breakDurationMs: oneMin,
      maxBreaks: 0,
      minProgramDurationMs: 0,
      tailBufferMs: 0,
      programTypes,
    },
  };
}

async function scheduleTime(
  source: Source,
  programTypes: MidRollConfig['programTypes'],
) {
  const schedule: TimeSlotSchedule = {
    type: 'time',
    period: 'day',
    maxDays: 1,
    flexPreference: 'end',
    padMs: 30 * oneMin,
    latenessMs: 0,
    overflow: { type: 'duration', maxMs: 0 },
    timeZoneOffset: 0,
    slots: [{ ...slotFor(source, programTypes), startTime: 0 }],
  };
  return scheduleTimeSlots(schedule, programs, [42], undefined, midnight);
}

async function scheduleRandom(
  source: Source,
  programTypes: MidRollConfig['programTypes'],
) {
  const schedule: RandomSlotSchedule = {
    type: 'random',
    flexPreference: 'end',
    maxDays: 1,
    padMs: 1,
    padStyle: 'episode',
    randomDistribution: 'uniform',
    lockWeights: false,
    slots: [
      {
        ...slotFor(source, programTypes),
        weight: 100,
        cooldownMs: 0,
        durationSpec: { type: 'dynamic', programCount: 1 },
      },
    ],
  };
  return new RandomSlotScheduler(schedule).generateSchedule(
    programs,
    [42],
    0,
    midnight,
  );
}

// The programs that mid-roll breaks split into segments.
function splitPrograms(
  lineup: Awaited<ReturnType<typeof scheduleTime>>['lineup'],
) {
  const split = lineup.flatMap((item) =>
    (item.type === 'content' || item.type === 'custom') &&
    (item.startOffsetMs ?? 0) > 0
      ? [item.id]
      : [],
  );
  return [...new Set(split)].sort();
}

describe.each([
  ['time slots', scheduleTime],
  ['random slots', scheduleRandom],
])('mid-roll program types in %s', (_, schedule) => {
  describe.each(Object.entries(sources))('with a %s', (_, source) => {
    test.each([
      { programTypes: ['movie' as const], expected: ['movie'] },
      { programTypes: ['episode' as const], expected: ['episode'] },
      { programTypes: ['track' as const], expected: [] },
      { programTypes: [], expected: ['episode', 'movie'] },
      { programTypes: undefined, expected: ['episode', 'movie'] },
    ])(
      'programTypes $programTypes splits $expected',
      async ({ programTypes, expected }) => {
        const { lineup } = await schedule(source, programTypes);
        expect(splitPrograms(lineup)).toEqual(expected);
      },
    );
  });
});
