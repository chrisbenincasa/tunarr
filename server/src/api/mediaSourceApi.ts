import { GlobalScheduler } from '@/services/Scheduler.js';
import { UpdateXmlTvTask } from '@/tasks/UpdateXmlTvTask.js';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import { nullToUndefined, run } from '@/util/index.js';
import { checkOutboundUrl } from '@/util/outboundRequests.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { seq } from '@tunarr/shared/util';
import type { LocalMediaSource } from '@tunarr/types';
import {
  tag,
  type MediaSourceLibrary,
  type MediaSourceSettings,
} from '@tunarr/types';
import type {
  MediaSourceStatus,
  MediaSourceUnhealthyStatus,
  ScanProgress,
} from '@tunarr/types/api';
import {
  BasicIdParamSchema,
  InsertMediaSourceRequestSchema,
  MediaSourceStatusSchema,
  PagedResult,
  ScanProgressSchema,
  UpdateMediaSourceLibraryRequest,
  UpdateMediaSourceRequestSchema,
} from '@tunarr/types/api';
import {
  ContentProgramSchema,
  MediaSourceLibrarySchema,
  MediaSourceSettingsSchema,
} from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import { isEmpty, isError, isNil, isNull } from 'lodash-es';
import type { StrictExtract } from 'ts-essentials';
import { match, P } from 'ts-pattern';
import { v4 } from 'uuid';
import z from 'zod/v4';
import { MaterializeProgramsCommand } from '../commands/MaterializeProgramsCommand.ts';
import { DeleteMediaSourceCommand } from '../commands/media_source/DeleteMediaSourceCommand.ts';
import { container } from '../container.ts';
import type { MediaSourceWithRelations } from '../db/schema/derivedTypes.js';
import { EntityMutex } from '../services/EntityMutex.ts';
import { MediaSourceLibraryRefresher } from '../services/MediaSourceLibraryRefresher.ts';
import { MediaSourceProgressService } from '../services/scanner/MediaSourceProgressService.ts';
import type { MediaSourceScanCoordinator } from '../services/scanner/MediaSourceScanCoordinator.ts';
import { findBadRequestError } from '../types/errors.ts';
import {
  LibraryProgramsPagingParams,
  TruthyQueryParam,
} from '../types/schemas.ts';
import { fileExists } from '../util/fsUtil.ts';
import { localSourcePaths } from '../util/mediaSources.ts';

export const mediaSourceRouter: RouterPluginAsyncCallback = async (
  fastify,
  // eslint-disable-next-line @typescript-eslint/require-await
) => {
  const logger = LoggerFactory.child({
    caller: import.meta,
    className: 'MediaSourceApi',
  });

  fastify.get(
    '/media-sources',
    {
      schema: {
        tags: ['Media Source'],
        response: {
          200: z.array(MediaSourceSettingsSchema),
          500: z.string(),
        },
      },
    },
    async (req, res) => {
      const entityLocker = container.get<EntityMutex>(EntityMutex);
      try {
        const sources = await req.serverCtx.mediaSourceDB.getAll();

        const dtos = seq.collect(sources, (source) =>
          convertToApiMediaSource(entityLocker, source),
        );

        return res.send(dtos);
      } catch (err) {
        logger.error(
          { err, method: req.method, url: req.routeOptions.url ?? req.url },
          'Error fetching media sources',
        );
        return res.status(500).send('error');
      }
    },
  );

  fastify.get(
    '/media-sources/:mediaSourceId',
    {
      schema: {
        tags: ['Media Source'],
        params: z.object({
          mediaSourceId: z.uuid(),
        }),
        response: {
          200: MediaSourceSettingsSchema,
          404: z.void(),
          500: z.string(),
        },
      },
    },
    async (req, res) => {
      try {
        const source = await req.serverCtx.mediaSourceDB.getById(
          tag(req.params.mediaSourceId),
        );
        if (!source) {
          return res.status(404).send();
        }
        const entityLocker = container.get<EntityMutex>(EntityMutex);

        const dto = convertToApiMediaSource(entityLocker, source);

        return res.send(dto);
      } catch (err) {
        logger.error(
          {
            err,
            mediaSourceId: req.params.mediaSourceId,
            method: req.method,
            url: req.routeOptions.url ?? req.url,
          },
          'Error fetching media source',
        );
        return res.status(500).send('error');
      }
    },
  );

  fastify.get(
    '/media-sources/:id/libraries',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema,
        response: {
          200: z.array(MediaSourceLibrarySchema),
          400: z.void(),
          404: z.void(),
          500: z.string(),
        },
      },
    },
    async (req, res) => {
      const mediaSource = await req.serverCtx.mediaSourceDB.getById(
        tag(req.params.id),
      );

      if (!mediaSource) {
        return res.status(404).send();
      }

      if (mediaSource.type === 'local') {
        return res.status(400).send();
      }

      const entityLocker = container.get<EntityMutex>(EntityMutex);
      const apiMediaSource = convertToApiMediaSource(entityLocker, mediaSource);
      if (isNull(apiMediaSource)) {
        return res
          .status(500)
          .send('Invalid media source type: ' + mediaSource.type);
      }

      const libraries = mediaSource.libraries.map(
        (library) =>
          ({
            ...library,
            id: library.uuid,
            type: mediaSource.type,
            enabled: library.enabled,
            lastScannedAt: library.lastScannedAt
              ? +dayjs(library.lastScannedAt)
              : undefined,
            unavailableSince: nullToUndefined(
              library.unavailableSince,
            )?.valueOf(),
            isLocked:
              entityLocker.isLibraryLocked(library) ||
              entityLocker.isMediaSourceLocked(mediaSource),
            mediaSource: apiMediaSource,
          }) satisfies MediaSourceLibrary,
      );

      // const localLibraries = mediaSource.paths.map(path => ({
      //   id: path.
      // } satisfies MediaSourceLibrary))

      return res.send(libraries);
    },
  );

  fastify.put(
    '/media-sources/:id/libraries/:libraryId',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema.extend({
          libraryId: z.string(),
        }),
        body: UpdateMediaSourceLibraryRequest,
        response: {
          200: MediaSourceLibrarySchema,
          400: z.string(),
          404: z.string(),
          500: z.string(),
        },
      },
    },
    async (req, res) => {
      const mediaSource = await req.serverCtx.mediaSourceDB.getById(
        tag(req.params.id),
      );

      if (!mediaSource) {
        return res
          .status(404)
          .send(`Media source with ID ${req.params.id} not found`);
      }

      if (mediaSource.type === 'local') {
        return res
          .status(400)
          .send('Local media sources do not support libraries.');
      }

      const entityLocker = container.get(EntityMutex);
      const apiMediaSource = convertToApiMediaSource(entityLocker, mediaSource);
      if (isNull(apiMediaSource)) {
        return res
          .status(500)
          .send('Invalid media source type: ' + mediaSource.type);
      }

      const updatedLibrary =
        await req.serverCtx.mediaSourceDB.setLibraryEnabled(
          tag(req.params.id),
          req.params.libraryId,
          req.body.enabled,
        );

      if (req.body.enabled) {
        const result = await req.serverCtx.mediaSourceScanCoordinator.add({
          libraryId: updatedLibrary.uuid,
          forceScan: false,
        });
        if (!result) {
          logger.error(
            'Unable to schedule library ID %s for scanning',
            updatedLibrary.uuid,
          );
        }
      }

      return res.send({
        ...updatedLibrary,
        id: updatedLibrary.uuid,
        type: mediaSource.type,
        enabled: updatedLibrary.enabled,
        lastScannedAt: nullToUndefined(updatedLibrary.lastScannedAt)?.valueOf(),
        unavailableSince: nullToUndefined(
          updatedLibrary.unavailableSince,
        )?.valueOf(),
        isLocked:
          entityLocker.isLibraryLocked(updatedLibrary) ||
          entityLocker.isMediaSourceLocked(mediaSource),
        mediaSource: apiMediaSource,
      });
    },
  );

  fastify.get(
    '/media-libraries/:libraryId',
    {
      schema: {
        tags: ['Media Library'],
        params: z.object({
          libraryId: z.string(),
        }),
        response: {
          200: MediaSourceLibrarySchema.extend({
            mediaSource: MediaSourceSettingsSchema,
          }),
          404: z.void(),
        },
      },
    },
    async (req, res) => {
      const library = await req.serverCtx.mediaSourceDB.getLibrary(
        req.params.libraryId,
      );

      if (!library) {
        return res.status(404).send();
      }

      const entityLocker = container.get<EntityMutex>(EntityMutex);

      return res.send({
        // ...library,
        id: library.uuid,
        type: library.mediaSource.type,
        enabled: library.enabled,
        lastScannedAt: library.lastScannedAt?.valueOf(),
        unavailableSince: library.unavailableSince?.valueOf(),
        isLocked:
          entityLocker.isLibraryLocked(library) ||
          entityLocker.isMediaSourceLocked(library.mediaSource),
        name: library.name,
        mediaType: library.mediaType,
        externalKey: library.externalKey,
        mediaSource: convertToApiMediaSource(entityLocker, library.mediaSource),
      });
    },
  );

  fastify.get(
    '/media-libraries/:libraryId/programs',
    {
      schema: {
        tags: ['Media Library'],
        params: z.object({
          libraryId: z.string(),
        }),
        querystring: LibraryProgramsPagingParams,
        response: {
          200: PagedResult(ContentProgramSchema.array()),
          400: z.object({ message: z.string() }),
          404: z.void(),
        },
      },
    },
    async (req, res) => {
      const library = await req.serverCtx.mediaSourceDB.getLibrary(
        req.params.libraryId,
      );

      if (!library) {
        return res.status(404).send();
      }

      const { total, results } =
        await req.serverCtx.programDB.getMediaSourceLibraryPrograms(
          req.params.libraryId,
          req.query,
        );

      const materialized = await container
        .get<MaterializeProgramsCommand>(MaterializeProgramsCommand)
        .execute(results);

      const programs = seq.collect(materialized, (program) =>
        req.serverCtx.programConverter.materializedProgramToContentProgram(
          program,
        ),
      );

      return res.send({
        total,
        result: programs,
        size: programs.length,
        offset: req.query.offset,
      });
    },
  );

  fastify.get(
    '/media-sources/:mediaSourceId/:libraryId/status',
    {
      schema: {
        params: z.object({
          mediaSourceId: z.string(),
          libraryId: z.string(),
        }),
        response: {
          200: ScanProgressSchema,
          404: z.void(),
        },
      },
    },
    async (req, res) => {
      const progressService = container.get<MediaSourceProgressService>(
        MediaSourceProgressService,
      );
      const mediaSource = await req.serverCtx.mediaSourceDB.getById(
        tag(req.params.mediaSourceId),
      );

      if (!mediaSource) {
        return res.status(404).send();
      }

      if (req.params.libraryId !== 'all') {
        const lib = mediaSource.libraries.find(
          (lib) => lib.uuid === req.params.libraryId,
        );
        if (!lib) {
          return res.status(404).send();
        }
      }

      const progress =
        req.params.libraryId === 'all'
          ? progressService.getScanProgress(req.params.mediaSourceId)
          : progressService.getScanProgress(req.params.libraryId);

      let response: ScanProgress;
      switch (progress.state) {
        case 'in_progress':
          response = { ...progress, startedAt: +progress.startedAt };
          break;
        case 'not_scanning':
        case 'queued':
          response = progress;
          break;
      }

      return res.send(response);
    },
  );

  fastify.post(
    '/media-sources/:id/libraries/refresh',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema,
        response: {
          200: z.void(),
          404: z.void(),
          501: z.void(),
        },
      },
    },
    async (req, res) => {
      const mediaSource = await req.serverCtx.mediaSourceDB.getById(
        tag(req.params.id),
      );

      if (!mediaSource) {
        return res.status(404).send();
      }

      const refresher = container.get<MediaSourceLibraryRefresher>(
        MediaSourceLibraryRefresher,
      );

      await refresher.refreshAll();

      return res.status(200).send();
    },
  );

  fastify.post(
    '/media-sources/:id/scan',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema,
        querystring: z.object({
          forceScan: TruthyQueryParam.optional(),
        }),
        response: {
          202: z.void(),
          404: z.void(),
          501: z.void(),
        },
      },
    },
    async (req, res) => {
      const mediaSource = await req.serverCtx.mediaSourceDB.getById(
        tag(req.params.id),
      );

      if (!mediaSource) {
        return res.status(404).send();
      }

      const libraries = mediaSource.libraries.filter((lib) => lib.enabled);
      if (isEmpty(libraries)) {
        return res.status(501).send();
      }

      await queueScans(
        req.serverCtx.mediaSourceScanCoordinator,
        mediaSource,
        libraries,
        !!req.query.forceScan,
      );

      return res.status(202).send();
    },
  );

  fastify.post(
    '/media-sources/:id/libraries/:libraryId/scan',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema.extend({
          libraryId: z.string(),
        }),
        querystring: z.object({
          forceScan: TruthyQueryParam.optional(),
        }),
        response: {
          202: z.void(),
          404: z.void(),
          501: z.void(),
        },
      },
    },
    async (req, res) => {
      const mediaSource = await req.serverCtx.mediaSourceDB.getById(
        tag(req.params.id),
      );

      if (!mediaSource) {
        return res.status(404).send();
      }

      const all = req.params.libraryId === 'all';

      const libraries = all
        ? mediaSource.libraries.filter((lib) => lib.enabled)
        : mediaSource.libraries.filter(
            (lib) => lib.uuid === req.params.libraryId && lib.enabled,
          );

      if (isEmpty(libraries)) {
        return res.status(501).send();
      }

      await queueScans(
        req.serverCtx.mediaSourceScanCoordinator,
        mediaSource,
        libraries,
        !!req.query.forceScan,
      );

      return res.status(202).send();
    },
  );

  fastify.get(
    '/media-sources/:id/status',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema,
        response: {
          200: z.object({
            healthy: z.boolean(),
          }),
          404: z.void(),
          500: z.void(),
        },
      },
    },
    async (req, res) => {
      try {
        const server = await req.serverCtx.mediaSourceDB.getById(
          tag(req.params.id),
        );

        if (isNil(server)) {
          return res.status(404).send();
        }

        const checkHealth = async (): Promise<MediaSourceStatus> => {
          switch (server.type) {
            case 'plex':
              return (
                await req.serverCtx.mediaSourceApiFactory.getPlexApiClientForMediaSource(
                  server,
                )
              ).checkServerStatus();
            case 'jellyfin':
              return (
                await req.serverCtx.mediaSourceApiFactory.getJellyfinApiClientForMediaSource(
                  server,
                )
              ).ping();
            case 'emby':
              return (
                await req.serverCtx.mediaSourceApiFactory.getEmbyApiClientForMediaSource(
                  server,
                )
              ).ping();
            case 'local': {
              // TODO: Check all paths.
              let ok = true;
              for (const mediaPath of server.paths) {
                ok &&= await fileExists(mediaPath.path);
                if (!ok) {
                  break;
                }
              }
              if (ok) {
                return { healthy: true };
              } else {
                return { healthy: false, status: 'unreachable' };
              }
            }
          }
        };

        const healthyPromise = checkHealth();

        const status = await Promise.race([
          healthyPromise,
          new Promise<MediaSourceUnhealthyStatus>((resolve) => {
            setTimeout(() => {
              resolve({ healthy: false, status: 'timeout' });
            }, 60000);
          }),
        ]);

        return res.send(status);
      } catch (err) {
        logger.error(
          {
            err,
            mediaSourceId: req.params.id,
            method: req.method,
            url: req.routeOptions.url ?? req.url,
          },
          'Error checking media source status',
        );
        return res.status(500).send();
      }
    },
  );

  fastify.post(
    '/media-sources/foreignstatus',
    {
      schema: {
        tags: ['Media Source'],
        body: z
          .object({
            name: z.string().optional(),
            accessToken: z.string(),
            uri: z.string().trim(),
            type: z.enum(['plex', 'jellyfin', 'emby']),
            username: z.string().optional(),
          })
          .or(
            z.object({
              type: z.literal('local'),
              paths: z.string().array().nonempty(),
            }),
          ),
        response: {
          200: MediaSourceStatusSchema,
          404: z.void(),
          500: z.void(),
        },
      },
    },
    async (req, res) => {
      // req.body.uri is caller-supplied on an unauthenticated endpoint. Refuse
      // the one class of destination that is never a media server.
      if (req.body.type !== 'local') {
        const rejection = await checkOutboundUrl(req.body.uri);
        if (rejection) {
          return res.send({ healthy: false, status: 'unreachable' });
        }
      }

      let healthyPromise: Promise<MediaSourceStatus>;
      switch (req.body.type) {
        case 'plex': {
          const plex =
            await req.serverCtx.mediaSourceApiFactory.getPlexApiClient({
              mediaSource: {
                ...req.body,
                uri: req.body.uri,
                userId: null,
                username: null,
                name: tag(req.body.name ?? 'unknown'),
                uuid: tag(v4()),
                libraries: [],
                paths: [],
                mediaType: null,
                replacePaths: [],
                sendPlayStatusUpdates: false,
                consecutiveAuthFailures: 0,
              },
            });

          healthyPromise = plex.checkServerStatus();
          break;
        }
        case 'jellyfin': {
          const jellyfin =
            await req.serverCtx.mediaSourceApiFactory.getJellyfinApiClient({
              mediaSource: {
                ...req.body,
                uri: req.body.uri,
                userId: null,
                username: null,
                name: tag(req.body.name ?? 'unknown'),
                uuid: tag(v4()),
                libraries: [],
                paths: [],
                mediaType: null,
                replacePaths: [],
                sendPlayStatusUpdates: false,
                consecutiveAuthFailures: 0,
              },
            });

          healthyPromise = jellyfin.ping();
          break;
        }
        case 'emby': {
          const emby =
            await req.serverCtx.mediaSourceApiFactory.getEmbyApiClient({
              mediaSource: {
                ...req.body,
                uri: req.body.uri,
                userId: null,
                username: null,
                name: tag(req.body.name ?? 'unknown'),
                uuid: tag(v4()),
                libraries: [],
                paths: [],
                mediaType: null,
                replacePaths: [],
                sendPlayStatusUpdates: false,
                consecutiveAuthFailures: 0,
              },
            });

          healthyPromise = emby.ping();
          break;
        }
        case 'local': {
          // TODO: Check all paths.
          const paths = req.body.paths;
          healthyPromise = run<Promise<MediaSourceStatus>>(async () => {
            let ok = true;
            for (const mediaPath of paths) {
              ok &&= await fileExists(mediaPath);
              if (!ok) {
                break;
              }
            }
            if (ok) {
              return { healthy: true };
            } else {
              return { healthy: false, status: 'unreachable' };
            }
          });
        }
      }

      const status = await Promise.race([
        healthyPromise,
        new Promise<MediaSourceUnhealthyStatus>((resolve) => {
          setTimeout(() => {
            resolve({ healthy: false, status: 'timeout' });
          }, 60000);
        }),
      ]);

      return res.send(status);
    },
  );

  fastify.delete(
    '/media-sources/:id',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema,
        response: {
          200: z.void(),
          500: z.void(),
        },
      },
    },
    async (req, res) => {
      try {
        const deletedServer = await container
          .get<DeleteMediaSourceCommand>(DeleteMediaSourceCommand)
          .run(tag(req.params.id));

        // Are these useful? What do they even do?
        req.serverCtx.eventService.push({
          type: 'settings-update',
          message: `Media source ${deletedServer.name} removed.`,
          module: 'media-source',
          detail: {
            serverId: req.params.id,
            serverName: deletedServer.name,
            action: 'delete',
          },
          level: 'warning',
        });

        // Regenerate guides
        try {
          GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID)
            .runNow(true)
            .catch((e) => {
              logger.error(
                e,
                'Error running UpdateXmlTvTask after deleting media source',
              );
            });
        } catch (e) {
          logger.error(
            { err: e, mediaSourceId: req.params.id },
            'Unable to update guide after deleting media source',
          );
        }

        return res.send();
      } catch (err) {
        logger.error(
          {
            err,
            mediaSourceId: req.params.id,
            method: req.method,
            url: req.routeOptions.url ?? req.url,
          },
          'Error deleting media source',
        );
        req.serverCtx.eventService.push({
          type: 'settings-update',
          message: 'Error deleting media-source.',
          module: 'media-source',
          detail: {
            action: 'delete',
            serverId: req.params.id,
            error: isError(err) ? err.message : 'Missing',
          },
          level: 'error',
        });

        return res.status(500).send();
      }
    },
  );

  fastify.put(
    '/media-sources/:id',
    {
      schema: {
        tags: ['Media Source'],
        params: BasicIdParamSchema,
        body: UpdateMediaSourceRequestSchema,
        response: {
          200: z.void(),
          400: z.object({ message: z.string() }),
          500: z.void(),
        },
      },
    },
    async (req, res) => {
      try {
        const trashed = await req.serverCtx.mediaSourceDB.updateMediaSource(
          req.body,
        );
        const trashedIds = [...trashed.programIds, ...trashed.groupingIds];
        if (trashedIds.length > 0) {
          // What a removed path held is in the trash now; keep the search index
          // in step. Groupings share the index with programs and the Trash page
          // reads `state` off it, so they go along with the programs.
          try {
            await req.serverCtx.searchService.updatePrograms(
              trashedIds.map((id) => ({ id, state: 'missing' })),
            );
          } catch (err) {
            // The update is committed either way, so a search outage must not
            // fail the request. The scanners treat the same call the same way.
            logger.error(
              err,
              'Could not mark %d trashed items in the search index.',
              trashedIds.length,
            );
          }
        }
        const restoredIds = [
          ...trashed.restoredProgramIds,
          ...trashed.restoredGroupingIds,
        ];
        if (restoredIds.length > 0) {
          // A path that comes back takes its programs and groupings out of the
          // trash; the scan below leaves unchanged folders alone, so the index
          // (which the Trash page reads `state` from) is what brings them back.
          try {
            await req.serverCtx.searchService.updatePrograms(
              restoredIds.map((id) => ({ id, state: 'ok' })),
            );
          } catch (err) {
            logger.error(
              err,
              'Could not restore %d items in the search index.',
              restoredIds.length,
            );
          }
        }
        if (req.body.type === 'local') {
          await req.serverCtx.mediaSourceScanCoordinator.addLocal({
            mediaSourceId: tag(req.body.id),
            forceScan: false,
          });
        }
        req.serverCtx.eventService.push({
          type: 'settings-update',
          message: `Media source ${req.body.name} updated.`,
          module: 'media-source',
          detail: {
            serverName: req.body.name,
            action: 'update',
          },
          level: 'info',
        });

        return res.status(200).send();
      } catch (err) {
        const badRequest = findBadRequestError(err);
        if (badRequest) {
          return res.status(400).send({ message: badRequest.message });
        }
        logger.error(
          {
            err,
            mediaSourceId: req.params.id,
            mediaSourceName: req.body.name,
            method: req.method,
            url: req.routeOptions.url ?? req.url,
          },
          'Could not update media source',
        );
        req.serverCtx.eventService.push({
          type: 'settings-update',
          message: 'Error updating media source.',
          module: 'media-source',
          detail: {
            action: 'update',
            serverName: req.body.name,
            error: isError(err) ? err.message : JSON.stringify(err),
          },
          level: 'error',
        });
        return res.status(500).send();
      }
    },
  );

  fastify.post(
    '/media-sources',
    {
      schema: {
        tags: ['Media Source'],
        body: InsertMediaSourceRequestSchema,
        response: {
          201: z.object({
            id: z.string(),
          }),
          // TODO: Change this
          400: z.string(),
          500: z.string(),
        },
      },
    },
    async (req, res) => {
      try {
        const newServerId = await req.serverCtx.mediaSourceDB.addMediaSource(
          req.body,
        );
        if (req.body.type === 'local') {
          await req.serverCtx.mediaSourceScanCoordinator.addLocal({
            mediaSourceId: newServerId,
            forceScan: false,
          });
        }
        req.serverCtx.eventService.push({
          type: 'settings-update',
          message: `Media source "${req.body.name}" added.`,
          module: 'media-source',
          detail: {
            serverId: newServerId,
            serverName: req.body.name,
            action: 'add',
          },
          level: 'success',
        });
        return res.status(201).send({ id: newServerId });
      } catch (err) {
        logger.error(
          {
            err,
            mediaSourceName: req.body.name,
            mediaSourceType: req.body.type,
            method: req.method,
            url: req.routeOptions.url ?? req.url,
          },
          'Could not add media source',
        );
        req.serverCtx.eventService.push({
          type: 'settings-update',
          message: 'Error adding media source.',
          module: 'plex-server',
          detail: {
            action: 'add',
            serverName: req.body.name,
            error: isError(err) ? err.message : JSON.stringify(err),
          },
          level: 'error',
        });
        return res.status(500).send('Could not add media source.');
      }
    },
  );

  // A local source scans as one unit, so it gets a single local scan no
  // matter how many libraries are passed in.
  async function queueScans(
    coordinator: MediaSourceScanCoordinator,
    mediaSource: MediaSourceWithRelations,
    libraries: MediaSourceWithRelations['libraries'],
    forceScan: boolean,
  ) {
    if (mediaSource.type === 'local') {
      const result = await coordinator.addLocal({
        forceScan,
        mediaSourceId: mediaSource.uuid,
      });
      if (!result) {
        logger.error(
          'Unable to schedule local media source ID %s for scanning',
          mediaSource.uuid,
        );
      }
      return;
    }

    for (const library of libraries) {
      const result = await coordinator.add({
        libraryId: library.uuid,
        forceScan,
      });
      if (!result) {
        logger.error(
          'Unable to schedule library ID %s for scanning',
          library.uuid,
        );
      }
    }
  }

  // TODO put this in its own class.
  function convertToApiMediaSource(
    entityLocker: EntityMutex,
    // `paths` is deliberately NOT part of the dependency: the DTO's `paths` is a
    // projection of `libraries` (the ORM `paths` relation reads the legacy
    // local_media_source_path table), and no branch here reads it (#2205
    // review).
    source: Omit<MediaSourceWithRelations, 'paths'>,
  ): MediaSourceSettings {
    return match(source)
      .returnType<MediaSourceSettings>()
      .with(
        { type: P.union('plex', 'jellyfin', 'emby') },
        (source) =>
          ({
            id: source.uuid,
            index: source.index,
            uri: source.uri,
            type: source.type,
            name: source.name,
            accessToken: undefined, // Do not expose access token in API response
            clientIdentifier: nullToUndefined(source.clientIdentifier),
            sendGuideUpdates: source.sendGuideUpdates ?? false,
            libraries: source.libraries.map((library) => ({
              id: library.uuid,
              type: source.type,
              enabled: library.enabled,
              lastScannedAt: nullToUndefined(library.lastScannedAt)?.valueOf(),
              isLocked:
                entityLocker.isLibraryLocked(library) ||
                entityLocker.isMediaSourceLocked(source),
              name: library.name,
              externalKey: library.externalKey,
              mediaType: library.mediaType,
              unavailableSince: nullToUndefined(
                library.unavailableSince,
              )?.valueOf(),
            })),
            userId: source.userId,
            username: source.username,
            pathReplacements: source.replacePaths.map((replace) => ({
              localPath: replace.localPath,
              serverPath: replace.serverPath,
            })),
            sendPlayStatusUpdates: source.sendPlayStatusUpdates ?? false,
          }) satisfies StrictExtract<
            MediaSourceSettings,
            { type: 'plex' | 'jellyfin' | 'emby' }
          >,
      )
      .with({ type: 'local', mediaType: P.nonNullable }, (source) => {
        // A local source's `paths` is `libraries.map(l => l.externalKey)`, and
        // the response schema requires it non-empty. Say so here, where the
        // cause is known, instead of letting Fastify's response serializer
        // fail with an opaque zod path the way #2200 did (#2205 review).
        if (source.libraries.length === 0) {
          throw new Error(
            `Local media source ${source.uuid} has no libraries loaded; ` +
              `the library detail response requires at least one path.`,
          );
        }

        return {
          id: source.uuid,
          type: source.type,
          name: source.name,
          mediaType: source.mediaType,
          paths: localSourcePaths(source.libraries ?? []),
          libraries: (source.libraries ?? []).map((library) => ({
            id: library.uuid,
            type: source.type,
            enabled: library.enabled,
            lastScannedAt: nullToUndefined(library.lastScannedAt)?.valueOf(),
            isLocked:
              entityLocker.isLibraryLocked(library) ||
              entityLocker.isMediaSourceLocked(source),
            name: library.name,
            externalKey: library.externalKey,
            mediaType: library.mediaType,
            unavailableSince: nullToUndefined(
              library.unavailableSince,
            )?.valueOf(),
          })),
          // N/A for local media sources
          pathReplacements: [],
        } satisfies LocalMediaSource;
      })
      .otherwise(() => {
        logger.error(
          {
            mediaSourceId: source.uuid,
            mediaSourceName: source.name,
            mediaSourceType: source.type,
          },
          'Encountered invalid media source',
        );
        throw new Error(
          `Invalid media source: id=${source.uuid} type=${String(source.type)}`,
        );
      });
  }
};
