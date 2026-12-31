import { isContentBackedLineupItem } from '@/db/derived_types/StreamLineup.js';
import { type IChannelDB } from '@/db/interfaces/IChannelDB.js';
import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import type { OutputFormat } from '@/ffmpeg/builder/constants.js';
import {
  MkvOutputFormat,
  Mp4OutputFormat,
  MpegTsOutputFormat,
} from '@/ffmpeg/builder/constants.js';
import type { ProgramStreamFactory } from '@/stream/ProgramStreamFactory.js';
import { SessionManager } from '@/stream/SessionManager.js';
import { KEYS } from '@/types/inject.js';
import type { Result } from '@/types/result.js';
import { fileExists } from '@/util/fsUtil.js';
import type { ChannelStreamMode } from '@tunarr/types';
import { inject, injectable } from 'inversify';
import { isNil, once } from 'lodash-es';
import type { Readable } from 'node:stream';
import { PassThrough } from 'node:stream';
import type { StreamEncoding } from '../ffmpeg/types.ts';
import { InjectLogger } from '../util/inject.ts';
import { type Logger } from '../util/logging/LoggerFactory.ts';
import { PlayerContext } from './PlayerStreamContext.ts';
import type { ProgramStream } from './ProgramStream.ts';
import {
  StreamProgramCalculator,
  StreamProgramCalculatorError,
} from './StreamProgramCalculator.ts';

type VideoStreamSuccessResult = {
  type: 'success';
  stream: Readable;
  stop(): void;
};

type VideoStreamErrorResult = {
  type: 'error';
  httpStatus: number;
  message: string;
  error?: unknown;
};

type VideoStreamResult = VideoStreamSuccessResult | VideoStreamErrorResult;

type StartVideoStreamRequest = {
  channel: string | number;
  audioOnly: boolean;
  streamMode: ChannelStreamMode;
  sessionToken?: string;
  encoding?: StreamEncoding;
};

/**
 * Starts a video stream for the given channel, playing the show airing at the
 * given timestamp
 */
@injectable()
export class VideoStream {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(StreamProgramCalculator)
    private calculator: StreamProgramCalculator,
    @inject(KEYS.ChannelDB) private channelDB: IChannelDB,
    @inject(KEYS.SettingsDB) private settingsDB: ISettingsDB,
    @inject(KEYS.ProgramStreamFactory)
    private programStreamFactory: ProgramStreamFactory,
    @inject(SessionManager) private sessionManager: SessionManager,
  ) {}

  async startStream(
    {
      channel: channelIdOrNumber,
      audioOnly,
      streamMode,
      sessionToken,
      encoding,
    }: StartVideoStreamRequest,
    startTimestamp: number,
    allowSkip: boolean,
  ): Promise<VideoStreamResult> {
    const start = performance.now();
    // const serverCtx = getServerContext();
    const outStream = new PassThrough();

    const channel = await this.channelDB.getChannelOrm(channelIdOrNumber);

    if (isNil(channel)) {
      return {
        type: 'error',
        httpStatus: 404,
        message: `Channel ${channelIdOrNumber} doesn't exist`,
      };
    }

    const logCtx = (context?: PlayerContext) => {
      const lineupItem = context?.lineupItem;
      const program =
        lineupItem && isContentBackedLineupItem(lineupItem)
          ? lineupItem.program
          : undefined;
      return {
        channelId: channel.uuid,
        channelNumber: channel.number,
        channelName: channel.name,
        streamMode,
        audioOnly,
        ...(context
          ? {
              encoding: context.encoding,
              lineupItemType: lineupItem?.type,
              programId: program?.uuid,
              programTitle: program?.title,
            }
          : {}),
      };
    };

    const ffmpegSettings = this.settingsDB.ffmpegSettings();

    // Check if ffmpeg path is valid
    if (!(await fileExists(ffmpegSettings.ffmpegExecutablePath))) {
      this.logger.error(
        { ...logCtx(), ffmpegPath: ffmpegSettings.ffmpegExecutablePath },
        'FFMPEG path (%s) is invalid. The file (executable) does not exist.',
        ffmpegSettings.ffmpegExecutablePath,
      );

      return {
        type: 'error',
        httpStatus: 500,
        message: `FFMPEG path (${ffmpegSettings.ffmpegExecutablePath}) is invalid. The file (executable) doesn't exist.`,
      };
    }

    let programStreamResult: Result<ProgramStream>;
    switch (streamMode) {
      case 'hls_slower': {
        const hlsSession = this.sessionManager.getHlsSlowerSession(
          channel.uuid,
        );
        if (!hlsSession) {
          throw new Error(
            `No HLS slower session found for channel ${channel.uuid} (number ${channel.number}) when one was expected.`,
          );
        }
        programStreamResult = await hlsSession.getNextItemStream({
          allowSkip,
          startTime: startTimestamp,
          sessionToken,
          audioOnly,
        });
        break;
      }
      default: {
        const lineupItemResult = await this.calculator.getCurrentLineupItem({
          allowSkip,
          channelId: channel.uuid,
          startTime: startTimestamp,
          sessionToken,
        });

        programStreamResult = lineupItemResult.map((result) => {
          const playerContext = new PlayerContext(
            result.lineupItem,
            result.channelContext,
            result.sourceChannel,
            channel.transcodeConfig,
            {
              audioOnly,
              realtime: true,
              streamMode,
              encodingMode: encoding ?? { mode: 'transcode' },
            },
          );

          let outputFormat: OutputFormat = MpegTsOutputFormat;
          if (streamMode === 'hls_direct' || streamMode === 'hls_direct_v2') {
            switch (ffmpegSettings.hlsDirectOutputFormat) {
              case 'mkv':
                outputFormat = MkvOutputFormat;
                break;
              case 'mp4':
                outputFormat = Mp4OutputFormat;
                break;
              case 'mpegts':
                break;
            }
          }

          const programStream = this.programStreamFactory(
            playerContext,
            outputFormat,
          );

          programStream.on('error', () => {
            this.logger.error(
              { ...logCtx(playerContext), outputFormat: outputFormat.type },
              'Unrecoverable error in underlying FFMPEG process',
            );
          });
          return programStream;
        });
        break;
      }
    }

    if (programStreamResult.isFailure()) {
      let code: number = 500;
      if (
        programStreamResult.error instanceof StreamProgramCalculatorError &&
        programStreamResult.error.type === 'channel_not_found'
      ) {
        code = 404;
      }

      return {
        type: 'error',
        message: programStreamResult.error.message,
        httpStatus: code,
        error: programStreamResult.error,
      };
    }

    const programStream = programStreamResult.get();

    const stop = once(() => {
      programStream.shutdown();
      outStream.push(null);
    });

    try {
      await programStream.start(outStream);
    } catch (err) {
      this.logger.error(
        { err, ...logCtx(programStream.context) },
        'Error when attempting to play video',
      );
      stop();
      return {
        type: 'error',
        httpStatus: 500,
        message: 'Unable to start playing video.',
        error: err,
      };
    }

    outStream.once('data', () => {
      const dur = performance.now() - start;
      this.logger.debug('Video stream started in %d ms', dur);
    });

    return {
      type: 'success',
      stream: outStream,
      stop,
    };
  }
}
