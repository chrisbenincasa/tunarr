import type { FfmpegEncoder } from '@/ffmpeg/ffmpegInfo.js';
import { FfmpegInfo } from '@/ffmpeg/ffmpegInfo.js';
import { globalOptions, serverOptions } from '@/globals.js';
import { GlobalScheduler } from '@/services/Scheduler.js';
import { XmlTvWriter } from '@/services/XmlTvWriter.js';
import { EtvNextBinaryResolver } from '@/stream/etv/EtvNextBinaryResolver.js';
import { UpdateXmlTvTask } from '@/tasks/UpdateXmlTvTask.js';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import type { Maybe } from '@/types/util.js';
import { fileExists } from '@/util/fsUtil.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { getServerTimeZone } from '@/util/schedulingUtil.js';
import { getTunarrVersion } from '@/util/version.js';
import type { SavedMultipartFile } from '@fastify/multipart';
import fpStatic from '@fastify/static';
import { VersionApiResponseSchema } from '@tunarr/types/api';
import { fileTypeFromStream } from 'file-type';
import { randomUUID } from 'node:crypto';
import { createReadStream, promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { z } from 'zod/v4';
import { container } from '../container.ts';
import { TruthyQueryParam } from '../types/schemas.ts';
import { ReplaceAllTransform } from '../util/streams.ts';
import { getBooleanEnvVar, TUNARR_ENV_VARS } from '../util/env.ts';
import { basicAuthConfigFromEnv, isAuthorized } from '../util/basicAuth.js';
import { isDev, isNonEmptyString, run } from '../util/index.js';
import {
  ChannelNumbersParamPattern,
  parseChannelNumbersParam,
} from '../services/M3UService.js';
import { AutoChannelApiController } from './autoChannelApi.ts';
import { channelsApi } from './channelsApi.js';
import { CreditsApiController } from './creditsApi.ts';
import { customShowsApiV2 } from './customShowsApi.js';
import { debugApi } from './debugApi.js';
import { embyApiRouter } from './embyApi.ts';
import { EtvNextApiController } from './etvApi.ts';
import { ffmpegSettingsRouter } from './ffmpegSettingsApi.js';
import { fillerListsApi } from './fillerListsApi.js';
import { guideRouter } from './guideApi.js';
import { hdhrSettingsRouter } from './hdhrSettingsApi.js';
import { jellyfinApiRouter } from './jellyfinApi.js';
import { mediaSourceRouter } from './mediaSourceApi.js';
import { nativePlaybackApi } from './nativePlaybackApi.js';
import { plexApiRouter } from './plexApi.ts';
import { ProgramGroupingApiController } from './programGroupingApi.ts';
import { programmingApi } from './programmingApi.js';
import { remoteSourcesApi } from './remoteSourcesApi.ts';
import { sessionApiRouter } from './sessionApi.js';
import { settingsApi } from './settingsApi.ts';
import { SmartCollectionsApiController } from './smartCollectionsApi.ts';
import { streamSelectionRouter } from './streamSelectionApi.ts';
import { systemApiRouter } from './systemApi.js';
import { tasksApiRouter } from './tasksApi.js';
import { trashApi } from './trashApi.ts';
import { troubleshootApiRouter } from './troubleshootApi.js';
import { xmlTvSettingsRouter } from './xmltvSettingsApi.js';

export const apiRouter: RouterPluginAsyncCallback = async (fastify) => {
  const logger = LoggerFactory.child({ caller: import.meta, className: 'Api' });

  fastify.addContentTypeParser(/^image\/.*/, function (_, payload, done) {
    done(null, payload);
  });

  fastify.addHook('onError', (req, _, error, done) => {
    logger.error(
      {
        err: error,
        method: req.method,
        url: req.routeOptions.url ?? req.url,
      },
      'Unhandled error in API route',
    );
    done();
  });

  await fastify
    .register(fpStatic, {
      root: globalOptions().databaseDirectory,
      serve: false,
      decorateReply: true,
    })
    .register(tasksApiRouter)
    .register(channelsApi)
    .register(nativePlaybackApi)
    .register(customShowsApiV2)
    .register(fillerListsApi)
    .register(programmingApi)
    .register(remoteSourcesApi)
    .register(mediaSourceRouter)
    .register(ffmpegSettingsRouter)
    .register(xmlTvSettingsRouter)
    .register(hdhrSettingsRouter)
    .register(systemApiRouter)
    .register(guideRouter)
    .register(plexApiRouter)
    .register(jellyfinApiRouter)
    .register(sessionApiRouter)
    .register(embyApiRouter)
    .register(settingsApi)
    .register(streamSelectionRouter)
    .register(troubleshootApiRouter)
    .register(trashApi)
    .register(container.get(SmartCollectionsApiController).mount)
    .register(container.get(EtvNextApiController).mount)
    .register(container.get(CreditsApiController).mount)
    .register(container.get(ProgramGroupingApiController).mount)
    .register(container.get(AutoChannelApiController).mount);

  if (isDev || getBooleanEnvVar(TUNARR_ENV_VARS.MOUNT_DEBUG_ENDPOINTS, false)) {
    await fastify.register(debugApi);
  }

  fastify.get(
    '/version',
    {
      schema: {
        tags: ['System'],
        response: {
          200: VersionApiResponseSchema,
          500: z.void(),
        },
      },
    },
    async (_, res) => {
      try {
        const [v, etvNext] = await Promise.all([
          container.get<FfmpegInfo>(FfmpegInfo).getVersion(),
          container.get(EtvNextBinaryResolver).getInstalledVersion(),
        ]);
        return res.send({
          tunarr: getTunarrVersion(),
          ffmpeg: v.versionString,
          ffmpegError: v.errorReason
            ? { reason: v.errorReason, message: v.error ?? '' }
            : undefined,
          etvNext,
          timeZone: getServerTimeZone(),
        });
      } catch (err) {
        logger.error(
          { err, route: '/version' },
          'Error retrieving server version',
        );
        return res.status(500).send();
      }
    },
  );

  fastify.get(
    '/ffmpeg-info',
    {
      schema: {
        tags: ['System'],
        response: {
          200: z.object({
            audioEncoders: z
              .object({ name: z.string(), ffmpegName: z.string() })
              .array(),
            videoEncoders: z
              .object({ name: z.string(), ffmpegName: z.string() })
              .array(),
            hardwareAccelerationTypes: z.string().array(),
          }),
        },
      },
    },
    async (_, res) => {
      const info = container.get<FfmpegInfo>(FfmpegInfo);
      const [audioEncoders, videoEncoders] = await Promise.all([
        run(async () => {
          const res = await info.getAvailableAudioEncoders();
          return res.getOrElse(() => [] as FfmpegEncoder[]);
        }),
        run(async () => {
          const res = await info.getAvailableVideoEncoders();
          return res.getOrElse(() => [] as FfmpegEncoder[]);
        }),
      ]);
      const hwAccels = await info.getHwAccels();
      return res.send({
        audioEncoders,
        videoEncoders,
        hardwareAccelerationTypes: hwAccels,
      });
    },
  );

  fastify.post(
    '/upload/image',
    {
      schema: {
        consumes: ['multipart/form-data'],
        body: z.any(),
        response: {
          200: z.object({
            name: z.string(),
            fileUrl: z.string(),
          }),
          400: z.void(),
        },
      },
    },
    async (req, res) => {
      const saved = await saveFirstUpload(
        await req.saveRequestFiles(),
        'image/',
        path.join(serverOptions().databaseDirectory, 'images', 'uploads'),
      );

      if (!saved) {
        return res.status(400).send();
      }

      return res.send({
        name: saved.name,
        fileUrl: `${req.protocol}://${req.host}/images/uploads/${saved.name}`,
      });
    },
  );

  fastify.post(
    '/upload/audio',
    {
      schema: {
        description:
          'Saves an audio file on the server and returns its local path, which ffmpeg reads directly',
        consumes: ['multipart/form-data'],
        body: z.any(),
        response: {
          200: z.object({
            name: z.string(),
            filePath: z.string(),
          }),
          400: z.void(),
        },
      },
    },
    async (req, res) => {
      const saved = await saveFirstUpload(
        await req.saveRequestFiles(),
        'audio/',
        path.join(serverOptions().databaseDirectory, 'uploads', 'audio'),
      );

      if (!saved) {
        return res.status(400).send();
      }

      return res.send({ name: saved.name, filePath: saved.path });
    },
  );

  fastify.get('/xmltv-last-refresh', (_req, res) => {
    try {
      return res.send({
        value: GlobalScheduler.getScheduledJob(
          UpdateXmlTvTask.ID,
        ).lastExecution?.valueOf(),
      });
    } catch (err) {
      logger.error(
        { err, route: '/xmltv-last-refresh' },
        'Error retrieving XMLTV last refresh time',
      );
      return res.status(500).send('error');
    }
  });

  // XMLTV.XML Download
  fastify.route({
    url: '/xmltv.xml',
    method: ['HEAD', 'GET'],
    schema: {
      tags: ['Streaming'],
    },
    config: {
      authRequired: false,
    },
    handler: async (req, res) => {
      try {
        const host = `${req.protocol}://${req.host}`;

        const outputPath = await container.get(XmlTvWriter).resolveOutputPath();
        // Opened before streaming so a missing file still returns a 500.
        const file = await fsPromises.open(outputPath, 'r');
        const body = pipeline(
          file.createReadStream({ encoding: 'utf8' }),
          new ReplaceAllTransform('{{host}}', host),
          (err) => {
            // A client that disconnects early is not an error worth logging.
            if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
              logger.warn(err, 'Failed to stream the XMLTV file');
            }
          },
        );
        return res
          .header('Cache-Control', 'no-store')
          .header('Content-Type', 'application/xml')
          .send(body);
      } catch (err) {
        logger.error(
          { err, method: req.method, url: req.routeOptions.url ?? req.url },
          'Error serving XMLTV file',
        );
        return res.status(500).send('error');
      }
    },
  });

  // Force an XMLTV refresh
  fastify.post('/xmltv/refresh', async (_, res) => {
    await GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID).runNow(false);
    return res.status(200).send();
  });

  // CHANNELS.M3U Download
  fastify.route({
    url: '/channels.m3u',
    schema: {
      querystring: z.object({
        forceHttps: TruthyQueryParam.optional(),
        hostOverride: z.string().optional(),
        channels: z
          .string()
          .regex(ChannelNumbersParamPattern)
          .optional()
          .describe(
            'Comma-separated channel numbers. Limits the playlist to those channels. Stealth channels are included only for authorized requests.',
          ),
        download: TruthyQueryParam.optional().describe(
          'Sends the playlist as a file attachment.',
        ),
      }),
      tags: ['Streaming'],
    },
    config: {
      authRequired: false,
    },
    method: ['HEAD', 'GET'],
    handler: async (req, res) => {
      try {
        let protocol = req.protocol;
        if (req.query.forceHttps) {
          protocol = 'https';
        }
        let reqHost = req.host;
        if (isNonEmptyString(req.query.hostOverride)) {
          reqHost = req.query.hostOverride;
        }

        const host = `${protocol}://${reqHost}`;
        // The route is public, so stealth channels need valid credentials.
        const data = isNonEmptyString(req.query.channels)
          ? await req.serverCtx.m3uService.getChannelsM3UFor(
              host,
              parseChannelNumbersParam(req.query.channels),
              isAuthorized(req.headers.authorization, basicAuthConfigFromEnv()),
            )
          : await req.serverCtx.m3uService.getChannelsM3U(host);

        if (req.query.download) {
          void res.header(
            'Content-Disposition',
            'attachment; filename="channels.m3u"',
          );
        }

        return res.type('text').send(data);
      } catch (err) {
        logger.error(
          { err, method: req.method, url: req.routeOptions.url ?? req.url },
          'Error generating channels M3U',
        );
        return res.status(500).send('error');
      }
    },
  });

  fastify.delete(
    '/channels.m3u',
    {
      schema: {
        tags: ['Streaming'],
        description: 'Clears the channels m3u cache',
        response: {
          204: z.void(),
        },
      },
    },
    async (req, res) => {
      await req.serverCtx.m3uService.regenerateCache();
      return res.status(204).send();
    },
  );
};

/**
 * Copies the first uploaded file into `baseDir` when its sniffed MIME type
 * starts with `mimePrefix`. Any other files in the upload are ignored.
 */
async function saveFirstUpload(
  files: SavedMultipartFile[],
  mimePrefix: string,
  baseDir: string,
): Promise<Maybe<{ name: string; path: string }>> {
  const [file] = files;
  if (!file) {
    return;
  }

  const fileType = await fileTypeFromStream(createReadStream(file.filepath));
  if (!fileType?.mime.startsWith(mimePrefix)) {
    return;
  }

  if (!(await fileExists(baseDir))) {
    await fsPromises.mkdir(baseDir, { recursive: true });
  }

  // The client filename is never used. Its extension decides the
  // Content-Type the file is served with, so a client-chosen name like
  // "x.html" would let an image-prefixed page run on Tunarr's origin.
  const name = `${randomUUID()}.${fileType.ext}`;
  const filePath = path.join(baseDir, name);
  await fsPromises.copyFile(file.filepath, filePath);
  return { name, path: filePath };
}
