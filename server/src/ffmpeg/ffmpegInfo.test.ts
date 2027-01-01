import { ChildProcessHelper } from '@/util/ChildProcessHelper.js';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mockLogger = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  trace: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: {
    isInitialized: true,
    root: mockLogger,
    child: () => mockLogger,
  },
}));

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
      errorReason: 'failed_to_run',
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
      errorReason: 'failed_to_run',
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
      errorReason: 'failed_to_run',
    });
  });

  describe('with real files', () => {
    let dir: string;

    beforeEach(async () => {
      dir = await fs.mkdtemp(path.join(tmpdir(), 'tunarr-ffmpeg-info-'));
    });

    afterEach(async () => {
      await fs.rm(dir, { recursive: true, force: true });
    });

    test('reports not_found when the executable does not exist', async () => {
      const missing = path.join(dir, 'ffmpeg');
      const info = new FfmpegInfo(missing, missing);

      expect((await info.getVersion()).errorReason).toBe('not_found');
      expect((await info.getFfprobeVersion()).errorReason).toBe('not_found');
    });

    test('reports failed_to_run when the file is not executable', async () => {
      const file = path.join(dir, 'ffmpeg');
      await fs.writeFile(file, 'not a program', { mode: 0o644 });

      const result = await new FfmpegInfo(file, file).getVersion();
      expect(result.errorReason).toBe('failed_to_run');
    });

    test.skipIf(process.platform === 'win32')(
      'reports failed_to_run when the interpreter is missing',
      async () => {
        const file = path.join(dir, 'ffmpeg');
        await fs.writeFile(file, `#!${dir}/no-such-interpreter\n`, {
          mode: 0o755,
        });

        const result = await new FfmpegInfo(file, file).getVersion();
        expect(result.error).toContain('ENOENT');
        expect(result.errorReason).toBe('failed_to_run');
      },
    );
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

describe('FfmpegInfo logging', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('logs structured warning when version output does not match', () => {
    const info = new FfmpegInfo('/usr/bin/ffmpeg', '/usr/bin/ffprobe');

    const result = info.parseFfmpegVersion('unexpected output', 'ffmpeg');

    expect(result).toEqual({ versionString: 'unknown', isUnknown: true });
    expect(mockLogger.warn).toHaveBeenCalledWith(
      {
        app: 'ffmpeg',
        executablePath: '/usr/bin/ffmpeg',
        output: 'unexpected output',
      },
      '%s -version command output not in the expected format',
      'ffmpeg',
    );
  });

  test('logs executable path and args when getVersion fails', async () => {
    const spawnErr = new Error('spawn failed');
    vi.spyOn(ChildProcessHelper.prototype, 'getStdout').mockRejectedValueOnce(
      spawnErr,
    );
    const info = new FfmpegInfo('/usr/bin/ffmpeg', '/usr/bin/ffprobe');

    const result = await info.getVersion();

    expect(result.isUnknown).toBe(true);
    expect(mockLogger.error).toHaveBeenCalledWith(
      { err: spawnErr, ffmpegPath: '/usr/bin/ffmpeg', args: ['-version'] },
      'Failed to get ffmpeg version',
    );
  });

  test('logs file path and raw output when probeFile receives invalid JSON', async () => {
    vi.spyOn(ChildProcessHelper.prototype, 'getStdout').mockResolvedValueOnce(
      'not valid json',
    );
    const info = new FfmpegInfo('/usr/bin/ffmpeg', '/usr/bin/ffprobe');

    await expect(info.probeFile('/media/movie.mkv')).rejects.toThrow(
      SyntaxError,
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        err: expect.any(SyntaxError),
        path: '/media/movie.mkv',
        ffprobePath: '/usr/bin/ffprobe',
        output: 'not valid json',
      }),
      'Unable to parse ffprobe JSON output for file %s',
      '/media/movie.mkv',
    );
  });
});
