import { seq } from '@tunarr/shared/util';
import { last } from 'lodash-es';

type ProgramPosition = { startTimeOffset: number; duration: number };

/**
 * Index of the program playing `progress` ms into a channel's cycle, or null
 * if nothing plays then.
 */
export function findProgramIndexAt(
  programs: readonly ProgramPosition[],
  progress: number,
): number | null {
  const lastProgram = last(programs);
  if (!lastProgram) {
    return null;
  }

  if (programs.length === 1) {
    return 0;
  }

  return seq.binarySearchRange(
    [
      ...programs.map((p) => p.startTimeOffset),
      // The search needs the end of the last program to find times inside it
      lastProgram.startTimeOffset + lastProgram.duration,
    ],
    progress,
  );
}
