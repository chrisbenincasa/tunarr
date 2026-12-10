import { container } from '@/container.js';
import {
  RemoteProgramSourceDB,
  toRemoteProgramDto,
} from '@/db/RemoteProgramSourceDB.js';
import {
  RemoteStreamProbeService,
  validateRemoteUrlSyntax,
} from '@/services/RemoteStreamProbeService.js';
import { RemoteStreamToolService } from '@/services/RemoteStreamToolService.js';
import { containsEtvTemplate } from '@/stream/remote/RemoteStreamResolver.js';
import { RemoteUrlCache } from '@/stream/remote/RemoteUrlCache.js';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import {
  BaseErrorSchema,
  BasicIdParamSchema,
  PagedResult,
} from '@tunarr/types/api';
import {
  CreateRemoteProgramSchema,
  RemoteProgramProbeResultSchema,
  RemoteProgramSchema,
  UpdateRemoteProgramSchema,
  ValidateRemoteUrlRequestSchema,
  ValidateRemoteUrlResponseSchema,
  isValidRemoteProviderBehavior,
} from '@tunarr/types/schemas';
import { z } from 'zod/v4';

const ListRemoteProgramsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const remoteSourcesApi: RouterPluginAsyncCallback = (fastify) => {
  fastify.get(
    '/remote-programs',
    {
      schema: {
        tags: ['Remote Programs'],
        querystring: ListRemoteProgramsQuerySchema,
        response: {
          200: PagedResult(z.array(RemoteProgramSchema)),
        },
      },
    },
    async (req, res) => {
      const db = container.get(RemoteProgramSourceDB);
      const { page, limit } = req.query;
      const { items, total } = await db.listAll({ page, limit });
      return res.send({
        total,
        size: items.length,
        offset: (page - 1) * limit,
        result: items.map(toRemoteProgramDto),
      });
    },
  );

  fastify.get(
    '/remote-programs/:id',
    {
      schema: {
        tags: ['Remote Programs'],
        params: BasicIdParamSchema,
        response: {
          200: RemoteProgramSchema,
          404: BaseErrorSchema,
        },
      },
    },
    async (req, res) => {
      const db = container.get(RemoteProgramSourceDB);
      const row = await db.getByProgramId(req.params.id);
      if (!row) {
        return res.status(404).send({ message: 'Remote program not found' });
      }
      return res.send(toRemoteProgramDto(row));
    },
  );

  fastify.post(
    '/remote-programs',
    {
      schema: {
        tags: ['Remote Programs'],
        body: CreateRemoteProgramSchema,
        response: {
          201: RemoteProgramSchema,
          400: BaseErrorSchema,
        },
      },
    },
    async (req, res) => {
      const body = req.body;
      const syntax = validateRemoteUrlSyntax(body.streamUrl, body.provider);
      if (!syntax.valid) {
        return res
          .status(400)
          .send({ message: syntax.error ?? 'Invalid stream URL' });
      }

      const toolService = container.get(RemoteStreamToolService);

      if (body.provider === 'yt-dlp' && !toolService.isAvailable('yt-dlp')) {
        return res
          .status(400)
          .send({ message: 'yt-dlp is not available on this server' });
      }
      if (
        body.provider === 'streamlink' &&
        !toolService.isAvailable('streamlink')
      ) {
        return res
          .status(400)
          .send({ message: 'streamlink is not available on this server' });
      }
      if (
        body.provider === 'streamlink' &&
        (containsEtvTemplate(body.streamUrl) ||
          (body.qualityPreference &&
            containsEtvTemplate(body.qualityPreference)))
      ) {
        return res.status(400).send({
          message:
            'Streamlink URL and quality preference cannot contain "{{" template sequences',
        });
      }

      const db = container.get(RemoteProgramSourceDB);
      const created = db.create(body);
      return res.status(201).send(toRemoteProgramDto(created));
    },
  );

  fastify.put(
    '/remote-programs/:id',
    {
      schema: {
        tags: ['Remote Programs'],
        params: BasicIdParamSchema,
        body: UpdateRemoteProgramSchema,
        response: {
          200: RemoteProgramSchema,
          400: BaseErrorSchema,
          404: BaseErrorSchema,
        },
      },
    },
    async (req, res) => {
      const db = container.get(RemoteProgramSourceDB);
      const existing = await db.getByProgramId(req.params.id);
      if (!existing) {
        return res.status(404).send({ message: 'Remote program not found' });
      }

      const nextProvider = req.body.provider ?? existing.source.provider;
      const nextBehavior =
        req.body.durationBehavior ?? existing.source.durationBehavior;
      if (!isValidRemoteProviderBehavior(nextProvider, nextBehavior)) {
        return res.status(400).send({
          message: `Provider '${nextProvider}' does not support durationBehavior '${nextBehavior}'`,
        });
      }

      const toolService = container.get(RemoteStreamToolService);
      if (nextProvider === 'yt-dlp' && !toolService.isAvailable('yt-dlp')) {
        return res
          .status(400)
          .send({ message: 'yt-dlp is not available on this server' });
      }
      if (
        nextProvider === 'streamlink' &&
        !toolService.isAvailable('streamlink')
      ) {
        return res
          .status(400)
          .send({ message: 'streamlink is not available on this server' });
      }

      const nextUrl = req.body.streamUrl ?? existing.source.streamUrl;
      const syntax = validateRemoteUrlSyntax(nextUrl, nextProvider);
      if (!syntax.valid) {
        return res
          .status(400)
          .send({ message: syntax.error ?? 'Invalid stream URL' });
      }

      const nextQuality =
        req.body.qualityPreference ?? existing.source.qualityPreference;
      if (
        nextProvider === 'streamlink' &&
        (containsEtvTemplate(nextUrl) ||
          (nextQuality && containsEtvTemplate(nextQuality)))
      ) {
        return res.status(400).send({
          message:
            'Streamlink URL and quality preference cannot contain "{{" template sequences',
        });
      }

      const updated = db.update(req.params.id, req.body);
      if (!updated) {
        return res.status(404).send({ message: 'Remote program not found' });
      }

      container.get(RemoteUrlCache).invalidate(req.params.id);
      return res.send(toRemoteProgramDto(updated));
    },
  );

  fastify.delete(
    '/remote-programs/:id',
    {
      schema: {
        tags: ['Remote Programs'],
        params: BasicIdParamSchema,
        response: {
          204: z.void(),
          404: BaseErrorSchema,
        },
      },
    },
    async (req, res) => {
      const db = container.get(RemoteProgramSourceDB);
      const deleted = await db.delete(req.params.id);
      if (!deleted) {
        return res.status(404).send({ message: 'Remote program not found' });
      }

      container.get(RemoteUrlCache).invalidate(req.params.id);
      return res.status(204).send();
    },
  );

  fastify.post(
    '/remote-programs/:id/probe',
    {
      schema: {
        tags: ['Remote Programs'],
        params: BasicIdParamSchema,
        response: {
          200: RemoteProgramProbeResultSchema,
          400: BaseErrorSchema,
          404: BaseErrorSchema,
          502: BaseErrorSchema,
        },
      },
    },
    async (req, res) => {
      const db = container.get(RemoteProgramSourceDB);
      const existing = await db.getByProgramId(req.params.id);
      if (!existing) {
        return res.status(404).send({ message: 'Remote program not found' });
      }

      const syntax = validateRemoteUrlSyntax(
        existing.source.streamUrl,
        existing.source.provider,
      );
      if (!syntax.valid) {
        return res
          .status(400)
          .send({ message: syntax.error ?? 'Invalid stream URL' });
      }

      const probeService = container.get(RemoteStreamProbeService);
      const probeResult = await probeService.probe(existing.source);
      if (probeResult.isFailure()) {
        return res.status(502).send({
          message:
            probeResult.error.cause?.message ||
            probeResult.error.message ||
            'Probe failed',
        });
      }

      const { result, cacheJson } = probeResult.get();
      await db.updateProbeResult(req.params.id, cacheJson, result.probedAt);
      return res.send(result);
    },
  );

  fastify.post(
    '/remote-programs/validate-url',
    {
      schema: {
        tags: ['Remote Programs'],
        body: ValidateRemoteUrlRequestSchema,
        response: {
          200: ValidateRemoteUrlResponseSchema,
        },
      },
    },
    async (req, res) => {
      const probeService = container.get(RemoteStreamProbeService);
      const result = await probeService.validateUrl(
        req.body.streamUrl,
        req.body.provider,
      );
      return res.send(result);
    },
  );

  return Promise.resolve();
};
