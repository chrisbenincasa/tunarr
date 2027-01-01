import { isNonEmptyString } from '@/helpers/util.ts';
import type { TimeSlotViewModel } from '@/model/TimeSlotModels.ts';
import type {
  ChannelProgram,
  CondensedChannelProgram,
  ContentProgram,
} from '@tunarr/types';
import { seq } from '@tunarr/shared/util';
import type {
  BaseSlot,
  OverflowConfig,
  RandomSlot,
  RandomSlotSchedule,
  TimeSlotSchedule,
  UpdateChannelProgrammingRequest,
} from '@tunarr/types/api';
import { slotIsLinkable } from '@tunarr/types/api';
import { msg } from '@lingui/core/macro';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import relativeTime from 'dayjs/plugin/relativeTime';
import { filter, some, upperFirst } from 'lodash-es';
import type { StrictExclude, StrictExtract } from 'ts-essentials';
import type {
  DropdownOption,
  TranslatableDropdownOption,
} from './DropdownOption.ts';
import { extractProgramGrandparent } from './programUtil.ts';

dayjs.extend(duration);
dayjs.extend(localizedFormat);
dayjs.extend(relativeTime);

export type CustomShowProgramOption = DropdownOption<string> & {
  type: 'custom-show';
  customShowId: string;
  // Members the server can schedule, i.e. those with a positive duration.
  schedulableProgramCount: number;
};

export type RedirectProgramOption = DropdownOption<string> & {
  type: 'redirect';
  channelId: string;
  channelName: string;
};

export type ShowProgramOption = DropdownOption<string> & {
  type: 'show';
  showId: string;
};

export type FillerProgramOption = DropdownOption<string> & {
  type: 'filler';
  fillerListId: string;
  programCount: number;
};

export type SmartCollectionOption = DropdownOption<string> & {
  type: 'smart-collection';
  collectionId: string;
};

export type ProgramOption =
  | (DropdownOption<string> & {
      type: 'flex';
    })
  | CustomShowProgramOption
  | RedirectProgramOption
  | ShowProgramOption
  | FillerProgramOption
  | SmartCollectionOption;

export type ProgramOptionType = ProgramOption['type'];

// TODO: This is duped with the shared package, put it somewhere better
export type SlotId =
  | `show.${string}`
  | `custom-show.${string}`
  | `filler.${string}`
  | `redirect.${string}`
  | `flex`
  | `smart-collection.${string}`;

export const padOptions: TranslatableDropdownOption<number>[] = [
  { value: 1, description: msg`Do not pad` },
  { value: 5 * 60 * 1000, description: msg`0:00, 0:05, 0:10, ..., 0:55` },
  { value: 10 * 60 * 1000, description: msg`0:00, 0:10, 0:20, ..., 0:50` },
  { value: 15 * 60 * 1000, description: msg`0:00, 0:15, 0:30, ..., 0:45` },
  { value: 30 * 60 * 1000, description: msg`0:00, 0:30` },
  { value: 1 * 60 * 60 * 1000, description: msg`0:00` },
];

export const flexOptions: TranslatableDropdownOption<'end' | 'distribute'>[] = [
  { value: 'distribute', description: msg`Between videos` },
  { value: 'end', description: msg`End of the slot` },
];

// dayjs humanize() would run once at import, before the UI locale loads, so
// these labels are Lingui messages instead.
export const latenessOptions: TranslatableDropdownOption<number>[] = [
  ...(
    [
      [dayjs.duration(5, 'minutes'), msg`5 minutes`],
      [dayjs.duration(10, 'minutes'), msg`10 minutes`],
      [dayjs.duration(15, 'minutes'), msg`15 minutes`],
      [dayjs.duration(30, 'minutes'), msg`30 minutes`],
      [dayjs.duration(1, 'hour'), msg`1 hour`],
      [dayjs.duration(2, 'hours'), msg`2 hours`],
      [dayjs.duration(4, 'hours'), msg`4 hours`],
      [dayjs.duration(8, 'hours'), msg`8 hours`],
    ] as const
  ).map(([dur, description]) => ({
    value: dur.asMilliseconds(),
    description,
  })),
  { value: 0, description: msg`Do not allow` },
  {
    value: dayjs.duration(1, 'day').asMilliseconds(),
    description: msg`Any amount`,
  },
];

export const overflowOptions: TranslatableDropdownOption<string>[] = [
  { value: '0', description: msg`Do not allow` },
  { value: String(5 * 60 * 1000), description: msg`5 minutes` },
  { value: String(10 * 60 * 1000), description: msg`10 minutes` },
  { value: String(15 * 60 * 1000), description: msg`15 minutes` },
  { value: String(30 * 60 * 1000), description: msg`30 minutes` },
  { value: String(60 * 60 * 1000), description: msg`1 hour` },
  { value: String(2 * 60 * 60 * 1000), description: msg`2 hours` },
  { value: 'oneExtra', description: msg`One extra item` },
];

export function overflowToDropdownValue(config: OverflowConfig): string {
  return config.type === 'oneExtra' ? 'oneExtra' : String(config.maxMs);
}

export function dropdownValueToOverflow(value: string): OverflowConfig {
  return value === 'oneExtra'
    ? { type: 'oneExtra' }
    : { type: 'duration', maxMs: Number(value) };
}

export const lineupItemAppearsInSchedule = (
  slots: BaseSlot[],
  item: ChannelProgram,
) => {
  return some(slots, (slot) => {
    switch (slot.type) {
      case 'custom-show':
        return (
          item.type === 'custom' && item.customShowId === slot.customShowId
        );
      case 'filler':
        return (
          item.type === 'filler' && item.fillerListId === slot.fillerListId
        );
      case 'redirect':
        return item.type === 'redirect';
      case 'flex':
        return item.type === 'flex';
      case 'smart-collection':
        return true;
      case 'show': {
        const showTitle = slot.showId;
        return (
          item.type === 'content' &&
          item.program.type === 'episode' &&
          showTitle ===
            (extractProgramGrandparent(item.program)?.uuid ??
              extractProgramGrandparent(item.program)?.title)
        );
      }
    }
  });
};

export const slotOptionIsScheduled = (
  slots: BaseSlot[],
  option: ProgramOption,
) => {
  switch (option.type) {
    case 'flex':
      return true;
    case 'custom-show':
      return some(
        slots,
        (slot) =>
          slot.type === 'custom-show' &&
          slot.customShowId === option.customShowId,
      );
    case 'redirect':
      return true;
    case 'show':
      return some(
        slots,
        (slot) => slot.type === 'show' && slot.showId === option.showId,
      );
    case 'filler':
      return true;
    case 'smart-collection':
      return slots.some(
        (slot) =>
          slot.type === 'smart-collection' &&
          slot.smartCollectionId === option.collectionId,
      );
  }
};
export const OneDayMillis = dayjs.duration(1, 'day').asMilliseconds();
export const OneWeekMillis = dayjs.duration(1, 'week').asMilliseconds();

const OneHourMillis = dayjs.duration(1, 'hour').asMilliseconds();

export type SlotPeriod = 'day' | 'week';

/** Milliseconds spanned by one repetition of a schedule. */
export function slotPeriodMillis(period: SlotPeriod): number {
  return period === 'week' ? OneWeekMillis : OneDayMillis;
}

/**
 * The slots an "add slot" control should consider. A weekly schedule shows one
 * column per day and only the slots in that column are relevant; a daily
 * schedule has a single column, so every slot is.
 */
export function slotsForDayColumn<T extends { startTime: number }>(
  slots: readonly T[],
  period: SlotPeriod,
  dayOffset: number,
): readonly T[] {
  if (period !== 'week') {
    return slots;
  }
  const start = OneDayMillis * dayOffset;
  const end = start + OneDayMillis;
  return slots.filter(
    (slot) => slot.startTime >= start && slot.startTime < end,
  );
}

/**
 * Offset for a newly added slot: an hour after the latest one already present,
 * or the start of the column when there are none.
 */
export function nextSlotStartTime(
  existingStartTimes: readonly number[],
  period: SlotPeriod,
  dayOffset: number,
): number {
  if (existingStartTimes.length > 0) {
    // Wrap rather than run past the end of the period. Building an hourly day
    // takes 24 additions, and the 25th used to land on exactly 24h -- an offset
    // the scheduler cannot match, which either throws or collapses the channel
    // into a single flex block.
    return (
      (Math.max(...existingStartTimes) + OneHourMillis) %
      slotPeriodMillis(period)
    );
  }
  return period === 'week' ? OneDayMillis * dayOffset : 0;
}

/** The day index a weekly slot offset encodes. */
export function slotDayOfWeek(startTime: number): number {
  return Math.floor(startTime / OneDayMillis);
}

/** Move a slot to another day of the week, keeping its time of day. */
export function withSlotDayOfWeek(
  startTime: number,
  dayOfWeek: number,
): number {
  return (startTime % OneDayMillis) + dayOfWeek * OneDayMillis;
}

/**
 * Set a slot's time of day, keeping the day a weekly offset encodes.
 *
 * Only a weekly schedule has a day to keep. Carrying one over in a daily
 * schedule is how a slot ends up at an offset outside its own period, and the
 * editor hides the day control in that mode, so nothing on screen would show
 * what happened.
 */
export function withSlotTimeOfDay(
  startTime: number,
  hours: number,
  minutes: number,
  period: SlotPeriod,
): number {
  const dayOfWeek = period === 'week' ? slotDayOfWeek(startTime) : 0;
  const timeOfDay = dayjs.duration({ hours, minutes }).asMilliseconds();
  return timeOfDay + dayOfWeek * OneDayMillis;
}

/**
 * A slot's start as a date, for labels and time pickers.
 *
 * A slot offset is a wall-clock day and time counted from Sunday 00:00, not
 * an elapsed duration. Adding it to the start of the current week would shift
 * the time by an hour in a week with a DST change, and `startOf('week')`
 * starts on Monday in most locales, which moved every slot to the next day.
 * So the date falls on a fixed week instead: January 7, 2024 is a Sunday,
 * and no time zone changes its clocks that week.
 */
export function timeSlotStartDate(period: SlotPeriod, startTime: number) {
  const timeOfDay = dayjs.duration(startTime % OneDayMillis);
  return dayjs(
    new Date(
      2024,
      0,
      7 + (period === 'week' ? slotDayOfWeek(startTime) : 0),
      timeOfDay.hours(),
      timeOfDay.minutes(),
    ),
  );
}

/**
 * Labels a time slot by its start: the time for a daily slot, and the weekday
 * and time for a weekly one, such as "Martedì 08:00" in Italian ("Mar 08:00"
 * with the short name). `locale` is a dayjs locale name, such as the one
 * `useDayjs()().locale()` returns, so the 12/24-hour setting applies.
 */
export function formatTimeSlotStart(
  locale: string,
  period: SlotPeriod,
  startTime: number,
  weekday: 'short' | 'long' = 'long',
): string {
  const start = timeSlotStartDate(period, startTime).locale(locale);
  switch (period) {
    case 'day':
      return start.format('LT');
    case 'week':
      return upperFirst(
        start.format(weekday === 'short' ? 'ddd LT' : 'dddd LT'),
      );
  }
}

type SlotTypeWithOrdering = StrictExclude<
  BaseSlot['type'],
  'redirect' | 'flex'
>;
type SlotWithOrdering = StrictExtract<BaseSlot, { type: SlotTypeWithOrdering }>;

const AlphanumericSortOpt = {
  value: 'alphanumeric',
  description: msg`Alphanumeric`,
} as const;

const ChronologicalSortOpt = {
  value: 'chronological',
  description: msg`Chronological`,
} as const;
const ShuffleSortOpt = {
  value: 'shuffle',
  // "Shuffle" alone is also an action button; this one is an ordering.
  description: msg({ message: 'Shuffle', context: 'slot order' }),
} as const;
const NextEpSortOpt = {
  value: 'next',
  description: msg`Next Episode`,
} as const;
const OrderedShuffleSortOpt = {
  value: 'ordered_shuffle',
  description: msg`Ordered Shuffle`,
} as const;
const ShufflePreferLongSortOpt = {
  value: 'shuffle_prefer_long',
  description: msg`Shuffle (prefer long)`,
  helperText: msg`Shuffles filler items, prefering those with longer duration`,
} as const;
const ShufflePreferShortSortOpt = {
  value: 'shuffle_prefer_short',
  description: msg`Shuffle (prefer short)`,
  helperText: msg`Shuffles filler items, prefering those with shorter duration`,
} as const;
const UniformShuffleSortOpt = {
  value: 'uniform',
  description: msg`Shuffle (uniform)`,
  helperText: msg`Randomizes filler items with no weighting`,
} as const;

export function slotOrderOptions(
  slotProgrammingType: SlotTypeWithOrdering,
): TranslatableDropdownOption<SlotWithOrdering['order']>[] {
  switch (slotProgrammingType) {
    case 'show':
    case 'custom-show':
      return [NextEpSortOpt, OrderedShuffleSortOpt, ShuffleSortOpt];
    case 'filler':
      return [
        ShufflePreferLongSortOpt,
        ShufflePreferShortSortOpt,
        UniformShuffleSortOpt,
      ];
    case 'smart-collection':
      return [
        AlphanumericSortOpt,
        ChronologicalSortOpt,
        ShuffleSortOpt,
        NextEpSortOpt,
        OrderedShuffleSortOpt,
      ];
  }
}

export type CustomShowAvailability = 'available' | 'empty' | 'missing';

// Custom shows load through a suspense query, so an absent option means the
// show was deleted rather than still loading.
export function customShowAvailability(
  programOptions: ProgramOption[],
  customShowId: string,
): CustomShowAvailability {
  const option = programOptions.find(
    (opt): opt is CustomShowProgramOption =>
      opt.type === 'custom-show' && opt.customShowId === customShowId,
  );
  if (option === undefined) {
    return 'missing';
  }
  return option.schedulableProgramCount > 0 ? 'available' : 'empty';
}

// An empty custom show cannot fill a slot, so it is never offered for a new one.
export function isSelectableForNewSlot(option: ProgramOption): boolean {
  return option.type !== 'custom-show' || option.schedulableProgramCount > 0;
}

export function unavailableCustomShowSlotIndexes(
  slots: readonly { type: string; customShowId?: string }[],
  programOptions: ProgramOption[],
): number[] {
  const indexes: number[] = [];
  slots.forEach((slot, index) => {
    if (
      slot.type === 'custom-show' &&
      (slot.customShowId === undefined ||
        customShowAvailability(programOptions, slot.customShowId) !==
          'available')
    ) {
      indexes.push(index);
    }
  });
  return indexes;
}

// A new slot schedule rebuilds each cycle. An existing one keeps its setting,
// and an on-demand channel never rebuilds.
export function initialRebuildEachCycle(
  saved: { schedule?: unknown; rebuildEachCycle?: boolean },
  onDemand: boolean,
): boolean {
  if (onDemand) {
    return false;
  }
  return saved.schedule ? (saved.rebuildEachCycle ?? false) : true;
}

// The server ignores start time edits on a rebuilding channel. The field stays
// locked until the schedule says whether the channel rebuilds, so an edit
// can't silently revert.
export function isStartTimeLocked(
  isNew: boolean,
  scheduleLoaded: boolean,
  rebuilding: boolean,
): boolean {
  return !isNew && (!scheduleLoaded || rebuilding);
}

export type SlotScheduleSaveRequest = StrictExtract<
  UpdateChannelProgrammingRequest,
  { type: 'time' | 'random' }
>;

// The program list holds only programs some slot can air. The server builds
// every cycle from it.
export function slotScheduleSaveRequest(
  schedule: TimeSlotSchedule | RandomSlotSchedule,
  lineup: ChannelProgram[],
  randomState: { seed?: number[]; discardCount?: number } | undefined,
  rebuildEachCycle: boolean,
): SlotScheduleSaveRequest {
  const programs = seq.collect(
    filter(lineup, (item) => lineupItemAppearsInSchedule(schedule.slots, item)),
    (item) => {
      switch (item.type) {
        case 'custom':
        case 'content':
          return item.id;
        case 'redirect':
        case 'flex':
        case 'filler':
          return null;
      }
    },
  );
  const rest = {
    programs,
    seed: randomState?.seed,
    discardCount: randomState?.discardCount,
    rebuildEachCycle,
  };

  switch (schedule.type) {
    case 'time':
      return { type: 'time', schedule, ...rest };
    case 'random':
      return { type: 'random', schedule, ...rest };
  }
}

export const ProgramOptionTypes: TranslatableDropdownOption<ProgramOptionType>[] =
  [
    {
      value: 'flex',
      description: msg`Flex`,
    },
    {
      value: 'custom-show',
      description: msg`Playlist`,
    },
    {
      value: 'redirect',
      description: msg`Channel Redirect`,
    },
    {
      value: 'show',
      description: msg`Show`,
    },
    {
      value: 'filler',
      description: msg`Filler List`,
    },
    {
      value: 'smart-collection',
      description: msg`Smart Collection`,
    },
  ];

export const getTimeSlotId = (programming: TimeSlotViewModel): SlotId => {
  switch (programming.type) {
    case 'show': {
      return `show.${programming.showId}`;
    }
    case 'redirect': {
      return `redirect.${programming.channelId}`;
    }
    case 'custom-show': {
      return `${programming.type}.${programming.customShowId}`;
    }
    case 'filler':
      return `${programming.type}.${programming.fillerListId}`;
    case 'flex':
      return programming.type;
    case 'smart-collection': {
      return `${programming.type}.${programming.smartCollectionId}`;
    }
  }
};

export const getRandomSlotId = (programming: RandomSlot): SlotId => {
  switch (programming.type) {
    case 'show': {
      return `${programming.type}.${programming.showId}`;
    }
    case 'redirect': {
      return `${programming.type}.${programming.channelId}`;
    }
    case 'custom-show': {
      return `${programming.type}.${programming.customShowId}`;
    }
    case 'filler':
      return `${programming.type}.${programming.fillerListId}`;
    case 'flex':
      return programming.type;
    case 'smart-collection':
      return `${programming.type}.${programming.smartCollectionId}`;
  }
};

export const getSlotIdForProgram = (
  program: CondensedChannelProgram,
  lookup: Record<string, ContentProgram>,
): SlotId | undefined => {
  switch (program.type) {
    case 'content': {
      if (isNonEmptyString(program.id)) {
        const materialized = lookup[program.id];
        if (materialized) {
          switch (materialized.program.type) {
            case 'episode':
              return isNonEmptyString(materialized.program.show?.uuid)
                ? `show.${materialized.program.show?.uuid}`
                : undefined;
            case 'movie':
            case 'music_video':
            case 'other_video':
            case 'track':
            case 'remote_stream':
              return;
          }
        }
      }
      return;
    }
    case 'filler':
      return `filler.${program.fillerListId}`;
    case 'custom':
      return `custom-show.${program.customShowId}`;
    case 'redirect':
      return `redirect.${program.channel}`;
    case 'flex':
      return 'flex';
  }
};

/**
 * Counts how many slots in `slots` share an iteration group with `slot`.
 * Unlinked slots (or non-linkable slots like filler/flex/redirect) return 1.
 */
export function linkedSlotCountFor(
  slots: readonly BaseSlot[],
  slot: BaseSlot,
): number {
  const group = slotIsLinkable(slot) ? slot.iterationGroup : undefined;
  if (!group) {
    return 1;
  }
  return slots.filter(
    (candidate) =>
      slotIsLinkable(candidate) && candidate.iterationGroup === group,
  ).length;
}
