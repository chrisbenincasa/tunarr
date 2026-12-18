import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import { relations } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import type { Insertable, Selectable } from 'kysely';
import { Collection } from './Collection.ts';
import type { KyselifyBetter } from './KyselifyBetter.ts';
import { Program } from './Program.ts';

export const CollectionContent = sqliteTable(
  'collection_content',
  {
    collectionUuid: text()
      .notNull()
      .references(() => Collection.uuid, { onDelete: 'cascade' }),
    index: integer().notNull(),
    programUuid: text()
      .notNull()
      .references(() => Program.uuid, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.collectionUuid, table.programUuid] }),
    index('collection_content_program_uuid_idx').on(table.programUuid),
  ],
);

export type CollectionContentTable = KyselifyBetter<typeof CollectionContent>;
export type CollectionContentDao = Selectable<CollectionContentTable>;
export type NewCollectionContentDao = Insertable<CollectionContentTable>;
export type CollectionContentOrm = InferSelectModel<typeof CollectionContent>;
export type NewCollectionContentOrm = InferInsertModel<
  typeof CollectionContent
>;

export const CollectionContentRelations = relations(
  CollectionContent,
  ({ one }) => ({
    collection: one(Collection, {
      fields: [CollectionContent.collectionUuid],
      references: [Collection.uuid],
    }),
    program: one(Program, {
      fields: [CollectionContent.programUuid],
      references: [Program.uuid],
    }),
  }),
);
