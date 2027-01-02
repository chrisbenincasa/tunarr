import type {
  MidRollConfig,
  RandomSlotSchedule,
  TimeSlotSchedule,
} from '@tunarr/types/api';
import { randomUUID } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import type { CustomShowDB } from '../../db/CustomShowDB.ts';
import type { FillerDB } from '../../db/FillerListDB.ts';
import type { IChannelDB } from '../../db/interfaces/IChannelDB.ts';
import type { ProgramDB } from '../../db/ProgramDB.ts';
import type { SmartCollectionsDB } from '../../db/SmartCollectionsDB.ts';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import type { SmartCollectionMaterializer } from '../SmartCollectionMaterializer.ts';
import type { ChapterInfo } from './midRollBreakRules.ts';
import { SlotSchedulerService } from './RandomSlotSchedulerService.ts';
import { SlotSchedulerHelper } from './SlotSchedulerHelper.ts';
import { TimeSlotSchedulerService } from './TimeSlotSchedulerService.ts';

const oneMin = 60 * 1000;
const startTime = Date.UTC(2024, 0, 1);
const customShowId = randomUUID();
const fillerListId = randomUUID();

const movie = createFakeProgramOrm({
  uuid: randomUUID(),
  type: 'movie',
  duration: 50 * oneMin,
});
const commercial = createFakeProgramOrm({
  uuid: randomUUID(),
  type: 'other_video',
  duration: 30 * 1000,
});

const chapters: ChapterInfo[] = [
  { chapterType: 'chapter', startTime: 0, endTime: 13 * oneMin },
  { chapterType: 'chapter', startTime: 13 * oneMin, endTime: 31 * oneMin },
  { chapterType: 'chapter', startTime: 31 * oneMin, endTime: 50 * oneMin },
];

const chaptersRule: MidRollConfig['breakRule'] = {
  type: 'chapters',
  chapterTypes: ['chapter'],
  selection: 'spread',
};

function makeHelper() {
  const getChaptersByProgramIds = vi
    .fn()
    .mockResolvedValue(new Map([[movie.uuid, chapters]]));
  const helper = new SlotSchedulerHelper(
    {
      getShowPrograms: vi.fn().mockResolvedValue([movie]),
    } as unknown as CustomShowDB,
    {
      getFillerPrograms: vi.fn().mockResolvedValue([commercial]),
    } as unknown as FillerDB,
    {
      getProgramsByIds: vi.fn().mockResolvedValue([]),
      getChaptersByProgramIds,
    } as unknown as ProgramDB,
    {} as unknown as SmartCollectionsDB,
    {} as unknown as IChannelDB,
    {
      materialize: vi.fn().mockResolvedValue({}),
    } as unknown as SmartCollectionMaterializer,
  );
  return { helper, getChaptersByProgramIds };
}

function customShowSlot(breakRule: MidRollConfig['breakRule']) {
  return {
    id: randomUUID(),
    type: 'custom-show' as const,
    customShowId,
    order: 'next' as const,
    direction: 'asc' as const,
    filler: [
      {
        types: ['mid' as const],
        fillerListId,
        fillerSourceType: 'collection' as const,
        fillerOrder: 'uniform' as const,
      },
    ],
    midRoll: {
      breakRule,
      breakDurationMs: oneMin,
      maxBreaks: 0,
      minProgramDurationMs: 0,
      tailBufferMs: 0,
      strategy: 'eager' as const,
    },
  };
}

function scheduleTime(
  helper: SlotSchedulerHelper,
  breakRule: MidRollConfig['breakRule'],
) {
  const schedule: TimeSlotSchedule = {
    type: 'time',
    period: 'day',
    maxDays: 1,
    flexPreference: 'end',
    padMs: 60 * oneMin,
    latenessMs: 0,
    overflow: { type: 'duration', maxMs: 0 },
    timeZoneOffset: 0,
    slots: [{ ...customShowSlot(breakRule), startTime: 0 }],
  };
  return new TimeSlotSchedulerService(helper).schedule({
    type: 'programs',
    programIds: [],
    schedule,
    seed: [42],
    startTime,
  });
}

function scheduleRandom(
  helper: SlotSchedulerHelper,
  breakRule: MidRollConfig['breakRule'],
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
        ...customShowSlot(breakRule),
        weight: 100,
        cooldownMs: 0,
        durationSpec: { type: 'dynamic', programCount: 1 },
      },
    ],
  };
  return new SlotSchedulerService(helper).schedule({
    type: 'programs',
    programIds: [],
    schedule,
    seed: [42],
    startTime,
  });
}

describe.each([
  ['time slots', scheduleTime],
  ['random slots', scheduleRandom],
])('chapter mid-roll breaks in %s', (_, schedule) => {
  test('split the program where its chapters end', async () => {
    const { helper } = makeHelper();
    const { lineup } = await schedule(helper, chaptersRule);

    const segments = lineup
      .filter((item) => item.type === 'custom' && item.id === movie.uuid)
      .slice(0, 3);
    expect(segments).toMatchObject([
      { startOffsetMs: 0, duration: 13 * oneMin },
      { startOffsetMs: 13 * oneMin, duration: 18 * oneMin },
      { startOffsetMs: 31 * oneMin, duration: 19 * oneMin },
    ]);
  });

  test('do not load chapters for the timed rules', async () => {
    const { helper, getChaptersByProgramIds } = makeHelper();
    await schedule(helper, {
      type: 'fixed_interval',
      intervalMs: 20 * oneMin,
    });
    expect(getChaptersByProgramIds).not.toHaveBeenCalled();
  });

  test('scope chapter loading to programs in chapter slots with mid filler', async () => {
    const { helper, getChaptersByProgramIds } = makeHelper();
    await schedule(helper, chaptersRule);
    expect(getChaptersByProgramIds).toHaveBeenCalledWith([movie.uuid]);
  });
});

describe('loadMidRollChapters', () => {
  test('skips loading when a chapter slot has no mid filler', async () => {
    const { helper, getChaptersByProgramIds } = makeHelper();
    const slot = { ...customShowSlot(chaptersRule), filler: [] };
    const result = await helper.loadMidRollChapters(
      [slot],
      [
        {
          ...movie,
          parentCustomShows: [{ customShowId, index: 0 }],
          parentFillerLists: [],
          parentSmartCollections: [],
        },
        {
          ...commercial,
          parentCustomShows: [],
          parentFillerLists: [fillerListId],
          parentSmartCollections: [],
        },
      ],
    );
    expect(result).toBeUndefined();
    expect(getChaptersByProgramIds).not.toHaveBeenCalled();
  });

  test('respects programTypes when filtering chapter candidates', async () => {
    const { helper, getChaptersByProgramIds } = makeHelper();
    const baseSlot = customShowSlot(chaptersRule);
    const slot = {
      ...baseSlot,
      midRoll: {
        ...baseSlot.midRoll,
        programTypes: ['episode' as const],
      },
    };
    const result = await helper.loadMidRollChapters(
      [slot],
      [
        {
          ...movie,
          parentCustomShows: [{ customShowId, index: 0 }],
          parentFillerLists: [],
          parentSmartCollections: [],
        },
      ],
    );
    expect(result).toBeUndefined();
    expect(getChaptersByProgramIds).not.toHaveBeenCalled();
  });
});
