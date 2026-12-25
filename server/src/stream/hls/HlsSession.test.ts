import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import type { ChannelOrmWithTranscodeConfig } from '@/db/schema/derivedTypes.js';
import type { OutputFormat } from '@/ffmpeg/builder/constants.js';
import type { OnDemandChannelService } from '@/services/OnDemandChannelService.js';
import type { PlayerContext } from '@/stream/PlayerStreamContext.js';
import type { StreamProgramCalculator } from '@/stream/StreamProgramCalculator.js';
import { Result } from '@/types/result.js';
import dayjs from 'dayjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import tmp from 'tmp';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GetSegmentStreamEndsTask } from '@/ffmpeg/GetSegmentStreamEnds.js';
import { MeasureAudioEncoderLeadTask } from '@/ffmpeg/MeasureAudioEncoderLeadTask.js';
import { ProgramStream } from '../ProgramStream.ts';
import { StartWaitCapMs } from './BaseHlsSession.js';
import type { HlsSessionOptions } from './HlsSession.js';
import { HlsSession, nextProgramPtsOffset } from './HlsSession.js';

vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: {
    child: () => ({
      bindings: () => ({}),
      setBindings: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      trace: vi.fn(),
      warn: vi.fn(),
    }),
  },
}));

vi.mock('@/stream/ConnectionTracker.ts', () => {
  return {
    ConnectionTracker: class {
      on = vi.fn();
      cancelCleanup = vi.fn();
      recordHeartbeat = vi.fn();
      removeStaleConnections = vi.fn(() => []);
    },
  };
});

const channelUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

type MakeSessionOverrides = {
  streamMode?: HlsSessionOptions['streamMode'];
  transcodeConfig?: Partial<ChannelOrmWithTranscodeConfig['transcodeConfig']>;
  settingsDB?: ISettingsDB;
};

function makeSession(
  transcodeDirectory: string,
  overrides: MakeSessionOverrides = {},
): HlsSession {
  const channel = {
    uuid: channelUuid,
    transcodeConfig: overrides.transcodeConfig ?? {},
  } as ChannelOrmWithTranscodeConfig;

  const options = {
    streamMode: overrides.streamMode ?? 'hls',
    initialSegmentCount: 2,
    transcodeDirectory,
  };

  return new HlsSession(
    channel,
    options,
    {} as StreamProgramCalculator,
    overrides.settingsDB ?? ({} as ISettingsDB),
    {} as OnDemandChannelService,
    (() => ({}) as unknown as ProgramStream) as (
      ctx: PlayerContext,
      fmt: OutputFormat,
    ) => ProgramStream,
  );
}
describe('HlsSession', () => {
  describe('getMasterPlaylist', () => {
    let dir: tmp.DirResult;

    beforeEach(() => {
      dir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      dir.removeCallback();
    });

    test('returns undefined when playlist.m3u8 does not exist', async () => {
      // Working directory will be created by initDirectories, but we skip that here.
      // The file simply won't exist.
      const session = makeSession(dir.name);
      const result = await session.getMasterPlaylist();
      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toBeUndefined();
    });
  });

  describe('trimSubtitlePlaylist', () => {
    let dir: tmp.DirResult;

    beforeEach(() => {
      dir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      dir.removeCallback();
    });

    test('returns undefined when subs.m3u8 does not exist', async () => {
      const session = makeSession(dir.name);
      const result = await session.trimSubtitlePlaylist();
      expect(result.isSuccess()).toBe(true);
      expect(result.get()).toBeUndefined();
    });

    test('derives a non-zero media sequence from segment file numbers on disk', async () => {
      const session = makeSession(dir.name);
      const workingDir = session.workingDirectory;
      await fs.mkdir(workingDir, { recursive: true });

      const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:4',
        '#EXT-X-MEDIA-SEQUENCE:0',
      ];
      for (let i = 20; i < 25; i++) {
        lines.push('#EXTINF:4.000000,', `sub${String(i).padStart(6, '0')}.vtt`);
      }
      await fs.writeFile(path.join(workingDir, 'subs.m3u8'), lines.join('\n'));

      const result = await session.trimSubtitlePlaylist();
      expect(result.isSuccess()).toBe(true);
      const trimResult = result.get();
      expect(trimResult).toBeDefined();
      expect(trimResult!.sequence).toBe(20);
      expect(trimResult!.playlist).toContain('#EXT-X-MEDIA-SEQUENCE:20');
    });

    test('trims a long subtitle playlist to its newest 20 segments', async () => {
      const session = makeSession(dir.name);
      const workingDir = session.workingDirectory;
      await fs.mkdir(workingDir, { recursive: true });

      const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:4',
        '#EXT-X-MEDIA-SEQUENCE:0',
      ];
      for (let i = 0; i < 60; i++) {
        lines.push('#EXTINF:4.000000,', `sub${String(i).padStart(6, '0')}.vtt`);
      }
      await fs.writeFile(path.join(workingDir, 'subs.m3u8'), lines.join('\n'));

      const result = await session.trimSubtitlePlaylist();
      expect(result.isSuccess()).toBe(true);
      const trimResult = result.get();
      expect(trimResult).toBeDefined();
      expect(trimResult!.sequence).toBe(40);
    });
  });

  describe('trimPlaylist', () => {
    let dir: tmp.DirResult;

    beforeEach(() => {
      dir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      dir.removeCallback();
    });

    test('lists only segments that pruning kept', async () => {
      const session = makeSession(dir.name);

      // startInternal() sets the playlist start that trimPlaylist() needs.
      // The mocked transcode loop bails on its first call.
      await (
        session as unknown as { startInternal(): Promise<void> }
      ).startInternal();
      await new Promise((resolve) => setTimeout(resolve, 20));

      const workingDir = session.workingDirectory;
      await fs.mkdir(workingDir, { recursive: true });

      // ffmpeg writes three lines per segment. A two-line fixture parses to
      // zero segments.
      const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:6',
        '#EXT-X-TARGETDURATION:4',
        '#EXT-X-MEDIA-SEQUENCE:0',
      ];
      for (let i = 0; i < 60; i++) {
        const name = `data${String(i).padStart(6, '0')}.ts`;
        lines.push(
          '#EXTINF:4.000000,',
          '#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00.000+0000',
          name,
        );
        await fs.writeFile(path.join(workingDir, name), '');
      }
      await fs.writeFile(
        path.join(workingDir, 'stream.m3u8'),
        lines.join('\n'),
      );

      expect((await session.trimPlaylist()).get()?.sequence).toBe(40);

      // The prune runs in the background, so wait for it to remove everything
      // below 40.
      const onDisk = await vi.waitFor(async () => {
        const files = (await fs.readdir(workingDir))
          .filter((f) => f.startsWith('data'))
          .sort();
        expect(files[0]).toBe('data000040.ts');
        return files;
      });

      const playlist = (await session.trimPlaylist()).get()?.playlist ?? '';
      const listed = [...playlist.matchAll(/data\d{6}\.ts/g)]
        .map((m) => m[0])
        .sort();
      expect(listed.length).toBeGreaterThan(0);
      expect(listed[0]).toBe('data000040.ts');
      for (const file of listed) {
        expect(onDisk).toContain(file);
      }
    });
  });

  describe('audio encoder lead prefetch', () => {
    let dir: tmp.DirResult;

    const settingsDB = {
      ffmpegSettings: () => ({ ffmpegExecutablePath: '/usr/bin/ffmpeg' }),
    } as unknown as ISettingsDB;

    const transcodeConfig = {
      audioFormat: 'aac',
      audioSampleRate: 48,
      audioChannels: 2,
    } as const;

    type PrefetchInternals = {
      startInternal(): Promise<void>;
      getAudioEncoderLead(): Promise<number>;
      getPtsOffset(): Promise<number>;
    };

    beforeEach(() => {
      dir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      dir.removeCallback();
    });

    test('measures once when an hls session starts and reuses the result', async () => {
      const run = vi
        .spyOn(MeasureAudioEncoderLeadTask.prototype, 'run')
        .mockResolvedValue(Result.success(1920));
      const session = makeSession(dir.name, { settingsDB, transcodeConfig });
      const internals = session as unknown as PrefetchInternals;

      await internals.startInternal();

      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith({
        encoder: 'aac',
        sampleRateKhz: 48,
        channels: 2,
      });

      // A program boundary reads the cached measurement.
      await expect(internals.getAudioEncoderLead()).resolves.toBe(1920);
      expect(run).toHaveBeenCalledTimes(1);
    });

    test('does not measure for hls_direct_v2', async () => {
      const run = vi.spyOn(MeasureAudioEncoderLeadTask.prototype, 'run');
      const session = makeSession(dir.name, {
        streamMode: 'hls_direct_v2',
        settingsDB,
        transcodeConfig,
      });

      await (session as unknown as PrefetchInternals).startInternal();

      expect(run).not.toHaveBeenCalled();
    });

    test('uses no lead and skips the probe when audio is copied', async () => {
      const run = vi.spyOn(MeasureAudioEncoderLeadTask.prototype, 'run');
      const session = makeSession(dir.name, {
        settingsDB,
        transcodeConfig: { ...transcodeConfig, audioFormat: 'copy' },
      });

      await expect(
        (session as unknown as PrefetchInternals).getAudioEncoderLead(),
      ).resolves.toBe(0);
      expect(run).not.toHaveBeenCalled();
    });

    test('uses no lead when the probe reports a failure', async () => {
      vi.spyOn(MeasureAudioEncoderLeadTask.prototype, 'run').mockResolvedValue(
        Result.failure('unknown encoder'),
      );
      const session = makeSession(dir.name, { settingsDB, transcodeConfig });

      await expect(
        (session as unknown as PrefetchInternals).getAudioEncoderLead(),
      ).resolves.toBe(0);
    });

    // The session prefetches without awaiting, so a rejected cached promise
    // would make every later program boundary throw.
    test('uses no lead when the probe throws, and keeps serving the cached result', async () => {
      const run = vi
        .spyOn(MeasureAudioEncoderLeadTask.prototype, 'run')
        .mockRejectedValue(new Error('spawn ffmpeg ENOENT'));
      const session = makeSession(dir.name, { settingsDB, transcodeConfig });
      const internals = session as unknown as PrefetchInternals;

      await internals.startInternal();

      await expect(internals.getAudioEncoderLead()).resolves.toBe(0);
      await expect(internals.getAudioEncoderLead()).resolves.toBe(0);
      expect(run).toHaveBeenCalledTimes(1);
    });

    test('offsets the next program from the newest segment and the encoder lead', async () => {
      const segmentEnds = vi
        .spyOn(GetSegmentStreamEndsTask.prototype, 'run')
        .mockResolvedValue(
          Result.success({ audioEnd: 1083361, nonAudioEnd: 1083001 }),
        );
      vi.spyOn(MeasureAudioEncoderLeadTask.prototype, 'run').mockResolvedValue(
        Result.success(1920),
      );
      const session = makeSession(dir.name, { settingsDB, transcodeConfig });
      await fs.mkdir(session.workingDirectory, { recursive: true });
      for (const file of ['data000001.ts', 'data000002.ts']) {
        await fs.writeFile(path.join(session.workingDirectory, file), '');
      }

      const offset = await (
        session as unknown as PrefetchInternals
      ).getPtsOffset();

      expect(segmentEnds).toHaveBeenCalledWith(
        path.join(session.workingDirectory, 'data000002.ts'),
      );
      // Audio end plus the lead, one tick past.
      expect(offset).toBe(1085282);
    });
  });

  describe('compactPlaylist (private)', () => {
    type Internals = {
      startInternal(): Promise<void>;
      compactPlaylist(): Promise<void>;
      segmentWindow(n: number): Promise<[number, number] | undefined>;
      lock: { runExclusive<T>(fn: () => Promise<T>): Promise<T> };
    };

    const internals = (session: HlsSession) => session as unknown as Internals;

    let refDir: tmp.DirResult;
    let dir: tmp.DirResult;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      refDir = tmp.dirSync({ unsafeCleanup: true });
      dir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      vi.useRealTimers();
      refDir.removeCallback();
      dir.removeCallback();
    });

    async function startSession(
      transcodeDirectory: string,
      streamMode: HlsSessionOptions['streamMode'] = 'hls',
    ) {
      const session = makeSession(transcodeDirectory, { streamMode });
      await internals(session).startInternal();
      await fs.mkdir(session.workingDirectory, { recursive: true });
      return session;
    }

    function playlistPath(session: HlsSession) {
      return path.join(session.workingDirectory, 'stream.m3u8');
    }

    // Writes the playlist the way ffmpeg does with append_list and
    // discont_start: a header DISCONTINUITY while the list starts at
    // sequence 0, and a body DISCONTINUITY before each later process's
    // first segment.
    class FakeFfmpeg {
      #body: string[] = [];
      #mediaSequence = 0;
      #headerDiscontinuity = false;

      constructor(private session: HlsSession) {}

      async loadFromDisk() {
        const lines = (await fs.readFile(playlistPath(this.session), 'utf-8'))
          .split('\n')
          .filter((line) => line.length > 0);
        const bodyStart = lines.findIndex((l) => l.startsWith('#EXTINF:'));
        const sequence = lines
          .find((l) => l.startsWith('#EXT-X-MEDIA-SEQUENCE:'))
          ?.split(':')[1];
        this.#mediaSequence = parseInt(sequence ?? '0');
        this.#body = lines.slice(bodyStart);
      }

      startProcess(isFirst: boolean) {
        if (!isFirst) {
          this.#body.push('#EXT-X-DISCONTINUITY');
          this.#headerDiscontinuity = this.#mediaSequence === 0;
        }
      }

      async writeSegment(n: number, duration: number) {
        this.#body.push(
          `#EXTINF:${duration.toFixed(6)},`,
          '#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00.000+0000',
          `/stream/channels/${channelUuid}/hls/data${String(n).padStart(6, '0')}.ts`,
        );
        const header = [
          '#EXTM3U',
          '#EXT-X-VERSION:6',
          '#EXT-X-TARGETDURATION:4',
          `#EXT-X-MEDIA-SEQUENCE:${this.#mediaSequence}`,
          ...(this.#headerDiscontinuity ? ['#EXT-X-DISCONTINUITY'] : []),
          '#EXT-X-INDEPENDENT-SEGMENTS',
        ];
        await fs.writeFile(
          playlistPath(this.session),
          [...header, ...this.#body, ''].join('\n'),
        );
      }

      get segmentCount() {
        return this.#body.filter((l) => l.startsWith('#EXTINF:')).length;
      }
    }

    test.each(['hls', 'hls_direct_v2'] as const)(
      'serves the same playlists as a session that never compacts (%s)',
      async (streamMode) => {
        const reference = await startSession(refDir.name, streamMode);
        const session = await startSession(dir.name, streamMode);
        const refFfmpeg = new FakeFfmpeg(reference);
        const ffmpeg = new FakeFfmpeg(session);

        // Long programs outrun the 20-segment window, so compaction drops whole
        // programs. Polling every other segment lets two short programs'
        // discontinuities leave the window between polls, which exercises the
        // discontinuity sequence cap. The reference file never shrinks, so the
        // cost grows with the square of the total segment count.
        const programLengths = [24, 1, 2, 22, 1, 1, 26, 3, 21, 2, 1, 23];
        let segmentNumber = 0;
        let servedFrom = 0;
        let maxFileSegments = 0;

        // Appending never moves an earlier segment's window. Only compaction
        // can, so windows are compared on both sides of each compaction.
        const expectSameWindows = async () => {
          for (let n = servedFrom; n < segmentNumber; n++) {
            expect(await internals(session).segmentWindow(n)).toEqual(
              await internals(reference).segmentWindow(n),
            );
          }
        };

        for (const [program, length] of programLengths.entries()) {
          const isFirst = program === 0;
          if (!isFirst) {
            await expectSameWindows();
            await internals(session).compactPlaylist();
            await expectSameWindows();
            await ffmpeg.loadFromDisk();
          }
          refFfmpeg.startProcess(isFirst);
          ffmpeg.startProcess(isFirst);

          for (let i = 0; i < length; i++) {
            // ffmpeg ends each program with a short segment.
            const duration =
              i === length - 1 ? 1.5 + (program % 3) * 0.7 : 4.004;
            await refFfmpeg.writeSegment(segmentNumber, duration);
            await ffmpeg.writeSegment(segmentNumber, duration);
            segmentNumber++;
            maxFileSegments = Math.max(maxFileSegments, ffmpeg.segmentCount);

            if (segmentNumber % 2 !== 0) {
              continue;
            }
            const expected = (await reference.trimPlaylist()).get();
            const actual = (await session.trimPlaylist()).get();
            expect(actual?.playlist).toEqual(expected?.playlist);
            expect(actual?.sequence).toEqual(expected?.sequence);
            expect(actual?.discontinuitySequence).toEqual(
              expected?.discontinuitySequence,
            );
            servedFrom = actual?.sequence ?? 0;
          }
        }

        await expectSameWindows();

        expect(refFfmpeg.segmentCount).toBe(segmentNumber);
        // Bounded by the served window, the one segment it can lag between
        // polls, and the longest program.
        expect(maxFileSegments).toBeLessThanOrEqual(
          20 + 1 + Math.max(...programLengths),
        );
      },
    );

    test('skips compaction while the session lock is held', async () => {
      const session = await startSession(dir.name);
      const ffmpeg = new FakeFfmpeg(session);
      ffmpeg.startProcess(true);
      for (let n = 0; n < 40; n++) {
        await ffmpeg.writeSegment(n, 4);
      }
      await session.trimPlaylist();
      const before = await fs.readFile(playlistPath(session), 'utf-8');

      // Session.start() holds the lock while the first programs transcode.
      // Waiting on it here would deadlock.
      await internals(session).lock.runExclusive(() =>
        internals(session).compactPlaylist(),
      );

      expect(await fs.readFile(playlistPath(session), 'utf-8')).toBe(before);
    });
  });

  describe('getLastSubtitleSegmentNumber (private)', () => {
    let dir: tmp.DirResult;

    beforeEach(() => {
      dir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      dir.removeCallback();
    });

    test('returns 0 when no .vtt segments exist', async () => {
      const session = makeSession(dir.name);
      await fs.mkdir(session.workingDirectory, { recursive: true });

      const result = await (
        session as unknown as {
          getLastSubtitleSegmentNumber(): Promise<number>;
        }
      ).getLastSubtitleSegmentNumber();

      expect(result).toBe(0);
    });

    test('returns one past the highest existing .vtt segment number', async () => {
      const session = makeSession(dir.name);
      const workingDir = session.workingDirectory;
      await fs.mkdir(workingDir, { recursive: true });
      for (const n of [0, 1, 2, 3, 4]) {
        await fs.writeFile(
          path.join(workingDir, `sub${String(n).padStart(6, '0')}.vtt`),
          'WEBVTT\n',
        );
      }

      const result = await (
        session as unknown as {
          getLastSubtitleSegmentNumber(): Promise<number>;
        }
      ).getLastSubtitleSegmentNumber();

      expect(result).toBe(5);
    });
  });

  describe('deleteOldSegmentFiles (private)', () => {
    let dir: tmp.DirResult;

    beforeEach(() => {
      dir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      dir.removeCallback();
    });

    async function callDeleteOldSegmentFiles(
      session: HlsSession,
      sequenceNum: number,
      extensions: string[],
    ) {
      return (
        session as unknown as {
          deleteOldSegmentFiles(
            sequenceNum: number,
            extensions: string[],
          ): Promise<void>;
        }
      ).deleteOldSegmentFiles(sequenceNum, extensions);
    }

    test('deletes .ts/.mp4 segments below the sequence number (regression)', async () => {
      const session = makeSession(dir.name);
      const workingDir = session.workingDirectory;
      await fs.mkdir(workingDir, { recursive: true });
      for (const n of [0, 1, 2, 3, 4]) {
        await fs.writeFile(
          path.join(workingDir, `data${String(n).padStart(6, '0')}.ts`),
          '',
        );
      }

      await callDeleteOldSegmentFiles(session, 3, ['.ts', '.mp4']);

      const remaining = await fs.readdir(workingDir);
      expect(remaining.sort()).toEqual(['data000003.ts', 'data000004.ts']);
    });

    test('deletes .vtt segments below the sequence number', async () => {
      const session = makeSession(dir.name);
      const workingDir = session.workingDirectory;
      await fs.mkdir(workingDir, { recursive: true });
      for (const n of [0, 1, 2, 3, 4]) {
        await fs.writeFile(
          path.join(workingDir, `sub${String(n).padStart(6, '0')}.vtt`),
          'WEBVTT\n',
        );
      }

      await callDeleteOldSegmentFiles(session, 3, ['.vtt']);

      const remaining = await fs.readdir(workingDir);
      expect(remaining.sort()).toEqual(['sub000003.vtt', 'sub000004.vtt']);
    });

    test('extensions filter is respected — .vtt deletion leaves .ts files untouched', async () => {
      const session = makeSession(dir.name);
      const workingDir = session.workingDirectory;
      await fs.mkdir(workingDir, { recursive: true });
      await fs.writeFile(path.join(workingDir, 'data000000.ts'), '');
      await fs.writeFile(path.join(workingDir, 'sub000000.vtt'), 'WEBVTT\n');

      await callDeleteOldSegmentFiles(session, 5, ['.vtt']);

      const remaining = await fs.readdir(workingDir);
      expect(remaining.sort()).toEqual(['data000000.ts']);
    });
  });

  test.each([
    { streamMode: 'hls', hasSubtitlePlaylist: false, expectedStarted: true },
    {
      streamMode: 'hls_direct_v2',
      hasSubtitlePlaylist: false,
      expectedStarted: false,
    },
    {
      streamMode: 'hls_direct_v2',
      hasSubtitlePlaylist: true,
      expectedStarted: true,
    },
  ] as const)(
    '$streamMode startup with a selected subtitle rendition (physical playlist: $hasSubtitlePlaylist)',
    async ({ streamMode, hasSubtitlePlaylist, expectedStarted }) => {
      const dir = tmp.dirSync({ unsafeCleanup: true });
      const filesWritten = Promise.withResolvers<void>();
      const transcodeEnded = Promise.withResolvers<void>();
      const transcode = {
        streamDuration: dayjs.duration(30, 'minutes'),
        kill: transcodeEnded.resolve,
        wait: () => transcodeEnded.promise,
        exited: transcodeEnded.promise,
      };
      const programStream = {
        on: vi.fn(),
        setup: () => Promise.resolve(Result.success(transcode)),
        renditions: { subtitle: { language: 'eng', default: true } },
        transcodeSession: transcode,
        start: async () => {
          const files = ['stream.m3u8', 'data000000.ts', 'data000001.ts'];
          if (hasSubtitlePlaylist) {
            files.push('subs.m3u8');
          }
          await Promise.all(
            files.map((file) =>
              fs.writeFile(path.join(session.workingDirectory, file), ''),
            ),
          );
          filesWritten.resolve();
        },
      };
      const session = new HlsSession(
        {
          uuid: channelUuid,
          transcodeConfig: {},
        } as ChannelOrmWithTranscodeConfig,
        { streamMode, initialSegmentCount: 2, transcodeDirectory: dir.name },
        {
          getCurrentLineupItem: () =>
            Promise.resolve(
              Result.success({
                lineupItem: { duration: 1_800_000 },
                channelContext: {},
                sourceChannel: {},
              }),
            ),
        } as unknown as StreamProgramCalculator,
        {} as ISettingsDB,
        {
          getLiveTimestamp: () => Promise.resolve(Date.now()),
        } as unknown as OnDemandChannelService,
        () => programStream as unknown as ProgramStream,
      );
      session.on('error', () => {});

      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const startup = session.start();
        await filesWritten.promise;
        vi.setSystemTime(Date.now() + StartWaitCapMs);
        await startup;

        expect(session.started).toBe(expectedStarted);
        if (!expectedStarted) {
          expect(session.error).toHaveProperty(
            'cause.message',
            `Stream was not ready after ${StartWaitCapMs}ms`,
          );
        }
      } finally {
        await session.stop({ waitForExit: false });
        vi.useRealTimers();
        dir.removeCallback();
      }
    },
  );

  describe('transcode liveness during the start wait', () => {
    let tmpDir: tmp.DirResult;

    beforeEach(() => {
      tmpDir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      tmpDir.removeCallback();
    });

    function makeSessionWithLineup(getCurrentLineupItem: () => Promise<never>) {
      return new HlsSession(
        {
          uuid: channelUuid,
          transcodeConfig: {},
        } as ChannelOrmWithTranscodeConfig,
        {
          streamMode: 'hls',
          initialSegmentCount: 2,
          transcodeDirectory: tmpDir.name,
        },
        { getCurrentLineupItem } as unknown as StreamProgramCalculator,
        {} as ISettingsDB,
        {
          getLiveTimestamp: vi.fn(() => Promise.resolve(Date.now())),
        } as unknown as OnDemandChannelService,
        (() => ({}) as unknown as ProgramStream) as (
          ctx: PlayerContext,
          fmt: OutputFormat,
        ) => ProgramStream,
      );
    }

    test('reports the transcode running while the run loop is alive', async () => {
      const session = makeSessionWithLineup(() => new Promise<never>(() => {}));
      const internals = session as unknown as {
        startInternal(): Promise<void>;
        isTranscodeRunning(): boolean;
      };

      await internals.startInternal();

      expect(internals.isTranscodeRunning()).toBe(true);
    });

    test('fails the start at once when the run loop dies before writing segments', async () => {
      const session = makeSessionWithLineup(() =>
        Promise.reject(new Error('lineup lookup failed')),
      );
      session.on('error', () => {});

      const startedAt = Date.now();
      await session.start();

      expect(session.hasError).toBe(true);
      expect(session.error).toHaveProperty(
        'cause.message',
        'ffmpeg exited before the stream was ready',
      );
      expect(Date.now() - startedAt).toBeLessThan(3_000);
    });
  });

  describe('stop during program setup', () => {
    let tmpDir: tmp.DirResult;

    beforeEach(() => {
      tmpDir = tmp.dirSync({ unsafeCleanup: true });
    });

    afterEach(() => {
      tmpDir.removeCallback();
    });

    // A stop that lands while the next program is still probing must not
    // leave a freshly spawned ffmpeg that nothing tracks (issue #1950).
    test('does not start a transcode once the session has stopped', async () => {
      let finishSetup: (value: Result<unknown>) => void = () => {};
      const setupDone = new Promise<Result<unknown>>((resolve) => {
        finishSetup = resolve;
      });

      const transcodeSession = {
        streamDuration: dayjs.duration(30, 'minutes'),
        kill: vi.fn(),
        wait: vi.fn(() => Promise.resolve({ code: 0, signal: null })),
        exited: Promise.resolve(),
      };
      const start = vi.fn(() => Promise.resolve());
      const programStream = {
        on: vi.fn(),
        setup: vi.fn(() => setupDone),
        start,
        renditions: undefined,
        transcodeSession,
      };

      const session = new HlsSession(
        {
          uuid: channelUuid,
          transcodeConfig: {},
        } as ChannelOrmWithTranscodeConfig,
        {
          streamMode: 'hls',
          initialSegmentCount: 2,
          transcodeDirectory: tmpDir.name,
        },
        {
          getCurrentLineupItem: vi.fn(() =>
            Promise.resolve(
              Result.success({
                lineupItem: { streamDuration: 1_800_000, duration: 1_800_000 },
                channelContext: {},
                sourceChannel: {},
              }),
            ),
          ),
        } as unknown as StreamProgramCalculator,
        {} as ISettingsDB,
        {
          getLiveTimestamp: vi.fn(() => Promise.resolve(Date.now())),
        } as unknown as OnDemandChannelService,
        (() => programStream as unknown as ProgramStream) as (
          ctx: PlayerContext,
          fmt: OutputFormat,
        ) => ProgramStream,
      );

      const internals = session as unknown as {
        startInternal(): Promise<void>;
      };
      await internals.startInternal();
      await vi.waitFor(() => expect(programStream.setup).toHaveBeenCalled());

      await session.stop({ waitForExit: false });
      expect(session.state).toBe('stopped');

      finishSetup(Result.success(transcodeSession));
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(start).not.toHaveBeenCalled();
    });
  });
});

describe('nextProgramPtsOffset', () => {
  test('starts the next audio where the previous audio ended', () => {
    // Audio ends 360 ticks after video, and AAC places its first packet 1920
    // ticks before the offset.
    const offset = nextProgramPtsOffset(
      { audioEnd: 1083361, nonAudioEnd: 1083001 },
      1920,
    );

    expect(offset).toBe(1085282);
    expect(offset - 1920).toBe(1083361 + 1);
  });

  test('absorbs an audio shortfall up to the encoder lead without an audio gap', () => {
    // Audio ends 240 ticks before video. The lead still covers it.
    const offset = nextProgramPtsOffset(
      { audioEnd: 1082761, nonAudioEnd: 1083001 },
      1920,
    );

    expect(offset - 1920).toBe(1082761 + 1);
  });

  test('never starts video before the previous video ended', () => {
    // The audio shortfall is larger than the lead, so video sets the offset.
    const offset = nextProgramPtsOffset(
      { audioEnd: 1080000, nonAudioEnd: 1083001 },
      480,
    );

    expect(offset).toBe(1083002);
  });

  test('uses the remaining stream when the segment has only one kind', () => {
    expect(nextProgramPtsOffset({ nonAudioEnd: 9000 }, 1920)).toBe(9001);
    expect(nextProgramPtsOffset({ audioEnd: 9000 }, 1920)).toBe(10921);
  });

  test('matches the old offset when there is no lead and audio ends first', () => {
    expect(nextProgramPtsOffset({ audioEnd: 8000, nonAudioEnd: 9000 }, 0)).toBe(
      9001,
    );
  });
});
