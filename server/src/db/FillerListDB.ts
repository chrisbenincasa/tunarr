import { GenericBadRequestError } from '@/types/errors.js';
import { KEYS } from '@/types/inject.js';
import { seq } from '@tunarr/shared/util';
import type { FillerSourceType } from '@tunarr/types';
import type {
  BulkAssignFillersRequest,
  BulkAssignFillersResponse,
  CreateFillerListRequest,
  UpdateFillerListRequest,
} from '@tunarr/types/api';
import dayjs from 'dayjs';
import { and, count, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import type { Kysely } from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/sqlite';
import {
  chunk,
  find,
  forEach,
  groupBy,
  head,
  isEmpty,
  isNil,
  isUndefined,
  map,
  mapValues,
  omitBy,
  reject,
  round,
  tail,
  uniq,
  uniqBy,
  values,
} from 'lodash-es';
import { v4 } from 'uuid';
import type { Maybe, Nilable } from '../types/util.ts';
import { caseWhen } from './DrizzleSqlCaseWhen.ts';
import type {
  FillerShowWithContent,
  IFillerListDB,
} from './interfaces/IFillerListDB.ts';
import { createPendingProgramIndexMap } from './programHelpers.ts';
import { Channel } from './schema/Channel.ts';
import type { ChannelFillerOrm } from './schema/ChannelFiller.ts';
import { ChannelFiller } from './schema/ChannelFiller.ts';
import type { CollectionOrm, NewCollectionDao } from './schema/Collection.ts';
import { Collection } from './schema/Collection.ts';
import {
  CollectionContent,
  type NewCollectionContentDao,
} from './schema/CollectionContent.ts';
import { CustomShow } from './schema/CustomShow.ts';
import type { DB } from './schema/db.ts';
import type {
  ChannelFillerShowWithContent,
  ProgramOrmWithExternalIds,
} from './schema/derivedTypes.ts';
import type { DrizzleDBAccess } from './schema/index.ts';

type DrizzleTx = Parameters<Parameters<DrizzleDBAccess['transaction']>[0]>[0];

export function rebalanceChannelFillersOnSourceDelete(
  tx: DrizzleTx,
  sourceType: FillerSourceType,
  sourceId: string,
): void {
  const matchSource =
    sourceType === 'collection'
      ? eq(ChannelFiller.collectionUuid, sourceId)
      : eq(ChannelFiller.customShowUuid, sourceId);

  const isDeletedRow = (cf: ChannelFillerOrm) =>
    sourceType === 'collection'
      ? cf.collectionUuid === sourceId
      : cf.customShowUuid === sourceId;

  const relevantChannelFillers = tx
    .select()
    .from(ChannelFiller)
    .where(matchSource)
    .all();

  const affectedChannelIds = uniq(
    map(relevantChannelFillers, (cf) => cf.channelUuid),
  );
  if (affectedChannelIds.length === 0) {
    return;
  }

  const allRelevantChannelFillers = tx
    .select()
    .from(ChannelFiller)
    .where(inArray(ChannelFiller.channelUuid, affectedChannelIds))
    .all();

  const fillersByChannel = groupBy(
    allRelevantChannelFillers,
    (cf) => cf.channelUuid,
  );

  forEach(values(fillersByChannel), (cfs) => {
    const removedWeight = find(cfs, isDeletedRow)?.weight;
    if (isUndefined(removedWeight)) {
      return;
    }
    const remainingFillers = reject(cfs, isDeletedRow);
    const distributeWeight =
      remainingFillers.length > 0
        ? round(removedWeight / remainingFillers.length, 2)
        : 0;
    forEach(remainingFillers, (filler) => {
      filler.weight += distributeWeight;
    });
  });

  tx.delete(ChannelFiller).where(matchSource).run();

  const remainingChannelFillers = omitBy<ChannelFillerOrm[]>(
    mapValues(fillersByChannel, (cfs) => reject(cfs, isDeletedRow)),
    isEmpty,
  );

  const allRemainingFillers = Object.values(remainingChannelFillers).flat();
  if (!isEmpty(fillersByChannel) && !isEmpty(allRemainingFillers)) {
    const firstFiller = head(allRemainingFillers)!;
    const rest = tail(allRemainingFillers);
    const baseCase = caseWhen(
      eq(ChannelFiller.uuid, firstFiller.uuid),
      sql`${firstFiller.weight}`,
    );
    const cases = rest
      .reduce(
        (caseBuilder, channelFiller) =>
          caseBuilder.when(
            eq(ChannelFiller.uuid, channelFiller.uuid),
            sql`${channelFiller.weight}`,
          ),
        baseCase,
      )
      .else(ChannelFiller.weight);

    tx.update(ChannelFiller).set({ weight: cases }).run();
  }
}

@injectable()
export class FillerDB implements IFillerListDB {
  constructor(
    @inject(KEYS.Database) private db: Kysely<DB>,
    @inject(KEYS.DrizzleDB) private drizzle: DrizzleDBAccess,
  ) {}

  async getFiller(id: string): Promise<Maybe<FillerShowWithContent>> {
    const result = await this.drizzle.query.collection.findFirst({
      where: (fields, { eq }) => eq(fields.uuid, id),
      with: {
        collectionContent: {
          with: {
            program: true,
          },
        },
      },
    });

    if (!result) return;

    return {
      ...result,
      // Skip content rows that no longer point at a program -- they would
      // otherwise show up as empty entries in the list editor.
      fillerContent: seq
        .collect(result.collectionContent, (content) => content.program)
        .map((program, idx) => ({
          ...program,
          index: idx,
        })),
    } satisfies FillerShowWithContent;
  }

  async getFillerListsByIds(
    ids: string[],
  ): Promise<(CollectionOrm & { contentCount: number })[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.drizzle.query.collection
      .findMany({
        where: (fields, { inArray }) => inArray(fields.uuid, ids),
        with: {
          collectionContent: true,
        },
      })
      .then((result) =>
        result.map((r) => ({
          ...r,
          contentCount: r.collectionContent.length,
        })),
      );
  }

  async saveFiller(
    id: string,
    updateRequest: UpdateFillerListRequest,
  ): Promise<Nilable<FillerShowWithContent>> {
    const filler = await this.getFiller(id);

    if (isNil(filler)) {
      return null;
    }

    if (updateRequest.programs) {
      const programIndexById = createPendingProgramIndexMap(
        updateRequest.programs,
      );

      const persistedCollectionContent = map(
        updateRequest.programs,
        (p) =>
          ({
            collectionUuid: filler.uuid,
            programUuid: p.id,
            index: programIndexById[p.id]!,
          }) satisfies NewCollectionContentDao,
      );

      this.drizzle.transaction((tx) => {
        tx.delete(CollectionContent)
          .where(eq(CollectionContent.collectionUuid, filler.uuid))
          .run();

        for (const fsc of chunk(persistedCollectionContent, 1_000)) {
          tx.insert(CollectionContent).values(fsc).run();
        }
      });
    }

    if (updateRequest.name) {
      await this.db
        .updateTable('collection')
        .where('uuid', '=', filler.uuid)
        .set({ name: updateRequest.name })
        .execute();
    }

    if (updateRequest.streamSelectionProfileId !== undefined) {
      await this.db
        .updateTable('collection')
        .where('uuid', '=', filler.uuid)
        .set({
          streamSelectionProfileId: updateRequest.streamSelectionProfileId,
        })
        .execute();
    }

    return await this.getFiller(filler.uuid);
  }

  async createFiller(createRequest: CreateFillerListRequest): Promise<string> {
    const now = +dayjs();
    const filler = {
      uuid: v4(),
      updatedAt: now,
      createdAt: now,
      name: createRequest.name,
      kind: 'manual',
      streamSelectionProfileId: createRequest.streamSelectionProfileId ?? null,
    } satisfies NewCollectionDao;

    const programIndexById = createPendingProgramIndexMap(
      createRequest.programs,
    );

    await this.db.insertInto('collection').values(filler).execute();

    const persistedCollectionContent = map(
      createRequest.programs,
      (p) =>
        ({
          collectionUuid: filler.uuid,
          programUuid: p.id,
          index: programIndexById[p.id]!,
        }) satisfies NewCollectionContentDao,
    );

    await Promise.all(
      chunk(persistedCollectionContent, 1_000).map((fsc) =>
        this.db.insertInto('collectionContent').values(fsc).execute(),
      ),
    );

    return filler.uuid;
  }

  // Returns all channels a given filler list is a part of
  async getFillerChannels(
    id: string,
  ): Promise<Array<{ number: number; name: string }>> {
    return this.db
      .selectFrom('channelFiller')
      .where('channelFiller.collectionUuid', '=', id)
      .innerJoin('channel', 'channel.uuid', 'channelFiller.channelUuid')
      .select(['channel.name', 'channel.number'])
      .execute();
  }

  deleteFiller(id: string): void {
    this.drizzle.transaction((tx) => {
      rebalanceChannelFillersOnSourceDelete(tx, 'collection', id);
      tx.delete(Collection).where(eq(Collection.uuid, id)).run();
    });

    return;
  }

  // Specifically cast these down for now because our TaggedType type is not portable
  async getAllFillerIds(): Promise<string[]> {
    const ids = await this.db
      .selectFrom('collection')
      .select(['uuid'])
      .execute();
    return map(ids, 'uuid');
  }

  async getAllFillers() {
    return await this.db
      .selectFrom('collection')
      .where('collection.kind', '=', 'manual')
      .selectAll()
      .select((eb) =>
        jsonArrayFrom(
          eb
            .selectFrom('collectionContent')
            // Only count content that still resolves to a program, so callers
            // (e.g. the slot editor) don't treat a list as usable when the
            // scheduler would find nothing in it.
            .innerJoin(
              'program',
              'program.uuid',
              'collectionContent.programUuid',
            )
            .whereRef(
              'collectionContent.collectionUuid',
              '=',
              'collection.uuid',
            )
            .select('collectionContent.programUuid'),
        ).as('content'),
      )
      .groupBy('collection.uuid')
      .orderBy('collection.name asc')
      .execute();
  }

  async getFillerPrograms(id: string): Promise<ProgramOrmWithExternalIds[]> {
    const content = await this.drizzle.query.collectionContent.findMany({
      where: (fields, { eq }) => eq(fields.collectionUuid, id),
      with: {
        program: {
          with: {
            album: {
              with: {
                externalIds: true,
              },
            },
            artist: {
              with: {
                externalIds: true,
              },
            },
            show: {
              with: {
                externalIds: true,
              },
            },
            season: {
              with: {
                externalIds: true,
              },
            },
            externalIds: true,
          },
        },
      },
    });

    // A content row whose program row is gone (e.g. its media source was
    // deleted) joins to nothing. Drop it so callers get what the signature
    // promises rather than a null masquerading as a program.
    return seq.collect(content, ({ program }) => program);
  }

  async getFillersFromChannel(
    channelId: string,
  ): Promise<ChannelFillerShowWithContent[]> {
    const results = await this.drizzle.query.channelFiller.findMany({
      where: (fields, { eq }) => eq(fields.channelUuid, channelId),
      with: {
        collection: {
          with: {
            collectionContent: {
              orderBy: (fields, { asc }) => [asc(fields.index)],
              with: {
                program: {
                  with: {
                    externalIds: true,
                  },
                },
              },
            },
          },
        },
        customShow: {
          with: {
            content: {
              orderBy: (fields, { asc }) => [asc(fields.index)],
              with: {
                program: {
                  with: {
                    externalIds: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    return seq.collect(results, (result) => {
      if (result.collection && result.collectionUuid) {
        return {
          channelUuid: channelId,
          cooldown: result.cooldown,
          fillerContent: seq.collect(
            result.collection.collectionContent,
            ({ program }) => program,
          ),
          fillerShow: result.collection,
          fillerShowUuid: result.collectionUuid,
          sourceType: 'collection' as const,
          weight: result.weight,
        } satisfies ChannelFillerShowWithContent;
      }

      if (result.customShow && result.customShowUuid) {
        return {
          channelUuid: channelId,
          cooldown: result.cooldown,
          fillerContent: uniqBy(
            seq.collect(result.customShow.content, ({ program }) => program),
            (program) => program.uuid,
          ),
          fillerShow: result.customShow,
          fillerShowUuid: result.customShowUuid,
          sourceType: 'custom-show' as const,
          weight: result.weight,
        } satisfies ChannelFillerShowWithContent;
      }

      return;
    });
  }

  // ID lists go to SQLite in chunks of `idChunkSize`, so no query binds an
  // unbounded number of parameters.
  bulkAssignFillers(
    request: BulkAssignFillersRequest,
    idChunkSize = 500,
  ): BulkAssignFillersResponse {
    const collectionFillers = request.fillers.filter(
      (f) => (f.sourceType ?? 'collection') === 'collection',
    );
    const customShowFillers = request.fillers.filter(
      (f) => f.sourceType === 'custom-show',
    );
    const collectionIds = collectionFillers.map((f) => f.fillerShowId);
    const customShowIds = customShowFillers.map((f) => f.fillerShowId);
    const channelIdChunks = chunk(request.channelIds, idChunkSize);
    const collectionIdChunks = chunk(collectionIds, idChunkSize);
    const customShowIdChunks = chunk(customShowIds, idChunkSize);

    return this.drizzle.transaction((tx) => {
      const foundChannelIds = new Set(
        channelIdChunks.flatMap((ids) =>
          tx
            .select({ uuid: Channel.uuid })
            .from(Channel)
            .where(inArray(Channel.uuid, ids))
            .all()
            .map((row) => row.uuid),
        ),
      );
      const foundCollectionIds = new Set(
        collectionIdChunks.flatMap((ids) =>
          tx
            .select({ uuid: Collection.uuid })
            .from(Collection)
            .where(inArray(Collection.uuid, ids))
            .all()
            .map((row) => row.uuid),
        ),
      );
      const foundCustomShowIds = new Set(
        customShowIdChunks.flatMap((ids) =>
          tx
            .select({ uuid: CustomShow.uuid })
            .from(CustomShow)
            .where(inArray(CustomShow.uuid, ids))
            .all()
            .map((row) => row.uuid),
        ),
      );
      const missingChannelIds = request.channelIds.filter(
        (id) => !foundChannelIds.has(id),
      );
      const missingCollectionIds = collectionIds.filter(
        (id) => !foundCollectionIds.has(id),
      );
      const missingCustomShowIds = customShowIds.filter(
        (id) => !foundCustomShowIds.has(id),
      );
      if (
        missingChannelIds.length > 0 ||
        missingCollectionIds.length > 0 ||
        missingCustomShowIds.length > 0
      ) {
        const problems = [
          missingChannelIds.length > 0
            ? `unknown channel IDs: ${missingChannelIds.join(', ')}`
            : null,
          missingCollectionIds.length > 0
            ? `unknown filler list IDs: ${missingCollectionIds.join(', ')}`
            : null,
          missingCustomShowIds.length > 0
            ? `unknown playlist IDs: ${missingCustomShowIds.join(', ')}`
            : null,
        ].filter((p) => p !== null);
        throw new GenericBadRequestError(problems.join('; '));
      }

      let updated = 0;
      if (request.mode === 'replace') {
        for (const ids of channelIdChunks) {
          tx.delete(ChannelFiller)
            .where(inArray(ChannelFiller.channelUuid, ids))
            .run();
        }
      } else {
        // IDs are unique, so no row falls in two chunk pairs.
        for (const channelChunk of channelIdChunks) {
          for (const fillerChunk of collectionIdChunks) {
            updated +=
              tx
                .select({ count: count() })
                .from(ChannelFiller)
                .where(
                  and(
                    inArray(ChannelFiller.channelUuid, channelChunk),
                    inArray(ChannelFiller.collectionUuid, fillerChunk),
                  ),
                )
                .get()?.count ?? 0;
          }
          for (const customShowChunk of customShowIdChunks) {
            updated +=
              tx
                .select({ count: count() })
                .from(ChannelFiller)
                .where(
                  and(
                    inArray(ChannelFiller.channelUuid, channelChunk),
                    inArray(ChannelFiller.customShowUuid, customShowChunk),
                  ),
                )
                .get()?.count ?? 0;
          }
        }
      }

      const collectionRows = request.channelIds.flatMap((channelId) =>
        collectionFillers.map((filler) => ({
          uuid: v4(),
          channelUuid: channelId,
          collectionUuid: filler.fillerShowId,
          customShowUuid: null,
          weight: filler.weight,
          cooldown: filler.cooldownSeconds,
        })),
      );

      const customShowRows = request.channelIds.flatMap((channelId) =>
        customShowFillers.map((filler) => ({
          uuid: v4(),
          channelUuid: channelId,
          collectionUuid: null,
          customShowUuid: filler.fillerShowId,
          weight: filler.weight,
          cooldown: filler.cooldownSeconds,
        })),
      );

      // Add mode overwrites weight and cooldown on pairs the channel already has.
      for (const batch of chunk(collectionRows, 1_000)) {
        tx.insert(ChannelFiller)
          .values(batch)
          .onConflictDoUpdate({
            target: [ChannelFiller.channelUuid, ChannelFiller.collectionUuid],
            targetWhere: isNotNull(ChannelFiller.collectionUuid),
            set: {
              weight: sql`excluded.weight`,
              cooldown: sql`excluded.cooldown`,
            },
          })
          .run();
      }

      for (const batch of chunk(customShowRows, 1_000)) {
        tx.insert(ChannelFiller)
          .values(batch)
          .onConflictDoUpdate({
            target: [ChannelFiller.channelUuid, ChannelFiller.customShowUuid],
            targetWhere: isNotNull(ChannelFiller.customShowUuid),
            set: {
              weight: sql`excluded.weight`,
              cooldown: sql`excluded.cooldown`,
            },
          })
          .run();
      }

      const totalRows = collectionRows.length + customShowRows.length;
      return { added: totalRows - updated, updated };
    });
  }
}
