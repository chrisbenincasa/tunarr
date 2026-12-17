import { and, eq, inArray } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import { chunk, uniq } from 'lodash-es';
import { KEYS } from '../types/inject.ts';
import type { MediaSourceId } from './schema/base.ts';
import type { NewExternalCollection } from './schema/ExternalCollection.ts';
import {
  ExternalCollection,
  ExternalCollectionPrograms,
} from './schema/ExternalCollection.ts';
import type { DrizzleDBAccess } from './schema/index.ts';

@injectable()
export class ExternalCollectionRepo {
  constructor(
    @inject(KEYS.DrizzleDB)
    private drizzleDB: DrizzleDBAccess,
  ) {}

  insertCollection(coll: NewExternalCollection) {
    return this.drizzleDB.insert(ExternalCollection).values(coll).execute();
  }

  updateCollectionTitle(id: string, title: string) {
    return this.drizzleDB
      .update(ExternalCollection)
      .set({ title })
      .where(eq(ExternalCollection.uuid, id))
      .execute();
  }

  getById(id: string) {
    return this.drizzleDB.query.externalCollections
      .findFirst({
        where: (fields, { eq }) => eq(fields.uuid, id),
        with: {
          groupings: {
            columns: {},
            with: {
              grouping: true,
            },
          },
          programs: {
            columns: {},
            with: {
              program: true,
            },
          },
        },
      })
      .execute();
  }

  deleteCollection(id: string) {
    return this.drizzleDB
      .delete(ExternalCollection)
      .where(eq(ExternalCollection.uuid, id))
      .execute();
  }

  getByMediaSourceId(mediaSourceId: MediaSourceId) {
    return this.drizzleDB.query.externalCollections
      .findMany({
        where: (fields, operators) =>
          operators.eq(fields.mediaSourceId, mediaSourceId),
      })
      .execute();
  }

  getCollectionByExternalId(mediaSourceId: MediaSourceId, externalKey: string) {
    return this.drizzleDB.query.externalCollections
      .findFirst({
        where: (fields, { eq, and }) =>
          and(
            eq(fields.externalKey, externalKey),
            eq(fields.mediaSourceId, mediaSourceId),
          ),
      })
      .execute();
  }

  async getCollectionPrograms(collectionId: string) {
    const joins =
      await this.drizzleDB.query.externalCollectionPrograms.findMany({
        where: (fields, { and, eq, isNotNull }) =>
          and(
            eq(fields.collectionId, collectionId),
            isNotNull(fields.programId),
          ),
        columns: {},
        with: {
          program: {
            with: {
              externalIds: true,
            },
          },
        },
      });
    return joins.map((j) => j.program);
  }

  async getCollectionProgramGroupings(collectionId: string) {
    const joins =
      await this.drizzleDB.query.externalCollectionPrograms.findMany({
        where: (fields, { and, eq, isNotNull }) =>
          and(
            eq(fields.collectionId, collectionId),
            isNotNull(fields.groupingId),
          ),
        columns: {},
        with: {
          grouping: {
            with: {
              externalIds: true,
            },
          },
        },
      });
    return joins.map((j) => j.grouping);
  }

  async addPrograms(collectionId: string, programIds: string[]) {
    if (programIds.length === 0) {
      return;
    }

    for (const idChunk of chunk(uniq(programIds), 500)) {
      await this.drizzleDB
        .insert(ExternalCollectionPrograms)
        .values(
          idChunk.map((programId) => ({
            collectionId,
            programId,
          })),
        )
        .onConflictDoNothing({
          target: [
            ExternalCollectionPrograms.collectionId,
            ExternalCollectionPrograms.programId,
          ],
        });
    }
  }

  async addProgramGroupings(collectionId: string, groupingIds: string[]) {
    if (groupingIds.length === 0) {
      return;
    }

    for (const idChunk of chunk(uniq(groupingIds), 500)) {
      await this.drizzleDB
        .insert(ExternalCollectionPrograms)
        .values(
          idChunk.map((groupingId) => ({
            collectionId,
            groupingId,
          })),
        )
        .onConflictDoNothing({
          target: [
            ExternalCollectionPrograms.collectionId,
            ExternalCollectionPrograms.groupingId,
          ],
        });
    }
  }

  async removePrograms(collectionId: string, programIds: string[]) {
    if (programIds.length === 0) {
      return;
    }

    for (const idChunk of chunk(uniq(programIds), 500)) {
      await this.drizzleDB
        .delete(ExternalCollectionPrograms)
        .where(
          and(
            eq(ExternalCollectionPrograms.collectionId, collectionId),
            inArray(ExternalCollectionPrograms.programId, idChunk),
          ),
        );
    }
  }

  async removeProgramGroupings(collectionId: string, groupingIds: string[]) {
    if (groupingIds.length === 0) {
      return;
    }

    for (const idChunk of chunk(uniq(groupingIds), 500)) {
      await this.drizzleDB
        .delete(ExternalCollectionPrograms)
        .where(
          and(
            eq(ExternalCollectionPrograms.collectionId, collectionId),
            inArray(ExternalCollectionPrograms.groupingId, idChunk),
          ),
        );
    }
  }

  async getProgramCollectionIdsByTitle(
    title: string,
    programIds: string[],
  ): Promise<Map<string, Set<string>>> {
    const result = new Map<string, Set<string>>();
    if (programIds.length === 0) {
      return result;
    }

    for (const idChunk of chunk(uniq(programIds), 500)) {
      const rows = await this.drizzleDB
        .select({
          programId: ExternalCollectionPrograms.programId,
          collectionId: ExternalCollectionPrograms.collectionId,
        })
        .from(ExternalCollectionPrograms)
        .innerJoin(
          ExternalCollection,
          eq(ExternalCollectionPrograms.collectionId, ExternalCollection.uuid),
        )
        .where(
          and(
            eq(ExternalCollection.title, title),
            inArray(ExternalCollectionPrograms.programId, idChunk),
          ),
        );

      for (const row of rows) {
        if (!row.programId) {
          continue;
        }
        const set = result.get(row.programId) ?? new Set<string>();
        set.add(row.collectionId);
        result.set(row.programId, set);
      }
    }

    return result;
  }

  async getGroupingCollectionIdsByTitle(
    title: string,
    groupingIds: string[],
  ): Promise<Map<string, Set<string>>> {
    const result = new Map<string, Set<string>>();
    if (groupingIds.length === 0) {
      return result;
    }

    for (const idChunk of chunk(uniq(groupingIds), 500)) {
      const rows = await this.drizzleDB
        .select({
          groupingId: ExternalCollectionPrograms.groupingId,
          collectionId: ExternalCollectionPrograms.collectionId,
        })
        .from(ExternalCollectionPrograms)
        .innerJoin(
          ExternalCollection,
          eq(ExternalCollectionPrograms.collectionId, ExternalCollection.uuid),
        )
        .where(
          and(
            eq(ExternalCollection.title, title),
            inArray(ExternalCollectionPrograms.groupingId, idChunk),
          ),
        );

      for (const row of rows) {
        if (!row.groupingId) {
          continue;
        }
        const set = result.get(row.groupingId) ?? new Set<string>();
        set.add(row.collectionId);
        result.set(row.groupingId, set);
      }
    }

    return result;
  }
}
