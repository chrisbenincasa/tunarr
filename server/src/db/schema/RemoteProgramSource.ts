import type { TupleToUnion } from '@tunarr/types';
import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import { inArray, relations } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { type KyselifyBetter } from './KyselifyBetter.ts';
import { Program } from './Program.ts';

export const RemoteStreamProviders = ['raw', 'yt-dlp', 'streamlink'] as const;
export type RemoteStreamProvider = TupleToUnion<typeof RemoteStreamProviders>;

export const RemoteDurationBehaviors = ['finite', 'live'] as const;
export type RemoteDurationBehavior = TupleToUnion<
  typeof RemoteDurationBehaviors
>;

export const RemoteProgramSource = sqliteTable(
  'remote_program_source',
  {
    uuid: text().primaryKey(),
    programId: text()
      .notNull()
      .unique()
      .references(() => Program.uuid, { onDelete: 'cascade' }),
    streamUrl: text().notNull(),
    provider: text({ enum: RemoteStreamProviders }).notNull(),
    durationBehavior: text({ enum: RemoteDurationBehaviors }).notNull(),
    qualityPreference: text(),
    thumbnailUrl: text(),
    lastProbeResult: text(),
    lastProbeAt: integer(),
    createdAt: integer().notNull(),
    updatedAt: integer().notNull(),
  },
  (table) => [
    check(
      'remote_program_source_provider_check',
      inArray(table.provider, table.provider.enumValues).inlineParams(),
    ),
    check(
      'remote_program_source_duration_behavior_check',
      inArray(
        table.durationBehavior,
        table.durationBehavior.enumValues,
      ).inlineParams(),
    ),
  ],
);

export const RemoteProgramSourceRelations = relations(
  RemoteProgramSource,
  ({ one }) => ({
    program: one(Program, {
      fields: [RemoteProgramSource.programId],
      references: [Program.uuid],
    }),
  }),
);

export type RemoteProgramSourceTable = KyselifyBetter<
  typeof RemoteProgramSource
>;
export type RemoteProgramSourceOrm = InferSelectModel<
  typeof RemoteProgramSource
>;
export type NewRemoteProgramSourceDrizzle = InferInsertModel<
  typeof RemoteProgramSource
>;
