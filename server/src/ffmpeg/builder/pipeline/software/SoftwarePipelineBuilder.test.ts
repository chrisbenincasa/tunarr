import { FileStreamSource } from '@/stream/types.ts';
import { EmptyFfmpegCapabilities } from '../../capabilities/FfmpegCapabilities.ts';
import {
  PixelFormatUnknown,
  PixelFormatYuv420P,
} from '../../format/PixelFormat.ts';
import { VideoInputSource } from '../../input/VideoInputSource.ts';
import { VideoStream } from '../../MediaStream.ts';
import {
  DefaultPipelineOptions,
  FfmpegState,
} from '../../state/FfmpegState.ts';
import { FrameState } from '../../state/FrameState.ts';
import { FrameSize } from '../../types.ts';
import { SoftwarePipelineBuilder } from './SoftwarePipelineBuilder.ts';

test('enforces the output pixel format when encoding a still image', () => {
  const size = FrameSize.withDimensions(1280, 720);
  const video = VideoInputSource.withStream(
    new FileStreamSource('/cards/tail.png'),
    VideoStream.create({
      inputKind: 'stillimage',
      codec: 'unknown',
      frameSize: size,
      index: 0,
      providedSampleAspectRatio: '1:1',
      displayAspectRatio: '1:1',
      pixelFormat: PixelFormatUnknown(),
    }),
  );
  const builder = new SoftwarePipelineBuilder(
    video,
    null,
    null,
    null,
    null,
    EmptyFfmpegCapabilities,
  );
  const pipeline = builder.build(
    FfmpegState.create({
      version: {
        versionString: '9.1',
        majorVersion: 9,
        minorVersion: 1,
        patchVersion: 0,
        isUnknown: false,
      },
    }),
    new FrameState({
      isAnamorphic: false,
      scaledSize: size,
      paddedSize: size,
      videoFormat: 'h264',
      pixelFormat: new PixelFormatYuv420P(),
      infiniteLoop: true,
    }),
    DefaultPipelineOptions,
  );

  const args = pipeline.getCommandArgs();
  expect(args).toContain('-pix_fmt');
  expect(args[args.indexOf('-pix_fmt') + 1]).toBe('yuv420p');
});
