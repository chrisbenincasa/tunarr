import { DateTimeRange } from '@/types/DateTimeRange.js';
import type { RouterPluginCallback } from '@/types/serverType.js';
import { groupByUniq } from '@/util/index.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { ChannelLineupSchema } from '@tunarr/types/schemas';
import { isNull } from 'lodash-es';
import { z } from 'zod/v4';

export const GUIDE_PROGRAM_FIELDS_NOTE =
  'Programs carry guide fields only. Actors, writers, directors, genres and ' +
  'studios are omitted from each program. Tags and artwork are empty, as are ' +
  "the show's and season's genres, actors and studios. " +
  'Fetch GET /api/programs/{id} for the full program.';

export const guideRouter: RouterPluginCallback = (fastify, _opts, done) => {
  const logger = LoggerFactory.child({
    caller: import.meta,
    className: 'GuideApi',
  });

  fastify.get(
    '/guide/status',
    {
      schema: {
        tags: ['Guide'],
      },
    },
    async (req, res) => {
      try {
        const s = await req.serverCtx.guideService.getStatus();
        return res.send(s);
      } catch (err) {
        logger.error(
          { err, method: req.method, url: req.routeOptions.url ?? req.url },
          'Error fetching guide status',
        );
        return res.status(500).send('error');
      }
    },
  );

  fastify.get(
    '/guide/debug',
    {
      schema: {
        tags: ['Debug'],
      },
    },
    async (req, res) => {
      try {
        const s = await req.serverCtx.guideService.get();
        return res.send(s);
      } catch (err) {
        logger.error(
          { err, method: req.method, url: req.routeOptions.url ?? req.url },
          'Error fetching guide debug info',
        );
        return res.status(500).send('error');
      }
    },
  );

  fastify.get(
    '/guide/channels',
    {
      schema: {
        description: `Returns the guide for every channel, keyed by channel ID. ${GUIDE_PROGRAM_FIELDS_NOTE}`,
        tags: ['Guide'],
        querystring: z.object({
          dateFrom: z.coerce.date(),
          dateTo: z.coerce.date(),
        }),
        response: {
          200: z.record(z.string(), ChannelLineupSchema),
          400: z.string(),
        },
      },
    },
    async (req, res) => {
      const range = DateTimeRange.create(req.query.dateFrom, req.query.dateTo);
      if (isNull(range)) {
        return res.status(400).send('Invalid date range');
      }

      const guideByChannel = groupByUniq(
        await req.serverCtx.guideService.getAllChannelGuides(range),
        (guide) => guide.id,
      );

      return res.send(guideByChannel);
    },
  );

  fastify.get(
    '/guide/channels/:id',
    {
      schema: {
        tags: ['Guide'],
        params: z.object({
          id: z.string(),
        }),
        querystring: z.object({
          dateFrom: z.string().pipe(z.coerce.date()),
          dateTo: z.string().pipe(z.coerce.date()),
        }),
      },
    },
    async (req, res) => {
      try {
        // TODO determine if these params are numbers or strings
        const dateFrom = req.query.dateFrom;
        const dateTo = req.query.dateTo;
        const lineup = await req.serverCtx.guideService.getChannelLineup(
          req.params.id,
          dateFrom,
          dateTo,
        );
        if (lineup == null) {
          return res.status(404).send('Channel not found in TV guide');
        } else {
          return res.send(lineup);
        }
      } catch (err) {
        logger.error(
          {
            err,
            channelId: req.params.id,
            method: req.method,
            url: req.routeOptions.url ?? req.url,
          },
          'Error fetching channel guide lineup',
        );
        return res.status(500).send('error');
      }
    },
  );

  done();
};
