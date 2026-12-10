import { Container } from 'inversify';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import {
  DEFAULT_YT_DLP_FORMAT,
  RemoteStreamToolService,
  buildYtDlpResolveArgs,
  firstNonEmptyLine,
  parseResolvedUrls,
} from './RemoteStreamToolService.ts';
import { DetectRemoteStreamToolsStartupTask } from './startup/DetectRemoteStreamToolsStartupTask.ts';

describe('RemoteStreamToolService helpers', () => {
  test('firstNonEmptyLine extracts first non-empty trimmed line', () => {
    expect(firstNonEmptyLine('\n  2026.11.23 \nextra info')).toBe('2026.11.23');
    expect(firstNonEmptyLine('streamlink 8.6.3\n')).toBe('streamlink 8.6.3');
    expect(firstNonEmptyLine('   \n  ')).toBeUndefined();
  });

  test('parseResolvedUrls splits, trims, and keeps only URL lines', () => {
    expect(
      parseResolvedUrls(
        'https://video.example.com/1\nhttps://audio.example.com/2\n',
      ),
    ).toEqual(['https://video.example.com/1', 'https://audio.example.com/2']);
    expect(
      parseResolvedUrls(
        'WARNING: [youtube] Falling back to generic\nhttps://video.example.com/1\n',
      ),
    ).toEqual(['https://video.example.com/1']);
    expect(parseResolvedUrls('WARNING: no formats found\n')).toEqual([]);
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
  let getStdout: ReturnType<typeof vi.spyOn<ChildProcessHelper, 'getStdout'>>;

  beforeEach(() => {
    getStdout = vi.spyOn(ChildProcessHelper.prototype, 'getStdout');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('detectTools populates available tools, paths, and versions', async () => {
    const helper = new ChildProcessHelper();
    const service = new RemoteStreamToolService(helper);
    getStdout.mockImplementation(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        if (args[0] === 'yt-dlp') {
          return '/usr/local/bin/yt-dlp\n';
        }
        if (args[0] === 'streamlink') {
          return '/usr/bin/streamlink\n';
        }
      }
      if (cmd === '/usr/local/bin/yt-dlp' && args[0] === '--version') {
        return '2026.11.23\n';
      }
      if (cmd === '/usr/bin/streamlink' && args[0] === '--version') {
        return 'streamlink 8.6.3\n';
      }
      throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
    });

    await service.detectTools();

    expect(service.isAvailable('yt-dlp')).toBe(true);
    expect(service.isAvailable('streamlink')).toBe(true);
    expect(service.getToolPath('yt-dlp')).toBe('/usr/local/bin/yt-dlp');
    expect(service.getToolPath('streamlink')).toBe('/usr/bin/streamlink');
    expect(service.getStatus()).toEqual({
      streamlink: { available: true, version: 'streamlink 8.6.3' },
      ytDlp: { available: true, version: '2026.11.23' },
    });
    expect(getStdout).toHaveBeenCalledWith(
      expect.stringMatching(/^(which|where)$/),
      ['yt-dlp'],
      expect.objectContaining({ isPath: false }),
    );
    expect(getStdout).toHaveBeenCalledWith(
      '/usr/local/bin/yt-dlp',
      ['--version'],
      expect.objectContaining({ isPath: true }),
    );
  });

  test('detectTools marks missing tools as unavailable', async () => {
    const service = new RemoteStreamToolService(new ChildProcessHelper());
    getStdout.mockRejectedValue(new Error('not found'));

    await service.detectTools();

    expect(service.isAvailable('yt-dlp')).toBe(false);
    expect(service.isAvailable('streamlink')).toBe(false);
    expect(service.getToolPath('yt-dlp')).toBeUndefined();
    expect(service.getStatus()).toEqual({
      streamlink: { available: false, version: undefined },
      ytDlp: { available: false, version: undefined },
    });
  });

  test('resolveUrls returns resolved URLs when yt-dlp is available', async () => {
    const service = new RemoteStreamToolService(new ChildProcessHelper());
    getStdout.mockImplementation(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        if (args[0] === 'yt-dlp') {
          return '/usr/local/bin/yt-dlp\n';
        }
        throw new Error('not found');
      }
      if (cmd === '/usr/local/bin/yt-dlp' && args[0] === '--version') {
        return '2026.11.23\n';
      }
      if (cmd === '/usr/local/bin/yt-dlp' && args[0] === '-g') {
        return 'https://rr1.googlevideo.com/videoplayback?v=1\nhttps://rr1.googlevideo.com/videoplayback?a=2\n';
      }
      throw new Error('unexpected');
    });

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

  test('resolveUrls returns failure when yt-dlp is unavailable, returns empty output, or only stderr', async () => {
    const service = new RemoteStreamToolService(new ChildProcessHelper());
    const unavailableResult = await service.resolveUrls(
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    );
    expect(unavailableResult.isFailure()).toBe(true);

    getStdout.mockImplementation(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        return '/usr/local/bin/yt-dlp\n';
      }
      if (args[0] === '--version') {
        return '2026.11.23\n';
      }
      return '   \n';
    });
    await service.detectTools();

    const emptyResult = await service.resolveUrls(
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    );
    expect(emptyResult.isFailure()).toBe(true);
    expect(emptyResult.error.cause?.message).toBe(
      'yt-dlp returned no stream URLs for https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    );

    getStdout.mockResolvedValueOnce(
      'WARNING: Requested format is not available\n',
    );
    const stderrResult = await service.resolveUrls(
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    );
    expect(stderrResult.isFailure()).toBe(true);
    expect(stderrResult.error.cause?.message).toContain(
      'WARNING: Requested format is not available',
    );
  });

  test('DetectRemoteStreamToolsStartupTask resolves via Inversify and runs detection', async () => {
    getStdout.mockImplementation(async (cmd, args) => {
      if (cmd === 'which' || cmd === 'where') {
        return `/usr/local/bin/${args[0]}\n`;
      }
      if (args[0] === '--version') {
        return cmd.endsWith('yt-dlp') ? '2026.11.23\n' : 'streamlink 8.6.3\n';
      }
      throw new Error(`Unexpected command: ${cmd}`);
    });

    const container = new Container();
    container.bind(ChildProcessHelper).toSelf().inSingletonScope();
    container.bind(RemoteStreamToolService).toSelf().inSingletonScope();
    container.bind(DetectRemoteStreamToolsStartupTask).toSelf();

    const task = container.get(DetectRemoteStreamToolsStartupTask);
    const service = container.get(RemoteStreamToolService);

    await task.wait();

    expect(service.getStatus()).toEqual({
      streamlink: { available: true, version: 'streamlink 8.6.3' },
      ytDlp: { available: true, version: '2026.11.23' },
    });
  });
});
