import { seq } from '@tunarr/shared/util';
import type {
  CondensedChannelProgram,
  CondensedContentProgram,
} from '@tunarr/types';
import type { CondensedCustomProgram } from '@tunarr/types/schemas';
import { orderBy } from 'lodash-es';
import type { Random } from 'random-js';
import { IndexBasedProgramIterator } from './ProgramIterator.js';
import type { ProgramIteratorSnapshot } from './slotIteratorState.ts';
import {
  customShowProgramKey,
  expandCustomShowPrograms,
  type CustomShowSlotProgram,
  type SlotSchedulerProgram,
} from './slotSchedulerUtil.ts';

abstract class ProgramChunkedShuffle<
  ProgramT extends CondensedChannelProgram,
  EntryT extends SlotSchedulerProgram = SlotSchedulerProgram,
> extends IndexBasedProgramIterator<ProgramT, EntryT> {
  constructor(
    programs: EntryT[],
    orderer: (program: EntryT) => string | number,
    random: Random,
    asc: boolean = true,
    resume?: ProgramIteratorSnapshot,
    getProgramKey: (program: EntryT) => string = (program) => program.uuid,
  ) {
    const sorted = orderBy(programs, orderer, [asc ? 'asc' : 'desc']);

    // Resuming keeps the sorted order and skips the random rotation, since a
    // rotation does not change which program follows which.
    const canResume =
      resume?.type === 'ordered' &&
      sorted.some(
        (program) =>
          getProgramKey(program) === resume.lastProgramId ||
          program.uuid === resume.lastProgramId,
      );
    super(
      canResume
        ? sorted
        : seq.rotateArray(sorted, random.integer(0, programs.length)),
      getProgramKey,
    );
    if (canResume) {
      this.resumeAfter(resume.lastProgramId);
    }
  }

  // Before it plays anything, the iterator's place is its random starting
  // point. Storing the program before that point keeps the start when the
  // next build draws a different rotation, as a save with a new seed does.
  // In that case lastProgramId names a program this iterator never played, so
  // read it only as a resume point for resumeAfter, never as the last program
  // that aired.
  snapshot(): ProgramIteratorSnapshot | undefined {
    const played = super.snapshot();
    if (played || this.programs.length === 0) {
      return played;
    }
    const before =
      this.programs[
        (this.position - 1 + this.programs.length) % this.programs.length
      ];
    return before
      ? { type: 'ordered', lastProgramId: this.getProgramKey(before) }
      : undefined;
  }
}

export class ContentProgramChunkedShuffle extends ProgramChunkedShuffle<CondensedContentProgram> {
  protected mint(program: SlotSchedulerProgram): CondensedContentProgram {
    return {
      type: 'content',
      duration: program.duration,
      id: program.uuid,
    };
  }
}

export class CustomProgramChunkedShuffle extends ProgramChunkedShuffle<
  CondensedCustomProgram,
  CustomShowSlotProgram
> {
  constructor(
    private customShowId: string,
    programs: SlotSchedulerProgram[],
    random: Random,
    asc: boolean = true,
    resume?: ProgramIteratorSnapshot,
  ) {
    const expanded = expandCustomShowPrograms(programs, customShowId);
    super(
      expanded,
      (program) => program.customShowIndex,
      random,
      asc,
      resume,
      customShowProgramKey,
    );
  }

  protected mint(program: CustomShowSlotProgram): CondensedCustomProgram {
    return {
      customShowId: this.customShowId,
      duration: program.duration,
      id: program.uuid,
      index: program.customShowIndex,
      type: 'custom',
    };
  }
}
