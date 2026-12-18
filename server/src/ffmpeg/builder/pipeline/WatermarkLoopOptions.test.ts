import type { Watermark } from '@tunarr/types';
import { FileStreamSource } from '../../../stream/types.ts';
import {
  EmptyFfmpegCapabilities,
  FfmpegCapabilities,
} from '../capabilities/FfmpegCapabilities.ts';
import {
  VaapiEntrypoint,
  VaapiHardwareCapabilities,
  VaapiProfileEntrypoint,
  VaapiProfiles,
} from '../capabilities/VaapiHardwareCapabilities.ts';
import { PixelFormatYuv420P } from '../format/PixelFormat.ts';
import { DefaultProtocolWhitelist } from '../options/GlobalOption.ts';
import { VideoInputSource } from '../input/VideoInputSource.ts';
import { WatermarkInputSource } from '../input/WatermarkInputSource.ts';
import { StillImageStream, VideoStream } from '../MediaStream.ts';
import { DefaultPipelineOptions, FfmpegState } from '../state/FfmpegState.ts';
import { FrameState } from '../state/FrameState.ts';
import { FrameSize } from '../types.ts';
import { VaapiPipelineBuilder } from './hardware/VaapiPipelineBuilder.ts';
import { SoftwarePipelineBuilder } from './software/SoftwarePipelineBuilder.ts';

const WatermarkPath = '/path/to/watermark.gif';

const baseWatermark: Watermark = {
  duration: 0,
  enabled: true,
  horizontalMargin: 0,
  opacity: 100,
  position: 'top-left',
  verticalMargin: 0,
  width: 10,
};

function makeInputs(watermark: Watermark) {
  const video = VideoInputSource.withStream(
    new FileStreamSource('/path/to/video.mkv'),
    VideoStream.create({
      index: 0,
      codec: 'h264',
      profile: 'main',
      pixelFormat: new PixelFormatYuv420P(),
      frameSize: FrameSize.FHD,
      displayAspectRatio: '16:9',
      providedSampleAspectRatio: '1:1',
      colorFormat: null,
    }),
  );

  const watermarkInput = new WatermarkInputSource(
    new FileStreamSource(WatermarkPath),
    StillImageStream.create({
      frameSize: FrameSize.withDimensions(192, -1),
      index: 0,
    }),
    watermark,
  );

  return { video, watermarkInput };
}

function frameState(video: VideoInputSource) {
  return new FrameState({
    isAnamorphic: false,
    scaledSize: video.streams[0]!.squarePixelFrameSize(FrameSize.FHD),
    paddedSize: FrameSize.FHD,
    pixelFormat: new PixelFormatYuv420P(),
    videoFormat: 'h264',
  });
}

const fakeVersion = {
  versionString: 'n7.0.2',
  majorVersion: 7,
  minorVersion: 0,
  patchVersion: 2,
  isUnknown: false,
};

function buildVaapi(watermark: Watermark) {
  const { video, watermarkInput } = makeInputs(watermark);
  const builder = new VaapiPipelineBuilder(
    new VaapiHardwareCapabilities([
      new VaapiProfileEntrypoint(
        VaapiProfiles.H264Main,
        VaapiEntrypoint.Decode,
      ),
      new VaapiProfileEntrypoint(
        VaapiProfiles.H264Main,
        VaapiEntrypoint.Encode,
      ),
    ]),
    new FfmpegCapabilities(
      new Set(),
      new Map([['libx264', { ffmpegName: 'libx264', name: 'H.264' }]]),
      new Set(),
      new Set(),
    ),
    video,
    null,
    watermarkInput,
    null,
    null,
  );

  return builder
    .build(FfmpegState.create({ version: fakeVersion }), frameState(video), {
      ...DefaultPipelineOptions,
      vaapiDevice: '/dev/dri/renderD128',
    })
    .getCommandArgs();
}

function buildSoftware(watermark: Watermark) {
  const { video, watermarkInput } = makeInputs(watermark);
  const builder = new SoftwarePipelineBuilder(
    video,
    null,
    watermarkInput,
    null,
    null,
    EmptyFfmpegCapabilities,
  );

  return builder
    .build(
      FfmpegState.create({ version: fakeVersion }),
      frameState(video),
      DefaultPipelineOptions,
    )
    .getCommandArgs();
}

// The options placed on the watermark input, i.e. everything between the
// previous input and the `-i` that opens the watermark. Every input leads with
// the protocol whitelist, so it is checked and stripped here.
function watermarkInputOptions(args: string[]) {
  const watermarkIndex = args.indexOf(WatermarkPath);
  expect(watermarkIndex).toBeGreaterThan(1);
  expect(args[watermarkIndex - 1]).toBe('-i');

  const previousInput = args.lastIndexOf('-i', watermarkIndex - 2);
  const options = args.slice(previousInput + 2, watermarkIndex - 1);
  expect(options.slice(0, 2)).toEqual([
    '-protocol_whitelist',
    DefaultProtocolWhitelist,
  ]);
  return options.slice(2);
}

const fade = { periodMins: 5, leadingEdge: true };

describe.each([
  ['vaapi', buildVaapi],
  ['software', buildSoftware],
] as const)('%s pipeline watermark loop options', (_name, build) => {
  test('animated watermark ignores the GIF loop flag', () => {
    const options = watermarkInputOptions(
      build({ ...baseWatermark, animated: true }),
    );

    expect(options.join(' ')).toBe('-ignore_loop 0');
  });

  test('static watermark gets no -ignore_loop', () => {
    expect(
      watermarkInputOptions(build({ ...baseWatermark, animated: false })),
    ).not.toContain('-ignore_loop');
    expect(watermarkInputOptions(build(baseWatermark))).not.toContain(
      '-ignore_loop',
    );
  });
});

test('animated watermark with a fade uses -ignore_loop and no -loop', () => {
  const options = watermarkInputOptions(
    buildVaapi({ ...baseWatermark, animated: true, fadeConfig: [fade] }),
  );

  expect(options.join(' ')).toBe('-ignore_loop 0');
});

test('static watermark with a fade still loops the still image', () => {
  const options = watermarkInputOptions(
    buildVaapi({ ...baseWatermark, fadeConfig: [fade] }),
  );

  expect(options.join(' ')).toBe('-loop 1');
});
