import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import type { FfmpegInfo, FfmpegVersionResult } from '@/ffmpeg/ffmpegInfo.js';
import { fileExists } from '@/util/fsUtil.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { FfmpegVersionHealthCheck } from './FfmpegVersionHealthCheck.ts';

vi.mock('@/util/fsUtil.js', () => ({
  fileExists: vi.fn(),
}));

const mockedFileExists = vi.mocked(fileExists);

function makeCheck(
  ffmpegVersion: FfmpegVersionResult,
  ffprobeVersion: FfmpegVersionResult = ffmpegVersion,
) {
  const settingsDB = {
    ffmpegSettings: () => ({
      ffmpegExecutablePath: '/usr/bin/ffmpeg',
      ffprobeExecutablePath: '/usr/bin/ffprobe',
    }),
  } as unknown as ISettingsDB;

  const ffmpegInfo = {
    getVersion: vi.fn().mockResolvedValue(ffmpegVersion),
    getFfprobeVersion: vi.fn().mockResolvedValue(ffprobeVersion),
  } as unknown as FfmpegInfo;

  return new FfmpegVersionHealthCheck(settingsDB, ffmpegInfo);
}

const version91Etv: FfmpegVersionResult = {
  versionString: 'n9.1-etv.2',
  majorVersion: 9,
  minorVersion: 1,
  versionDetails: 'etv.2',
  isUnknown: false,
};

const version91Stock: FfmpegVersionResult = {
  versionString: '9.1',
  majorVersion: 9,
  minorVersion: 1,
  isUnknown: false,
};

const version71: FfmpegVersionResult = {
  versionString: '7.1.1',
  majorVersion: 7,
  minorVersion: 1,
  patchVersion: 1,
  isUnknown: false,
};

const version51: FfmpegVersionResult = {
  versionString: '5.1.6',
  majorVersion: 5,
  minorVersion: 1,
  patchVersion: 6,
  isUnknown: false,
};

describe('FfmpegVersionHealthCheck', () => {
  beforeEach(() => {
    mockedFileExists.mockReset();
    mockedFileExists.mockResolvedValue(true);
  });

  test('returns error when ffmpeg is missing', async () => {
    mockedFileExists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const check = makeCheck(version91Etv);

    const status = await check.getStatus();
    expect(status.type).toBe('error');
    expect(status.context).toContain("ffmpeg doesn't exist");
  });

  test('returns error when ffprobe is missing', async () => {
    mockedFileExists.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const check = makeCheck(version91Etv);

    const status = await check.getStatus();
    expect(status.type).toBe('error');
    expect(status.context).toContain("ffprobe doesn't exist");
  });

  test('returns error when binary exists but fails to execute', async () => {
    const check = makeCheck({
      versionString: 'unknown',
      isUnknown: true,
      error: 'EACCES: permission denied',
    });

    const status = await check.getStatus();
    expect(status.type).toBe('error');
    expect(status.context).toContain('Found ffmpeg at /usr/bin/ffmpeg');
    expect(status.context).toContain('EACCES: permission denied');
  });

  test('ignores an empty execution error string', async () => {
    const check = makeCheck({
      versionString: 'N-118245-gabcdef1234',
      isUnknown: true,
      error: '',
    });

    const status = await check.getStatus();
    expect(status.type).toBe('info');
    expect(status.context).toContain(
      'Found ffmpeg (version N-118245-gabcdef1234)',
    );
  });

  test.each([
    ['ErsatzTV-ffmpeg 9.1-2 (n9.1-etv.2)', version91Etv],
    [
      'ErsatzTV-ffmpeg 9.1-2 (9.1-2)',
      {
        versionString: '9.1-2',
        majorVersion: 9,
        minorVersion: 1,
        versionDetails: '2',
        isUnknown: false,
      },
    ],
    ['stock FFmpeg 9.1', version91Stock],
    [
      'stock FFmpeg 10.0',
      {
        versionString: '10.0',
        majorVersion: 10,
        minorVersion: 0,
        isUnknown: false,
      },
    ],
  ])('returns healthy for %s', async (_, version) => {
    const check = makeCheck(version);
    const status = await check.getStatus();
    expect(status).toEqual({ type: 'healthy' });
  });

  test.each([
    [
      'FFmpeg 6.1',
      {
        versionString: '6.1.1',
        majorVersion: 6,
        minorVersion: 1,
        patchVersion: 1,
        isUnknown: false,
      },
    ],
    ['FFmpeg 7.1.1', version71],
    [
      'FFmpeg 8.1.2',
      {
        versionString: 'n8.1.2-etv.7',
        majorVersion: 8,
        minorVersion: 1,
        patchVersion: 2,
        isUnknown: false,
      },
    ],
    [
      'FFmpeg 9.0',
      {
        versionString: '9.0',
        majorVersion: 9,
        minorVersion: 0,
        isUnknown: false,
      },
    ],
  ])(
    'returns info (not warning) for supported non-recommended %s',
    async (_, version) => {
      const check = makeCheck(version);
      const status = await check.getStatus();
      expect(status.type).toBe('info');
      expect(status.context).toContain(
        `Found ffmpeg version ${version.versionString}`,
      );
      expect(status.context).toContain('9.1');
    },
  );

  test.each([
    ['git nightly N-build', 'N-118245-gabcdef1234'],
    ['gyan.dev date git build', '2025-02-01-git-1234567890-full_build'],
  ])(
    'returns info (not warning) for unrecognized %s',
    async (_, versionString) => {
      const check = makeCheck({ versionString, isUnknown: true });
      const status = await check.getStatus();
      expect(status.type).toBe('info');
      expect(status.context).toContain(
        `Found ffmpeg (version ${versionString})`,
      );
      expect(status.context).toContain('9.1');
    },
  );

  test.each([
    ['FFmpeg 5.1.6', version51],
    [
      'FFmpeg 6.0',
      {
        versionString: '6.0.1',
        majorVersion: 6,
        minorVersion: 0,
        patchVersion: 1,
        isUnknown: false,
      },
    ],
    [
      'unparsed 5.x prefix',
      {
        versionString: 'n5.x-custom',
        isUnknown: true,
      },
    ],
  ])('returns error for too-old %s', async (_, version) => {
    const check = makeCheck(version);
    const status = await check.getStatus();
    expect(status.type).toBe('error');
    expect(status.context).toContain('6.1');
    expect(status.context).toContain('9.1');
  });

  test('checks ffprobe even when ffmpeg is healthy', async () => {
    const infoCheck = makeCheck(version91Etv, version71);
    const infoStatus = await infoCheck.getStatus();
    expect(infoStatus.type).toBe('info');
    expect(infoStatus.context).toContain('Found ffprobe version 7.1.1');

    const errCheck = makeCheck(version91Etv, version51);
    const errStatus = await errCheck.getStatus();
    expect(errStatus.type).toBe('error');
    expect(errStatus.context).toContain('Found ffprobe version 5.1.6');
  });

  test('prioritizes ffprobe error over ffmpeg info', async () => {
    const check = makeCheck(version71, version51);
    const status = await check.getStatus();
    expect(status.type).toBe('error');
    expect(status.context).toContain('ffprobe');
  });
});
