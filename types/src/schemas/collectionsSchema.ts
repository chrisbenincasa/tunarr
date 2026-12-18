import z from 'zod/v4';
import { ContentProgramSchema, CustomProgramSchema } from './lineupPrograms.js';
import {
  KeywordSearchFieldSchema,
  SearchFilterQuerySchema,
} from './SearchRequest.js';

export const CollectionKindSchema = z.enum(['manual', 'smart']);

export const CollectionProgrammingSchema = z.array(
  z.discriminatedUnion('type', [ContentProgramSchema, CustomProgramSchema]),
);

export const CollectionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: CollectionKindSchema,
  contentCount: z.number(),
  filter: SearchFilterQuerySchema.optional(),
  filterString: z.string().optional(),
  keywords: z.string().optional(),
  lastSyncedAt: z.number().nullish(),
  streamSelectionProfileId: z.uuid().nullish(),
  programs: CollectionProgrammingSchema.optional(),
});

export const SmartCollection = z.object({
  uuid: z.uuid(),
  name: z.string(),
  filter: SearchFilterQuerySchema.optional(),
  filterString: z.string().optional(),
  keywords: z.string(),
  searchFields: KeywordSearchFieldSchema.array().min(1).nullish(),
});
