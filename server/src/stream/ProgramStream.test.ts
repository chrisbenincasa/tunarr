import events from 'node:events';
import { describe, expect, it, vi } from 'vitest';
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
});
