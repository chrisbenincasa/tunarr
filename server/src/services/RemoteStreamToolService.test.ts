import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import { TUNARR_ENV_VARS } from '@/util/env.js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { CommandRunner } from './RemoteStreamToolService.ts';
import {
  DEFAULT_YT_DLP_FORMAT,
  RemoteStreamToolService,
  buildYtDlpResolveArgs,
  parseResolvedUrls,
  parseToolVersion,
} from './RemoteStreamToolService.ts';

describe('RemoteStreamToolService helpers', () => {
  test('parseToolVersion extracts first non-empty trimmed line', () => {
    expect(parseToolVersion('\n  2026.11.23 \nextra info')).toBe('2026.11.23');
    expect(parseToolVersion('streamlink 8.6.3\n')).toBe('streamlink 8.6.3');
    expect(parseToolVersion('   \n  ')).toBeUndefined();
  });

  test('parseResolvedUrls splits and trims non-empty lines', () => {
    expect(
      parseResolvedUrls(
        'https://video.example.com/1\nhttps://audio.example.com/2\n',
      ),
    ).toEqual(['https://video.example.com/1', 'https://audio.example.com/2']);
    expect(parseResolvedUrls('\n  \n')).toEqual([]);
  });

  test('buildYtDlpResolveArgs uses default format when omitted or empty', () => {
    expect(buildYtDlpResolveArgs('https://youtu.be/abc')).toEqual([
      '-g',
      '-f',
      DEFAULT_YT_DLP_FORMAT,
      '--no-playlist',
      '--',
      'https://youtu.be/abc',
    ]);
    expect(buildYtDlpResolveArgs('https://youtu.be/abc', '')).toEqual([
      '-g',
      '-f',
      DEFAULT_YT_DLP_FORMAT,
      '--no-playlist',
      '--',
      'https://youtu.be/abc',
    ]);
    expect(buildYtDlpResolveArgs('https://youtu.be/abc', '298+140')).toEqual([
      '-g',
      '-f',
      '298+140',
      '--no-playlist',
      '--',
      'https://youtu.be/abc',
    ]);
  });
});

describe('RemoteStreamToolService', () => {
  test('detectTools populates available tools, paths, and versions', async () => {
    const service = new RemoteStreamToolService();
    const runner: CommandRunner = vi.fn(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        if (args[0] === 'yt-dlp') {
          return { stdout: '/usr/local/bin/yt-dlp\n', stderr: '' };
        }
        if (args[0] === 'streamlink') {
          return { stdout: '/usr/bin/streamlink\n', stderr: '' };
        }
      }
      if (cmd === '/usr/local/bin/yt-dlp' && args[0] === '--version') {
        return { stdout: '2026.11.23\n', stderr: '' };
      }
      if (cmd === '/usr/bin/streamlink' && args[0] === '--version') {
        return { stdout: 'streamlink 8.6.3\n', stderr: '' };
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
    });

    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    expect(service.isAvailable('yt-dlp')).toBe(true);
    expect(service.isAvailable('streamlink')).toBe(true);
    expect(service.getToolPath('yt-dlp')).toBe('/usr/local/bin/yt-dlp');
    expect(service.getToolPath('streamlink')).toBe('/usr/bin/streamlink');
    expect(service.getStatus()).toEqual({
      streamlink: {
        available: true,
        version: 'streamlink 8.6.3',
        executablePath: '/usr/bin/streamlink',
        configuredPath: undefined,
        envOverride: false,
      },
      ytDlp: {
        available: true,
        version: '2026.11.23',
        executablePath: '/usr/local/bin/yt-dlp',
        configuredPath: undefined,
        envOverride: false,
      },
    });
  });

  test('detectTools marks missing tools as unavailable', async () => {
    const service = new RemoteStreamToolService();
    const runner: CommandRunner = vi.fn(async () => {
      throw new Error('not found');
    });

    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    expect(service.isAvailable('yt-dlp')).toBe(false);
    expect(service.isAvailable('streamlink')).toBe(false);
    expect(service.getToolPath('yt-dlp')).toBeUndefined();
    expect(service.getStatus()).toEqual({
      streamlink: {
        available: false,
        version: undefined,
        executablePath: undefined,
        configuredPath: undefined,
        envOverride: false,
      },
      ytDlp: {
        available: false,
        version: undefined,
        executablePath: undefined,
        configuredPath: undefined,
        envOverride: false,
      },
    });
  });

  test('resolveUrls returns resolved URLs when yt-dlp is available', async () => {
    const service = new RemoteStreamToolService();
    const runner: CommandRunner = vi.fn(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        if (args[0] === 'yt-dlp') {
          return { stdout: '/usr/local/bin/yt-dlp\n', stderr: '' };
        }
        throw new Error('not found');
      }
      if (cmd === '/usr/local/bin/yt-dlp' && args[0] === '--version') {
        return { stdout: '2026.11.23\n', stderr: '' };
      }
      if (cmd === '/usr/local/bin/yt-dlp' && args[0] === '-g') {
        return {
          stdout:
            'https://rr1.googlevideo.com/videoplayback?v=1\nhttps://rr1.googlevideo.com/videoplayback?a=2\n',
          stderr: '',
        };
      }
      throw new Error('unexpected');
    });

    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    const result = await service.resolveUrls(
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      '298+140',
    );
    expect(result.isSuccess()).toBe(true);
    expect(result.get()).toEqual([
      'https://rr1.googlevideo.com/videoplayback?v=1',
      'https://rr1.googlevideo.com/videoplayback?a=2',
    ]);
  });

  test('resolveUrls returns failure when yt-dlp is unavailable or returns empty output', async () => {
    const service = new RemoteStreamToolService();
    const unavailableResult = await service.resolveUrls(
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    );
    expect(unavailableResult.isFailure()).toBe(true);

    const runner: CommandRunner = vi.fn(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        return { stdout: '/usr/local/bin/yt-dlp\n', stderr: '' };
      }
      if (args[0] === '--version') {
        return { stdout: '2026.11.23\n', stderr: '' };
      }
      return { stdout: '   \n', stderr: '' };
    });
    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    const emptyResult = await service.resolveUrls(
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    );
    expect(emptyResult.isFailure()).toBe(true);
  });
});

describe('RemoteStreamToolService custom executable paths', () => {
  afterEach(() => {
    delete process.env[TUNARR_ENV_VARS.STREAMLINK_PATH];
    delete process.env[TUNARR_ENV_VARS.YT_DLP_PATH];
  });

  function fakeSettingsDB(remoteStreamTools?: {
    streamlinkExecutablePath?: string;
    ytDlpExecutablePath?: string;
  }): ISettingsDB {
    return {
      systemSettings: () => ({
        remoteStreamTools,
      }),
    } as unknown as ISettingsDB;
  }

  test('uses configured paths from SettingsDB without calling which/where', async () => {
    const service = new RemoteStreamToolService(
      fakeSettingsDB({
        streamlinkExecutablePath: '/opt/streamlink/bin/streamlink',
        ytDlpExecutablePath: '/opt/yt-dlp/yt-dlp',
      }),
    );
    const runner: CommandRunner = vi.fn(async (cmd, args) => {
      if (cmd === '/opt/streamlink/bin/streamlink' && args[0] === '--version') {
        return { stdout: 'streamlink 8.6.3\n', stderr: '' };
      }
      if (cmd === '/opt/yt-dlp/yt-dlp' && args[0] === '--version') {
        return { stdout: '2026.11.23\n', stderr: '' };
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
    });

    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    expect(service.isAvailable('streamlink')).toBe(true);
    expect(service.getToolPath('streamlink')).toBe(
      '/opt/streamlink/bin/streamlink',
    );
    expect(service.isAvailable('yt-dlp')).toBe(true);
    expect(service.getToolPath('yt-dlp')).toBe('/opt/yt-dlp/yt-dlp');
    expect(service.getStatus()).toEqual({
      streamlink: {
        available: true,
        version: 'streamlink 8.6.3',
        executablePath: '/opt/streamlink/bin/streamlink',
        configuredPath: '/opt/streamlink/bin/streamlink',
        envOverride: false,
      },
      ytDlp: {
        available: true,
        version: '2026.11.23',
        executablePath: '/opt/yt-dlp/yt-dlp',
        configuredPath: '/opt/yt-dlp/yt-dlp',
        envOverride: false,
      },
    });
  });

  test('environment variables override SettingsDB paths', async () => {
    process.env[TUNARR_ENV_VARS.STREAMLINK_PATH] = '/env/bin/streamlink';
    process.env[TUNARR_ENV_VARS.YT_DLP_PATH] = '/env/bin/yt-dlp';

    const service = new RemoteStreamToolService(
      fakeSettingsDB({
        streamlinkExecutablePath: '/settings/bin/streamlink',
        ytDlpExecutablePath: '/settings/bin/yt-dlp',
      }),
    );
    const runner: CommandRunner = vi.fn(async (cmd, args) => {
      if (cmd === '/env/bin/streamlink' && args[0] === '--version') {
        return { stdout: 'streamlink 8.7.0\n', stderr: '' };
      }
      if (cmd === '/env/bin/yt-dlp' && args[0] === '--version') {
        return { stdout: '2026.12.01\n', stderr: '' };
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
    });

    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    expect(service.getToolPath('streamlink')).toBe('/env/bin/streamlink');
    expect(service.getToolPath('yt-dlp')).toBe('/env/bin/yt-dlp');
    expect(service.getStatus()).toEqual({
      streamlink: {
        available: true,
        version: 'streamlink 8.7.0',
        executablePath: '/env/bin/streamlink',
        configuredPath: '/env/bin/streamlink',
        envOverride: true,
      },
      ytDlp: {
        available: true,
        version: '2026.12.01',
        executablePath: '/env/bin/yt-dlp',
        configuredPath: '/env/bin/yt-dlp',
        envOverride: true,
      },
    });
  });

  test('marks tool unavailable when configured path fails --version (no silent PATH fallback)', async () => {
    const service = new RemoteStreamToolService(
      fakeSettingsDB({
        streamlinkExecutablePath: '/missing/streamlink',
      }),
    );
    const runner: CommandRunner = vi.fn(async (cmd, args) => {
      if (cmd === '/missing/streamlink') {
        throw new Error('ENOENT');
      }
      if (cmd === 'which' || cmd === 'where') {
        if (args[0] === 'yt-dlp') {
          return { stdout: '/usr/bin/yt-dlp\n', stderr: '' };
        }
        throw new Error('should not fall back to PATH for streamlink');
      }
      if (cmd === '/usr/bin/yt-dlp' && args[0] === '--version') {
        return { stdout: '2026.11.23\n', stderr: '' };
      }
      throw new Error(`Unexpected command: ${cmd}`);
    });

    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    expect(service.isAvailable('streamlink')).toBe(false);
    expect(service.getToolPath('streamlink')).toBeUndefined();
    expect(service.getStatus().streamlink).toEqual({
      available: false,
      version: undefined,
      executablePath: undefined,
      configuredPath: '/missing/streamlink',
      envOverride: false,
    });
    expect(service.isAvailable('yt-dlp')).toBe(true);
  });

  test('rejects streamlink path containing ETV template sequence', async () => {
    const service = new RemoteStreamToolService(
      fakeSettingsDB({
        streamlinkExecutablePath: '/opt/{{secret}}/streamlink',
      }),
    );
    const runner: CommandRunner = vi.fn(async () => {
      throw new Error('not found');
    });

    service.setCommandRunnerForTesting(runner);
    await service.detectTools();

    expect(service.isAvailable('streamlink')).toBe(false);
    expect(service.getToolPath('streamlink')).toBeUndefined();
    expect(runner).not.toHaveBeenCalledWith(
      '/opt/{{secret}}/streamlink',
      expect.anything(),
      expect.anything(),
    );
  });
});
