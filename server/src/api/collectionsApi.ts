import { isNonEmptyString } from '@tunarr/shared/util';
import type { TunarrCollection } from '@tunarr/types';
import {
  CreateCollectionRequestSchema,
  UpdateCollectionRequestSchema,
} from '@tunarr/types/api';
import {
  CollectionKindSchema,
  CollectionProgrammingSchema,
  CollectionSchema,
} from '@tunarr/types/schemas';
import { inject, injectable } from 'inversify';
import { z } from 'zod/v4';
import { MaterializeProgramsCommand } from '../commands/MaterializeProgramsCommand.ts';
import { container } from '../container.ts';
import { ProgramConverter } from '../db/converters/ProgramConverter.ts';
import { FillerDB } from '../db/FillerListDB.ts';
import type {
  CollectionWithContent,
  CollectionWithCount,
  ICollectionDB,
} from '../db/interfaces/ICollectionDB.ts';
import { SmartCollectionsDB } from '../db/SmartCollectionsDB.ts';
import { CollectionSnapshotSyncService } from '../services/CollectionSnapshotSyncService.ts';
import { KEYS } from '../types/inject.ts';
import type { RouterPluginAsyncCallback } from '../types/serverType.js';
import type { ApiController } from './ApiController.ts';
import { validateStreamSelectionProfileId } from './streamSelectionApi.ts';

@injectable()
export class CollectionsApiController implements ApiController {
  constructor(
    @inject(KEYS.CollectionDB) private collectionDB: ICollectionDB,
    @inject(FillerDB) private fillerDB: FillerDB,
    @inject(SmartCollectionsDB) private smartCollectionsDB: SmartCollectionsDB,
    @inject(CollectionSnapshotSyncService)
    private collectionSnapshotSyncService: CollectionSnapshotSyncService,
    @inject(ProgramConverter) private programConverter: ProgramConverter,
  ) {}

  private async toApiCollection(
    coll: CollectionWithCount | CollectionWithContent,
  ): Promise<TunarrCollection> {
    const contentCount =
      'contentCount' in coll ? coll.contentCount : coll.content.length;
    const isSmart = coll.kind === 'smart';
    const filter = isSmart
      ? await this.smartCollectionsDB.parseFilterString(
          coll.filter,
          coll.uuid,
          coll.name,
        )
      : undefined;

    return {
      id: coll.uuid,
      name: coll.name,
      kind: coll.kind,
      contentCount,
      filter,
      filterString:
        isSmart && isNonEmptyString(coll.filter) ? coll.filter : undefined,
      keywords: isSmart
        ? isNonEmptyString(coll.keywords)
          ? coll.keywords
          : ''
        : undefined,
      lastSyncedAt: coll.lastSyncedAt ? coll.lastSyncedAt.getTime() : null,
      streamSelectionProfileId: coll.streamSelectionProfileId ?? null,
    };
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  mount: RouterPluginAsyncCallback = async (fastify) => {
    fastify.get(
      '/collections',
      {
        schema: {
          tags: ['Collections'],
          querystring: z.object({
            kind: CollectionKindSchema.optional(),
          }),
          response: {
            200: z.array(CollectionSchema),
          },
        },
      },
      async (req, res) => {
        const collections = await this.collectionDB.getAllCollections(
          req.query.kind,
        );
        const dtos = await Promise.all(
          collections.map((c) => this.toApiCollection(c)),
        );
        return res.send(dtos);
      },
    );

    fastify.get(
      '/collections/:id',
      {
        schema: {
          tags: ['Collections'],
          params: z.object({ id: z.uuid() }),
          response: {
            200: CollectionSchema,
            404: z.void(),
          },
        },
      },
      async (req, res) => {
        const coll = await this.collectionDB.getCollection(req.params.id);
        if (!coll) {
          return res.status(404).send();
        }
        return res.send(await this.toApiCollection(coll));
      },
    );

    fastify.get(
      '/collections/:id/programs',
      {
        schema: {
          tags: ['Collections'],
          params: z.object({ id: z.uuid() }),
          response: {
            200: CollectionProgrammingSchema,
            404: z.void(),
          },
        },
      },
      async (req, res) => {
        const coll = await this.collectionDB.getCollection(req.params.id);
        if (!coll) {
          return res.status(404).send();
        }
        const programs = await this.collectionDB.getCollectionPrograms(
          req.params.id,
        );
        const materialized = await container
          .get<MaterializeProgramsCommand>(MaterializeProgramsCommand)
          .execute(programs);
        const responsePrograms = materialized.map((program) =>
          this.programConverter.materializedProgramToContentProgram(program),
        );
        return res.status(200).send(responsePrograms);
      },
    );

    fastify.post(
      '/collections',
      {
        schema: {
          tags: ['Collections'],
          body: CreateCollectionRequestSchema,
          response: {
            201: CollectionSchema,
            400: z.object({ error: z.string() }),
          },
        },
      },
      async (req, res) => {
        const profileError = await validateStreamSelectionProfileId(
          req.serverCtx.drizzleFactory(),
          req.body.streamSelectionProfileId,
        );
        if (profileError) {
          return res.status(400).send({ error: profileError });
        }

        let createdId: string;
        switch (req.body.kind) {
          case 'manual': {
            createdId = await this.fillerDB.createFiller({
              name: req.body.name,
              programs: req.body.programs,
              streamSelectionProfileId: req.body.streamSelectionProfileId,
            });
            break;
          }
          case 'smart': {
            const insertResult = await this.smartCollectionsDB.insert({
              name: req.body.name,
              filter: req.body.filter,
              keywords: req.body.keywords,
              streamSelectionProfileId: req.body.streamSelectionProfileId,
            });
            if (insertResult.isFailure()) {
              throw insertResult.error;
            }
            createdId = insertResult.get().uuid;
            await this.collectionSnapshotSyncService.syncCollection(createdId);
            break;
          }
        }

        const created = await this.collectionDB.getCollection(createdId);
        if (!created) {
          throw new Error(`Created collection ${createdId} could not be read`);
        }
        return res.status(201).send(await this.toApiCollection(created));
      },
    );

    fastify.put(
      '/collections/:id',
      {
        schema: {
          tags: ['Collections'],
          params: z.object({ id: z.uuid() }),
          body: UpdateCollectionRequestSchema,
          response: {
            200: CollectionSchema,
            400: z.object({ error: z.string() }),
            404: z.void(),
          },
        },
      },
      async (req, res) => {
        const existing = await this.collectionDB.getCollection(req.params.id);
        if (!existing) {
          return res.status(404).send();
        }

        const profileError = await validateStreamSelectionProfileId(
          req.serverCtx.drizzleFactory(),
          req.body.streamSelectionProfileId,
        );
        if (profileError) {
          return res.status(400).send({ error: profileError });
        }

        switch (existing.kind) {
          case 'manual': {
            if (
              req.body.programs !== undefined &&
              req.body.programs.length === 0
            ) {
              return res.status(400).send({
                error: 'A manual collection must have at least one program.',
              });
            }
            await this.fillerDB.saveFiller(existing.uuid, {
              name: req.body.name,
              programs: req.body.programs,
              streamSelectionProfileId: req.body.streamSelectionProfileId,
            });
            break;
          }
          case 'smart': {
            if (req.body.programs && req.body.programs.length > 0) {
              return res.status(400).send({
                error: 'Smart collections cannot have manual programs.',
              });
            }
            const updateResult = await this.smartCollectionsDB.update(
              existing.uuid,
              {
                name: req.body.name,
                filter: req.body.filter,
                keywords: req.body.keywords,
                streamSelectionProfileId: req.body.streamSelectionProfileId,
              },
            );
            if (updateResult.isFailure()) {
              throw updateResult.error;
            }
            await this.collectionSnapshotSyncService.syncCollection(
              existing.uuid,
            );
            break;
          }
        }

        const updated = await this.collectionDB.getCollection(existing.uuid);
        if (!updated) {
          return res.status(404).send();
        }
        return res.status(200).send(await this.toApiCollection(updated));
      },
    );

    fastify.delete(
      '/collections/:id',
      {
        schema: {
          tags: ['Collections'],
          params: z.object({ id: z.uuid() }),
          response: {
            204: z.void(),
            404: z.void(),
          },
        },
      },
      async (req, res) => {
        const existing = await this.collectionDB.getCollection(req.params.id);
        if (!existing) {
          return res.status(404).send();
        }
        this.fillerDB.deleteFiller(existing.uuid);
        return res.status(204).send();
      },
    );

    fastify.post(
      '/collections/:id/sync',
      {
        schema: {
          tags: ['Collections'],
          params: z.object({ id: z.uuid() }),
          response: {
            200: CollectionSchema,
            400: z.object({ error: z.string() }),
            404: z.void(),
            503: z.object({ error: z.string() }),
          },
        },
      },
      async (req, res) => {
        const existing = await this.collectionDB.getCollection(req.params.id);
        if (!existing) {
          return res.status(404).send();
        }
        if (existing.kind !== 'smart') {
          return res.status(400).send({
            error: 'Only smart collections can be synced.',
          });
        }
        const synced = await this.collectionSnapshotSyncService.syncCollection(
          existing.uuid,
        );
        if (!synced) {
          return res.status(503).send({
            error: 'Failed to sync smart collection snapshot.',
          });
        }
        const updated = await this.collectionDB.getCollection(existing.uuid);
        if (!updated) {
          return res.status(404).send();
        }
        return res.status(200).send(await this.toApiCollection(updated));
      },
    );
  };
}
