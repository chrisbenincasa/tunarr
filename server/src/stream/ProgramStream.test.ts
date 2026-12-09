import events from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { REMOTE_MEDIA_SOURCE_ID } from '../db/derived_types/StreamLineup.ts';
import { ProgramSourceType } from '../db/schema/base.ts';
import type { ISettingsDB } from '../db/interfaces/ISettingsDB.ts';
import type { MediaSourceDB } from '../db/mediaSourceDB.ts';
import {
  HlsOutputFormat,
  defaultHlsOptions,
} from '../ffmpeg/builder/constants.ts';
import type { FFmpegAssistedFactory } from '../ffmpeg/FFmpegModule.ts';
import type { FfmpegTranscodeSession } from '../ffmpeg/FfmpegTrancodeSession.ts';
import type { TranscodeSessionResult } from '../ffmpeg/types.ts';
import { Result } from '../types/result.ts';
import type { PlayerContext } from './PlayerStreamContext.ts';
import { ProgramStream } from './ProgramStream.ts';
import type { ProgramStreamDetailsFetcher } from './ProgramStreamDetailsFetcher.ts';
import type { ProgramStreamPlugin } from './plugins/ProgramStreamPlugin.ts';
import type { WatermarkResolver } from './WatermarkResolver.ts';

class ThrowingProgramStream extends ProgramStream {
  protected override setupInternal(): Promise<Result<TranscodeSessionResult>> {
    return Promise.reject(
      new Error('Streams with no video are not currently supported.'),
    );
  }
}

describe('ProgramStream', () => {
  it('turns a setup throw into a failed result', async () => {
    const stream = new ThrowingProgramStream(
      {} as ISettingsDB,
      {} as WatermarkResolver,
      {} as FFmpegAssistedFactory,
      {} as MediaSourceDB,
      {} as ProgramStreamDetailsFetcher,
      [],
      {} as PlayerContext,
      HlsOutputFormat(defaultHlsOptions),
    );

    const result = await stream.setup();

    expect(result.isFailure()).toBe(true);
    expect(stream.isInitialized()).toBe(false);
  });

  it('shuts down stream plugins once when shutdown() is called', () => {
    const plugin: ProgramStreamPlugin = {
      run: vi.fn().mockResolvedValue(Result.void()),
      shutdown: vi.fn().mockResolvedValue(Result.void()),
    };
    const fakeSession = Object.assign(new events.EventEmitter(), {
      kill: vi.fn(),
    });

    const stream = new ProgramStream(
      {} as ISettingsDB,
      {} as WatermarkResolver,
      {} as FFmpegAssistedFactory,
      {} as MediaSourceDB,
      {} as ProgramStreamDetailsFetcher,
      [plugin],
      {} as PlayerContext,
      HlsOutputFormat(defaultHlsOptions),
    );
    stream.transcodeSession = fakeSession as unknown as FfmpegTranscodeSession;

    stream.shutdown();
    fakeSession.emit('end');
    stream.shutdown();

    expect(fakeSession.kill).toHaveBeenCalled();
    expect(plugin.shutdown).toHaveBeenCalledTimes(1);
  });

  it('shuts down stream plugins when the transcode session ends naturally', () => {
    const plugin: ProgramStreamPlugin = {
      run: vi.fn().mockResolvedValue(Result.void()),
      shutdown: vi.fn().mockResolvedValue(Result.void()),
    };
    const fakeSession = Object.assign(new events.EventEmitter(), {
      kill: vi.fn(),
    });

    const stream = new ProgramStream(
      {} as ISettingsDB,
      {} as WatermarkResolver,
      {} as FFmpegAssistedFactory,
      {} as MediaSourceDB,
      {} as ProgramStreamDetailsFetcher,
      [plugin],
      {} as PlayerContext,
      HlsOutputFormat(defaultHlsOptions),
    );
    stream.transcodeSession = fakeSession as unknown as FfmpegTranscodeSession;

    fakeSession.emit('end');

    expect(plugin.shutdown).toHaveBeenCalledTimes(1);
  });

  it('degrades a remote-backed program to an error placeholder on the built-in backend', async () => {
    const fakeSession = {
      id: 'error-session',
      on: vi.fn(),
    } as unknown as TranscodeSessionResult['session'];
    const createPlaceholderSession = vi.fn(() =>
      Promise.resolve({ session: fakeSession } as TranscodeSessionResult),
    );
    const ffmpegFactory = vi.fn(() => ({
      createPlaceholderSession,
    })) as unknown as FFmpegAssistedFactory;
    const mediaSourceDB = {
      getById: vi.fn(),
    } as unknown as MediaSourceDB;

    const context = {
      lineupItem: {
        type: 'program',
        duration: 60_000,
        streamDuration: 60_000,
        programBeginMs: 1_700_000_000_000,
        startOffset: 0,
        infiniteLoop: false,
        program: {
          uuid: 'remote-prog-1',
          sourceType: ProgramSourceType.RemoteStream,
          mediaSourceId: REMOTE_MEDIA_SOURCE_ID,
        },
      },
      transcodeConfig: {},
      targetChannel: {},
    } as unknown as PlayerContext;

    const stream = new ProgramStream(
      {} as ISettingsDB,
      {} as CacheImageService,
      ffmpegFactory,
      mediaSourceDB,
      {} as ProgramStreamDetailsFetcher,
      [],
      context,
      HlsOutputFormat(defaultHlsOptions),
    );

    const result = await stream.setup();

    expect(result.isSuccess()).toBe(true);
    expect(createPlaceholderSession).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', title: 'Error' }),
    );
    expect(mediaSourceDB.getById).not.toHaveBeenCalled();
  });
});
