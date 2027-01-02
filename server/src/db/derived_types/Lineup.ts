import { LineupScheduleSchema } from '@tunarr/types/api';
import {
  FillerSourceTypeSchema,
  FillerType,
  OfflineFillerConfigSchema,
} from '@tunarr/types/schemas';
import { first, sumBy } from 'lodash-es';
import type { DeepReadonly } from 'ts-essentials';
import { z } from 'zod/v4';
import type { SlotCheckpoint } from '../../services/scheduling/slotCheckpoints.ts';
import { SlotCheckpointSchema } from '../../services/scheduling/slotCheckpoints.ts';
import { SlotIteratorStateSchema } from '../../services/scheduling/slotIteratorState.ts';
import { calculateStartTimeOffsets } from '../lineupUtil.ts';

const BaseLineupItemSchema = z.object({
  durationMs: z.number().positive(), // Add a max
});

const ContentLineupItemSchema = z
  .object({
    type: z.literal('content'),
    id: z.string().min(1),
    // If this lineup item was a part of a custom show
    // this is a pointer to that show.
    // TODO: If a custom show is deleted, we have to remove
    // references to these content items in the lineup
    customShowId: z.uuid().optional(),
    customShowIndex: z.number().int().nonnegative().optional(),
    fillerListId: z.uuid().optional(),
    fillerSourceType: FillerSourceTypeSchema.optional(),
    fillerType: FillerType.optional(),
    startOffsetMs: z.number().nonnegative().optional(),
  })
  .merge(BaseLineupItemSchema);

// This item has to be hydrated from the DB
export type ContentItem = z.infer<typeof ContentLineupItemSchema>;

const OfflineLineupItemSchema = z
  .object({
    type: z.literal('offline'),
    fillerConfig: OfflineFillerConfigSchema.optional(),
  })
  .merge(BaseLineupItemSchema);

export type OfflineItem = z.infer<typeof OfflineLineupItemSchema>;

const RedirectLineupItemSchema = z
  .object({
    type: z.literal('redirect'),
    channel: z.uuid(),
  })
  .merge(BaseLineupItemSchema);
export type RedirectItem = z.infer<typeof RedirectLineupItemSchema>;

const LineupItemSchema = z.discriminatedUnion('type', [
  ContentLineupItemSchema,
  OfflineLineupItemSchema,
  RedirectLineupItemSchema,
]);

export type LineupItem = z.infer<typeof LineupItemSchema>;

function isItemOfType<T extends LineupItem>(discrim: string) {
  return function <U extends LineupItem | DeepReadonly<LineupItem> | undefined>(
    t: U,
  ): t is U & T {
    return (t as LineupItem | undefined)?.type === discrim;
  };
}

export const isContentItem = isItemOfType<ContentItem>('content');
export const isOfflineItem = isItemOfType<OfflineItem>('offline');
export const isRedirectItem = isItemOfType<RedirectItem>('redirect');

const PendingProgramSchema = ContentLineupItemSchema.extend({
  updaterId: z.string(),
  addedAt: z.number(),
});

export type PendingProgram = z.infer<typeof PendingProgramSchema>;

const OnDemandChannelConfigSchema = z.object({
  state: z
    .union([z.literal('paused'), z.literal('playing')])
    .default('paused')
    .catch('paused'),
  // Timestamp. Empty implies the channel has never been played
  lastResumed: z.number().positive().optional(),
  lastPaused: z.number().positive().optional(),
  cursor: z.number().nonnegative().default(0).catch(0),
});

export type OnDemandChannelConfig = z.infer<typeof OnDemandChannelConfigSchema>;

// Scheduler state a cycle starts from. `discardCount` is the RNG position in
// the channel's `scheduleSeed`.
export const CycleSnapshotSchema = z.object({
  discardCount: z.number().nonnegative(),
  iteratorState: SlotIteratorStateSchema,
});

export type CycleSnapshot = z.infer<typeof CycleSnapshotSchema>;

// One built cycle of a rebuilding channel. `itemCount` items of the lineup
// belong to it, and `snapshot` is the state it was built from. `checkpoints`
// are the points inside it where the schedule can restart, so a change can
// take effect right after the program on air instead of at the cycle start.
export const LineupCycleSchema = z.object({
  itemCount: z.number().int().nonnegative(),
  durationMs: z.number(),
  snapshot: CycleSnapshotSchema,
  checkpoints: SlotCheckpointSchema.array().optional(),
});

export type LineupCycle = z.infer<typeof LineupCycleSchema>;

export const CurrentLineupSchemaVersion = 7;

const RawLineupSchema = z.object({
  version: z
    .number()
    .min(1)
    // .default(CurrentLineupSchemaVersion)
    .catch(({ error }) => {
      // Initialize undefined versions at 0 to force migrations
      const issue = first(error.issues);
      if (
        first(issue?.path) === 'version' &&
        issue?.code === 'invalid_type' &&
        issue?.input === undefined
      ) {
        return 0;
      }
      return CurrentLineupSchemaVersion;
    }),
  // The last time the lineup was updated. For migration, this is defaulted
  // to when the config is loaded from disk on startup.
  lastUpdated: z.number().catch(() => new Date().getTime()),

  // The current lineup of a single cycle of this channel
  items: LineupItemSchema.readonly().array().readonly(),

  // Defines rules for how to schedule content in the channel
  // Currently time-based and random-slot-based rulesets are
  // supported.
  // Unsure if we want this DB type to reference the
  // API type, but for now it will work.
  schedule: LineupScheduleSchema.optional(),

  // Seed the slot scheduler used to generate `items` from `schedule`.
  // Regenerating with it reproduces the same lineup. It is cleared when the
  // items are edited by hand, so they no longer follow from the schedule.
  scheduleSeed: z.number().array().optional(),

  // Program IDs the last classic build started from. Slot pools list these
  // programs first, so a shuffle's order depends on them. Turning on rebuild
  // each cycle replays that build to recover each show's place.
  scheduleProgramIds: z.string().array().optional(),

  // These are precalculated offsets in milliseconds. The
  // array is a list of the running 'total' duration sum
  // of each of the lineup items. It can be used to quickly
  // determine a start timestamp for a given program by
  // pulling the offset at a given index and adding it to
  // a "start" time timestamp.
  startTimeOffsets: z.array(z.number()),

  // OnDemand configuration for this channel. If empty, the channel
  // is not configured as on-demand.
  onDemandConfig: OnDemandChannelConfigSchema.optional(),

  // Rebuild the schedule at every cycle boundary rather than looping `items`.
  // Missing reads as off. Never on together with `onDemandConfig`: an
  // on-demand channel tracks its position with a cursor into a looping
  // lineup, which a rebuild would move out from under it.
  rebuildEachCycle: z.boolean().optional(),

  // The built cycles that make up `items`, in lineup order. Only set while
  // `rebuildEachCycle` is on.
  cycles: LineupCycleSchema.array().optional(),

  // End state of the last built cycle, which the next one starts from.
  nextCycleSnapshot: CycleSnapshotSchema.optional(),
});

export type Lineup = z.infer<typeof RawLineupSchema>;

function floorPositiveMs(value: number): number {
  return Math.max(1, Math.floor(value));
}

function floorRecordValues(
  record: Record<string, number> | undefined,
): Record<string, number> | undefined {
  if (!record) {
    return;
  }

  let changed = false;
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(record)) {
    const floored = Number.isInteger(val) ? val : Math.floor(val);
    if (floored !== val) {
      changed = true;
    }
    out[key] = floored;
  }
  return changed ? out : record;
}

function sanitizeSnapshot(snapshot: CycleSnapshot): CycleSnapshot {
  const lastPlayed = snapshot.iteratorState.slotLastPlayedMs;
  const floored = floorRecordValues(lastPlayed);
  if (floored === lastPlayed) {
    return snapshot;
  }
  return {
    ...snapshot,
    iteratorState: {
      ...snapshot.iteratorState,
      ...(floored ? { slotLastPlayedMs: floored } : {}),
    },
  };
}

function sanitizeCheckpoint(checkpoint: SlotCheckpoint): SlotCheckpoint {
  const offsetMs = Number.isInteger(checkpoint.offsetMs)
    ? checkpoint.offsetMs
    : Math.floor(checkpoint.offsetMs);
  const slotLastPlayedMs = floorRecordValues(checkpoint.slotLastPlayedMs);
  if (
    offsetMs === checkpoint.offsetMs &&
    slotLastPlayedMs === checkpoint.slotLastPlayedMs
  ) {
    return checkpoint;
  }
  return {
    ...checkpoint,
    offsetMs,
    ...(slotLastPlayedMs ? { slotLastPlayedMs } : {}),
  };
}

function sanitizeLineupItem(item: LineupItem): LineupItem {
  const durationMs = Number.isInteger(item.durationMs)
    ? item.durationMs
    : floorPositiveMs(item.durationMs);

  switch (item.type) {
    case 'content': {
      const startOffsetMs =
        item.startOffsetMs !== undefined &&
        !Number.isInteger(item.startOffsetMs)
          ? Math.floor(item.startOffsetMs)
          : item.startOffsetMs;
      if (
        durationMs === item.durationMs &&
        startOffsetMs === item.startOffsetMs
      ) {
        return item;
      }
      return {
        ...item,
        durationMs,
        ...(startOffsetMs !== undefined ? { startOffsetMs } : {}),
      };
    }
    case 'offline':
    case 'redirect':
      if (durationMs === item.durationMs) {
        return item;
      }
      return { ...item, durationMs };
  }
}

/**
 * Floors legacy fractional durations and timestamps in a lineup to whole
 * milliseconds, keeping startTimeOffsets, cycle durations, and checkpoints
 * consistent with the floored items.
 */
export function sanitizeLineup(lineup: Lineup): Lineup {
  let itemsChanged = false;
  let anyItemDurationChanged = false;
  const sanitizedItems = lineup.items.map((item) => {
    const next = sanitizeLineupItem(item);
    if (next !== item) {
      itemsChanged = true;
      if (next.durationMs !== item.durationMs) {
        anyItemDurationChanged = true;
      }
    }
    return next;
  });
  const items = itemsChanged ? sanitizedItems : lineup.items;

  const offsetsHaveFractions = lineup.startTimeOffsets.some(
    (offset) => !Number.isInteger(offset),
  );
  const startTimeOffsets =
    anyItemDurationChanged || offsetsHaveFractions
      ? items.length === 0 && lineup.startTimeOffsets.length === 0
        ? lineup.startTimeOffsets
        : calculateStartTimeOffsets(items)
      : lineup.startTimeOffsets;

  let cyclesChanged = false;
  let cycles = lineup.cycles;
  if (lineup.cycles) {
    let itemCursor = 0;
    const mappedCycles = lineup.cycles.map((cycle) => {
      const rawSlice = lineup.items.slice(
        itemCursor,
        itemCursor + cycle.itemCount,
      );
      const sanitizedSlice = items.slice(
        itemCursor,
        itemCursor + cycle.itemCount,
      );
      itemCursor += cycle.itemCount;

      const hasFractionalItem = rawSlice.some(
        (item) => !Number.isInteger(item.durationMs),
      );
      const durationMs =
        hasFractionalItem || !Number.isInteger(cycle.durationMs)
          ? sanitizedSlice.length === cycle.itemCount
            ? sumBy(sanitizedSlice, (item) => item.durationMs)
            : Math.floor(cycle.durationMs)
          : cycle.durationMs;

      const snapshot = sanitizeSnapshot(cycle.snapshot);

      // Checkpoints recorded against fractional items can drift from floored
      // item sums (for example padded slots lose 1 ms per item when floored),
      // so drop them on cycles whose items changed; firstRestartAfterAiring
      // falls back to cycle boundaries cleanly.
      let checkpoints = cycle.checkpoints;
      let checkpointsChanged = false;
      if (hasFractionalItem) {
        if (cycle.checkpoints !== undefined) {
          checkpoints = undefined;
          checkpointsChanged = true;
        }
      } else if (cycle.checkpoints) {
        let anyCheckpointChanged = false;
        const mappedCheckpoints = cycle.checkpoints.map((cp) => {
          const next = sanitizeCheckpoint(cp);
          if (next !== cp) {
            anyCheckpointChanged = true;
          }
          return next;
        });
        if (anyCheckpointChanged) {
          checkpoints = mappedCheckpoints;
          checkpointsChanged = true;
        }
      }

      if (
        durationMs === cycle.durationMs &&
        snapshot === cycle.snapshot &&
        !checkpointsChanged
      ) {
        return cycle;
      }

      cyclesChanged = true;
      const { checkpoints: _dropped, ...rest } = cycle;
      return {
        ...rest,
        durationMs,
        snapshot,
        ...(checkpoints !== undefined ? { checkpoints } : {}),
      };
    });

    if (cyclesChanged) {
      cycles = mappedCycles;
    }
  }

  const nextCycleSnapshot = lineup.nextCycleSnapshot
    ? sanitizeSnapshot(lineup.nextCycleSnapshot)
    : lineup.nextCycleSnapshot;

  let onDemandConfig = lineup.onDemandConfig;
  if (onDemandConfig) {
    const cursor = Number.isInteger(onDemandConfig.cursor)
      ? onDemandConfig.cursor
      : Math.floor(onDemandConfig.cursor);
    const lastResumed =
      onDemandConfig.lastResumed !== undefined &&
      !Number.isInteger(onDemandConfig.lastResumed)
        ? Math.floor(onDemandConfig.lastResumed)
        : onDemandConfig.lastResumed;
    const lastPaused =
      onDemandConfig.lastPaused !== undefined &&
      !Number.isInteger(onDemandConfig.lastPaused)
        ? Math.floor(onDemandConfig.lastPaused)
        : onDemandConfig.lastPaused;
    if (
      cursor !== onDemandConfig.cursor ||
      lastResumed !== onDemandConfig.lastResumed ||
      lastPaused !== onDemandConfig.lastPaused
    ) {
      onDemandConfig = {
        ...onDemandConfig,
        cursor,
        ...(lastResumed !== undefined ? { lastResumed } : {}),
        ...(lastPaused !== undefined ? { lastPaused } : {}),
      };
    }
  }

  const lastUpdated = Number.isInteger(lineup.lastUpdated)
    ? lineup.lastUpdated
    : Math.floor(lineup.lastUpdated);

  if (
    items === lineup.items &&
    startTimeOffsets === lineup.startTimeOffsets &&
    cycles === lineup.cycles &&
    nextCycleSnapshot === lineup.nextCycleSnapshot &&
    onDemandConfig === lineup.onDemandConfig &&
    lastUpdated === lineup.lastUpdated
  ) {
    return lineup;
  }

  return {
    ...lineup,
    items,
    startTimeOffsets,
    lastUpdated,
    ...(cycles !== undefined ? { cycles } : {}),
    ...(nextCycleSnapshot !== undefined ? { nextCycleSnapshot } : {}),
    ...(onDemandConfig !== undefined ? { onDemandConfig } : {}),
  };
}

export const LineupSchema = RawLineupSchema.transform(sanitizeLineup);

const _LineupConfigSchema = RawLineupSchema.omit({
  startTimeOffsets: true,
  items: true,
});

export type LineupConfig = z.infer<typeof _LineupConfigSchema>;
