import { and, eq, inArray, sql } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import { chunk, head, uniq } from 'lodash-es';
import { v4 } from 'uuid';
import { KEYS } from '../types/inject.ts';
import type { DrizzleDBAccess } from './schema/index.ts';
import { Tag, TagRelations } from './schema/Tag.ts';

@injectable()
export class TagRepo {
  constructor(@inject(KEYS.DrizzleDB) private db: DrizzleDBAccess) {}

  async getTagByName(tag: string) {
    return await this.db.query.tags.findFirst({
      where: (fields, { eq }) => eq(fields.tag, tag),
    });
  }

  async upsertTag(tag: string) {
    return head(
      await this.db
        .insert(Tag)
        .values({
          uuid: v4(),
          tag,
        })
        // No-op update to ensure a row is returned.
        .onConflictDoUpdate({
          target: Tag.tag,
          set: {
            tag: sql`excluded.tag`,
          },
        })
        .returning(),
    )!;
  }

  async tagProgram(tagId: string, programId: string) {
    return await this.tagPrograms(tagId, [programId]);
  }

  async tagPrograms(tagId: string, programIds: string[]) {
    if (programIds.length === 0) {
      return;
    }

    await this.db
      .insert(TagRelations)
      .values(
        uniq(programIds).map((id) => ({
          tagId,
          programId: id,
          source: 'collection' as const,
        })),
      )
      .onConflictDoNothing({
        target: [
          TagRelations.tagId,
          TagRelations.programId,
          TagRelations.source,
        ],
      });
  }

  async untagPrograms(tagId: string, programIds: string[]) {
    if (programIds.length === 0) {
      return;
    }

    return await this.db
      .delete(TagRelations)
      .where(
        and(
          eq(TagRelations.tagId, tagId),
          inArray(TagRelations.programId, programIds),
          eq(TagRelations.source, 'collection'),
        ),
      );
  }

  async untagProgramGroupings(tagId: string, groupingIds: string[]) {
    if (groupingIds.length === 0) {
      return;
    }

    return await this.db
      .delete(TagRelations)
      .where(
        and(
          eq(TagRelations.tagId, tagId),
          inArray(TagRelations.groupingId, groupingIds),
          eq(TagRelations.source, 'collection'),
        ),
      );
  }

  async tagProgramGrouping(tagId: string, groupingId: string) {
    return await this.tagProgramGroupings(tagId, [groupingId]);
  }

  async tagProgramGroupings(tagId: string, groupingIds: string[]) {
    if (groupingIds.length === 0) {
      return;
    }

    await this.db
      .insert(TagRelations)
      .values(
        uniq(groupingIds).map((id) => ({
          tagId,
          groupingId: id,
          source: 'collection' as const,
        })),
      )
      .onConflictDoNothing({
        target: [
          TagRelations.tagId,
          TagRelations.groupingId,
          TagRelations.source,
        ],
      });
  }

  async getCollectionTagsByProgramIds(
    programIds: string[],
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    const uniqueIds = uniq(programIds);
    if (uniqueIds.length === 0) {
      return result;
    }

    for (const idChunk of chunk(uniqueIds, 500)) {
      const rows = await this.db
        .select({
          programId: TagRelations.programId,
          tag: Tag.tag,
        })
        .from(TagRelations)
        .innerJoin(Tag, eq(TagRelations.tagId, Tag.uuid))
        .where(
          and(
            inArray(TagRelations.programId, idChunk),
            eq(TagRelations.source, 'collection'),
          ),
        );

      for (const row of rows) {
        if (!row.programId) {
          continue;
        }
        const existing = result.get(row.programId);
        if (existing) {
          existing.push(row.tag);
        } else {
          result.set(row.programId, [row.tag]);
        }
      }
    }

    return result;
  }

  async getCollectionTagsByGroupingIds(
    groupingIds: string[],
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    const uniqueIds = uniq(groupingIds);
    if (uniqueIds.length === 0) {
      return result;
    }

    for (const idChunk of chunk(uniqueIds, 500)) {
      const rows = await this.db
        .select({
          groupingId: TagRelations.groupingId,
          tag: Tag.tag,
        })
        .from(TagRelations)
        .innerJoin(Tag, eq(TagRelations.tagId, Tag.uuid))
        .where(
          and(
            inArray(TagRelations.groupingId, idChunk),
            eq(TagRelations.source, 'collection'),
          ),
        );

      for (const row of rows) {
        if (!row.groupingId) {
          continue;
        }
        const existing = result.get(row.groupingId);
        if (existing) {
          existing.push(row.tag);
        } else {
          result.set(row.groupingId, [row.tag]);
        }
      }
    }

    return result;
  }
}
