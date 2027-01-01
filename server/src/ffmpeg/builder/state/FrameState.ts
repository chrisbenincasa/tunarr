import {
  PixelFormatUnknown,
  type PixelFormat,
} from '@/ffmpeg/builder/format/PixelFormat.js';
import type { FrameSize } from '@/ffmpeg/builder/types.js';
import { FrameDataLocation } from '@/ffmpeg/builder/types.js';
import type { DataProps, Nullable } from '@/types/util.js';
import { isEqual } from 'lodash-es';
import type { MarkOptional } from 'ts-essentials';
import { assignDefined } from '../../../util/assignDefined.ts';
import type { VideoFormat } from '../constants.ts';
import { ColorFormat } from '../format/ColorFormat.ts';

// bitDepth is derived from the pixel format.
type FrameStateFields = Omit<DataProps<FrameState>, 'bitDepth'>;

// Some fields are always required...
const DefaultFrameState: Omit<
  FrameStateFields,
  'scaledSize' | 'paddedSize' | 'isAnamorphic'
> = {
  realtime: false,
  videoFormat: 'h264',
  videoPreset: null,
  videoProfile: null,
  frameRate: null,
  videoTrackTimescale: null,
  videoBitrate: null,
  videoBufferSize: null,
  frameDataLocation: FrameDataLocation.Unknown,
  deinterlace: false,
  pixelFormat: null,
  colorFormat: ColorFormat.unknown,
  forceSoftwareOverlay: false,
  infiniteLoop: false,
};

export type FrameStateOpts = MarkOptional<
  FrameStateFields,
  keyof typeof DefaultFrameState
>;

export class FrameState {
  scaledSize!: FrameSize;
  paddedSize!: FrameSize;
  croppedSize?: FrameSize;
  isAnamorphic!: boolean;
  realtime!: boolean;
  videoFormat!: VideoFormat;
  videoPreset!: Nullable<string>;
  videoProfile!: Nullable<string>;
  frameRate!: Nullable<number>;
  videoTrackTimescale!: Nullable<number>;
  videoBitrate!: Nullable<number>;
  videoBufferSize!: Nullable<number>;
  frameDataLocation!: FrameDataLocation;
  deinterlace!: boolean;
  pixelFormat!: Nullable<PixelFormat>;
  colorFormat!: Nullable<ColorFormat>;
  infiniteLoop: boolean = false;

  forceSoftwareOverlay = false;

  constructor(fields: FrameStateOpts) {
    assignDefined<FrameState>(this, DefaultFrameState, fields);
  }

  get bitDepth() {
    return this.pixelFormat?.bitDepth ?? 8;
  }

  update(fields: Partial<FrameStateFields>) {
    return new FrameState({ ...this, ...fields });
  }

  updateFrameLocation(location: FrameDataLocation) {
    if (this.frameDataLocation !== location) {
      return this.update({ frameDataLocation: location });
    }

    return this;
  }

  pixelFormatOrUnknown() {
    return this.pixelFormat ?? PixelFormatUnknown(this.bitDepth);
  }

  equals(other: FrameState): boolean {
    return this === other || isEqual(this, other);
  }
}
