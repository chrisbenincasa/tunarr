import type { MediaSourceId } from '@tunarr/shared';
import { isNonEmptyString } from '@tunarr/shared/util';
import {
  type Collection,
  isGroupingItemType,
  type ProgramLike,
  type ProgramOrFolder,
} from '@tunarr/types';
import {
  chunk,
  compact,
  difference,
  differenceWith,
  groupBy,
  isEmpty,
  isUndefined,
  partition,
  uniq,
} from 'lodash-es';
import { v4 } from 'uuid';
import type { ExternalCollectionRepo } from '../../db/ExternalCollectionRepo.ts';
import type { IProgramDB } from '../../db/interfaces/IProgramDB.ts';
import type { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type { RemoteSourceType } from '../../db/schema/base.ts';
import type {
  ProgramGroupingOrmWithRelations,
  ProgramWithRelationsOrm,
} from '../../db/schema/derivedTypes.ts';
import type { ExternalCollection } from '../../db/schema/ExternalCollection.ts';
import type { MediaSourceOrm } from '../../db/schema/MediaSource.ts';
import type { MediaSourceLibrary } from '../../db/schema/MediaSourceLibrary.ts';
import type { ProgramGroupingType } from '../../db/schema/ProgramGrouping.ts';
import type { Tag } from '../../db/schema/Tag.ts';
import type { TagRepo } from '../../db/TagRepo.ts';
import type { MediaSourceApiFactory } from '../../external/MediaSourceApiFactory.ts';
import { Result } from '../../types/result.ts';
import { groupByTyped } from '../../util/index.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import type {
  MeilisearchService,
  ProgramIndexPartialUpdate,
} from '../MeilisearchService.ts';
import { BaseMediaSourceScanner } from './MediaSourceScanner.ts';

export type ExternalCollectionScanRequest = {
  mediaSourceId: MediaSourceId;
  force?: boolean;
};

export type ExternalCollectionLibraryScanRequest = {
  libraryId: string;
  force?: boolean;
};

type Context<ApiClientT> = {
  mediaSource: MediaSourceOrm;
  library: MediaSourceLibrary;
  apiClient: ApiClientT;
};

// Update the tags field of the item directly.
type SearchUpdate = {
  type: 'direct' | 'parent' | 'grandparent';
  id: string;
  collectionName: string;
  opType: 'add' | 'del';
};

type GroupingRef = {
  uuid: string;
  type: ProgramGroupingType;
};

type CollectionMembershipDiff = {
  collectionId: string;
  title: string;
  tag: Tag;
  addedGroupings: GroupingRef[];
  addedProgramIds: string[];
  removedGroupings: GroupingRef[];
  removedProgramIds: string[];
};

type PendingTagRemoval = {
  tagId: string;
  groupingIds: string[];
  programIds: string[];
};

export abstract class ExternalCollectionScanner<
  ApiClientT,
> extends BaseMediaSourceScanner<ApiClientT, ExternalCollectionScanRequest> {
  abstract get sourceType(): RemoteSourceType;

  abstract getAllLibraryCollections(
    apiClient: ApiClientT,
    libraryExternalKey: string,
  ): AsyncIterable<Collection>;

  abstract getCollectionItems(
    apiClient: ApiClientT,
    libraryId: string,
    collectionId: string,
  ): AsyncIterable<ProgramOrFolder>;

  protected abstract logger: Logger;

  constructor(
    protected mediaSourceDB: MediaSourceDB,
    protected mediaSourceApiFactory: MediaSourceApiFactory,
    protected externalCollectionsRepo: ExternalCollectionRepo,
    protected searchService: MeilisearchService,
    protected programDB: IProgramDB,
    protected tagRepo: TagRepo,
  ) {
    super();
  }

  async scan(req: ExternalCollectionScanRequest): Promise<void> {
    const mediaSource = await this.mediaSourceDB.getById(req.mediaSourceId);
    if (!mediaSource) {
      throw new Error(
        `Could not find media source with ID ${req.mediaSourceId}`,
      );
    }
    this.logger.debug(
      'Scanning %s media source (ID = %s) for collections',
      this.sourceType,
      mediaSource.uuid,
    );

    const enabledLibraries = mediaSource.libraries.filter((lib) => lib.enabled);

    if (enabledLibraries.length === 0) {
      this.logger.debug(
        '%s media source (ID = %s) has no enabled libraries. Skipping collections scan',
        this.sourceType,
        mediaSource.uuid,
      );
      return;
    }

    const apiClient = await this.getApiClient(mediaSource);
    const existingCollections = await this.getCollectionsByExternalKey(
      mediaSource.uuid,
    );
    const seenIds = new Set<string>();
    let anyLibraryFailed = false;

    for (const library of enabledLibraries) {
      const result = await Result.attemptAsync(() =>
        this.scanLibraryInternal(
          {
            mediaSource,
            library,
            apiClient,
          },
          existingCollections,
          seenIds,
          Boolean(req.force),
        ),
      );
      if (result.isFailure()) {
        anyLibraryFailed = true;
        this.logger.warn(
          result.error,
          'Failure while scanning %s library (%s) for collections',
          this.sourceType,
          library.name,
        );
        continue;
      }

      // Only a library that finished adds its IDs. A failed library never
      // sent its search updates, so later libraries redo its collections.
      for (const id of result.getOrThrow()) {
        seenIds.add(id);
      }
    }

    // A failed library may still return collections that no other library
    // does, so deleting now could drop collections that still exist.
    if (anyLibraryFailed) {
      this.logger.debug(
        'Skipping removal of missing %s collections because a library scan failed',
        this.sourceType,
      );
      return;
    }

    // A BoxSet can come back through several libraries, so a collection is
    // gone only when no library returned it.
    const enabledLibraryIds = new Set(enabledLibraries.map((lib) => lib.uuid));
    const missingCollections = [...existingCollections.values()].filter(
      (coll) =>
        enabledLibraryIds.has(coll.libraryId) && !seenIds.has(coll.externalKey),
    );

    if (missingCollections.length > 0) {
      await this.searchService.waitForPendingIndexTasks();
      await this.deleteCollections(missingCollections);
    }
  }

  /**
   * Adds and updates the collections that one library returns. It never
   * deletes collections, because another library of the same media source
   * may still return them. {@link scan} removes missing collections.
   */
  async scanLibrary(req: ExternalCollectionLibraryScanRequest): Promise<void> {
    const library = await this.mediaSourceDB.getLibrary(req.libraryId);
    if (!library) {
      throw new Error(
        `Could not find media source library with ID ${req.libraryId}`,
      );
    }

    this.logger.debug(
      'Scanning %s collections for library %s',
      this.sourceType,
      library.name,
    );

    if (!library.enabled) {
      this.logger.debug(
        'Skipping %s collection scan for library %s because it is disabled',
        this.sourceType,
        req.libraryId,
      );
      return;
    }

    if (library.mediaSource.type !== this.sourceType) {
      throw new Error(
        `Tried to scan library ID ${req.libraryId} but it belongs to a non-${this.sourceType} media source (actual type = ${library.mediaSource.type})`,
      );
    }

    const apiClient = await this.getApiClient({
      ...library.mediaSource,
      libraries: [library],
    });

    await this.scanLibraryInternal(
      {
        apiClient,
        library,
        mediaSource: library.mediaSource,
      },
      await this.getCollectionsByExternalKey(library.mediaSource.uuid),
      new Set(),
      Boolean(req.force),
    );
  }

  private async getCollectionsByExternalKey(mediaSourceId: MediaSourceId) {
    const collections =
      await this.externalCollectionsRepo.getByMediaSourceId(mediaSourceId);
    return new Map(collections.map((coll) => [coll.externalKey, coll]));
  }

  /**
   * Collection rows are unique per media source, not per library, so
   * `existingCollections` holds every row of the media source. Rows this
   * scan inserts are added to it.
   *
   * `scannedIds` holds collections that earlier libraries in the same scan
   * already handled. A Jellyfin or Emby BoxSet lists the same items through
   * every library, so they are skipped. Plex collections belong to a single
   * library and never repeat.
   *
   * @returns the external IDs of the collections the library returned
   */
  private async scanLibraryInternal(
    ctx: Context<ApiClientT>,
    existingCollections: Map<string, ExternalCollection>,
    scannedIds: ReadonlySet<string>,
    force: boolean,
  ): Promise<Set<string>> {
    await this.searchService.waitForPendingIndexTasks();
    this.logger.debug(
      'Scanning %s library "%s" for collections',
      this.sourceType,
      ctx.library.name,
    );
    const seenIds = new Set<string>();
    const diffs: CollectionMembershipDiff[] = [];
    for await (const collection of this.getAllLibraryCollections(
      ctx.apiClient,
      ctx.library.externalKey,
    )) {
      if (
        seenIds.has(collection.externalId) ||
        scannedIds.has(collection.externalId)
      ) {
        continue;
      }
      seenIds.add(collection.externalId);
      // Upsert a tag for this collection name
      const tag = await this.tagRepo.upsertTag(collection.title);

      let existingCollection = existingCollections.get(collection.externalId);
      if (!existingCollection) {
        existingCollection = {
          uuid: v4(),
          externalKey: collection.externalId,
          libraryId: ctx.library.uuid,
          mediaSourceId: ctx.mediaSource.uuid,
          sourceType: this.sourceType,
          title: collection.title,
        };

        await this.externalCollectionsRepo.insertCollection(existingCollection);
        existingCollections.set(collection.externalId, existingCollection);
      } else if (existingCollection.title !== collection.title) {
        existingCollection = { ...existingCollection, title: collection.title };
        await this.externalCollectionsRepo.updateCollectionTitle(
          existingCollection.uuid,
          collection.title,
        );
        existingCollections.set(collection.externalId, existingCollection);
      }

      diffs.push(
        await this.enumerateCollection(
          existingCollection,
          collection,
          tag,
          ctx,
          force,
        ),
      );
    }

    const searchUpdates: SearchUpdate[] = [];
    const pendingUntags: PendingTagRemoval[] = [];

    for (const diff of diffs) {
      for (const { uuid } of diff.addedGroupings) {
        searchUpdates.push({
          id: uuid,
          type: 'direct',
          collectionName: diff.title,
          opType: 'add',
        });
      }

      searchUpdates.push(
        ...(await this.getDescendantSearchUpdates(
          diff.addedGroupings,
          diff.title,
          'add',
        )),
      );

      for (const id of diff.addedProgramIds) {
        searchUpdates.push({
          type: 'direct',
          id,
          collectionName: diff.title,
          opType: 'add',
        });
      }
    }

    // Tags are shared by collection title, so only untag an item when no other
    // collection with the same title still holds it after this scan's changes.
    for (const [title, titleDiffs] of groupByTyped(diffs, (d) => d.title)) {
      const firstDiff = titleDiffs[0];
      if (!firstDiff) {
        continue;
      }

      const allRemovedProgramIds = uniq(
        titleDiffs.flatMap((d) => d.removedProgramIds),
      );
      let programsToUntag: string[] = [];
      if (allRemovedProgramIds.length > 0) {
        const heldPrograms =
          await this.externalCollectionsRepo.getProgramCollectionIdsByTitle(
            title,
            allRemovedProgramIds,
          );
        for (const d of titleDiffs) {
          for (const id of d.removedProgramIds) {
            heldPrograms.get(id)?.delete(d.collectionId);
          }
          for (const id of d.addedProgramIds) {
            const set = heldPrograms.get(id) ?? new Set<string>();
            set.add(d.collectionId);
            heldPrograms.set(id, set);
          }
        }
        programsToUntag = allRemovedProgramIds.filter(
          (id) => (heldPrograms.get(id)?.size ?? 0) === 0,
        );
        for (const id of programsToUntag) {
          searchUpdates.push({
            id,
            type: 'direct',
            opType: 'del',
            collectionName: title,
          });
        }
      }

      const removedGroupingsById = new Map<string, GroupingRef>();
      for (const d of titleDiffs) {
        for (const g of d.removedGroupings) {
          removedGroupingsById.set(g.uuid, g);
        }
      }
      let groupingsToUntag: GroupingRef[] = [];
      if (removedGroupingsById.size > 0) {
        const heldGroupings =
          await this.externalCollectionsRepo.getGroupingCollectionIdsByTitle(
            title,
            [...removedGroupingsById.keys()],
          );
        for (const d of titleDiffs) {
          for (const g of d.removedGroupings) {
            heldGroupings.get(g.uuid)?.delete(d.collectionId);
          }
          for (const g of d.addedGroupings) {
            const set = heldGroupings.get(g.uuid) ?? new Set<string>();
            set.add(d.collectionId);
            heldGroupings.set(g.uuid, set);
          }
        }
        groupingsToUntag = [...removedGroupingsById.values()].filter(
          (g) => (heldGroupings.get(g.uuid)?.size ?? 0) === 0,
        );
        for (const g of groupingsToUntag) {
          searchUpdates.push({
            id: g.uuid,
            type: 'direct',
            opType: 'del',
            collectionName: title,
          });
        }
        searchUpdates.push(
          ...(await this.getDescendantSearchUpdates(
            groupingsToUntag,
            title,
            'del',
          )),
        );
      }

      if (programsToUntag.length > 0 || groupingsToUntag.length > 0) {
        pendingUntags.push({
          tagId: firstDiff.tag.uuid,
          groupingIds: groupingsToUntag.map((g) => g.uuid),
          programIds: programsToUntag,
        });
      }
    }

    // Apply search updates before committing membership and tag rows, so a
    // failed library or search update leaves membership untouched for retry.
    await this.applySearchUpdates(searchUpdates);

    for (const diff of diffs) {
      if (diff.addedGroupings.length > 0) {
        const addedGroupingIds = diff.addedGroupings.map((g) => g.uuid);
        for (const idChunk of chunk(addedGroupingIds, 100)) {
          await this.tagRepo.tagProgramGroupings(diff.tag.uuid, idChunk);
        }
        await this.externalCollectionsRepo.addProgramGroupings(
          diff.collectionId,
          addedGroupingIds,
        );
      }

      if (diff.addedProgramIds.length > 0) {
        for (const idChunk of chunk(diff.addedProgramIds, 100)) {
          await this.tagRepo.tagPrograms(diff.tag.uuid, idChunk);
        }
        await this.externalCollectionsRepo.addPrograms(
          diff.collectionId,
          diff.addedProgramIds,
        );
      }

      if (diff.removedGroupings.length > 0) {
        await this.externalCollectionsRepo.removeProgramGroupings(
          diff.collectionId,
          diff.removedGroupings.map((g) => g.uuid),
        );
      }

      if (diff.removedProgramIds.length > 0) {
        await this.externalCollectionsRepo.removePrograms(
          diff.collectionId,
          diff.removedProgramIds,
        );
      }
    }

    for (const untag of pendingUntags) {
      for (const idChunk of chunk(untag.groupingIds, 100)) {
        await this.tagRepo.untagProgramGroupings(untag.tagId, idChunk);
      }
      for (const idChunk of chunk(untag.programIds, 100)) {
        await this.tagRepo.untagPrograms(untag.tagId, idChunk);
      }
    }

    return seenIds;
  }

  private async deleteCollections(
    missingCollections: ExternalCollection[],
  ): Promise<void> {
    const loadedCollections = compact(
      await Promise.all(
        missingCollections.map((c) =>
          this.externalCollectionsRepo.getById(c.uuid),
        ),
      ),
    );
    if (loadedCollections.length === 0) {
      return;
    }

    const deletingIds = new Set(loadedCollections.map((c) => c.uuid));
    const searchUpdates: SearchUpdate[] = [];
    const pendingUntags: Array<{
      title: string;
      groupingIds: string[];
      programIds: string[];
    }> = [];

    for (const [title, collectionsForTitle] of groupByTyped(
      loadedCollections,
      (c) => c.title,
    )) {
      const relatedGroupingsById = new Map<string, GroupingRef>();
      const relatedProgramIdsSet = new Set<string>();

      for (const collection of collectionsForTitle) {
        for (const g of collection.groupings) {
          if (g.grouping?.uuid) {
            relatedGroupingsById.set(g.grouping.uuid, {
              uuid: g.grouping.uuid,
              type: g.grouping.type,
            });
          }
        }
        for (const p of collection.programs) {
          if (p.program?.uuid) {
            relatedProgramIdsSet.add(p.program.uuid);
          }
        }
      }

      const relatedProgramIds = [...relatedProgramIdsSet];
      let programsToUntag: string[] = [];
      if (relatedProgramIds.length > 0) {
        const heldPrograms =
          await this.externalCollectionsRepo.getProgramCollectionIdsByTitle(
            title,
            relatedProgramIds,
          );
        for (const id of relatedProgramIds) {
          const set = heldPrograms.get(id);
          if (set) {
            for (const deletingId of deletingIds) {
              set.delete(deletingId);
            }
          }
        }
        programsToUntag = relatedProgramIds.filter(
          (id) => (heldPrograms.get(id)?.size ?? 0) === 0,
        );
      }

      let groupingsToUntag: GroupingRef[] = [];
      if (relatedGroupingsById.size > 0) {
        const heldGroupings =
          await this.externalCollectionsRepo.getGroupingCollectionIdsByTitle(
            title,
            [...relatedGroupingsById.keys()],
          );
        for (const id of relatedGroupingsById.keys()) {
          const set = heldGroupings.get(id);
          if (set) {
            for (const deletingId of deletingIds) {
              set.delete(deletingId);
            }
          }
        }
        groupingsToUntag = [...relatedGroupingsById.values()].filter(
          (g) => (heldGroupings.get(g.uuid)?.size ?? 0) === 0,
        );
      }

      for (const id of programsToUntag) {
        searchUpdates.push({
          type: 'direct',
          collectionName: title,
          id,
          opType: 'del',
        });
      }

      for (const g of groupingsToUntag) {
        searchUpdates.push({
          type: 'direct',
          collectionName: title,
          id: g.uuid,
          opType: 'del',
        });
      }

      searchUpdates.push(
        ...(await this.getDescendantSearchUpdates(
          groupingsToUntag,
          title,
          'del',
        )),
      );

      if (programsToUntag.length > 0 || groupingsToUntag.length > 0) {
        pendingUntags.push({
          title,
          groupingIds: groupingsToUntag.map((g) => g.uuid),
          programIds: programsToUntag,
        });
      }
    }

    await this.applySearchUpdates(searchUpdates);

    for (const untag of pendingUntags) {
      const tag = await this.tagRepo.getTagByName(untag.title);
      if (tag) {
        for (const idChunk of chunk(untag.groupingIds, 100)) {
          await this.tagRepo.untagProgramGroupings(tag.uuid, idChunk);
        }
        for (const idChunk of chunk(untag.programIds, 100)) {
          await this.tagRepo.untagPrograms(tag.uuid, idChunk);
        }
      }
    }

    for (const collection of loadedCollections) {
      await this.externalCollectionsRepo.deleteCollection(collection.uuid);
    }
  }

  private async applySearchUpdates(searchUpdates: SearchUpdate[]) {
    // Search indexes must be updated once to avoid the select + update flow
    // given that index requests are async, this avoids the race:
    // 1. Doc with tags: [A, B, C]
    // 2. Add collection D -> send index request with tags [A, B, C, D]
    // 3. Index request is queued, next collection, E, processed
    // 4. Select document, get tags [A, B, C]. Send index request for [A, B, C, E]
    // 5. Request from 2 processed, then clobbered by request from 4.
    // Now we have to collect all search updates and apply them at once to avoid the race.
    // This involves getting all of the documents current tags
    const updatesById = groupBy(searchUpdates, (update) => update.id);
    for (const updateChunk of chunk(Object.entries(updatesById), 100)) {
      const ids = updateChunk.map(([id]) => id);
      const searchDocs = await this.searchService.getPrograms(ids);
      // Apply the updates to each doc
      const partialPrograms: ProgramIndexPartialUpdate[] = [];
      for (const doc of searchDocs) {
        const updates = updatesById[doc.id];
        if (!updates) continue;
        const currentTags = new Set(doc.tags);
        const updatesByType = groupByTyped(updates, (up) => up.type);
        const [directAdds, directDels] = partition(
          updatesByType.get('direct') ?? [],
          (up) => up.opType === 'add',
        );
        const newTags = currentTags
          .union(
            new Set(directAdds.map(({ collectionName }) => collectionName)),
          )
          .difference(
            new Set(directDels.map(({ collectionName }) => collectionName)),
          );
        const partialUpdate: ProgramIndexPartialUpdate = {
          id: doc.id,
          tags: isEmpty(updatesByType.get('direct') ?? [])
            ? undefined
            : [...newTags.values()],
        };

        if (doc.parent && !isEmpty(updatesByType.get('parent') ?? [])) {
          const currentParentTags = new Set(doc.parent.tags);
          const [parentAdds, parentDels] = partition(
            updatesByType.get('parent') ?? [],
            (up) => up.opType === 'add',
          );
          const newParentTags = currentParentTags
            .union(
              new Set(parentAdds.map(({ collectionName }) => collectionName)),
            )
            .difference(
              new Set(parentDels.map(({ collectionName }) => collectionName)),
            );
          partialUpdate.parent = {
            ...doc.parent,
            tags: [...newParentTags.values()],
          };
        }

        if (
          doc.grandparent &&
          !isEmpty(updatesByType.get('grandparent') ?? [])
        ) {
          const currentGrandparentTags = new Set(doc.grandparent.tags);
          const [adds, dels] = partition(
            updatesByType.get('grandparent') ?? [],
            (up) => up.opType === 'add',
          );
          const newGrandparentTags = currentGrandparentTags
            .union(new Set(adds.map(({ collectionName }) => collectionName)))
            .difference(
              new Set(dels.map(({ collectionName }) => collectionName)),
            );
          partialUpdate.grandparent = {
            ...doc.grandparent,
            tags: [...newGrandparentTags.values()],
          };
        }

        if (
          !isUndefined(partialUpdate.tags) ||
          !isUndefined(partialUpdate.parent?.tags) ||
          !isUndefined(partialUpdate.grandparent?.tags)
        ) {
          partialPrograms.push(partialUpdate);
        }
      }

      this.logger.debug(
        'Sending %d %s collection tag updates to search server',
        partialPrograms.length,
        this.sourceType,
      );

      await this.searchService.updatePrograms(partialPrograms);
    }
  }

  private async enumerateCollection(
    collectionDao: ExternalCollection,
    collection: Collection,
    tag: Tag,
    context: Context<ApiClientT>,
    force: boolean,
  ): Promise<CollectionMembershipDiff> {
    this.logger.debug('Scanning collection "%s"', collection.title);
    const it = this.getCollectionItems(
      context.apiClient,
      context.library.uuid,
      collection.externalId,
    );

    // Fetch existing associations for both groupings and programs
    const [existingGroupingsByExternalId, existingProgramsByExternalId] =
      await Promise.all([
        this.externalCollectionsRepo
          .getCollectionProgramGroupings(collectionDao.uuid)
          .then((groupings) =>
            groupBy(
              compact(groupings).filter((g) => isNonEmptyString(g.externalKey)),
              (g) => g.externalKey!,
            ),
          ),
        this.externalCollectionsRepo
          .getCollectionPrograms(collectionDao.uuid)
          .then((programs) =>
            groupBy(
              compact(programs).filter((p) => isNonEmptyString(p.externalKey)),
              (p) => p.externalKey,
            ),
          ),
      ]);

    // Partition items by type: groupings (shows/seasons/artists/albums) vs
    // terminal programs (movies/episodes/tracks/etc.). JF/Emby BoxSets can be
    // mixed, so we partition rather than relying on a collection-level childType.
    const seenGroupingIds = new Set<string>();
    const seenProgramIds = new Set<string>();

    for await (const item of it) {
      if (isGroupingItemType(item.type)) {
        seenGroupingIds.add(item.externalId);
      } else {
        seenProgramIds.add(item.externalId);
      }
    }

    const newGroupingKeys = force
      ? seenGroupingIds
      : seenGroupingIds.difference(
          new Set(Object.keys(existingGroupingsByExternalId)),
        );
    const newProgramKeys = force
      ? seenProgramIds
      : seenProgramIds.difference(
          new Set(Object.keys(existingProgramsByExternalId)),
        );

    this.logger.debug(
      'Adding %d grouping and %d program tag associations for collection "%s"',
      newGroupingKeys.size,
      newProgramKeys.size,
      collection.title,
    );

    const addedGroupingsById = new Map<string, GroupingRef>();
    for (const newKeyChunk of chunk([...newGroupingKeys], 100)) {
      const groupings = await this.getProgramGroupingsAndSearchDocuments(
        context,
        newKeyChunk,
      );
      for (const dao of groupings.daos) {
        addedGroupingsById.set(dao.uuid, dao);
      }
    }

    const addedProgramIds: string[] = [];
    for (const newKeyChunk of chunk([...newProgramKeys], 100)) {
      const programs = await this.getProgramsAndSearchDocuments(
        context,
        newKeyChunk,
      );
      addedProgramIds.push(...programs.daos.map((dao) => dao.uuid));
    }

    const removedGroupingKeys = new Set(
      Object.keys(existingGroupingsByExternalId),
    ).difference(seenGroupingIds);

    const removedGroupingsById = new Map<string, GroupingRef>();
    for (const key of removedGroupingKeys) {
      for (const x of existingGroupingsByExternalId[key] ?? []) {
        removedGroupingsById.set(x.uuid, { uuid: x.uuid, type: x.type });
      }
    }

    const removedProgramKeys = new Set(
      Object.keys(existingProgramsByExternalId),
    ).difference(seenProgramIds);

    const removedProgramIds = uniq(
      [...removedProgramKeys].flatMap((key) =>
        (existingProgramsByExternalId[key] ?? []).map((x) => x.uuid),
      ),
    );

    this.logger.debug(
      'Removing %d grouping and %d program tag associations for collection "%s"',
      removedGroupingKeys.size,
      removedProgramKeys.size,
      collection.title,
    );

    return {
      collectionId: collectionDao.uuid,
      title: collection.title,
      tag,
      addedGroupings: [...addedGroupingsById.values()],
      addedProgramIds: uniq(addedProgramIds),
      removedGroupings: [...removedGroupingsById.values()],
      removedProgramIds,
    };
  }

  /**
   * Search updates that mirror a grouping's collection onto its descendants.
   * A descendant's `parent` is its season or album and its `grandparent` is
   * its show or artist, so the field to update depends on the member's type,
   * not only the descendant's. When a season leaves a collection while its
   * show stays, its episodes lose the season's name from `parent.tags` and
   * keep the show's in `grandparent.tags`.
   */
  private async getDescendantSearchUpdates(
    groupings: GroupingRef[],
    collectionName: string,
    opType: SearchUpdate['opType'],
  ): Promise<SearchUpdate[]> {
    if (groupings.length === 0) {
      return [];
    }

    const [topLevel, midLevel] = partition(
      groupings,
      (g) => g.type === 'show' || g.type === 'artist',
    );
    const updates: SearchUpdate[] = [];

    // Seasons and albums are children of a show or artist; episodes and
    // tracks are its grandchildren.
    for (const [typ, id] of await this.getAllDescendents(topLevel)) {
      updates.push({
        id,
        collectionName,
        opType,
        type: isGroupingItemType(typ) ? 'parent' : 'grandparent',
      });
    }

    // Episodes and tracks are children of a season or album.
    for (const [typ, id] of await this.getAllDescendents(midLevel)) {
      if (!isGroupingItemType(typ)) {
        updates.push({ id, collectionName, opType, type: 'parent' });
      }
    }

    return updates;
  }

  private async getAllDescendents(
    groupings: { uuid: string; type: ProgramGroupingType }[],
  ): Promise<Array<readonly [ProgramLike['type'], string]>> {
    return uniq(
      (
        await Promise.all(
          groupings.map(({ type, uuid }) => {
            return Promise.all([
              this.programDB
                .getChildren(uuid, type)
                .then((_) =>
                  _.results.map(
                    (
                      p:
                        | ProgramGroupingOrmWithRelations
                        | ProgramWithRelationsOrm,
                    ) => [p.type, p.uuid] as const,
                  ),
                ),
              this.programDB
                .getProgramGroupingDescendants(uuid, type)
                .then((_) => _.map((p) => [p.type, p.uuid] as const)),
            ]).then((_) => uniq(_.flat()));
          }),
        )
      ).flat(),
    );
  }

  private async getProgramsAndSearchDocuments(
    ctx: Context<ApiClientT>,
    externalKeys: string[],
  ) {
    const externalIds = new Set(
      externalKeys.map(
        (id) => [this.sourceType, ctx.mediaSource.uuid, id] as const,
      ),
    );

    const programs =
      await this.programDB.lookupProgramIdsByExternalIds(externalIds);
    const foundIds = programs
      .flatMap((program) => program.externalIds)
      .filter((eid) => eid.sourceType === this.sourceType)
      .map((eid) => eid.externalKey);
    const missingIds = difference(externalKeys, foundIds);
    if (missingIds.length > 0) {
      this.logger.warn(
        'Could not resolve programs for %d %s IDs. IDs: %O',
        missingIds.length,
        this.sourceType,
        missingIds,
      );
    }

    const daoIds = programs.map((group) => group.uuid);

    const docs = await this.searchService.getPrograms(daoIds);
    if (daoIds.length > docs.length) {
      const missingDocIds = differenceWith(
        daoIds,
        docs,
        (id, doc) => id === doc.id,
      );
      this.logger.warn(
        'Could not find %d documents in the search index. IDs: %O',
        missingDocIds.length,
        missingDocIds,
      );
    }

    return {
      daos: programs.map((group) => ({
        uuid: group.uuid,
        type: group.type,
      })),
      searchDocs: docs,
    };
  }

  private async getProgramGroupingsAndSearchDocuments(
    ctx: Context<ApiClientT>,
    externalKeys: string[],
  ) {
    const externalIds = new Set(
      externalKeys.map(
        (id) => [this.sourceType, ctx.mediaSource.uuid, id] as const,
      ),
    );

    const groups =
      await this.programDB.lookupProgramGroupingIdsByExternalIds(externalIds);
    const foundIds = groups
      .flatMap((group) => group.externalIds)
      .filter((eid) => eid.sourceType === this.sourceType)
      .map((eid) => eid.externalKey);
    const missingIds = difference(externalKeys, foundIds);
    if (missingIds.length > 0) {
      this.logger.warn(
        'Could not resolve program groupings for %d %s IDs. IDs: %O',
        missingIds.length,
        this.sourceType,
        missingIds,
      );
    }

    const daoIds = groups.map((group) => group.uuid);

    const docs = await this.searchService.getPrograms(daoIds);
    if (daoIds.length > docs.length) {
      const missingDocIds = differenceWith(
        daoIds,
        docs,
        (id, doc) => id === doc.id,
      );
      this.logger.warn(
        'Could not find %d documents in the search index. IDs: %O',
        missingDocIds.length,
        missingDocIds,
      );
    }

    return {
      daos: groups.map((group) => ({
        uuid: group.uuid,
        type: group.type,
      })),
      searchDocs: docs,
    };
  }
}

export type GenericExternalCollectionScanner =
  ExternalCollectionScanner<unknown>;
