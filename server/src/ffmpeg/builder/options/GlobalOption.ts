import type { FrameState } from '@/ffmpeg/builder/state/FrameState.js';
import type { GlobalOptionPipelineStep } from '@/ffmpeg/builder/types/PipelineStep.js';
import { isString } from 'lodash-es';
import type { NonEmptyArray } from 'ts-essentials';

export abstract class GlobalOption implements GlobalOptionPipelineStep {
  readonly type = 'global';

  readonly affectsFrameState: boolean = false;

  nextState(currentState: FrameState): FrameState {
    return currentState;
  }

  abstract options(): string[];
}

export abstract class ConstantGlobalOption extends GlobalOption {
  private _options: NonEmptyArray<string>;

  constructor(options: string);
  constructor(options: NonEmptyArray<string>);
  constructor(options: string | NonEmptyArray<string>) {
    super();
    this._options = isString(options) ? [options] : options;
  }

  options(): string[] {
    return this._options;
  }
}

// Test out if all of these concrete classes are necessary

export class HideBannerOption extends ConstantGlobalOption {
  constructor() {
    super(['-hide_banner']);
  }
}

export class ThreadCountOption extends ConstantGlobalOption {
  constructor(threadCount: number) {
    super(['-threads', threadCount.toString(10)]);
  }
}

export class NoStdInOption extends ConstantGlobalOption {
  constructor() {
    super('-nostdin');
  }
}

export class StandardFormatFlags extends ConstantGlobalOption {
  constructor() {
    super(['-fflags', '+genpts+discardcorrupt+igndts']);
  }
}

/**
 * Format flags for stream-copying Tunarr's own output (the HLS wrapper remux).
 *
 * Same as {@link StandardFormatFlags} without `igndts`. Ignoring input DTS is
 * harmless when the video is decoded and re-encoded: the encoder writes new
 * DTS and nothing in the output depends on the input's. On a stream copy the
 * DTS ffmpeg holds for each packet goes straight to the output. With `igndts`
 * ffmpeg throws away the correct DTS our own encoder just wrote and rebuilds
 * them heuristically; when the rebuilt values are not valid (not increasing,
 * or later than the PTS) the muxer rewrites the packet's PTS to make it legal,
 * which moves B-frames to the previous P-frame's display time and leaves the
 * picture late until the remux restarts.
 */
export class CopyFormatFlags extends ConstantGlobalOption {
  constructor() {
    super(['-fflags', '+genpts+discardcorrupt']);
  }
}

export function makeConstantGlobalOption(
  ...args: [string, ...string[]]
): ConstantGlobalOption {
  return new (class extends ConstantGlobalOption {})(args);
}
