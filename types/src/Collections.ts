import type z from 'zod/v4';
import type {
  CollectionKindSchema,
  CollectionProgrammingSchema,
  CollectionSchema,
  SmartCollection,
} from './schemas/collectionsSchema.js';

export type CollectionKind = z.infer<typeof CollectionKindSchema>;
export type CollectionProgramming = z.infer<typeof CollectionProgrammingSchema>;
export type TunarrCollection = z.infer<typeof CollectionSchema>;
export type SmartCollection = z.infer<typeof SmartCollection>;
