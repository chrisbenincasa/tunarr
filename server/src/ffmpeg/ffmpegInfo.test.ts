import { ChildProcessHelper } from '@/util/ChildProcessHelper.js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FfmpegInfo, parseVideoDecoderNames } from './ffmpegInfo.ts';

const decodersOutput = `Decoders:
 V..... = Video
 A..... = Audio
 S..... = Subtitle
 .F.... = Frame-level multithreading
 ..S... = Slice-level multithreading
 ...X.. = Codec is experimental
 ....B. = Supports draw_horiz_band
 .....D = Supports direct rendering method 1
 ------
 V....D h264                 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V..... libdav1d             dav1d AV1 decoder by VideoLAN (codec av1)
 V....D libaom-av1           libaom AV1 (codec av1)
 V....D av1                  Alliance for Open Media AV1
 V..... av1_cuvid            Nvidia CUVID AV1 decoder (codec av1)
 A....D aac                  AAC (Advanced Audio Coding)
 S..... srt                  SubRip subtitle
`;

describe('parseVideoDecoderNames', () => {
  test('returns only video decoder names', () => {
    expect(parseVideoDecoderNames(decodersOutput)).toEqual([
      'h264',
      'libdav1d',
      'libaom-av1',
      'av1',
      'av1_cuvid',
    ]);
  });

  test('returns nothing for empty output', () => {
    expect(parseVideoDecoderNames('')).toEqual([]);
  });
});

describe('FfmpegInfo version checks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('getVersion returns error message when ffmpeg fails to execute', async () => {
    vi.spyOn(ChildProcessHelper.prototype, 'getStdout').mockRejectedValueOnce(
      new Error('EACCES: permission denied'),
    );
    const info = new FfmpegInfo('/usr/bin/ffmpeg', '/usr/bin/ffprobe');

    await expect(info.getVersion()).resolves.toEqual({
      versionString: 'unknown',
      isUnknown: true,
      error: 'EACCES: permission denied',
    });
  });

  test('getVersion stringifies non-Error failures', async () => {
    vi.spyOn(ChildProcessHelper.prototype, 'getStdout').mockRejectedValueOnce(
      'spawn failed',
    );
    const info = new FfmpegInfo('/usr/bin/ffmpeg', '/usr/bin/ffprobe');

    await expect(info.getVersion()).resolves.toEqual({
      versionString: 'unknown',
      isUnknown: true,
      error: 'spawn failed',
    });
  });

  test('getFfprobeVersion returns error message when ffprobe fails to execute', async () => {
    vi.spyOn(ChildProcessHelper.prototype, 'getStdout').mockRejectedValueOnce(
      new Error('ENOENT'),
    );
    const info = new FfmpegInfo('/usr/bin/ffmpeg', '/usr/bin/ffprobe');

    await expect(info.getFfprobeVersion()).resolves.toEqual({
      versionString: 'unknown',
      isUnknown: true,
      error: 'ENOENT',
    });
  });

  test.each([
    [
      'ErsatzTV-ffmpeg 9.1-2',
      'ffmpeg version n9.1-etv.2 Copyright (c) 2000-2026 the FFmpeg developers',
      {
        versionString: 'n9.1-etv.2',
        majorVersion: 9,
        minorVersion: 1,
        patchVersion: null,
        versionDetails: 'etv.2',
        isUnknown: false,
      },
    ],
    [
      'stock FFmpeg 9.1',
      'ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers',
      {
        versionString: '9.1',
        majorVersion: 9,
        minorVersion: 1,
        patchVersion: null,
        versionDetails: '',
        isUnknown: false,
      },
    ],
    [
      'git nightly N-build',
      'ffmpeg version N-118245-gabcdef1234 Copyright (c) 2000-2026 the FFmpeg developers',
      {
        versionString: 'N-118245-gabcdef1234',
        isUnknown: true,
      },
    ],
    [
      'unparsed 5.x prefix',
      'ffmpeg version n5.x-custom Copyright (c) 2000-2026 the FFmpeg developers',
      {
        versionString: 'n5.x-custom',
        isUnknown: true,
      },
    ],
    [
      'unexpected output',
      'not ffmpeg output',
      {
        versionString: 'unknown',
        isUnknown: true,
      },
    ],
  ])('parseFfmpegVersion handles %s', (_, output, expected) => {
    const info = new FfmpegInfo('/usr/bin/ffmpeg', '/usr/bin/ffprobe');
    expect(info.parseFfmpegVersion(output, 'ffmpeg')).toEqual(expected);
  });
});
