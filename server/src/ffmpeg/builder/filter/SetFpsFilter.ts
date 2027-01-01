import type { FrameState } from '../state/FrameState.ts';
import { FilterOption } from './FilterOption.ts';

export class SetFpsFilter extends FilterOption {
  constructor(
    private frameRate: number,
    private preferSourceRate: boolean,
  ) {
    super();
  }

  get filter(): string {
    // Catalogs can round 24000/1001 to 23.98. Prefer the filter input's
    // rate when available and use the numeric fallback for unknown rates.
    return this.preferSourceRate
      ? `fps='if(gt(source_fps,0),source_fps,${this.frameRate})'`
      : `fps=${this.frameRate}`;
  }

  nextState(currentState: FrameState): FrameState {
    return currentState.update({
      frameRate: this.frameRate,
    });
  }
}
