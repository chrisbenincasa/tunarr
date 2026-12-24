import type {
  CondensedChannelProgram,
  CondensedContentProgram,
} from '@tunarr/types';
import type { CondensedCustomProgram } from '@tunarr/types/schemas';
import { orderBy } from 'lodash-es';
import { IndexBasedProgramIterator } from './ProgramIterator.ts';
import type { ProgramIteratorSnapshot } from './slotIteratorState.ts';
import {
  customShowProgramKey,
  expandCustomShowPrograms,
  type CustomShowSlotProgram,
  type SlotSchedulerProgram,
} from './slotSchedulerUtil.ts';

/**
 * A {@link ProgramIterator} that handles {@link ContentProgram}s by iterating
 * them in a particular order. By default, the {@link getProgramOrder} ordering
 * is used.
 */

abstract class ProgramOrdereredIterator<
  ProgramT extends CondensedChannelProgram,
  EntryT extends SlotSchedulerProgram = SlotSchedulerProgram,
> extends IndexBasedProgramIterator<ProgramT, EntryT> {
  constructor(
    programs: EntryT[],
    orderer: (program: EntryT) => string | number,
    asc: boolean = true,
    resume?: ProgramIteratorSnapshot,
    getProgramKey?: (program: EntryT) => string,
  ) {
    super(orderBy(programs, orderer, [asc ? 'asc' : 'desc']), getProgramKey);
    if (resume?.type === 'ordered') {
      this.resumeAfter(resume.lastProgramId);
    }
  }
}

export class ContentProgramOrderedIterator extends ProgramOrdereredIterator<CondensedContentProgram> {
  protected mint(program: SlotSchedulerProgram): CondensedContentProgram {
    return {
      type: 'content',
      duration: program.duration,
      id: program.uuid,
    };
  }
}

export class CustomProgramOrderedIterator extends ProgramOrdereredIterator<
  CondensedCustomProgram,
  CustomShowSlotProgram
> {
  constructor(
    private customShowId: string,
    programs: SlotSchedulerProgram[],
    asc: boolean = true,
    resume?: ProgramIteratorSnapshot,
  ) {
    const expanded = expandCustomShowPrograms(programs, customShowId);
    super(
      expanded,
      (program) => program.customShowIndex,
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
