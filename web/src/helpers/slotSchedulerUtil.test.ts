import type { ChannelProgram } from '@tunarr/types';
import type { RandomSlotSchedule, TimeSlotSchedule } from '@tunarr/types/api';
import 'dayjs/locale/ar';
import 'dayjs/locale/de';
import 'dayjs/locale/en-gb';
import 'dayjs/locale/es';
import 'dayjs/locale/it';
import 'dayjs/locale/zh-cn';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { ProgramOption } from './slotSchedulerUtil.ts';
import {
  customShowAvailability,
  formatTimeSlotStart,
  initialRebuildEachCycle,
  isSelectableForNewSlot,
  isStartTimeLocked,
  linkedSlotCountFor,
  nextSlotStartTime,
  OneDayMillis,
  slotDayOfWeek,
  slotPeriodMillis,
  slotScheduleSaveRequest,
  slotsForDayColumn,
  timeSlotStartDate,
  unavailableCustomShowSlotIndexes,
  withSlotDayOfWeek,
  withSlotTimeOfDay,
} from './slotSchedulerUtil.ts';

const customShow = (
  customShowId: string,
  schedulableProgramCount: number,
): ProgramOption => ({
  type: 'custom-show',
  customShowId,
  schedulableProgramCount,
  value: `custom-show.${customShowId}`,
  description: customShowId,
});

const flex: ProgramOption = {
  type: 'flex',
  value: 'flex',
  description: 'Flex',
};

const options: ProgramOption[] = [
  flex,
  customShow('full', 3),
  customShow('empty', 0),
];

describe('isSelectableForNewSlot', () => {
  test('offers custom shows that have content', () => {
    expect(isSelectableForNewSlot(customShow('full', 3))).toBe(true);
  });

  test('withholds custom shows without content', () => {
    expect(isSelectableForNewSlot(customShow('empty', 0))).toBe(false);
  });

  test('offers other programming types regardless of count', () => {
    expect(isSelectableForNewSlot(flex)).toBe(true);
  });
});

describe('customShowAvailability', () => {
  test.each([
    ['full', 'available'],
    ['empty', 'empty'],
    ['deleted', 'missing'],
  ])('reports %s as %s', (customShowId, expected) => {
    expect(customShowAvailability(options, customShowId)).toBe(expected);
  });
});

describe('unavailableCustomShowSlotIndexes', () => {
  test('finds custom-show slots whose show is empty or deleted', () => {
    const slots = [
      { type: 'show', showId: 'show-1' },
      { type: 'custom-show', customShowId: 'full' },
      { type: 'custom-show', customShowId: 'empty' },
      { type: 'custom-show', customShowId: 'deleted' },
      { type: 'flex' },
    ];

    expect(unavailableCustomShowSlotIndexes(slots, options)).toEqual([2, 3]);
  });

  test('returns nothing when every custom show has content', () => {
    const slots = [{ type: 'custom-show', customShowId: 'full' }];

    expect(unavailableCustomShowSlotIndexes(slots, options)).toEqual([]);
  });
});

const HOUR = 60 * 60 * 1000;
const at = (startTime: number) => ({ startTime });

describe('slotPeriodMillis', () => {
  test('a day is 24 hours, a week is seven of them', () => {
    expect(slotPeriodMillis('day')).toBe(OneDayMillis);
    expect(slotPeriodMillis('week')).toBe(7 * OneDayMillis);
  });
});

describe('slotsForDayColumn', () => {
  test('a daily schedule has one column, so every slot is relevant', () => {
    const slots = [at(0), at(5 * HOUR), at(23 * HOUR)];
    expect(slotsForDayColumn(slots, 'day', 0)).toEqual(slots);
  });

  test('a weekly schedule keeps only the slots inside the requested day', () => {
    const slots = [at(0), at(OneDayMillis + HOUR), at(2 * OneDayMillis)];
    expect(slotsForDayColumn(slots, 'week', 1)).toEqual([
      at(OneDayMillis + HOUR),
    ]);
  });

  test('a weekly day with no slots yields nothing', () => {
    expect(slotsForDayColumn([at(0)], 'week', 3)).toEqual([]);
  });
});

describe('slotDayOfWeek', () => {
  test('reads the day a weekly offset encodes', () => {
    expect(slotDayOfWeek(0)).toBe(0);
    expect(slotDayOfWeek(23 * HOUR)).toBe(0);
    expect(slotDayOfWeek(OneDayMillis)).toBe(1);
    expect(slotDayOfWeek(3 * OneDayMillis + 5 * HOUR)).toBe(3);
  });
});

describe('withSlotDayOfWeek', () => {
  test('moves a slot between days and keeps its time', () => {
    const wednesdayAt6 = 3 * OneDayMillis + 6 * HOUR;
    expect(withSlotDayOfWeek(wednesdayAt6, 5)).toBe(
      5 * OneDayMillis + 6 * HOUR,
    );
  });

  test('day zero strips the day entirely', () => {
    expect(withSlotDayOfWeek(4 * OneDayMillis + 2 * HOUR, 0)).toBe(2 * HOUR);
  });
});

describe('withSlotTimeOfDay', () => {
  test('sets the time of day on a same-day slot', () => {
    expect(withSlotTimeOfDay(0, 5, 50, 'day')).toBe(5 * HOUR + 50 * 60 * 1000);
  });

  test('keeps the day a weekly offset encodes', () => {
    const tuesday = 2 * OneDayMillis;
    expect(withSlotTimeOfDay(tuesday, 9, 0, 'week')).toBe(
      2 * OneDayMillis + 9 * HOUR,
    );
  });
});

describe('nextSlotStartTime', () => {
  test('an empty daily schedule starts at midnight', () => {
    expect(nextSlotStartTime([], 'day', 0)).toBe(0);
  });

  test('an empty weekly column starts at the top of its day', () => {
    expect(nextSlotStartTime([], 'week', 4)).toBe(4 * OneDayMillis);
  });

  test('otherwise it is an hour after the latest slot', () => {
    expect(nextSlotStartTime([0, 2 * HOUR, HOUR], 'day', 0)).toBe(3 * HOUR);
  });
});

// The two defects that produced a daily slot at 29h50m in the field.
describe('offsets stay inside the schedule period', () => {
  test('adding past the end of a day wraps instead of running on', () => {
    expect(nextSlotStartTime([23 * HOUR], 'day', 0)).toBe(0);
  });

  test('repeatedly adding to a daily schedule never leaves the day', () => {
    const starts: number[] = [];
    for (let i = 0; i < 30; i++) {
      starts.push(nextSlotStartTime(starts, 'day', 0));
    }
    expect(Math.max(...starts)).toBeLessThan(OneDayMillis);
  });

  test('adding past the end of a week wraps too', () => {
    expect(nextSlotStartTime([7 * OneDayMillis - HOUR], 'week', 6)).toBe(0);
  });

  test('a daily schedule has no day component to preserve', () => {
    // 24h with the time set to 05:50 is how 107400000 was produced.
    expect(withSlotTimeOfDay(OneDayMillis, 5, 50, 'day')).toBe(
      5 * HOUR + 50 * 60 * 1000,
    );
  });

  test('a weekly schedule still keeps its day', () => {
    expect(withSlotTimeOfDay(2 * OneDayMillis, 9, 0, 'week')).toBe(
      2 * OneDayMillis + 9 * HOUR,
    );
  });
});

describe('initialRebuildEachCycle', () => {
  test('a new slot schedule rebuilds', () => {
    expect(initialRebuildEachCycle({}, false)).toBe(true);
  });

  test('an existing schedule keeps its setting', () => {
    expect(
      initialRebuildEachCycle({ schedule: {}, rebuildEachCycle: false }, false),
    ).toBe(false);
    expect(
      initialRebuildEachCycle({ schedule: {}, rebuildEachCycle: true }, false),
    ).toBe(true);
  });

  test('an existing schedule without the field stays off', () => {
    expect(initialRebuildEachCycle({ schedule: {} }, false)).toBe(false);
  });

  test('an on-demand channel never rebuilds', () => {
    expect(initialRebuildEachCycle({}, true)).toBe(false);
    expect(
      initialRebuildEachCycle({ schedule: {}, rebuildEachCycle: true }, true),
    ).toBe(false);
  });
});

describe('slotScheduleSaveRequest', () => {
  const showId = '22222222-2222-4222-8222-222222222222';
  const otherShowId = '33333333-3333-4333-8333-333333333333';

  const timeSchedule: TimeSlotSchedule = {
    type: 'time',
    flexPreference: 'distribute',
    latenessMs: 0,
    maxDays: 7,
    overflow: { type: 'duration', maxMs: 0 },
    padMs: 0,
    period: 'day',
    slots: [
      {
        type: 'custom-show',
        customShowId: showId,
        order: 'next',
        direction: 'asc',
        id: '44444444-4444-4444-8444-444444444444',
        startTime: 0,
      },
    ],
    timeZoneOffset: 0,
  };

  const randomSchedule: RandomSlotSchedule = {
    type: 'random',
    flexPreference: 'distribute',
    maxDays: 7,
    padMs: 0,
    padStyle: 'slot',
    slots: [],
    randomDistribution: 'uniform',
    lockWeights: false,
  };

  const custom = (id: string, customShowId: string): ChannelProgram => ({
    type: 'custom',
    id,
    customShowId,
    index: 0,
    duration: 1000,
  });

  const lineup: ChannelProgram[] = [
    custom('in-slot', showId),
    custom('other-show', otherShowId),
    { type: 'flex', duration: 1000 },
  ];

  test('sends the schedule with the rebuild setting the user chose', () => {
    const seed = { seed: [1, 2], discardCount: 3 };

    expect(slotScheduleSaveRequest(timeSchedule, lineup, seed, false)).toEqual({
      type: 'time',
      schedule: timeSchedule,
      programs: ['in-slot'],
      seed: [1, 2],
      discardCount: 3,
      rebuildEachCycle: false,
    });
    expect(
      slotScheduleSaveRequest(timeSchedule, lineup, undefined, true)
        .rebuildEachCycle,
    ).toBe(true);
  });

  test('tags a random schedule as random', () => {
    expect(
      slotScheduleSaveRequest(randomSchedule, lineup, undefined, true),
    ).toMatchObject({
      type: 'random',
      schedule: randomSchedule,
      rebuildEachCycle: true,
    });
  });
});

describe('isStartTimeLocked', () => {
  test('a new channel always sets its own start time', () => {
    expect(isStartTimeLocked(true, false, false)).toBe(false);
  });

  test('an existing channel waits for its schedule to load', () => {
    expect(isStartTimeLocked(false, false, false)).toBe(true);
  });

  test('a loaded schedule locks the start time only while it rebuilds', () => {
    expect(isStartTimeLocked(false, true, false)).toBe(false);
    expect(isStartTimeLocked(false, true, true)).toBe(true);
  });
});

describe('linkedSlotCountFor', () => {
  test('returns 1 for unlinked or non-linkable slots and counts shared group members', () => {
    const showA = {
      id: '00000000-0000-4000-8000-000000000001',
      type: 'show' as const,
      showId: 'show-1',
      order: 'next' as const,
      direction: 'asc' as const,
      seasonFilter: [],
      seasonExcludeFilter: [],
      iterationGroup: 'group-1',
    };
    const showB = {
      ...showA,
      id: '00000000-0000-4000-8000-000000000002',
      iterationGroup: 'group-1',
    };
    const unlinked = {
      ...showA,
      id: '00000000-0000-4000-8000-000000000003',
      iterationGroup: undefined,
    };
    const flex = { type: 'flex' as const };
    const slots = [showA, showB, unlinked, flex];

    expect(linkedSlotCountFor(slots, showA)).toBe(2);
    expect(linkedSlotCountFor(slots, unlinked)).toBe(1);
    expect(linkedSlotCountFor(slots, flex)).toBe(1);
  });

  test('ignores a link group saved on filler slots', () => {
    const filler = {
      id: '00000000-0000-4000-8000-000000000004',
      type: 'filler' as const,
      fillerListId: '00000000-0000-4000-8000-000000000005',
      order: 'shuffle_prefer_short' as const,
      durationWeighting: 'linear' as const,
      decayFactor: 0.5,
      recoveryFactor: 0.05,
      iterationGroup: 'group-1',
    };
    const other = { ...filler, id: '00000000-0000-4000-8000-000000000006' };

    expect(linkedSlotCountFor([filler, other], filler)).toBe(1);
  });
});

describe('formatTimeSlotStart', () => {
  const hour = 60 * 60 * 1000;
  // Offsets count from Sunday 00:00, like stored weekly slots.
  const sundayAtEight = 8 * hour;
  const tuesdayAtEight = 2 * OneDayMillis + 8 * hour;

  test('labels a weekly slot with its own day in Italian', () => {
    expect(formatTimeSlotStart('it', 'week', tuesdayAtEight)).toBe(
      'Martedì 08:00',
    );
    // The slot linking menu uses the short name.
    expect(formatTimeSlotStart('it', 'week', tuesdayAtEight, 'short')).toBe(
      'Mar 08:00',
    );
  });

  // Languages whose week doesn't start on Sunday must still read offset 0
  // as Sunday.
  test.each([
    ['it', 'Domenica 08:00'],
    ['zh-cn', '星期日 08:00'],
    ['es', 'Domingo 8:00'],
    ['en-gb', 'Sunday 08:00'],
    ['de', 'Sonntag 08:00'],
    ['ar', 'الأحد 08:00'],
  ])('labels a Sunday slot as Sunday in %s', (locale, label) => {
    expect(formatTimeSlotStart(locale, 'week', sundayAtEight)).toBe(label);
  });

  test('labels a weekly slot in US English', () => {
    expect(formatTimeSlotStart('en', 'week', tuesdayAtEight, 'short')).toBe(
      'Tue 8:00 AM',
    );
  });

  test('shows only the time for a daily slot', () => {
    expect(formatTimeSlotStart('it', 'day', 20 * hour + 30 * 60 * 1000)).toBe(
      '20:30',
    );
  });

  describe('in a week with a DST change', () => {
    beforeAll(() => {
      vi.stubEnv('TZ', 'America/New_York');
      vi.useFakeTimers({ toFake: ['Date'] });
    });

    afterAll(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    test('runs in a time zone with DST', () => {
      // Guards the tests below: they only prove something if TZ applied.
      expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(300);
      expect(new Date(2026, 6, 15).getTimezoneOffset()).toBe(240);
    });

    test('keeps the time in the spring-forward week', () => {
      // Clocks went forward on Sunday, March 8 2026.
      vi.setSystemTime(new Date(2026, 2, 10, 12));
      expect(formatTimeSlotStart('en', 'week', OneDayMillis + 8 * hour)).toBe(
        'Monday 8:00 AM',
      );
    });

    test('keeps the day and time in the fall-back week', () => {
      // Clocks went back on Sunday, November 1 2026.
      vi.setSystemTime(new Date(2026, 10, 3, 12));
      expect(formatTimeSlotStart('en', 'week', OneDayMillis)).toBe(
        'Monday 12:00 AM',
      );
      expect(formatTimeSlotStart('en', 'week', OneDayMillis + 8 * hour)).toBe(
        'Monday 8:00 AM',
      );
    });

    test('keeps the time of a daily slot on the DST change day', () => {
      vi.setSystemTime(new Date(2026, 2, 8, 12));
      expect(formatTimeSlotStart('en', 'day', 20 * hour)).toBe('8:00 PM');
    });
  });
});

describe('timeSlotStartDate', () => {
  test('puts a weekly slot on its own weekday', () => {
    const start = timeSlotStartDate('week', 2 * OneDayMillis + 8 * HOUR);
    expect(start.day()).toBe(2);
    expect(start.hour()).toBe(8);
  });

  // The slot editor's time picker shows this date and saves its hour and
  // minute back with `withSlotTimeOfDay`, so the round trip must not move.
  describe('in a week with a DST change', () => {
    const roundTrip = (period: 'day' | 'week', startTime: number) => {
      const start = timeSlotStartDate(period, startTime);
      return withSlotTimeOfDay(startTime, start.hour(), start.minute(), period);
    };

    beforeAll(() => {
      vi.stubEnv('TZ', 'America/New_York');
      vi.useFakeTimers({ toFake: ['Date'] });
    });

    afterAll(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    test('runs in a time zone with DST', () => {
      expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(300);
      expect(new Date(2026, 6, 15).getTimezoneOffset()).toBe(240);
    });

    test('keeps a weekly slot in the spring-forward week', () => {
      vi.setSystemTime(new Date(2026, 2, 10, 12));
      const monday8am = OneDayMillis + 8 * HOUR;
      expect(timeSlotStartDate('week', monday8am).hour()).toBe(8);
      expect(roundTrip('week', monday8am)).toBe(monday8am);
    });

    test('keeps a weekly slot in the fall-back week', () => {
      vi.setSystemTime(new Date(2026, 10, 3, 12));
      expect(roundTrip('week', OneDayMillis)).toBe(OneDayMillis);
    });

    test('keeps a daily slot on the DST change day', () => {
      vi.setSystemTime(new Date(2026, 2, 8, 12));
      expect(roundTrip('day', 20 * HOUR)).toBe(20 * HOUR);
    });
  });
});
