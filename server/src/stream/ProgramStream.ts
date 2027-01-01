import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import type { FfmpegTranscodeSession } from '@/ffmpeg/FfmpegTrancodeSession.js';
import type { OutputFormat } from '@/ffmpeg/builder/constants.js';
import type { TranscodeSessionResult } from '@/ffmpeg/types.js';
import { Result } from '@/types/result.js';
import type { Maybe } from '@/types/util.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import type { Watermark } from '@tunarr/types';
import dayjs from 'dayjs';
import { isUndefined } from 'lodash-es';
import events from 'node:events';
import { PassThrough } from 'node:stream';
import type {
  ContentBackedStreamLineupItem,
  ErrorStreamLineupItem,
  OfflineStreamLineupItem,
} from '../db/derived_types/StreamLineup.ts';
import {
  isContentBackedLineupItem,
  isRemoteBackedLineupItem,
} from '../db/derived_types/StreamLineup.ts';
import { MediaSourceDB } from '../db/mediaSourceDB.ts';
import type { FFmpegAssistedFactory } from '../ffmpeg/FFmpegModule.ts';
import type { StreamOptions } from '../ffmpeg/types.ts';
import { KEYS } from '../types/inject.ts';
import { assisted, injected, multiInjected } from '../util/assistedInject.ts';
import { caughtErrorToError, isDefined } from '../util/index.ts';
import { InjectLogger } from '../util/inject.ts';
import type { PlayerContext } from './PlayerStreamContext.ts';
import { ProgramStreamDetailsFetcher } from './ProgramStreamDetailsFetcher.ts';
import type { ProgramStreamPlugin } from './plugins/ProgramStreamPlugin.ts';
import type { StreamRenditions } from './types.ts';
import { WatermarkResolver } from './WatermarkResolver.ts';

type ProgramStreamEvents = {
  // Emitted when the stream has reached a fatal error point
  // This means that both the program and error stream have failed to play.
  error: [];
};

/**
 * Implements the functionality of managing an output stream
 * for a given program. This class is essentially a lineup item + transcode session
 */
export class ProgramStream extends events.EventEmitter<ProgramStreamEvents> {
  @InjectLogger() declare private readonly logger: Logger;

  private outStream?: PassThrough;
  private hadError: boolean = false;
  private pluginsShutdown: boolean = false;
  private _transcodeSession: Maybe<FfmpegTranscodeSession>;
  private _renditions?: StreamRenditions;

  constructor(
    @injected(KEYS.SettingsDB) protected settingsDB: ISettingsDB,
    @injected(WatermarkResolver) private watermarkResolver: WatermarkResolver,
    @injected(KEYS.FFmpegFactory)
    protected ffmpegFactory: FFmpegAssistedFactory,
    @injected(MediaSourceDB) private mediaSourceDB: MediaSourceDB,
    @injected(ProgramStreamDetailsFetcher)
    private programStreamDetails: ProgramStreamDetailsFetcher,
    @multiInjected(KEYS.ProgramStreamPlugin)
    private streamPlugins: ProgramStreamPlugin[],
    @assisted public context: PlayerContext,
    @assisted protected outputFormat: OutputFormat,
    @assisted public opts?: Partial<StreamOptions>,
  ) {
    super();
  }

  async setup(): Promise<Result<FfmpegTranscodeSession>> {
    if (this.isInitialized()) {
      return Result.success(this._transcodeSession!);
    }

    // A throw here would skip the caller's error-stream fallback, and the
    // session would retry the same item in a tight loop.
    const result = await this.setupInternal().catch((e: unknown) =>
      Result.forError<TranscodeSessionResult>(caughtErrorToError(e)),
    );

    result.forEach((value) => {
      this.transcodeSession = value.session;
      this._renditions = value.renditions;
    });

    return result.map((r) => r.session);
  }

  protected async setupInternal(): Promise<Result<TranscodeSessionResult>> {
    const { lineupItem } = this.context;
    switch (lineupItem.type) {
      case 'program':
      case 'commercial':
      case 'fallback':
        if (isRemoteBackedLineupItem(lineupItem)) {
          return this.setupErrorItem({
            type: 'error',
            error: 'Remote streams require the ErsatzTV next streaming backend',
            duration: lineupItem.duration,
            streamDuration: lineupItem.streamDuration,
            programBeginMs: lineupItem.programBeginMs,
            startOffset: lineupItem.startOffset,
          });
        }
        return this.setupContentItem(lineupItem);
      case 'offline':
        return this.setupOfflineItem(lineupItem);
      case 'error':
        return this.setupErrorItem(lineupItem);
      case 'redirect':
        return Result.failure<TranscodeSessionResult>(
          `ProgramStream cannot direct play a direct item: ${JSON.stringify(lineupItem)}`,
        );
    }
  }

  private async setupContentItem(
    lineupItem: ContentBackedStreamLineupItem,
  ): Promise<Result<TranscodeSessionResult>> {
    const server = await this.mediaSourceDB.getById(
      lineupItem.program.mediaSourceId,
    );
    if (!server) {
      return Result.forError(
        new Error(
          `Unable to find server "${lineupItem.program.mediaSourceId}" specified by program "${lineupItem.program.title}" (${lineupItem.program.uuid}).`,
        ),
      );
    }

    const streamDetailsResult = await this.programStreamDetails.getStream({
      server,
      lineupItem: lineupItem.program,
    });

    if (streamDetailsResult.isFailure()) {
      return streamDetailsResult.recast();
    }

    const watermark = await this.getWatermark();
    const ffmpeg = this.ffmpegFactory(
      this.context.transcodeConfig,
      this.context.sourceChannel,
    );

    // TODO: check if this was killed before actually starting.

    const { streamDetails, streamSource } = streamDetailsResult.get();
    streamDetails.duration = dayjs.duration(lineupItem.streamDuration);

    const start = dayjs.duration(lineupItem.startOffset ?? 0);
    const resolvedOptions = {
      startTime: start,
      duration: dayjs.duration(lineupItem.streamDuration),
      watermark,
      realtime: this.context.realtime,
      outputFormat: this.outputFormat,
      streamMode: this.context.streamMode,
      encoding: this.context.encoding,
      ...(this.opts ?? {}),
    };
    const sessionResult = await ffmpeg.createStreamSession({
      stream: {
        source: streamSource,
        details: streamDetails,
      },
      options: resolvedOptions,
      lineupItem,
    });

    if (!sessionResult) {
      return Result.forError(new Error('Unable to create ffmpeg process'));
    }

    for (const plugin of this.streamPlugins) {
      try {
        await plugin.run({
          opts: resolvedOptions,
          outputFormat: this.outputFormat,
          playerContext: this.context,
          transcodeSession: sessionResult,
        });
      } catch (e) {
        this.logger.error(
          {
            ...this.logContext(),
            err: e,
            plugin: plugin.constructor.name,
          },
          'Error firing stream plugin %s',
          plugin.constructor.name,
        );
      }
    }

    return Result.success(sessionResult);
  }

  private async setupOfflineItem(
    lineupItem: OfflineStreamLineupItem,
  ): Promise<Result<TranscodeSessionResult>> {
    const ffmpeg = this.ffmpegFactory(
      this.context.transcodeConfig,
      this.context.targetChannel,
    );

    let duration = dayjs.duration(lineupItem.streamDuration);
    const start = dayjs.duration(lineupItem.startOffset ?? 0);
    if (+duration > +start) {
      duration = duration.subtract(start);
    }

    this.logger.debug(
      'starting offline session of %d ms',
      duration.asMilliseconds(),
    );

    const result = await ffmpeg.createPlaceholderSession({
      kind: 'offline',
      duration,
      outputFormat: this.outputFormat,
      ptsOffset: this.opts?.ptsOffset,
      realtime: this.opts?.realtime,
    });

    if (isUndefined(result)) {
      throw new Error('Unable to start ffmpeg transcode session');
    }

    return Result.success(result);
  }

  private async setupErrorItem(
    lineupItem: ErrorStreamLineupItem,
  ): Promise<Result<TranscodeSessionResult>> {
    const ffmpeg = this.ffmpegFactory(
      this.context.transcodeConfig,
      this.context.targetChannel,
    );

    let duration = dayjs.duration(lineupItem.streamDuration);
    const start = dayjs.duration(lineupItem.startOffset ?? 0);
    if (+duration > +start) {
      duration = duration.subtract(start);
    }

    this.logger.debug(
      'starting error session of %d ms',
      duration.asMilliseconds(),
    );

    const result = await ffmpeg.createPlaceholderSession({
      kind: 'error',
      title: 'Error',
      duration,
      outputFormat: this.outputFormat,
      realtime: this.opts?.realtime,
      ptsOffset: this.opts?.ptsOffset,
    });

    if (isUndefined(result)) {
      throw new Error('Unable to start ffmpeg transcode session');
    }

    return Result.success(result);
  }

  isInitialized(): boolean {
    return isDefined(this._transcodeSession);
  }

  async start(sink?: PassThrough) {
    if (!this.isInitialized()) {
      await this.setup();
    }

    return (this.outStream = this._transcodeSession?.start(sink));
  }

  shutdown(): void {
    if (this.isInitialized()) {
      this.transcodeSession!.kill();
    }
    this.shutdownInternal();
  }

  protected shutdownInternal(): void {
    this.shutdownPlugins();
  }

  private shutdownPlugins(): void {
    if (this.pluginsShutdown) {
      return;
    }
    this.pluginsShutdown = true;

    for (const plugin of this.streamPlugins) {
      try {
        void Promise.resolve(plugin.shutdown()).catch((e: unknown) => {
          this.logger.error(
            {
              ...this.logContext(),
              err: e,
              plugin: plugin.constructor.name,
            },
            'Error shutting down stream plugin %s',
            plugin.constructor.name,
          );
        });
      } catch (e) {
        this.logger.error(
          {
            ...this.logContext(),
            err: e,
            plugin: plugin.constructor.name,
          },
          'Error shutting down stream plugin %s',
          plugin.constructor.name,
        );
      }
    }
  }

  get renditions(): StreamRenditions | undefined {
    return this._renditions;
  }

  get transcodeSession(): Maybe<FfmpegTranscodeSession> {
    return this._transcodeSession;
  }

  set transcodeSession(session: FfmpegTranscodeSession) {
    this._transcodeSession = session;
    this._transcodeSession.on('end', () => this.shutdownInternal());
    this._transcodeSession.on('error', (errInfo) => {
      if (this.hadError) {
        // We're streaming the error and something went wrong with that..
        // time to just bail.
        this.logger.error(
          {
            ...this.logContext(),
            exitCode: errInfo?.code,
            cmd: errInfo?.cmd,
          },
          'Error stream transcode failed; shutting down program stream',
        );
        this.shutdown();
        this.emit('error');
      } else {
        this.hadError = true;
        this.logger.warn(
          {
            ...this.logContext(),
            exitCode: errInfo?.code,
            cmd: errInfo?.cmd,
            disableErrorStream: this.opts?.disableErrorStream,
          },
          'Program stream transcode failed; attempting fallback error stream',
        );
        this.shutdownPlugins();
        const failedStream = this._transcodeSession;
        failedStream?.kill();
        if (!this.opts?.disableErrorStream) {
          this.tryReplaceWithErrorStream(this.outStream).catch((e) => {
            this.logger.error(
              { ...this.logContext(), err: e },
              'Error while setting up fallback error stream',
            );
          });
        }
      }
    });
  }

  private logContext() {
    const { lineupItem, targetChannel, sourceChannel, streamMode, encoding } =
      this.context ?? {};
    const program =
      lineupItem && isContentBackedLineupItem(lineupItem)
        ? lineupItem.program
        : undefined;
    return {
      channelId: targetChannel?.uuid,
      channelNumber: targetChannel?.number,
      channelName: targetChannel?.name,
      sourceChannelId:
        sourceChannel && sourceChannel.uuid !== targetChannel?.uuid
          ? sourceChannel.uuid
          : undefined,
      streamMode,
      encoding,
      outputFormat: this.outputFormat?.type,
      lineupItemType: lineupItem?.type,
      programId: program?.uuid,
      programTitle: program?.title,
      mediaSourceId: program?.mediaSourceId,
    };
  }

  private async tryReplaceWithErrorStream(sink?: PassThrough) {
    const out = sink ?? new PassThrough();
    try {
      const errorResult = await this.getErrorStream(this.context);

      if (isUndefined(errorResult)) {
        this.logger.warn(
          this.logContext(),
          'Fallback error stream could not be created; closing output stream',
        );
        out.push(null);
        return;
      }

      errorResult.session.start(out);
      this.transcodeSession = errorResult.session;

      this.transcodeSession.on('end', () => {
        out.push(null);
      });
    } catch (e) {
      this.logger.error(
        { ...this.logContext(), err: e },
        'Error while trying to spawn error stream! YIKES',
      );
      throw e;
    }
  }

  private getErrorStream(context: PlayerContext) {
    const ffmpeg = this.ffmpegFactory(
      context.transcodeConfig,
      context.sourceChannel,
    );

    const duration = dayjs.duration(
      dayjs(this.transcodeSession?.streamEndTime).diff(),
    );

    return ffmpeg.createPlaceholderSession({
      kind: 'error',
      title: 'Playback Error',
      subtitle: 'Check server logs for details',
      duration,
      outputFormat: this.outputFormat,
      realtime: true,
    });
  }

  protected async getWatermark(): Promise<Maybe<Watermark>> {
    return this.watermarkResolver.resolve({
      channel: this.context.targetChannel,
      transcodeConfig: this.context.transcodeConfig,
      lineupItem: this.context.lineupItem,
    });
  }
}
