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
import type { TranscodeSessionResult } from '../ffmpeg/types.ts';
import type { CacheImageService } from '../services/cacheImageService.ts';
import type { Result } from '../types/result.ts';
import type { PlayerContext } from './PlayerStreamContext.ts';
import { ProgramStream } from './ProgramStream.ts';
import type { ProgramStreamDetailsFetcher } from './ProgramStreamDetailsFetcher.ts';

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
      {} as CacheImageService,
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
