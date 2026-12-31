import type { ChannelOrm } from '@/db/schema/Channel.js';
import type { BaseHlsSession } from '@/stream/hls/BaseHlsSession.js';
import { HlsPlaylistCreator } from '@/stream/hls/HlsPlaylistCreator.js';
import type { HlsSession } from '@/stream/hls/HlsSession.js';
import { routesToEtvNext } from '@/stream/etv/EtvNextRouting.js';
import { SubtitleWindowRegex } from '@/stream/hls/HlsSubtitlePlaylist.js';
import { VideoStream } from '@/stream/VideoStream.js';
import type { Result } from '@/types/result.js';
import { TruthyQueryParam } from '@/types/schemas.js';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import type { Maybe } from '@/types/util.js';
import { fileExists } from '@/util/fsUtil.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { makeLocalUrl } from '@/util/serverUtil.js';
import fastifyStatic from '@fastify/static';
import type { StreamConnectionDetails } from '@tunarr/types/api';
import {
  ChannelStreamModeSchema,
  SessionStreamModeSchema,
} from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import type { FastifyReply } from 'fastify';
import { isArray, isNil, isNumber, isUndefined } from 'lodash-es';
import fs from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { PassThrough } from 'node:stream';
import { format } from 'node:util';
import { v4 } from 'uuid';
import z from 'zod/v4';
import { container } from '../container.ts';

// Inject X-TIMESTAMP-MAP after the WEBVTT header line so AVPlayer/IINA
// can sync subtitle cue timestamps to the video MPEG-TS PTS clock.
// The constant MPEGTS:0 is correct because HlsSubtitleOutputFormat applies
// the same -output_ts_offset as the video output, keeping cue timestamps
// aligned with the 90kHz PTS timeline starting at 0.
export function injectTimestampMap(vttContent: string): string {
  return vttContent.replace(
    /^(WEBVTT[^\n]*)(\r?\n)/,
    '$1$2X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n',
  );
}

export const streamApi: RouterPluginAsyncCallback = async (fastify) => {
  const logger = LoggerFactory.child({
    caller: import.meta,
    className: 'StreamApi',
  });

  const channelLogCtx = (ch: ChannelOrm) => ({
    channelId: ch.uuid,
    channelNumber: ch.number,
    channelName: ch.name,
  });

  fastify.addHook('onRoute', (routeOpts) => {
    if (!routeOpts.config) {
      routeOpts.config = {};
    }
    routeOpts.config.authRequired = false;
  });

  fastify.addHook('onError', (req, _, error, done) => {
    const method = isArray(req.routeOptions.method)
      ? req.routeOptions.method.join(', ')
      : req.routeOptions.method;
    logger.error(
      {
        err: error,
        method,
        url: req.routeOptions.url,
        params: req.params,
        query: req.query,
        ip: req.ip,
      },
      '%s %s',
      method,
      req.routeOptions.url,
    );
    done();
  });

  await fastify.register(fastifyStatic, {
    // TODO: Is this even necessary anymore?
    root: join(process.cwd(), 'streams'),
    prefix: '/streams/',
    schemaHide: true,
    decorateReply: true,
  });

  fastify.get(
    '/stream/channels/:id',
    {
      schema: {
        tags: ['Streaming'],
        params: z.object({
          id: z.coerce.number().or(z.uuid()),
        }),
        querystring: z.object({
          streamMode: ChannelStreamModeSchema.optional(),
          token: z.uuid().optional(),
          audioOnly: TruthyQueryParam.optional().default(false),
        }),
      },
    },
    async (req, res) => {
      const channel = await req.serverCtx.channelDB.getChannel(req.params.id);
      if (isNil(channel)) {
        return res.status(404).send('Channel not found.');
      }

      const mode = req.query.streamMode ?? channel.streamMode;

      const params = new URLSearchParams();
      params.set('mode', mode);

      switch (mode) {
        case 'hls':
        case 'hls_slower':
        case 'hls_direct':
        case 'hls_direct_v2':
          return res.redirect(
            `/stream/channels/${channel.uuid}.m3u8?${params.toString()}`,
          );
        case 'mpegts':
          return res.redirect(
            `/stream/channels/${channel.uuid}.ts?${params.toString()}`,
          );
      }
    },
  );

  /**
   * Returns a continuous, direct MPEGTS video stream for the given channel
   */
  fastify.get(
    '/stream/channels/:id.ts',
    {
      schema: {
        tags: ['Streaming'],
        description:
          'Returns a continuous, direct MPEGTS video stream for the given channel',
        params: z.object({
          id: z.coerce.number().or(z.uuid()),
        }),
        querystring: z.object({
          streamMode: ChannelStreamModeSchema.optional(),
          token: z.uuid().optional(),
          audioOnly: TruthyQueryParam.optional().default(false),
        }),
      },
      onError(req, _res, err, done) {
        logger.error(
          {
            err,
            method: req.method,
            url: req.url,
            params: req.params,
            query: req.query,
            ip: req.ip,
          },
          'Error handling MPEG-TS concat stream request',
        );
        done();
      },
    },
    async (req, res) => {
      const channel = await req.serverCtx.channelDB.getChannel(req.params.id);
      if (isNil(channel)) {
        return res.status(404).send('Channel not found.');
      }

      // Fastify answers HEAD by draining the stream without closing it, so a
      // viewer registered here would never be removed.
      if (req.method === 'HEAD') {
        return res.header('Content-Type', 'video/mp2t').send();
      }

      const lineup = await req.serverCtx.channelDB.loadLineup(channel.uuid);

      const mode = req.query.streamMode ?? channel.streamMode;
      const token = req.query.token ?? v4();

      const sessionResult =
        await req.serverCtx.sessionManager.getOrCreateConcatSession(
          channel.uuid,
          token,
          {
            ip: req.ip,
            userAgent: req.headers['user-agent'],
          },
          {
            audioOnly: req.query.audioOnly,
            sessionType: routesToEtvNext(
              mode,
              req.serverCtx.featureFlagService.get('ersatzTvNextEnabled'),
              channel.useEtvNext ?? false,
            )
              ? 'etv_next_concat'
              : `${mode}_concat`,
          },
        );

      if (sessionResult.isFailure()) {
        logger.error(
          {
            err: sessionResult.error,
            errorType: sessionResult.error.type,
            ...channelLogCtx(channel),
            mode,
            audioOnly: req.query.audioOnly,
            token,
            ip: req.ip,
          },
          'Failed to get or create concat session',
        );
        switch (sessionResult.error.type) {
          case 'channel_not_found':
            return res.status(404).send('Channel not found.');
          case 'generic_error':
            return res.status(500).send('Unable to start session');
          case 'transcode_config_not_found':
            return res.status(404).send('Transcode config not found');
          case undefined:
            return res
              .status(500)
              .send(`Unknown error occurred. Check logs for details`);
        }
      }

      const session = sessionResult.get();

      if (lineup.onDemandConfig) {
        await req.serverCtx.onDemandChannelService.resumeChannel(channel.uuid);
      }

      // We have to create an intermediate stream between the raw one
      // and the response so that nothing messes up the backing raw stream
      // when the request closes (i.e. anything that might happen internal
      // in fastify on the send).
      // TODO: We could probably record periodic heartbeats by listening
      // to the data event on this piped stream. Just debounce them!
      const piped = session.rawStream!.pipe(
        new PassThrough({ allowHalfOpen: false }),
      );

      const onSessionEnd = () => {
        logger.debug(
          { token, ip: req.ip, channel: req.params.id },
          'Session end - closing response stream',
        );
        piped.end();
      };

      const onSessionCleanup = () => {
        logger.debug(
          { token, ip: req.ip, channel: req.params.id },
          'Session cleanup - closing response stream',
        );
        piped.end();
      };

      const onSessionError = (error: unknown) => {
        logger.error(
          {
            token,
            ip: req.ip,
            ...channelLogCtx(channel),
            sessionType: session.sessionType,
            err: error,
          },
          'Session error - closing response stream',
        );
        piped.end();
      };

      session.on('end', onSessionEnd);
      session.on('cleanup', onSessionCleanup);
      session.on('error', onSessionError);

      piped.on('close', () => {
        logger.debug(
          { token, ip: req.ip, channel: req.params.id },
          'Concat request closed.',
        );

        session.off('end', onSessionEnd);
        session.off('cleanup', onSessionCleanup);
        session.off('error', onSessionError);
        session.removeConnection(token);
      });

      return res.header('Content-Type', 'video/mp2t').send(piped);
    },
  );

  /**
   * Initiates an audio only stream for the given channel
   */
  fastify.get(
    '/stream/channels/:id/radio.ts',
    {
      schema: {
        hide: true,
        params: z.object({
          id: z.coerce.number().or(z.string().uuid()),
        }),
        querystring: z.object({
          streamMode: ChannelStreamModeSchema.optional(),
          token: z.string().uuid().optional(),
        }),
      },
    },
    async (req, res) => {
      return res.redirect(
        makeLocalUrl(`/stream/channels/${req.params.id}.ts`, {
          audioOnly: true,
          ...req.query,
        }),
      );
    },
  );

  fastify.get(
    '/stream/channels/:id/:sessionType/:file',
    {
      schema: {
        hide: true,
        params: z.object({
          sessionType: SessionStreamModeSchema.refine(
            (typ) => typ !== 'mpegts',
          ),
          id: z.uuid(),
          file: z.string(),
        }),
      },
      config: {
        disableRequestLogging: 'only-errors',
      },
    },
    async (req, res) => {
      // The worker owns its output directory, so there is no playlist to trim
      // and no segment accounting to keep — files are served as found. Its
      // WebVTT already carries an X-TIMESTAMP-MAP computed against its own
      // output offset, so Tunarr must not inject a second one.
      if (req.params.sessionType === 'etv_next') {
        const etvSession = req.serverCtx.sessionManager.getEtvNextSession(
          req.params.id,
        );

        if (isUndefined(etvSession) || etvSession.stoppingOrStopped) {
          return res.status(404).send('No session found');
        }

        if (!etvSession.isKnownConnection(req.ip)) {
          etvSession.addConnection(req.ip, {
            ip: req.ip,
            userAgent: req.headers['user-agent'],
          });
        }
        etvSession.recordHeartbeat(req.ip);

        const { workingDirectory } = etvSession;
        const filePath = resolve(workingDirectory, req.params.file);
        if (!filePath.startsWith(workingDirectory + sep)) {
          return res.status(400).send('Invalid file path');
        }

        // Teardown removes the directory while clients still poll it.
        if (!(await fileExists(filePath))) {
          return res.status(404).send('File not found');
        }

        if (req.params.file.endsWith('.m3u8')) {
          const content = await fs.readFile(filePath);
          return res.type('application/vnd.apple.mpegurl').send(content);
        }

        if (req.params.file.endsWith('.vtt')) {
          const content = await fs.readFile(filePath, 'utf-8');
          return res.type('text/vtt').send(content);
        }

        return res.sendFile(req.params.file, workingDirectory);
      }

      let session: Maybe<BaseHlsSession>;
      switch (req.params.sessionType) {
        case 'hls':
        case 'hls_direct_v2':
          session = req.serverCtx.sessionManager.getHlsSession(
            req.params.id,
            req.params.sessionType,
          );
          break;
        case 'hls_slower':
          session = req.serverCtx.sessionManager.getHlsSlowerSession(
            req.params.id,
          );
          break;
        default:
          return res
            .status(400)
            .send(
              `Invalid sesssion type for fragment file serving: ${req.params.sessionType}`,
            );
      }

      // A stopping session holds its lock until ffmpeg exits, so requests to
      // it would block. Fail fast so the client re-tunes to its replacement.
      if (isUndefined(session) || session.stoppingOrStopped) {
        return res.status(404).send('No session found');
      }

      if (!session.isKnownConnection(req.ip)) {
        session.addConnection(req.ip, {
          ip: req.ip,
          userAgent: req.headers['user-agent'],
        });
      }
      session.recordHeartbeat(req.ip);

      if (
        req.params.file === 'stream.m3u8' &&
        (req.params.sessionType === 'hls' ||
          req.params.sessionType === 'hls_direct_v2')
      ) {
        const playlistResult = await (session as HlsSession).trimPlaylist();
        if (playlistResult.isFailure()) {
          logger.error(
            {
              err: playlistResult.error,
              channel: req.params.id,
              sessionType: req.params.sessionType,
              file: req.params.file,
              ip: req.ip,
            },
            'Error retrieving HLS variant playlist',
          );
          return res.status(500).send('Error retrieving variant playlist');
        }
        const playlist = playlistResult.get();
        if (!playlist) {
          return res.status(404).send('Variant playlist not found');
        }
        return res
          .type('application/vnd.apple.mpegurl')
          .send(playlist.playlist);
      }

      if (req.params.file === 'subs.m3u8' && req.params.sessionType === 'hls') {
        const playlist = await (
          session as HlsSession
        ).alignedSubtitlePlaylist();
        return playlist === undefined
          ? res.status(404).send('Subtitle playlist not found')
          : res.type('application/vnd.apple.mpegurl').send(playlist);
      }

      if (
        req.params.file === 'subs.m3u8' &&
        req.params.sessionType === 'hls_direct_v2'
      ) {
        const playlistResult = await (
          session as HlsSession
        ).trimSubtitlePlaylist();
        if (playlistResult.isFailure()) {
          logger.error(
            {
              err: playlistResult.error,
              channel: req.params.id,
              sessionType: req.params.sessionType,
              file: req.params.file,
              ip: req.ip,
            },
            'Error retrieving HLS subtitle playlist',
          );
          return res.status(500).send('Error retrieving subtitle playlist');
        }
        const playlist = playlistResult.get();
        if (!playlist) {
          return res.status(404).send('Subtitle playlist not found');
        }
        return res
          .type('application/vnd.apple.mpegurl')
          .send(playlist.playlist);
      }

      // Subtitle windows are built from the cue files on each request, so no
      // file with this name exists on disk.
      const windowSegment = req.params.file.match(SubtitleWindowRegex)?.[1];
      if (windowSegment !== undefined && req.params.sessionType === 'hls') {
        const vtt = await (session as HlsSession).subtitleWindow(
          parseInt(windowSegment),
        );
        return vtt === undefined
          ? res.status(404).send('Subtitle segment not found')
          : res.type('text/vtt').send(injectTimestampMap(vtt));
      }

      // Everything below is a file ffmpeg wrote to the session directory.
      const filePath = resolve(session.workingDirectory, req.params.file);
      if (!filePath.startsWith(session.workingDirectory + sep)) {
        return res.status(400).send('Invalid file path');
      }

      if (!(await fileExists(filePath))) {
        return res.status(404).send('File not found');
      }

      if (req.params.file.endsWith('.vtt')) {
        const content = await fs.readFile(filePath, 'utf-8');
        return res.type('text/vtt').send(injectTimestampMap(content));
      }

      if (req.params.file.endsWith('.m3u8')) {
        const content = await fs.readFile(filePath);
        return res.type('application/vnd.apple.mpegurl').send(content);
      }

      return res.sendFile(req.params.file, session.workingDirectory);
    },
  );

  fastify.route({
    url: '/stream/channels/:id.m3u8',
    method: ['HEAD', 'GET'],
    config: {
      disableRequestLogging: 'only-errors',
    },
    schema: {
      tags: ['Streaming'],
      description:
        'Returns an m3u8 playlist for the given channel, for use in HLS',
      params: z.object({
        id: z.uuid().or(z.coerce.number()),
      }),
      querystring: z.object({
        mode: SessionStreamModeSchema.optional(),
        variant: TruthyQueryParam.optional()
          .default(false)
          .describe(
            'For hls and hls_direct_v2, return the variant playlist instead of the master. For etv_next, drop the subtitle rendition. The .ts wrapper uses this so ffmpeg reads only the muxed streams.',
          ),
      }),
    },
    handler: async (req, res) => {
      const connectionDetails: StreamConnectionDetails = {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      };

      let channel: Maybe<ChannelOrm>;
      let channelId: string;
      if (isNumber(req.params.id)) {
        channel = await req.serverCtx.channelDB.getChannel(req.params.id);
        if (isNil(channel)) {
          return res.status(404).send('Channel not found.');
        }
        channelId = channel.uuid;
      } else {
        channelId = req.params.id;
      }

      // The backend comes from the flag and the channel's own opt-in, which
      // lives on the channel row, so every request loads the channel. The
      // concat child asks for etv_next by name, and that only happens when
      // one of the two is already on.
      channel ??= await req.serverCtx.channelDB.getChannel(req.params.id);
      if (isNil(channel)) {
        return res.status(404).send('Channel not found.');
      }

      let mode = req.query.mode ?? channel.streamMode;

      const etvNextEnabled = req.serverCtx.featureFlagService.get(
        'ersatzTvNextEnabled',
      );
      const channelUsesEtvNext = channel.useEtvNext ?? false;

      if (mode === 'etv_next') {
        if (!etvNextEnabled && !channelUsesEtvNext) {
          return res
            .status(400)
            .send('The ErsatzTV next backend is not enabled for this channel.');
        }
      } else if (routesToEtvNext(mode, etvNextEnabled, channelUsesEtvNext)) {
        mode = 'etv_next';
      }

      let sessionResult: Result<FastifyReply>;
      switch (mode) {
        case 'hls':
        case 'hls_direct_v2':
          sessionResult = await req.serverCtx.sessionManager
            .getOrCreateHlsSession(channelId, req.ip, connectionDetails, {
              streamMode: mode,
            })
            .then((result) =>
              result.mapAsync(async (session) => {
                session.recordHeartbeat(req.ip);

                if (req.query.variant) {
                  const variantResult = await session.trimPlaylist();
                  if (variantResult.isFailure()) {
                    throw new Error(
                      'Error retrieving HLS variant playlist for playback',
                      { cause: variantResult.error },
                    );
                  }

                  const variant = variantResult.get();
                  if (!variant) {
                    throw new Error(
                      format(
                        'No variant playlist found for channel %s. This could mean the stream is not ready.',
                        channelId,
                      ),
                    );
                  }

                  return res
                    .type('application/vnd.apple.mpegurl')
                    .send(variant.playlist);
                }

                const masterResult = await session.getMasterPlaylist();

                if (masterResult.isFailure()) {
                  logger.error(
                    {
                      err: masterResult.error,
                      ...channelLogCtx(channel),
                      sessionType: mode,
                      masterPlaylistPath: session.masterPlaylistPath,
                      ip: req.ip,
                    },
                    'Error retrieving HLS master playlist for playback',
                  );
                  throw new Error(
                    'Error retrieving HLS master playlist for playback',
                    { cause: masterResult.error },
                  );
                }

                const masterPlaylist = masterResult.get();

                if (!masterPlaylist) {
                  const fmtError = format(
                    'No master playlist found for channel %s at path %s. This could mean the stream is not ready.',
                    channelId,
                    session.masterPlaylistPath,
                  );
                  logger.error(
                    {
                      ...channelLogCtx(channel),
                      sessionType: mode,
                      masterPlaylistPath: session.masterPlaylistPath,
                      ip: req.ip,
                    },
                    '%s',
                    fmtError,
                  );
                  throw new Error(fmtError);
                }

                return res
                  .type('application/vnd.apple.mpegurl')
                  .send(masterPlaylist);
              }),
            );

          break;
        case 'hls_slower':
          sessionResult = await req.serverCtx.sessionManager
            .getOrCreateHlsSlowerSession(
              channelId,
              req.ip,
              connectionDetails,
              {},
            )
            .then((result) =>
              result.mapAsync(async (session) => {
                session.recordHeartbeat(req.ip);
                const playlist = await fs.readFile(session.streamPath);
                return res.type('application/vnd.apple.mpegurl').send(playlist);
              }),
            );
          break;
        case 'hls_direct': {
          const ffmpegSettings = req.serverCtx.settings.ffmpegSettings();
          const playlist = await new HlsPlaylistCreator(
            req.serverCtx.streamProgramCalculator,
          ).createPlaylist(channelId, dayjs(), {
            protocol: req.protocol,
            host: req.host,
            channelIdOrNumber: channelId,
            streamMode: mode,
            outputFormat: ffmpegSettings.hlsDirectOutputFormat,
          });
          return res.type('application/vnd.apple.mpegurl').send(playlist);
        }
        case 'mpegts':
          return res.status(400).send();
        case 'etv_next':
          sessionResult = await req.serverCtx.sessionManager
            .getOrCreateEtvNextSession(channelId, req.ip, connectionDetails)
            .then((result) =>
              result.map((session) => {
                session.recordHeartbeat(req.ip);
                return res
                  .type('application/vnd.apple.mpegurl')
                  .send(session.getMasterPlaylist(req.query.variant));
              }),
            );
          break;
      }

      if (sessionResult.isFailure()) {
        logger.error(
          {
            err: sessionResult.error,
            ...channelLogCtx(channel),
            mode,
            variant: req.query.variant,
            ip: req.ip,
          },
          'Error starting or retrieving stream session for playlist request',
        );
      }

      return sessionResult.getOrElse(() => {
        return res.status(500).send('Error starting or retrieving session');
      });
    },
  });

  /**
   * Returns a finite MPEG-TS stream for a single lineup item, identified by
   * the epoch ms timestamp when that item started playing (`t`).
   * Designed for native clients (tvOS, Android TV) using AVQueuePlayer /
   * ConcatenatingMediaSource for gapless, item-by-item playback.
   */
  fastify.get(
    '/stream/channels/:id/item-stream.ts',
    {
      schema: {
        tags: ['Native'],
        description:
          'Returns a finite MPEG-TS stream for the single lineup item that started at time t (epoch ms). Stream closes cleanly at EOF when the item ends.',
        params: z.object({
          id: z.uuid(),
        }),
        querystring: z.object({
          t: z.coerce.number().int(),
        }),
      },
    },
    async (req, res) => {
      const channel = await req.serverCtx.channelDB.getChannel(req.params.id);
      if (isNil(channel)) {
        return res.status(404).send('Channel not found.');
      }

      const videoStream = container.get(VideoStream);
      const itemStartedAtMs = req.query.t;

      // Use the current wall-clock time so the stream begins at the live
      // position (current seek offset) rather than replaying from the item's
      // beginning. `itemStartedAtMs` identifies which item the client expects;
      // if a different item is now playing, startStream will stream that one
      // and the client will detect the mismatch when the queue expires.
      const now = Date.now();

      const rawStreamResult = await videoStream.startStream(
        {
          channel: req.params.id,
          audioOnly: false,
          streamMode: 'mpegts',
          encoding: { mode: 'remux' },
        },
        now,
        false,
      );

      if (rawStreamResult.type === 'error') {
        logger.error(
          {
            ...(rawStreamResult.error !== undefined
              ? { err: rawStreamResult.error }
              : {}),
            ...channelLogCtx(channel),
            t: itemStartedAtMs,
            httpStatus: rawStreamResult.httpStatus,
            ip: req.ip,
          },
          'Error starting item stream for channel %s at t=%d: %s',
          req.params.id,
          itemStartedAtMs,
          rawStreamResult.message,
        );
        return res
          .status(rawStreamResult.httpStatus)
          .send(rawStreamResult.message);
      }

      req.raw.on('close', () => {
        logger.debug(
          { channel: req.params.id, t: itemStartedAtMs },
          'Native item stream client disconnected, stopping stream.',
        );
        rawStreamResult.stop();
      });

      return res
        .header('Content-Type', 'video/mp2t')
        .send(rawStreamResult.stream);
    },
  );
};
