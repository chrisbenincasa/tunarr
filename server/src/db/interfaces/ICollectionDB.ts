import type { Maybe } from '../../types/util.ts';
import type { CollectionKind, CollectionOrm } from '../schema/Collection.ts';
import type { ProgramOrm } from '../schema/Program.ts';
import type { ProgramOrmWithExternalIds } from '../schema/derivedTypes.ts';

export type CollectionWithContent = CollectionOrm & {
  content: Array<
    ProgramOrm & {
      index: number;
    }
  >;
};

export type CollectionWithCount = CollectionOrm & {
  contentCount: number;
};

export interface ICollectionDB {
  getCollection(id: string): Promise<Maybe<CollectionWithContent>>;
  getCollectionsByIds(ids: string[]): Promise<CollectionWithCount[]>;
  getAllCollections(kind?: CollectionKind): Promise<CollectionWithCount[]>;
  getSmartCollections(onlyUnsynced?: boolean): Promise<CollectionOrm[]>;
  getCollectionPrograms(id: string): Promise<ProgramOrmWithExternalIds[]>;
  replaceCollectionContent(
    collectionId: string,
    programIds: string[],
    syncedAt?: Date,
  ): void;
}
