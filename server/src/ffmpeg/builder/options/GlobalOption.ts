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

export const DefaultProtocolWhitelist = 'file,http,https,tcp,tls,crypto,pipe';

/**
 * Sets how large a timestamp jump ffmpeg tolerates before treating it as a
 * discontinuity and shifting all later timestamps of that stream to close it.
 *
 * For inputs flagged as having timestamp discontinuities (MPEG-TS, HLS) the
 * default is 10 seconds. That is too small for Tunarr's own HLS output: when a
 * programme's video ends before its scheduled duration (for example, a
 * commentary track makes the container longer than the video), the audio is
 * padded to the full duration but the video simply stops. The next programme's
 * video then starts more than 10 seconds after the last frame, ffmpeg closes
 * the gap on the video stream only, and the picture runs that many seconds
 * ahead of the sound for the rest of the session.
 */
export class DtsDeltaThresholdOption extends ConstantGlobalOption {
  constructor(seconds: number) {
    super(['-dts_delta_threshold', seconds.toString(10)]);
  }
}

/**
 * Format flags for the HLS wrapper remux, which stream-copies the HLS Tunarr
 * is remuxing (its own segments, or the ErsatzTV next worker's).
 *
 * Same as {@link StandardFormatFlags} without `igndts`. Ignoring input DTS is
 * harmless when the video is decoded and re-encoded: the encoder writes new
 * DTS and nothing in the output depends on the input's. On a stream copy the
 * DTS ffmpeg holds for each packet goes straight to the output. With `igndts`
 * ffmpeg throws away the correct DTS the encoder just wrote and rebuilds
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
