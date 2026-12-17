import { FileStreamSource, HttpStreamSource } from '@/stream/types.js';
import { describe, expect, test } from 'vitest';
import { FfmpegCommandGenerator } from './FfmpegCommandGenerator.ts';
import {
  AudioStream,
  ExternalSubtitleStream,
  StillImageStream,
  SubtitleMethods,
  VideoStream,
} from './MediaStream.ts';
import { AudioInputSource } from './input/AudioInputSource.ts';
import { ConcatInputSource } from './input/ConcatInputSource.ts';
import { SubtitlesInputSource } from './input/SubtitlesInputSource.ts';
import { VideoInputSource } from './input/VideoInputSource.ts';
import { WatermarkInputSource } from './input/WatermarkInputSource.ts';
import { DefaultProtocolWhitelist } from './options/GlobalOption.ts';
import { ConcatInputFormatOption } from './options/input/ConcatInputFormatOption.ts';
import { AudioState } from './state/AudioState.ts';
import { ColorFormat } from './format/ColorFormat.ts';
import { PixelFormatUnknown } from './format/PixelFormat.ts';
import { FrameSize } from './types.ts';

describe('FfmpegCommandGenerator', () => {
  const generator = new FfmpegCommandGenerator();

  test('emits -protocol_whitelist before every -i input (video, audio, watermark, subtitle)', () => {
    const video = VideoInputSource.withStream(
      new FileStreamSource('/media/video.mkv'),
      VideoStream.create({
        inputKind: 'video',
        codec: 'h264',
        frameSize: FrameSize.create({ width: 1920, height: 1080 }),
        index: 0,
        providedSampleAspectRatio: '1:1',
        displayAspectRatio: '16:9',
        pixelFormat: PixelFormatUnknown(),
        colorFormat: ColorFormat.unknown,
      }),
    );

    const audio = AudioInputSource.withStream(
      new FileStreamSource('/media/audio.mp3'),
      AudioStream.create({ index: 0, codec: 'mp3', channels: 2 }),
      AudioState.create({}),
    );

    const watermark = new WatermarkInputSource(
      new FileStreamSource('/cache/images/logo.png'),
      StillImageStream.create({
        frameSize: FrameSize.create({ width: 100, height: -1 }),
        index: 0,
      }),
      {
        enabled: true,
        url: '/cache/images/logo.png',
        position: 'bottom-right',
        width: 10,
        verticalMargin: 5,
        horizontalMargin: 5,
        duration: 0,
        opacity: 100,
      },
    );

    const subtitle = new SubtitlesInputSource(
      new FileStreamSource('/media/subs.srt'),
      [new ExternalSubtitleStream('subrip', 0)],
      SubtitleMethods.Convert,
    );

    const args = generator.generateArgs(
      video,
      audio,
      watermark,
      subtitle,
      null,
      [],
    );

    const inputIndices = args
      .map((arg, idx) => (arg === '-i' ? idx : -1))
      .filter((idx) => idx !== -1);

    expect(inputIndices).toHaveLength(4);

    // Every -i must be preceded by its own -protocol_whitelist since FFmpeg
    // applies -protocol_whitelist per input.
    let prevBoundary = 0;
    for (const inputIdx of inputIndices) {
      const slice = args.slice(prevBoundary, inputIdx);
      const wlIdx = slice.indexOf('-protocol_whitelist');
      expect(wlIdx).toBeGreaterThanOrEqual(0);
      expect(slice[wlIdx + 1]).toBe(DefaultProtocolWhitelist);
      prevBoundary = inputIdx + 2;
    }
  });

  test('does not duplicate -protocol_whitelist when ConcatInputSource already supplies one', () => {
    const concat = new ConcatInputSource(
      new HttpStreamSource('http://localhost:8000/ffmpeg/playlist'),
      FrameSize.create({ width: 1920, height: 1080 }),
    );
    concat.addOption(new ConcatInputFormatOption());

    const args = generator.generateArgs(null, null, null, null, concat, []);

    const occurrences = args.filter((arg) => arg === '-protocol_whitelist');
    expect(occurrences).toHaveLength(1);
  });
});
