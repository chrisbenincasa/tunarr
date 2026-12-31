import type { CondensedChannelProgram } from '@tunarr/types';
import type { BaseSlot, FillerProgrammingSlot } from '@tunarr/types/api';
import dayjs from 'dayjs';
import { nth } from 'lodash-es';
import type { Nullable } from '../../types/util.ts';
import type { ProgramIteratorSnapshot } from './slotIteratorState.ts';
import type {
  SlotIteratorKey,
  SlotSchedulerProgram,
} from './slotSchedulerUtil.js';

export type IterationState = {
  slotDuration: number; // ms
  timeCursor: number; // ms since epoch
  /** Optional dedup cooldown override. When set, the weighted filler
   *  iterator uses this instead of slotDuration for its "last seen"
   *  cooldown check. Pass 0 to disable hard dedup and rely solely on
   *  weight decay for variety. Defaults to slotDuration when omitted. */
  cooldownMs?: number;
};

export interface ProgramIterator<
  ProgramT extends CondensedChannelProgram = CondensedChannelProgram,
> {
  current(state: IterationState): Nullable<ProgramT>;
  next(): void;
  reset(): void;
  fork(): ProgramIterator<ProgramT>;
  // Iterators without resumable state leave this out.
  snapshot?(): ProgramIteratorSnapshot | undefined;
  // The program this iterator would play for an ID, or null when it has no
  // such program. Restores a recording from stored IDs.
  programById?(programId: string): Nullable<ProgramT>;
  // The stored ID for a program this iterator played. `programById` maps it
  // back to the same program.
  programKey?(program: ProgramT): string | undefined;
}

const defaultProgramKey = (program: SlotSchedulerProgram) => program.uuid;

// Finds the entry stored under `key`. A key for a repeated playlist copy
// (`<programId>:<n>`) whose copy is gone falls back to the program's first
// copy.
export function findProgramIndexByKey<EntryT extends SlotSchedulerProgram>(
  programs: readonly EntryT[],
  key: string,
  getProgramKey: (program: EntryT) => string,
): number {
  const exact = programs.findIndex((program) => getProgramKey(program) === key);
  if (exact >= 0) {
    return exact;
  }
  const [programId] = key.split(':');
  return programs.findIndex((program) => program.uuid === programId);
}

abstract class BaseProgramIterator<
  ProgramT extends CondensedChannelProgram,
  EntryT extends SlotSchedulerProgram = SlotSchedulerProgram,
> implements ProgramIterator<ProgramT>
{
  protected mintCache = new Map<string, ProgramT>();

  constructor(protected programs: EntryT[]) {}

  abstract current(state: IterationState): Nullable<ProgramT>;
  abstract next(): void;
  abstract reset(): void;
  protected abstract mint(program: EntryT): ProgramT;

  fork(): ProgramIterator<ProgramT> {
    return this;
  }
}

export abstract class IndexBasedProgramIterator<
  ProgramT extends CondensedChannelProgram,
  EntryT extends SlotSchedulerProgram = SlotSchedulerProgram,
> extends BaseProgramIterator<ProgramT, EntryT> {
  protected position: number = 0;
  protected lastPlayedId: string | undefined;
  #keyByMinted = new WeakMap<ProgramT, string>();

  constructor(
    programs: EntryT[],
    protected readonly getProgramKey: (
      program: EntryT,
    ) => string = defaultProgramKey,
  ) {
    super(programs);
  }

  current(): ProgramT | null {
    const curr = nth(this.programs, this.position);
    return curr ? this.minted(curr) : null;
  }

  programById(programId: string): ProgramT | null {
    const all = this.allPrograms();
    const index = findProgramIndexByKey(all, programId, this.getProgramKey);
    const program = index >= 0 ? all[index] : undefined;
    return program ? this.minted(program) : null;
  }

  programKey(program: ProgramT): string | undefined {
    return this.#keyByMinted.get(program);
  }

  // Every program this iterator can play, including any a resumed pass has
  // left out of `programs`.
  protected allPrograms(): EntryT[] {
    return this.programs;
  }

  private minted(program: EntryT): ProgramT {
    const key = this.getProgramKey(program);
    const cached = this.mintCache.get(key);
    if (cached) {
      return cached;
    }
    const minted = this.mint(program);
    this.mintCache.set(key, minted);
    this.#keyByMinted.set(minted, key);
    return minted;
  }

  next(): void {
    if (this.programs.length === 0) {
      // Modulo zero yields NaN, which would permanently poison the position.
      return;
    }
    const current = this.programs[this.position];
    this.lastPlayedId = current ? this.getProgramKey(current) : undefined;
    this.position = (this.position + 1) % this.programs.length;
  }

  reset(): void {
    this.position = 0;
    this.lastPlayedId = undefined;
  }

  snapshot(): ProgramIteratorSnapshot | undefined {
    if (this.lastPlayedId === undefined) {
      return;
    }
    return { type: 'ordered', lastProgramId: this.lastPlayedId };
  }

  // Moves to the program after `programId`. Returns false, leaving the
  // position alone, when the program is no longer in the list.
  protected resumeAfter(programId: string): boolean {
    const index = findProgramIndexByKey(
      this.programs,
      programId,
      this.getProgramKey,
    );
    if (index < 0) {
      return false;
    }
    const matched = this.programs[index];
    if (!matched) {
      return false;
    }
    this.position = (index + 1) % this.programs.length;
    this.lastPlayedId = this.getProgramKey(matched);
    return true;
  }
}

export class RerunProgramIterator<
  ProgramT extends CondensedChannelProgram = CondensedChannelProgram,
> implements ProgramIterator<ProgramT>
{
  #consumedCount: number;

  constructor(
    private inner: ProgramIterator<ProgramT>,
    private groupSize: number,
    consumedCount = 0,
  ) {
    this.#consumedCount = consumedCount < groupSize ? consumedCount : 0;
  }

  get consumedCount() {
    return this.#consumedCount;
  }

  current(state: IterationState): ProgramT | null {
    return this.inner.current(state);
  }

  next(): void {
    this.#consumedCount++;
    if (this.#consumedCount >= this.groupSize) {
      this.inner.next();
      this.#consumedCount = 0;
    }
  }

  reset(): void {
    this.#consumedCount = 0;
    this.inner.reset();
  }

  fork(): ProgramIterator<ProgramT> {
    return this;
  }
}

// Dummy state used when calling current() from next() for recording.
// Safe because content iterators (IndexBasedProgramIterator) ignore the state
// param. Only FlexProgramIterator and WeightedFillerProgramIterator use it,
// and neither appears as the main iterator in a linked group.
const DummyIterationState: IterationState = {
  slotDuration: 0,
  timeCursor: 0,
};

/**
 * Wraps a base iterator for "continue" slots in a mixed-mode group.
 * Delegates current()/next() to the inner iterator while recording each
 * consumed program into a per-period buffer that ReplayProgramIterator
 * reads from.
 */
export class RecordingProgramIterator<
  ProgramT extends CondensedChannelProgram = CondensedChannelProgram,
> implements ProgramIterator<ProgramT>
{
  #periodBuffer: ProgramT[] = [];

  constructor(private inner: ProgramIterator<ProgramT>) {}

  current(state: IterationState): ProgramT | null {
    return this.inner.current(state);
  }

  next(): void {
    const curr = this.inner.current(DummyIterationState);
    if (curr !== null) {
      this.#periodBuffer.push(curr);
    }
    this.inner.next();
  }

  reset(): void {
    this.#periodBuffer = [];
    this.inner.reset();
  }

  resetPeriod(): void {
    this.#periodBuffer = [];
  }

  get periodBuffer(): readonly ProgramT[] {
    return this.#periodBuffer;
  }

  // Restores a stored recording. Returns, for each stored ID, the index it
  // landed at, or undefined when the program is gone.
  restorePeriod(programIds: readonly string[]): (number | undefined)[] {
    const buffer: ProgramT[] = [];
    const positions = programIds.map((programId) => {
      const program = this.inner.programById?.(programId);
      if (!program) {
        return;
      }
      buffer.push(program);
      return buffer.length - 1;
    });
    this.#periodBuffer = buffer;
    return positions;
  }

  programKey(program: ProgramT): string | undefined {
    return this.inner.programKey?.(program);
  }

  fork(): ProgramIterator<ProgramT> {
    return this;
  }
}

/**
 * Used by "rerun" slots in a mixed-mode group. Replays programs from the
 * RecordingProgramIterator's buffer using its own cursor.
 *
 * When the buffer is exhausted:
 * - overflowMode 'flex': returns null (caller fills with flex)
 * - overflowMode 'continue': delegates to the recording iterator,
 *   advancing the shared base iterator. The new programs join the buffer, so
 *   the group's other rerun slots replay them
 */
export class ReplayProgramIterator<
  ProgramT extends CondensedChannelProgram = CondensedChannelProgram,
> implements ProgramIterator<ProgramT>
{
  #replayCursor = 0;
  #overflowed = false;

  // `replayCursor` resumes a stored place in the recorder's buffer. The
  // overflow flag is not stored, because current() sets it before every
  // next() that reads it.
  constructor(
    private recorder: RecordingProgramIterator<ProgramT>,
    private overflowMode: 'flex' | 'continue' = 'flex',
    replayCursor = 0,
  ) {
    this.#replayCursor = replayCursor;
  }

  get replayCursor() {
    return this.#replayCursor;
  }

  current(state: IterationState): ProgramT | null {
    const buffer = this.recorder.periodBuffer;
    if (this.#replayCursor < buffer.length) {
      return buffer[this.#replayCursor] ?? null;
    }

    if (this.overflowMode === 'continue') {
      this.#overflowed = true;
      return this.recorder.current(state);
    }

    return null;
  }

  next(): void {
    const buffer = this.recorder.periodBuffer;
    if (this.#replayCursor < buffer.length) {
      this.#replayCursor++;
      return;
    }

    if (this.overflowMode === 'continue' && this.#overflowed) {
      this.recorder.next();
      // The recorder just added the program this slot aired to the buffer.
      // Move past it so this slot doesn't replay it.
      this.#replayCursor = this.recorder.periodBuffer.length;
    }
  }

  reset(): void {
    this.#replayCursor = 0;
    this.#overflowed = false;
  }

  resetPeriod(): void {
    this.#replayCursor = 0;
    this.#overflowed = false;
  }

  fork(): ProgramIterator<ProgramT> {
    return this;
  }
}

export type WeightedProgram = {
  program: SlotSchedulerProgram;
  originalWeight: number;
  currentWeight: number;
};

function programOrdererNext(program: SlotSchedulerProgram) {
  switch (program.type) {
    case 'movie':
    case 'music_video':
    case 'other_video':
    case 'remote_stream':
      return +dayjs(program.originalAirDate);
    case 'episode': {
      // Hacky thing from original code...
      const seasonNumber = program.season?.index ?? program.seasonNumber ?? 1;
      const episodeNumber = program.episode ?? 1;
      return seasonNumber * (1e5 + episodeNumber);
    }
    case 'track':
      // A-z for now
      return program.title;
  }
}

function programOrdererAlpha(program: SlotSchedulerProgram) {
  switch (program.type) {
    case 'movie':
    case 'music_video':
    case 'other_video':
    case 'remote_stream':
      return program.title;
    case 'episode':
      return `${program.show?.title ?? ''}_${program.title}`;
    case 'track':
      return `${program.artist?.title ?? ''}_${program.title}`;
  }
}

function programOrdererChronological(program: SlotSchedulerProgram) {
  return +dayjs(program.originalAirDate);
}

type ProgramOrderer = (program: SlotSchedulerProgram) => string | number;

export function getProgramOrderer(
  order: 'next' | 'alphanumeric' | 'chronological',
): (program: SlotSchedulerProgram) => string | number {
  let orderer: ProgramOrderer;
  switch (order) {
    case 'next':
      orderer = programOrdererNext;
      break;
    case 'alphanumeric':
      orderer = programOrdererAlpha;
      break;
    case 'chronological':
      orderer = programOrdererChronological;
      break;
  }

  return orderer;
}

// There is probably a way to make this typesafe by asserting the
// programming subtype, but I haven't figured it out yet.
export function slotIteratorKey<T extends BaseSlot>(slot: T): SlotIteratorKey {
  switch (slot.type) {
    case 'show':
      return `tv_${slot.showId}_${slot.order}`;
    case 'redirect':
      return `redirect_${slot.channelId}`;
    case 'custom-show':
      return `custom-show_${slot.customShowId}_${slot.order}`;
    case 'filler':
      return `filler_${slot.fillerListId}_${slot.order}`;
    case 'smart-collection':
      return `smart_collection_${slot.smartCollectionId}_${slot.order}`;
    case 'flex':
      return 'flex';
  }
}

export function fillerSlotIteratorKey(
  fillerListId: string,
  order: FillerProgrammingSlot['order'],
): SlotIteratorKey {
  return `filler_${fillerListId}_${order}`;
}
