import { KEYS } from '@/types/inject.js';
import { seq } from '@tunarr/shared/util';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import { chunk, uniq } from 'lodash-es';
import type { Maybe } from '../types/util.ts';
import type {
  CollectionWithContent,
  CollectionWithCount,
  ICollectionDB,
} from './interfaces/ICollectionDB.ts';
import type { CollectionKind, CollectionOrm } from './schema/Collection.ts';
import { Collection } from './schema/Collection.ts';
import type { NewCollectionContentOrm } from './schema/CollectionContent.ts';
import { CollectionContent } from './schema/CollectionContent.ts';
import type { ProgramOrmWithExternalIds } from './schema/derivedTypes.ts';
import type { DrizzleDBAccess } from './schema/index.ts';

@injectable()
export class CollectionDB implements ICollectionDB {
  constructor(@inject(KEYS.DrizzleDB) private drizzle: DrizzleDBAccess) {}

  async getCollection(id: string): Promise<Maybe<CollectionWithContent>> {
    const result = await this.drizzle.query.collection.findFirst({
      where: (fields, { eq }) => eq(fields.uuid, id),
      with: {
        collectionContent: {
          orderBy: (fields, { asc }) => [asc(fields.index)],
          with: {
            program: true,
          },
        },
      },
    });

    if (!result) {
      return;
    }

    return {
      ...result,
      content: seq
        .collect(result.collectionContent, (row) => row.program)
        .map((program, idx) => ({
          ...program,
          index: idx,
        })),
    };
  }

  async getCollectionsByIds(ids: string[]): Promise<CollectionWithCount[]> {
    if (ids.length === 0) {
      return [];
    }

    const results = await this.drizzle.query.collection.findMany({
      where: (fields, { inArray }) => inArray(fields.uuid, ids),
      with: {
        collectionContent: {
          with: {
            program: {
              columns: {
                uuid: true,
              },
            },
          },
        },
      },
    });

    return results.map((r) => ({
      ...r,
      contentCount: seq.collect(r.collectionContent, (c) => c.program).length,
    }));
  }

  async getAllCollections(
    kind?: CollectionKind,
  ): Promise<CollectionWithCount[]> {
    const results = await this.drizzle.query.collection.findMany({
      where: kind ? (fields, { eq }) => eq(fields.kind, kind) : undefined,
      orderBy: [asc(Collection.name)],
      with: {
        collectionContent: {
          with: {
            program: {
              columns: {
                uuid: true,
              },
            },
          },
        },
      },
    });

    return results.map((r) => ({
      ...r,
      contentCount: seq.collect(r.collectionContent, (c) => c.program).length,
    }));
  }

  async getSmartCollections(
    onlyUnsynced: boolean = false,
  ): Promise<CollectionOrm[]> {
    const condition = onlyUnsynced
      ? and(eq(Collection.kind, 'smart'), isNull(Collection.lastSyncedAt))
      : eq(Collection.kind, 'smart');

    return this.drizzle.select().from(Collection).where(condition);
  }

  async getCollectionPrograms(
    id: string,
  ): Promise<ProgramOrmWithExternalIds[]> {
    const content = await this.drizzle.query.collectionContent.findMany({
      where: (fields, { eq }) => eq(fields.collectionUuid, id),
      orderBy: (fields, { asc }) => [asc(fields.index)],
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

    return seq.collect(content, ({ program }) => program);
  }

  replaceCollectionContent(
    collectionId: string,
    programIds: string[],
    syncedAt?: Date,
  ): void {
    const dedupedIds = uniq(programIds);
    const rows: NewCollectionContentOrm[] = dedupedIds.map(
      (programUuid, index) => ({
        collectionUuid: collectionId,
        programUuid,
        index,
      }),
    );

    this.drizzle.transaction((tx) => {
      tx.delete(CollectionContent)
        .where(eq(CollectionContent.collectionUuid, collectionId))
        .run();

      for (const batch of chunk(rows, 1_000)) {
        tx.insert(CollectionContent).values(batch).run();
      }

      if (syncedAt) {
        tx.update(Collection)
          .set({ lastSyncedAt: syncedAt })
          .where(eq(Collection.uuid, collectionId))
          .run();
      }
    });
  }
}
