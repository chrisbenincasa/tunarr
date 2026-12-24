import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import { relations } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { Insertable, Selectable } from 'kysely';
import { CollectionContent } from './CollectionContent.ts';
import { type KyselifyBetter } from './KyselifyBetter.ts';
import { StreamSelectionProfile } from './StreamSelectionProfile.ts';

export const CollectionKind = ['manual', 'smart'] as const;
export type CollectionKind = (typeof CollectionKind)[number];

export const Collection = sqliteTable('collection', {
  uuid: text().primaryKey(),
  createdAt: integer(),
  updatedAt: integer(),
  name: text().notNull(),
  kind: text({ enum: CollectionKind }).notNull().default('manual'),
  filter: text('query'),
  keywords: text(),
  searchFields: text('search_fields'),
  lastSyncedAt: integer({ mode: 'timestamp_ms' }),
  streamSelectionProfileId: text().references(
    () => StreamSelectionProfile.uuid,
    { onDelete: 'set null' },
  ),
});

export type CollectionTable = KyselifyBetter<typeof Collection>;
export type CollectionDao = Selectable<CollectionTable>;
export type NewCollectionDao = Insertable<CollectionTable>;
export type CollectionOrm = InferSelectModel<typeof Collection>;
export type NewCollectionOrm = InferInsertModel<typeof Collection>;

export const CollectionRelations = relations(Collection, ({ one, many }) => ({
  collectionContent: many(CollectionContent),
  streamSelectionProfile: one(StreamSelectionProfile, {
    fields: [Collection.streamSelectionProfileId],
    references: [StreamSelectionProfile.uuid],
  }),
}));
