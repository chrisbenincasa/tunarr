import {
  dbChannelToApiChannel,
  ormChannelToApiChannel,
} from '@/db/converters/channelConverters.js';
import { globalOptions } from '@/globals.js';
import type { ChannelLineupLock } from '@/services/ChannelLineupLock.js';
import { GlobalScheduler } from '@/services/Scheduler.js';
import {
  SlotCycleBoundaryService,
  type ScheduleEditOutcome,
} from '@/services/scheduling/SlotCycleBoundaryService.js';
import { validateSlotGroups } from '@/services/scheduling/slotGroupValidator.js';
import type { UpdateXmlTvTaskRequest } from '@/tasks/UpdateXmlTvTask.js';
import { UpdateXmlTvTask } from '@/tasks/UpdateXmlTvTask.js';
import { KEYS } from '@/types/inject.js';
import { OpenDateTimeRange } from '@/types/OpenDateTimeRange.js';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import { deleteIfLocalAndCleared } from '@/util/iconUtil.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { timeNamedAsync } from '@/util/perf.js';
import { type ChannelSession, type CreateChannelRequest } from '@tunarr/types';
import {
  BasicIdParamSchema,
  BasicPagingSchema,
  BulkAssignFillersRequestSchema,
  BulkAssignFillersResponseSchema,
  MaterializedSchedule,
  PagedResult,
  SlotScheduleWithPrograms,
  StrictRandomSlotScheduleSchema,
  StrictTimeSlotScheduleSchema,
  TimeSlotScheduleWithPrograms,
  UpdateChannelProgrammingRequestSchema,
} from '@tunarr/types/api';
import {
  ChannelLineupSchema,
  ChannelSchema,
  CondensedChannelProgrammingSchema,
  ContentProgramSchema,
  ContentProgramTypeSchema,
  CreateChannelRequestSchema,
  MusicArtist,
  Show as ShowSchema,
  TerminalProgramSchema,
  TranscodeConfigSchema,
  TvGuideProgramSchema,
  UpdateChannelProgrammingResponseSchema,
  UpdateChannelRequestSchema,
} from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration.js';
import { eq } from 'drizzle-orm';
import {
  head,
  isNil,
  isNull,
  isUndefined,
  map,
  omit,
  orderBy,
  reduce,
} from 'lodash-es';
import type { MarkRequired } from 'ts-essentials';
import z from 'zod/v4';
import { GetMaterializedChannelScheduleCommand } from '../commands/GetMaterializedChannelScheduleCommand.ts';
import { MaterializeLineupCommand } from '../commands/MaterializeLineupCommand.ts';
import { MaterializeProgramGroupings } from '../commands/MaterializeProgramGroupings.ts';
import { MaterializeProgramsCommand } from '../commands/MaterializeProgramsCommand.ts';
import { RegenerateChannelLineupCommand } from '../commands/RegenerateChannelLineupCommand.ts';
import { container } from '../container.ts';
import { sessionToApiSession } from '../db/converters/sessionConverter.ts';
import { transcodeConfigOrmToDto } from '../db/converters/transcodeConfigConverters.ts';
import type { ChannelAndLineup } from '../db/interfaces/IChannelDB.ts';
import type { ChannelOrmWithRelations } from '../db/schema/derivedTypes.ts';
import type { DrizzleDBAccess } from '../db/schema/index.ts';
import { Program, ProgramType } from '../db/schema/Program.ts';
import { findBadRequestError, unwrapError } from '../types/errors.ts';
import { Result } from '../types/result.ts';
import { PagingParams, TruthyQueryParam } from '../types/schemas.ts';
import { GUIDE_PROGRAM_FIELDS_NOTE } from './guideApi.ts';
import { validateStreamSelectionProfileId } from './streamSelectionApi.ts';

dayjs.extend(duration);

const FallbackProgramTypes: ReadonlySet<ProgramType> = new Set([
  ProgramType.Movie,
  ProgramType.Episode,
  ProgramType.MusicVideo,
  ProgramType.OtherVideo,
]);

/**
 * Checks a fallback program assignment from a save request. Returns an error
 * message if the program does not exist or is not a video. `null` (clear) and
 * `undefined` (leave unchanged) are always valid.
 */
export async function validateFallbackProgramId(
  drizzle: DrizzleDBAccess,
  programId: string | null | undefined,
): Promise<string | undefined> {
  if (programId === null || programId === undefined) {
    return;
  }
  const [program] = await drizzle
    .select({ type: Program.type })
    .from(Program)
    .where(eq(Program.uuid, programId))
    .limit(1);
  if (!program) {
    return `Program with ID ${programId} not found`;
  }
  if (!FallbackProgramTypes.has(program.type)) {
    return `A channel fallback must be a video, but program ${programId} is a ${program.type}`;
  }
  return;
}

const ChannelLineupQuery = z.object({
  // `.optional()` must sit outside the pipe. Inside, it only lets `undefined`
  // through the left half and `z.coerce.date()` still runs on it; and because
  // the pipe's output is non-optional, zod does not treat the key as optional
  // either, so omitting the query string is a 400.
  from: z.iso.datetime().pipe(z.coerce.date()).optional(),
  to: z.iso.datetime().pipe(z.coerce.date()).optional(),
  includePrograms: TruthyQueryParam.default(false),
});

// eslint-disable-next-line @typescript-eslint/require-await
export const channelsApi: RouterPluginAsyncCallback = async (fastify) => {
  const logger = LoggerFactory.child({
    caller: import.meta,
    className: 'ChannelsApi',
  });

  fastify.addHook('onError', (req, _, error, done) => {
    logger.error({
      error,
      method: req.routeOptions.method,
      url: req.routeOptions.url,
    });
    done();
  });

  fastify.get(
    '/channels',
    {
      schema: {
        operationId: 'getChannels',
        tags: ['Channels'],
        response: {
          200: z.array(ChannelSchema),
          500: z.literal('error'),
        },
      },
    },
    async (req, res) => {
      const channelsAndLineups =
        await req.serverCtx.channelDB.loadAllLineupConfigs();

      const sessionsByChannel =
        req.serverCtx.sessionManager.allSessionsByChannel();

      const result = orderBy(
        map(channelsAndLineups, (channelAndLineup) => {
          const sessions = sessionsByChannel[channelAndLineup.channel.uuid];
          const apiSessions = reduce(
            sessions,
            (prev, session) => {
              if (!session) {
                return prev;
              }
              prev.push(sessionToApiSession(session));
              return prev;
            },
            [] as ChannelSession[],
          );
          return {
            ...ormChannelToApiChannel(channelAndLineup),
            sessions: apiSessions,
          };
        }),
        'number',
      );

      return res.send(result);
    },
  );

  fastify.get(
    '/channels/:id',
    {
      schema: {
        operationId: 'getChannelsByNumberV2',
        tags: ['Channels'],
        params: BasicIdParamSchema,
        response: {
          200: ChannelSchema,
          404: z.void(),
          500: z.void(),
        },
      },
    },
    async (req, res) => {
      try {
        const channelAndLineup =
          await req.serverCtx.channelDB.loadChannelAndLineupOrm(req.params.id);

        if (isNil(channelAndLineup)) {
          return res.status(404).send();
        }

        const [channelFillers, channelSubtitles, fallbackProgram] =
          await Promise.all([
            req.serverCtx.fillerDB.getFillersFromChannel(req.params.id),
            req.serverCtx.channelDB.getChannelSubtitlePreferences(
              req.params.id,
            ),
            req.serverCtx.channelDB.getChannelFallbackPrograms(
              channelAndLineup.channel.uuid,
            ),
          ]);

        const sessions = req.serverCtx.sessionManager.getAllSessionsForChannel(
          channelAndLineup.channel.uuid,
        );

        const apiChannel = dbChannelToApiChannel({
          ...channelAndLineup,
          channel: {
            ...channelAndLineup.channel,
            subtitlePreferences: channelSubtitles,
          },
        });

        const channelWithFillers = {
          ...apiChannel,
          fillerCollections: channelFillers.map((cf) => ({
            id: cf.fillerShow.uuid,
            cooldownSeconds: cf.cooldown,
            weight: cf.weight,
          })),
          sessions: sessions.map(sessionToApiSession),
          fallbackProgramId: fallbackProgram?.uuid ?? null,
        };
        return res.send(channelWithFillers);
      } catch (err) {
        logger.error(err, req.routeOptions.config.url);
        return res.status(500).send();
      }
    },
  );

  fastify.post(
    '/channels',
    {
      schema: {
        operationId: 'createChannelV2',
        tags: ['Channels'],
        body: CreateChannelRequestSchema,
        response: {
          201: ChannelSchema,
          400: z.object({ error: z.string() }),
          500: z.object({}),
        },
      },
    },
    async (req, res) => {
      const body: CreateChannelRequest = req.body;
      let insertResult: Result<
        ChannelAndLineup<MarkRequired<ChannelOrmWithRelations, 'fillerShows'>>
      >;
      switch (body.type) {
        case 'copy':
          insertResult = await Result.attemptAsync(() =>
            req.serverCtx.channelDB.copyChannel(body.channelId),
          );
          break;
        case 'new': {
          const transcodeConfig = await req.serverCtx.transcodeConfigDB.getById(
            body.channel.transcodeConfigId,
          );
          if (!transcodeConfig) {
            return res.status(400).send({
              error: `Transcode config with ID ${body.channel.transcodeConfigId} not found`,
            });
          }
          const profileError = await validateStreamSelectionProfileId(
            req.serverCtx.drizzleFactory(),
            body.channel.streamSelectionProfileId,
          );
          if (profileError) {
            return res.status(400).send({ error: profileError });
          }
          const fallbackError = await validateFallbackProgramId(
            req.serverCtx.drizzleFactory(),
            body.channel.fallbackProgramId,
          );
          if (fallbackError) {
            return res.status(400).send({ error: fallbackError });
          }
          const assetError =
            await req.serverCtx.channelAssetResolver.validateChannelAssets(
              body.channel,
            );
          if (assetError) {
            return res.status(400).send({ error: assetError });
          }
          insertResult = await Result.attemptAsync(() =>
            req.serverCtx.channelDB.saveChannel(body.channel),
          );
          break;
        }
      }

      if (insertResult.isFailure()) {
        throw insertResult.error;
      }

      const inserted = insertResult.get();

      GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID)
        .runNow(true)
        .catch((err) => logger.error(err, 'Error regenerating guide'));
      await req.serverCtx.m3uService.regenerateCache();

      const fallbackProgram =
        await req.serverCtx.channelDB.getChannelFallbackPrograms(
          inserted.channel.uuid,
        );

      return res.status(201).send({
        ...dbChannelToApiChannel(inserted),
        fallbackProgramId: fallbackProgram?.uuid ?? null,
      });
    },
  );

  fastify.put(
    '/channels/:id',
    {
      schema: {
        body: UpdateChannelRequestSchema,
        tags: ['Channels'],
        params: z.object({ id: z.string() }),
        response: {
          200: ChannelSchema,
          400: z.object({ error: z.string() }),
          404: z.object({ error: z.string() }),
          500: z.void(),
        },
      },
    },
    async (req, res) => {
      try {
        const channel = await req.serverCtx.channelDB.getChannelOrm(
          req.params.id,
        );

        if (isNil(channel)) {
          return res
            .status(404)
            .send({ error: `Channel with ID ${req.params.id} not found.` });
        }

        const lineupConfig = await req.serverCtx.channelDB.loadLineupConfig(
          channel.uuid,
        );

        const transcodeConfig = await req.serverCtx.transcodeConfigDB.getById(
          req.body.transcodeConfigId,
        );
        if (!transcodeConfig) {
          return res.status(400).send({
            error: `Transcode config with ID ${req.body.transcodeConfigId} not found`,
          });
        }

        const profileError = await validateStreamSelectionProfileId(
          req.serverCtx.drizzleFactory(),
          req.body.streamSelectionProfileId,
        );
        if (profileError) {
          return res.status(400).send({ error: profileError });
        }

        const fallbackError = await validateFallbackProgramId(
          req.serverCtx.drizzleFactory(),
          req.body.fallbackProgramId,
        );
        if (fallbackError) {
          return res.status(400).send({ error: fallbackError });
        }

        const assetError =
          await req.serverCtx.channelAssetResolver.validateChannelAssets(
            req.body,
          );
        if (assetError) {
          return res.status(400).send({ error: assetError });
        }

        const channelUpdate = {
          ...req.body,
        };

        // If icon is being cleared and the old icon was a local upload, delete it from disk
        try {
          await deleteIfLocalAndCleared(
            channel.icon?.path ?? '',
            req.body.icon?.path ?? '',
            globalOptions().databaseDirectory,
          );
        } catch (e) {
          logger.warn(e, 'Could not delete old channel icon file from disk');
        }

        // One lock span over the save and the regeneration it decides on, so
        // a cycle boundary cannot land in between and regenerate against the
        // properties this request just replaced.
        const updatedChannel = await container
          .get<ChannelLineupLock>(KEYS.ChannelLineupLock)
          .run(channel.uuid, async () => {
            const saved = await req.serverCtx.channelDB.updateChannel(
              channel.uuid,
              channelUpdate,
            );

            const needsGuideRegen =
              channel.guideMinimumDuration !==
                saved.channel.guideMinimumDuration ||
              channel.startTime !== saved.channel.startTime ||
              isNil(lineupConfig.onDemandConfig) !==
                isNil(saved.lineup.onDemandConfig);

            if (needsGuideRegen) {
              logger.debug(
                'Regenerating lineup for channel %s after property change',
                channel.uuid,
              );
              await container
                .get<RegenerateChannelLineupCommand>(
                  RegenerateChannelLineupCommand,
                )
                .execute({ channelId: channel.uuid });
            } else {
              await req.serverCtx.guideService.updateCachedChannel(
                channel.uuid,
              );
            }

            return saved;
          });

        const subtitlePreferences =
          await req.serverCtx.channelDB.getChannelSubtitlePreferences(
            channel.uuid,
          );

        await req.serverCtx.m3uService.regenerateCache();

        const fallbackProgram =
          await req.serverCtx.channelDB.getChannelFallbackPrograms(
            channel.uuid,
          );

        const apiChannel = omit(
          dbChannelToApiChannel({
            ...updatedChannel,
            channel: {
              ...updatedChannel.channel,
              subtitlePreferences,
            },
          }),
          'programs',
        );

        return res.send({
          ...apiChannel,
          fallbackProgramId: fallbackProgram?.uuid ?? null,
        });
      } catch (err) {
        logger.error(err, req.routeOptions.config.url);
        return res.status(500).send();
      }
    },
  );

  fastify.delete(
    '/channels/:id',
    {
      schema: {
        params: z.object({ id: z.string() }),
        tags: ['Channels'],
        response: {
          200: z.void(),
          404: z.void(),
        },
      },
    },
    async (req, res) => {
      const channel = await req.serverCtx.channelDB.getChannel(req.params.id);

      if (isNil(channel)) {
        return res.status(404).send();
      }

      await req.serverCtx.channelDB.deleteChannel(channel.uuid);
      await req.serverCtx.m3uService.regenerateCache();

      try {
        await req.serverCtx.guideService.removeCachedChannel(channel.uuid);
      } catch (e) {
        logger.error(e, 'Error removing channel from guide cache');
      }

      return res.send();
    },
  );

  fastify.post(
    '/channels/bulk/fillers',
    {
      schema: {
        operationId: 'bulkAssignFillers',
        tags: ['Channels'],
        body: BulkAssignFillersRequestSchema,
        response: {
          200: BulkAssignFillersResponseSchema,
          // A string from the handler, or Fastify's own validation error object.

          400: z.string().or(z.object({ message: z.string() })),
        },
      },
    },
    async (req, res) => {
      const result = Result.attempt(() =>
        req.serverCtx.fillerDB.bulkAssignFillers(req.body),
      );
      if (result.isFailure()) {
        const badRequest = findBadRequestError(result.error);
        if (badRequest) {
          return res.status(400).send(badRequest.message);
        }
        throw unwrapError(result.error);
      }
      return res.send(result.get());
    },
  );

  fastify.get(
    '/channels/:id/programs',
    {
      schema: {
        params: BasicIdParamSchema,
        querystring: z.object({
          ...PagingParams.shape,
          type: ContentProgramTypeSchema.optional(),
        }),
        tags: ['Channels'],
        response: {
          200: PagedResult(z.array(TerminalProgramSchema)),
          404: z.void(),
        },
      },
    },
    async (req, res) => {
      const { results: programs, total } =
        await req.serverCtx.channelDB.getChannelPrograms(
          req.params.id,
          {
            offset: req.query.offset,
            limit: req.query.limit,
          },
          req.query.type,
        );

      const materializer = container.get<MaterializeProgramsCommand>(
        MaterializeProgramsCommand,
      );
      const materialized = await materializer.execute(programs);

      return res.send({
        result: materialized,
        size: materialized.length,
        total,
      });
    },
  );

  fastify.get(
    '/channels/:id/shows',
    {
      schema: {
        params: BasicIdParamSchema,
        querystring: PagingParams,
        response: {
          200: PagedResult(z.array(ShowSchema)),
        },
      },
    },
    async (req, res) => {
      const { total, results: shows } =
        await req.serverCtx.channelDB.getChannelTvShows(
          req.params.id,
          req.query,
        );

      const apiGroupings = await container
        .get<MaterializeProgramGroupings>(MaterializeProgramGroupings)
        .execute(shows);
      const apiShows = apiGroupings.filter((group) => group.type === 'show');

      return res.send({
        total,
        result: apiShows,
        size: apiShows.length,
      });
    },
  );

  fastify.get(
    '/channels/:id/artists',
    {
      schema: {
        params: BasicIdParamSchema,
        querystring: PagingParams,
        response: {
          200: PagedResult(z.array(MusicArtist)),
        },
      },
    },
    async (req, res) => {
      const { total, results: musicArtists } =
        await req.serverCtx.channelDB.getChannelMusicArtists(
          req.params.id,
          req.query,
        );

      const apiGroupings = await container
        .get<MaterializeProgramGroupings>(MaterializeProgramGroupings)
        .execute(musicArtists);
      const artists = apiGroupings.filter((group) => group.type === 'artist');

      return res.send({
        total,
        result: artists,
        size: artists.length,
      });
    },
  );

  fastify.get(
    '/channels/:id/programming',
    {
      schema: {
        params: BasicIdParamSchema,
        querystring: BasicPagingSchema,
        tags: ['Channels'],
        response: {
          200: CondensedChannelProgrammingSchema,
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const exists = await req.serverCtx.channelDB.channelExists(req.params.id);

      if (!exists) {
        return res.status(404).send({ error: 'Channel Not Found' });
      }

      const apiLineup = await req.serverCtx.channelDB.loadCondensedLineup(
        req.params.id,
        req.query.offset ?? 0,
        req.query.limit ?? -1,
      );

      if (isNil(apiLineup)) {
        return res
          .status(404)
          .send({ error: 'Could not find channel lineup.' });
      }

      // TODO: get rid of this
      return res.serializer(JSON.stringify).send(apiLineup);
    },
  );

  fastify.post(
    '/channels/:id/programming',
    {
      bodyLimit: 1024 * 1024 * 100,
      // Fastify's own validation error is an object, which the string 400
      // schema cannot serialize, so answer it here.
      attachValidation: true,
      schema: {
        params: BasicIdParamSchema,
        tags: ['Channels'],
        body: UpdateChannelProgrammingRequestSchema,
        response: {
          200: UpdateChannelProgrammingResponseSchema,
          400: z.string(),
          404: z.void(),
          500: z.void(),
          501: z.void(),
        },
      },
    },
    async (req, res) => {
      if (req.validationError) {
        return res.status(400).send(req.validationError.message);
      }

      if (isNil(await req.serverCtx.channelDB.getChannel(req.params.id))) {
        return res.status(404).send();
      }

      // The schedule-time-slots / schedule-slots preview endpoints validate
      // slot groups, but this save path persisted whatever schedule it was
      // given verbatim. Run the same validation here and persist the
      // sanitized slots (linkMode stripped from slots without an
      // iterationGroup) so an invalid or unsanitized group can't be saved
      // and then regenerated badly by RegenerateChannelLineupCommand.
      let programmingRequest = req.body;
      if (req.body.type === 'time') {
        const strictSchedule = StrictTimeSlotScheduleSchema.safeParse(
          req.body.schedule,
        );
        if (!strictSchedule.success) {
          return res
            .status(400)
            .send(
              strictSchedule.error.issues
                .map((issue) => issue.message)
                .join('; '),
            );
        }
        const groupValidation = validateSlotGroups(req.body.schedule.slots, {
          scheduleType: 'time',
        });
        if (!groupValidation.valid) {
          return res.status(400).send(groupValidation.errors.join('; '));
        }
        programmingRequest = {
          ...req.body,
          schedule: {
            ...req.body.schedule,
            slots: groupValidation.sanitizedSlots,
          },
        };
      } else if (req.body.type === 'random') {
        const strictSchedule = StrictRandomSlotScheduleSchema.safeParse(
          req.body.schedule,
        );
        if (!strictSchedule.success) {
          return res
            .status(400)
            .send(
              strictSchedule.error.issues
                .map((issue) => issue.message)
                .join('; '),
            );
        }
        const groupValidation = validateSlotGroups(req.body.schedule.slots, {
          scheduleType: 'random',
        });
        if (!groupValidation.valid) {
          return res.status(400).send(groupValidation.errors.join('; '));
        }
        programmingRequest = {
          ...req.body,
          schedule: {
            ...req.body.schedule,
            slots: groupValidation.sanitizedSlots,
          },
        };
      }

      let scheduleEdit: ScheduleEditOutcome | undefined;

      // One lock across the save and the first cycle build, so nothing reads
      // or rewrites the lineup between the two writes.
      const updateResult = await Result.attemptAsync(() =>
        container
          .get<ChannelLineupLock>(KEYS.ChannelLineupLock)
          .run(req.params.id, async () => {
            // A rebuilding channel carries its place in the schedule across
            // the save, which needs the lineup from before it.
            const previous = await req.serverCtx.channelDB.loadChannelAndLineup(
              req.params.id,
            );

            const saved = await req.serverCtx.channelDB.updateLineup(
              req.params.id,
              programmingRequest,
            );

            if (!saved?.rebuildEachCycle) {
              return saved;
            }

            // What the save wrote is a single pass of the schedule. Replace
            // it with cycles of the edited schedule, starting after the
            // program on air.
            const boundaryService = container.get<SlotCycleBoundaryService>(
              SlotCycleBoundaryService,
            );
            if (previous) {
              scheduleEdit = await boundaryService.applyScheduleEdit(
                req.params.id,
                {
                  startTime: previous.channel.startTime,
                  lineup: previous.lineup,
                },
                Date.now(),
                programmingRequest.type === 'manual'
                  ? []
                  : programmingRequest.programs,
              );
            } else {
              await boundaryService.initializeChannel(req.params.id);
            }

            // Those programs cover only the replaced pass, and the cycles can
            // air programs outside it, so the response reloads the lineup.
            return { ...saved, materializedPrograms: undefined };
          }),
      );
      if (updateResult.isFailure()) {
        const badRequest = findBadRequestError(updateResult.error);
        if (badRequest) {
          return res.status(400).send(badRequest.message);
        }
        throw unwrapError(updateResult.error);
      }
      const result = updateResult.get();

      if (isNil(result)) {
        return res.status(500).send();
      }

      try {
        // Scope the refresh to the channel we just saved. Without a channel id
        // the task rebuilds every channel's guide and regenerates the whole
        // XMLTV document, which blocks the event loop long enough to stall
        // in-flight HLS segment requests on every other live channel.
        GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID)
          .runNow(true, {
            channelId: req.params.id,
          } satisfies UpdateXmlTvTaskRequest)
          .catch((err) => logger.error(err, 'Error regenerating guide'));
      } catch (e) {
        logger.error(e, 'Unable to update guide after lineup update');
      }

      // Schedule-generated updates already materialized every program in order
      // to build the lineup, so the response is assembled from that rather than
      // loading it all again. Reloading meant a second relational query over
      // every program plus a second full materialization — about 200ms of
      // blocked event loop on a 2200 item lineup, which is what option (1) in
      // the note that used to live here was worried about.
      //
      // Manual edits still take the long path: the request carries program ids
      // rather than program details, so nothing was materialized.
      const newLineup = await timeNamedAsync(
        'build fresh lineup',
        LoggerFactory.root,
        () =>
          result.materializedPrograms
            ? req.serverCtx.channelDB.condensedLineupFromMaterialized(
                req.params.id,
                result.materializedPrograms,
              )
            : req.serverCtx.channelDB.loadCondensedLineup(req.params.id),
      );

      if (isNil(newLineup)) {
        return res.status(500).send();
      }

      return res
        .status(200)
        .serializer(JSON.stringify)
        .send(scheduleEdit ? { ...newLineup, scheduleEdit } : newLineup);
    },
  );

  fastify.delete(
    '/channels/:id/schedule',
    {
      schema: {
        params: BasicIdParamSchema,
        operationId: 'DeleteChannelSchedule',
        description:
          "Removes a channel's time or random slot schedule. The current lineup is kept and the channel becomes manually programmed.",
        tags: ['Channels'],
        response: {
          204: z.void(),
          404: z.void(),
        },
      },
    },
    async (req, res) => {
      if (!(await req.serverCtx.channelDB.channelExists(req.params.id))) {
        return res.status(404).send();
      }

      await container
        .get<ChannelLineupLock>(KEYS.ChannelLineupLock)
        .run(req.params.id, () =>
          req.serverCtx.channelDB.saveLineup(req.params.id, {
            schedule: null,
            scheduleSeed: null,
            scheduleProgramIds: null,

            // A manual lineup can't rebuild. A leftover flag would keep the
            // server ignoring start time edits.
            rebuildEachCycle: null,
            cycles: null,
            nextCycleSnapshot: null,
          }),
        );

      return res.status(204).send();
    },
  );

  fastify.post(
    '/channels/:id/schedule/reset',
    {
      schema: {
        params: BasicIdParamSchema,
        operationId: 'ResetChannelSchedule',
        description:
          'Resets a rebuilding slot schedule (or a single slot and any slots linked to it) back to the beginning, rebuilding what follows the program currently on air.',
        tags: ['Channels'],
        body: z
          .object({
            slotIndex: z.number().int().nonnegative().optional(),
          })
          .optional(),
        response: {
          200: z.object({
            resetSlotIndexes: z.number().int().nonnegative().array().optional(),
          }),
          400: z.string(),
          404: z.void(),
        },
      },
    },
    async (req, res) => {
      const boundaryService = container.get<SlotCycleBoundaryService>(
        SlotCycleBoundaryService,
      );
      const slotIndex = req.body?.slotIndex;

      if (slotIndex !== undefined) {
        const result = await boundaryService.resetSlot(
          req.params.id,
          slotIndex,
        );
        switch (result.status) {
          case 'not_found':
            return res.status(404).send();
          case 'not_rebuilding':
            return res
              .status(400)
              .send(
                'Channel does not have a slot schedule with rebuild each cycle enabled.',
              );
          case 'invalid_slot':
            return res.status(400).send('Invalid slot index.');
          case 'ok':
            try {
              GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID)
                .runNow(true, {
                  channelId: req.params.id,
                } satisfies UpdateXmlTvTaskRequest)
                .catch((err) => logger.error(err, 'Error regenerating guide'));
            } catch (e) {
              logger.error(e, 'Unable to update guide after slot reset');
            }
            return res
              .status(200)
              .send({ resetSlotIndexes: result.resetSlotIndexes });
        }
      }

      const result = await boundaryService.resetSchedule(req.params.id);
      switch (result.status) {
        case 'not_found':
          return res.status(404).send();
        case 'not_rebuilding':
          return res
            .status(400)
            .send(
              'Channel does not have a slot schedule with rebuild each cycle enabled.',
            );
        case 'ok':
          try {
            GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID)
              .runNow(true, {
                channelId: req.params.id,
              } satisfies UpdateXmlTvTaskRequest)
              .catch((err) => logger.error(err, 'Error regenerating guide'));
          } catch (e) {
            logger.error(e, 'Unable to update guide after schedule reset');
          }
          return res.status(200).send({});
      }
    },
  );

  fastify.get(
    '/channels/:id/fallbacks',
    {
      schema: {
        params: BasicIdParamSchema,
        operationId: 'GetChannelFallbacks',
        description: "Returns a channel's fallback programs.",
        tags: ['Channels'],
        querystring: ChannelLineupQuery,
        response: {
          200: ContentProgramSchema.optional(),
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const fallback = await req.serverCtx.channelDB.getChannelFallbackPrograms(
        req.params.id,
      );
      if (fallback && fallback.mediaSourceId && fallback.libraryId) {
        const mediaSource = await req.serverCtx.mediaSourceDB.getById(
          fallback.mediaSourceId,
        );
        const library = mediaSource?.libraries.find(
          (lib) => lib.uuid === fallback.libraryId,
        );
        const converted =
          req.serverCtx.programConverter.programOrmToContentProgram(
            fallback,
            mediaSource,
            library,
          );
        if (converted) {
          return res.send(converted);
        }
      }
      return res.send(undefined);
    },
  );

  fastify.get(
    '/channels/all/lineups',
    {
      schema: {
        description: `Returns every channel's guide. ${GUIDE_PROGRAM_FIELDS_NOTE}`,
        querystring: ChannelLineupQuery,
        tags: ['Channels'],
        response: {
          200: z.array(ChannelLineupSchema),
          400: z.string(),
        },
      },
    },
    async (req, res) => {
      const dateRange = OpenDateTimeRange.create(req.query.from, req.query.to);

      if (isNull(dateRange)) {
        return res.status(400).send('Invalid date range');
      }

      return res
        .status(200)
        .send(await req.serverCtx.guideService.getAllChannelGuides(dateRange));
    },
  );

  fastify.get(
    '/channels/:id/lineup',
    {
      schema: {
        description: `Returns a channel's guide. ${GUIDE_PROGRAM_FIELDS_NOTE}`,
        params: BasicIdParamSchema,
        tags: ['Channels'],
        querystring: ChannelLineupQuery,
        response: {
          200: ChannelLineupSchema,
          400: z.object({ error: z.string() }),
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const dateRange = OpenDateTimeRange.create(req.query.from, req.query.to);

      if (isNull(dateRange)) {
        return res.status(400).send({ error: 'Invalid date range' });
      }

      const guide = await req.serverCtx.guideService.getChannelGuide(
        req.params.id,
        dateRange,
      );

      if (isUndefined(guide)) {
        return res.status(404).send({ error: 'Guide data not found' });
      }

      return res.send(guide);
    },
  );

  fastify.get(
    '/channels/:id/now_playing',
    {
      schema: {
        description: `Returns the program airing now on a channel. ${GUIDE_PROGRAM_FIELDS_NOTE}`,
        params: BasicIdParamSchema,
        tags: ['Channels'],
        response: {
          200: TvGuideProgramSchema,
          400: z.object({ error: z.string() }),
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const now = dayjs();
      const guide = await req.serverCtx.guideService.getChannelGuide(
        req.params.id,
        OpenDateTimeRange.create(now, now.add(1))!,
      );

      const current = head(guide?.programs);
      if (!current) {
        return res.status(404).send({ error: 'Guide data not found' });
      }

      return res.send(current);
    },
  );

  fastify.get(
    '/channels/:id/transcode_config',
    {
      schema: {
        params: z.object({
          id: z.string(),
        }),
        response: {
          200: TranscodeConfigSchema,
        },
      },
    },
    async (req, res) => {
      const config = await req.serverCtx.transcodeConfigDB.getChannelConfig(
        req.params.id,
      );
      return res.send(transcodeConfigOrmToDto(config));
    },
  );

  fastify.post(
    '/channels/:channelId/schedule-time-slots',
    {
      schema: {
        tags: ['Channels'],
        params: z.object({
          channelId: z.string(),
        }),
        body: z.object({
          schedule: StrictTimeSlotScheduleSchema,
        }),
        response: {
          200: TimeSlotScheduleWithPrograms,
          400: z.string(),
          404: z.string(),
        },
      },
    },
    async (req, res) => {
      const channel = await req.serverCtx.channelDB.getChannel(
        req.params.channelId,
      );

      if (!channel) {
        return res
          .status(404)
          .send(`Channel ID ${req.params.channelId} not found`);
      }

      const groupValidation = validateSlotGroups(req.body.schedule.slots, {
        scheduleType: 'time',
      });
      if (!groupValidation.valid) {
        return res.status(400).send(groupValidation.errors.join('; '));
      }

      const sanitizedSchedule = {
        ...req.body.schedule,
        slots: groupValidation.sanitizedSlots,
      };

      const scheduleResult = await Result.attemptAsync(() =>
        req.serverCtx.workerPool.queueTask({
          request: {
            type: 'channel',
            channelId: req.params.channelId,
            schedule: sanitizedSchedule,
            startTime: channel.startTime,
            strictValidation: true,
          },
          type: 'time-slots',
        }),
      );
      if (scheduleResult.isFailure()) {
        const badRequest = findBadRequestError(scheduleResult.error);
        if (badRequest) {
          return res.status(400).send(badRequest.message);
        }
        throw unwrapError(scheduleResult.error);
      }

      // Cycle state only matters to channel rebuilds, so previews leave it out.
      const { iteratorState: _iteratorState, ...result } =
        scheduleResult.get().result;

      const programsById = await container
        .get(MaterializeLineupCommand)
        .execute({
          lineup: result.lineup,
        });

      return res.serializer(JSON.stringify).send({
        ...result,
        programs: programsById,
      });
    },
  );

  fastify.post(
    '/channels/:channelId/schedule-slots',
    {
      schema: {
        tags: ['Channels'],
        params: z.object({
          channelId: z.string(),
        }),
        body: z.object({
          schedule: StrictRandomSlotScheduleSchema,
        }),
        response: {
          200: SlotScheduleWithPrograms,
          400: z.string(),
          404: z.string(),
        },
      },
    },
    async (req, res) => {
      const channel = await req.serverCtx.channelDB.getChannel(
        req.params.channelId,
      );

      if (!channel) {
        return res
          .status(404)
          .send(`Channel ID ${req.params.channelId} not found`);
      }

      const groupValidation = validateSlotGroups(req.body.schedule.slots, {
        scheduleType: 'random',
      });
      if (!groupValidation.valid) {
        return res.status(400).send(groupValidation.errors.join('; '));
      }

      const sanitizedSchedule = {
        ...req.body.schedule,
        slots: groupValidation.sanitizedSlots,
      };

      const scheduleResult = await Result.attemptAsync(() =>
        req.serverCtx.workerPool.queueTask({
          request: {
            type: 'channel',
            channelId: req.params.channelId,
            schedule: sanitizedSchedule,
            startTime: channel.startTime,
            strictValidation: true,
          },
          type: 'schedule-slots',
        }),
      );
      if (scheduleResult.isFailure()) {
        const badRequest = findBadRequestError(scheduleResult.error);
        if (badRequest) {
          return res.status(400).send(badRequest.message);
        }
        throw unwrapError(scheduleResult.error);
      }

      // Cycle state only matters to channel rebuilds, so previews leave it out.
      const { iteratorState: _iteratorState, ...result } =
        scheduleResult.get().result;

      const programsById = await container
        .get(MaterializeLineupCommand)
        .execute({
          lineup: result.lineup,
        });

      return res.serializer(JSON.stringify).send({
        ...result,
        programs: programsById,
      });
    },
  );

  fastify.get(
    '/channels/:id/schedule',
    {
      schema: {
        tags: ['Channels', 'Scheduling'],
        params: z.object({
          id: z.uuid(),
        }),
        response: {
          200: z.object({
            schedule: MaterializedSchedule.optional(),
            rebuildEachCycle: z.boolean().optional(),
          }),
        },
      },
    },
    async (req, res) => {
      const result = await container
        .get(GetMaterializedChannelScheduleCommand)
        .execute({
          channelId: req.params.id,
        });

      if (!result) {
        return res.send({});
      }

      return res.serializer(JSON.stringify).send(result);
    },
  );
};
