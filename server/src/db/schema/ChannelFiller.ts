import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import { relations, sql } from 'drizzle-orm';
import {
  check,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { Insertable, Selectable } from 'kysely';
import { Channel } from './Channel.ts';
import { Collection } from './Collection.ts';
import { CustomShow } from './CustomShow.ts';
import type { KyselifyBetter } from './KyselifyBetter.ts';

export const ChannelFiller = sqliteTable(
  'channel_filler',
  {
    uuid: text().primaryKey(),
    channelUuid: text()
      .notNull()
      .references(() => Channel.uuid, { onDelete: 'cascade' }),
    collectionUuid: text().references(() => Collection.uuid, {
      onDelete: 'cascade',
    }),
    customShowUuid: text().references(() => CustomShow.uuid, {
      onDelete: 'cascade',
    }),
    // seconds
    cooldown: integer().notNull(),
    weight: integer().notNull(),
  },
  (table) => [
    check(
      'channel_filler_single_source_check',
      sql`(${table.collectionUuid} IS NOT NULL) != (${table.customShowUuid} IS NOT NULL)`,
    ),
    uniqueIndex('channel_filler_channel_collection_unique_idx')
      .on(table.channelUuid, table.collectionUuid)
      .where(sql`${table.collectionUuid} IS NOT NULL`),
    uniqueIndex('channel_filler_channel_custom_show_unique_idx')
      .on(table.channelUuid, table.customShowUuid)
      .where(sql`${table.customShowUuid} IS NOT NULL`),
  ],
);

export type ChannelFillerTable = KyselifyBetter<typeof ChannelFiller>;
export type ChannelFillerDao = Selectable<ChannelFillerTable>;
export type NewChannelFillerDao = Insertable<ChannelFillerTable>;
export type ChannelFillerOrm = InferSelectModel<typeof ChannelFiller>;
export type NewChannelFillerOrm = InferInsertModel<typeof ChannelFiller>;

export const ChannelFillerRelations = relations(ChannelFiller, ({ one }) => ({
  channel: one(Channel, {
    fields: [ChannelFiller.channelUuid],
    references: [Channel.uuid],
  }),
  collection: one(Collection, {
    fields: [ChannelFiller.collectionUuid],
    references: [Collection.uuid],
  }),
  customShow: one(CustomShow, {
    fields: [ChannelFiller.customShowUuid],
    references: [CustomShow.uuid],
  }),
}));
