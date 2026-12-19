import type { ProgramWithRelationsOrm } from '@/db/schema/derivedTypes.js';
import { isNonEmptyArray } from '@/util/index.js';
import type { FillerProgram } from '@tunarr/types';
import type {
  InfiniteFillerPlaybackMode,
  InfiniteSlotFillerInput,
  SlotFillerTypes,
  SlotProgrammingFillerOrder,
} from '@tunarr/types/api';
import type { Random } from 'random-js';
import type { z } from 'zod/v4';
import { fillerSlotIteratorKey } from './ProgramIterator.ts';
import { ProgramShuffleIteratorImpl } from './ShuffleProgramIterator.ts';
import type {
  FillerIteratorSnapshot,
  InfiniteFillerState,
} from './slotIteratorState.ts';
import {
  hasSchedulableDuration,
  type SlotSchedulerProgram,
} from './slotSchedulerUtil.ts';
import {
  WeightedFillerProgramIterator,
  type WeightedFillerSlotDef,
} from './WeightedFillerProgramIterator.ts';

export type FillerSelection = {
  program: ProgramWithRelationsOrm;
  fillerListId: string;
  fillerType: SlotFillerTypes;
};

export type EmittedFillerItem = {
  program: ProgramWithRelationsOrm;
  fillerListId: string;
  fillerType: SlotFillerTypes;
  startTimeMs: number;
  durationMs: number;
};

export type EmitFillerOptions = {
  /** Soft budget used by `relaxed` mode (remaining flex slack). */
  flexBudgetMs: number;
  /** Optional hard window ceiling (e.g. remaining ms until next anchor). */
  maxDurationMs?: number;
  /** Restrict which configured entries emit in this pass. Defaults to `'all'`. */
  modeFilter?: 'relaxed' | 'strict' | 'all';
  /** Optional override playback mode applied to matching entries. */
  playbackModeOverride?: InfiniteFillerPlaybackMode;
};

export type EmitFillerResult = {
  items: EmittedFillerItem[];
  timeConsumedMs: number;
};

export type InfiniteSlotFillerHelperOptions = {
  defaultDecayFactor?: number;
  defaultRecoveryFactor?: number;
  defaultDurationWeighting?: 'linear' | 'log';
  /** Order uniform filler passes by per-iterator hash rank so state resumes cleanly. Defaults to `true`. */
  stableShuffle?: boolean;
};

type FillerOrder = z.infer<typeof SlotProgrammingFillerOrder>;

type BaseListEntry = {
  entryKey: string;
  fillerListId: string;
  fillerOrder: FillerOrder;
  programs: ProgramWithRelationsOrm[];
  programByUuid: Map<string, ProgramWithRelationsOrm>;
  minDuration: number;
  maxDuration: number;
};

type ListEntry =
  | (BaseListEntry & {
      iteratorType: 'weighted';
      iterator: WeightedFillerProgramIterator;
    })
  | (BaseListEntry & {
      iteratorType: 'uniform';
      iterator: ProgramShuffleIteratorImpl<FillerProgram>;
    });

type TypeEntry = {
  entryKey: string;
  fillerListId: string;
  playbackMode: InfiniteFillerPlaybackMode;
};

const DEFAULT_DECAY_FACTOR = 0.5;
const DEFAULT_RECOVERY_FACTOR = 0.05;
const DEFAULT_DURATION_WEIGHTING = 'linear';
const UNIFORM_MAX_RETRIES = 3;

function createUniformFillerIterator(
  programs: SlotSchedulerProgram[],
  fillerListId: string,
  random: Random,
  persisted: FillerIteratorSnapshot | undefined,
  stableShuffle: boolean,
): ProgramShuffleIteratorImpl<FillerProgram> {
  const resume = persisted?.type === 'shuffle' ? persisted : undefined;
  return new ProgramShuffleIteratorImpl<FillerProgram>(
    programs,
    random,
    (p) => ({
      type: 'filler',
      duration: p.duration,
      fillerListId,
      id: p.uuid,
      persisted: true,
    }),
    resume,
    { stable: stableShuffle },
  );
}

/**
 * Pure per-slot helper that owns filler selection and state serialization for
 * infinite schedules across `relaxed`, `count`, `duration`, and `random_count`
 * playback modes.
 */
export class InfiniteSlotFillerHelper {
  private listEntries = new Map<string, ListEntry>();
  private fillerByType = new Map<SlotFillerTypes, TypeEntry[]>();

  constructor(
    fillerDefs: readonly InfiniteSlotFillerInput[],
    programsByListId: Readonly<
      Record<string, readonly ProgramWithRelationsOrm[]>
    >,
    private random: Random,
    persistedState?: InfiniteFillerState | null,
    options?: InfiniteSlotFillerHelperOptions,
  ) {
    const defaultDecayFactor =
      options?.defaultDecayFactor ?? DEFAULT_DECAY_FACTOR;
    const defaultRecoveryFactor =
      options?.defaultRecoveryFactor ?? DEFAULT_RECOVERY_FACTOR;
    const defaultDurationWeighting =
      options?.defaultDurationWeighting ?? DEFAULT_DURATION_WEIGHTING;
    const stableShuffle = options?.stableShuffle ?? true;

    for (const def of fillerDefs) {
      const fillerListId = def.fillerListId;
      const fillerOrder: FillerOrder =
        def.fillerOrder ?? 'shuffle_prefer_short';
      const playbackMode: InfiniteFillerPlaybackMode = def.playbackMode ?? {
        type: 'relaxed',
      };
      const entryKey = fillerSlotIteratorKey(fillerListId, fillerOrder);

      if (!this.listEntries.has(entryKey)) {
        const rawPrograms = programsByListId[fillerListId] ?? [];
        const programs = rawPrograms.filter((p) =>
          hasSchedulableDuration(p.duration),
        );
        const programByUuid = new Map(programs.map((p) => [p.uuid, p]));
        let minDuration = Number.POSITIVE_INFINITY;
        let maxDuration = 0;
        for (const p of programs) {
          if (p.duration < minDuration) {
            minDuration = p.duration;
          }
          if (p.duration > maxDuration) {
            maxDuration = p.duration;
          }
        }

        const asSlotSchedulerPrograms: SlotSchedulerProgram[] = programs.map(
          (p) => ({
            ...p,
            parentFillerLists: [fillerListId],
            parentCustomShows: [],
            parentSmartCollections: [],
          }),
        );

        const persisted = persistedState?.iterators[entryKey];

        const base: BaseListEntry = {
          entryKey,
          fillerListId,
          fillerOrder,
          programs,
          programByUuid,
          minDuration,
          maxDuration,
        };

        if (
          fillerOrder === 'shuffle_prefer_short' ||
          fillerOrder === 'shuffle_prefer_long'
        ) {
          if (isNonEmptyArray(asSlotSchedulerPrograms)) {
            const slotDef: WeightedFillerSlotDef = {
              fillerListId,
              order: fillerOrder,
              decayFactor: def.decayFactor ?? defaultDecayFactor,
              recoveryFactor: def.recoveryFactor ?? defaultRecoveryFactor,
              durationWeighting:
                def.durationWeighting ?? defaultDurationWeighting,
            };
            const weightedResume =
              persisted?.type === 'weighted' ? persisted : undefined;
            const iterator = new WeightedFillerProgramIterator(
              asSlotSchedulerPrograms,
              slotDef,
              this.random,
              def.type,
              slotDef.decayFactor,
              slotDef.recoveryFactor,
              weightedResume,
            );
            this.listEntries.set(entryKey, {
              ...base,
              iteratorType: 'weighted',
              iterator,
            });
          } else {
            this.listEntries.set(entryKey, {
              ...base,
              iteratorType: 'uniform',
              iterator: createUniformFillerIterator(
                [],
                fillerListId,
                this.random,
                persisted,
                stableShuffle,
              ),
            });
          }
        } else {
          this.listEntries.set(entryKey, {
            ...base,
            iteratorType: 'uniform',
            iterator: createUniformFillerIterator(
              asSlotSchedulerPrograms,
              fillerListId,
              this.random,
              persisted,
              stableShuffle,
            ),
          });
        }
      }

      const type = def.type;
      const existing = this.fillerByType.get(type) ?? [];
      if (!existing.some((e) => e.entryKey === entryKey)) {
        existing.push({ entryKey, fillerListId, playbackMode });
        this.fillerByType.set(type, existing);
      }
    }
  }

  hasType(type: SlotFillerTypes): boolean {
    const entries = this.fillerByType.get(type);
    return !!entries && entries.length > 0;
  }

  getPlaybackModes(type: SlotFillerTypes): InfiniteFillerPlaybackMode[] {
    return (this.fillerByType.get(type) ?? []).map((e) => e.playbackMode);
  }

  /**
   * Select one filler program of the given type that fits within `maxDurationMs`.
   */
  select(
    type: SlotFillerTypes,
    maxDurationMs: number,
    currentTimeMs: number,
  ): FillerSelection | null {
    if (maxDurationMs <= 0) {
      return null;
    }

    const typeEntries = this.fillerByType.get(type);
    if (!typeEntries || typeEntries.length === 0) {
      return null;
    }

    for (const { entryKey, fillerListId } of typeEntries) {
      const entry = this.listEntries.get(entryKey);
      if (!entry || entry.programs.length === 0) {
        continue;
      }

      const selected = this.selectFromEntry(
        entry,
        maxDurationMs,
        currentTimeMs,
      );
      if (selected) {
        return { program: selected, fillerListId, fillerType: type };
      }
    }

    return null;
  }

  private selectFromEntry(
    entry: ListEntry,
    maxDurationMs: number,
    currentTimeMs: number,
  ): ProgramWithRelationsOrm | null {
    if (entry.programs.length === 0 || maxDurationMs < entry.minDuration) {
      return null;
    }

    if (entry.iteratorType === 'weighted') {
      const slotDuration = Math.min(maxDurationMs, entry.maxDuration);
      const result = entry.iterator.current({
        slotDuration,
        timeCursor: currentTimeMs,
      });
      if (!result?.id) {
        return null;
      }
      const program = entry.programByUuid.get(result.id);
      if (!program) {
        return null;
      }
      entry.iterator.next();
      return program;
    }

    const maxAttempts = Math.min(UNIFORM_MAX_RETRIES, entry.programs.length);
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const result = entry.iterator.current();
      if (!result) {
        break;
      }
      const program = result.id
        ? entry.programByUuid.get(result.id)
        : undefined;
      entry.iterator.next();
      if (program && program.duration <= maxDurationMs) {
        return program;
      }
    }

    return null;
  }

  /**
   * Emit filler items for `type`, honoring each attached list's playback mode
   * and respecting any hard `maxDurationMs` window ceiling.
   */
  emitFillerItems(
    type: SlotFillerTypes,
    startTimeMs: number,
    options: EmitFillerOptions,
  ): EmitFillerResult {
    const typeEntries = this.fillerByType.get(type);
    if (!typeEntries || typeEntries.length === 0) {
      return { items: [], timeConsumedMs: 0 };
    }

    if (options.maxDurationMs !== undefined && options.maxDurationMs <= 0) {
      return { items: [], timeConsumedMs: 0 };
    }

    const modeFilter = options.modeFilter ?? 'all';
    const items: EmittedFillerItem[] = [];
    let timeConsumed = 0;
    let relaxedTimeConsumed = 0;

    const remainingWindow = () =>
      options.maxDurationMs !== undefined
        ? options.maxDurationMs - timeConsumed
        : Number.MAX_SAFE_INTEGER;

    const recordItem = (entry: ListEntry, program: ProgramWithRelationsOrm) => {
      items.push({
        program,
        fillerListId: entry.fillerListId,
        fillerType: type,
        startTimeMs: startTimeMs + timeConsumed,
        durationMs: program.duration,
      });
      timeConsumed += program.duration;
    };

    for (const typeEntry of typeEntries) {
      const mode = options.playbackModeOverride ?? typeEntry.playbackMode;
      if (modeFilter === 'relaxed' && mode.type !== 'relaxed') {
        continue;
      }
      if (modeFilter === 'strict' && mode.type === 'relaxed') {
        continue;
      }

      const entry = this.listEntries.get(typeEntry.entryKey);
      if (!entry || entry.programs.length === 0) {
        continue;
      }

      if (remainingWindow() <= 0) {
        break;
      }

      switch (mode.type) {
        case 'relaxed': {
          const flexRemaining = Math.max(
            0,
            options.flexBudgetMs - relaxedTimeConsumed,
          );
          const budget = Math.min(flexRemaining, remainingWindow());
          if (budget <= 0) {
            break;
          }
          const program = this.selectFromEntry(
            entry,
            budget,
            startTimeMs + timeConsumed,
          );
          if (program && program.duration > 0) {
            recordItem(entry, program);
            relaxedTimeConsumed += program.duration;
          }
          break;
        }
        case 'count': {
          for (let i = 0; i < mode.count; i++) {
            const budget = remainingWindow();
            if (budget <= 0) {
              break;
            }
            const program = this.selectFromEntry(
              entry,
              budget,
              startTimeMs + timeConsumed,
            );
            if (!program || program.duration <= 0) {
              break;
            }
            recordItem(entry, program);
          }
          break;
        }
        case 'duration': {
          const targetMs = mode.durationMs;
          let entryTimeConsumed = 0;
          while (entryTimeConsumed < targetMs) {
            const budget = Math.min(
              targetMs - entryTimeConsumed,
              remainingWindow(),
            );
            if (budget <= 0) {
              break;
            }
            const program = this.selectFromEntry(
              entry,
              budget,
              startTimeMs + timeConsumed,
            );
            if (!program || program.duration <= 0) {
              break;
            }
            recordItem(entry, program);
            entryTimeConsumed += program.duration;
          }
          break;
        }
        case 'random_count': {
          const totalSize = entry.programs.length;
          if (totalSize === 0) {
            break;
          }
          const min = mode.min ?? 1;
          const max = Math.max(min, Math.min(mode.max ?? totalSize, totalSize));
          const count = this.random.integer(min, max);
          for (let i = 0; i < count; i++) {
            const budget = remainingWindow();
            if (budget <= 0) {
              break;
            }
            const program = this.selectFromEntry(
              entry,
              budget,
              startTimeMs + timeConsumed,
            );
            if (!program || program.duration <= 0) {
              break;
            }
            recordItem(entry, program);
          }
          break;
        }
      }
    }

    return { items, timeConsumedMs: timeConsumed };
  }

  getState(): InfiniteFillerState {
    const iterators: Record<string, FillerIteratorSnapshot> = {};

    for (const [entryKey, entry] of this.listEntries) {
      if (entry.iteratorType === 'weighted') {
        iterators[entryKey] = entry.iterator.serializeState();
      } else {
        const snap = entry.iterator.snapshot();
        if (snap?.type === 'shuffle') {
          iterators[entryKey] = snap;
        }
      }
    }

    return { iterators };
  }
}
