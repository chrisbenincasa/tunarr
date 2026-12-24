import type { MediaSourceLibrary } from '@/db/schema/MediaSourceLibrary.js';
import type { QueryResult } from '@/external/BaseApiClient.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { isNonEmptyString } from '@tunarr/shared/util';
import type { TerminalProgram } from '@tunarr/types';
import { groupBy } from 'lodash-es';
import { asyncPool, unfurlPool } from '../util/asyncPool.ts';

export interface ItemAncestorsClient {
  getItemAncestors(itemId: string): Promise<QueryResult<{ Id: string }[]>>;
}

/**
 * Finds the library that holds each item. Jellyfin and Emby do not report it on
 * the item, so this walks the item's ancestors up to the library folder.
 */
export class JellyfinEmbyHierarchyTraversal {
  #logger: Logger = LoggerFactory.child({
    className: JellyfinEmbyHierarchyTraversal.name,
  });

  constructor(
    private client: ItemAncestorsClient,
    private libraries: Pick<MediaSourceLibrary, 'uuid' | 'externalKey'>[],
  ) {}

  /**
   * Sets `libraryId` on each item in place. It stays empty for an item whose
   * library Tunarr does not know.
   */
  async resolveLibraries(items: TerminalProgram[]): Promise<void> {
    const itemsByRoot = Object.entries(groupBy(items, getLibraryLookupId));

    const unresolvedCounts = await unfurlPool(
      asyncPool(
        itemsByRoot,
        async ([rootId, rootItems]) => {
          const libraryId = await this.findLibraryId(rootId);
          if (!libraryId) {
            return rootItems.length;
          }

          for (const item of rootItems) {
            item.libraryId = libraryId;
          }
          return 0;
        },
        { concurrency: 3 },
      ),
    );

    const unresolved = unresolvedCounts.reduce((acc, n) => acc + n, 0);
    if (unresolved > 0) {
      this.#logger.warn(
        'Could not match %d of %d item(s) to a library in Tunarr. They will not be scanned.',
        unresolved,
        items.length,
      );
    }
  }

  private async findLibraryId(itemId: string) {
    const result = await this.client.getItemAncestors(itemId);
    if (result.isFailure()) {
      this.#logger.warn(
        result.error,
        'Error querying ancestors of item %s',
        itemId,
      );
      return;
    }

    const ancestorIds = new Set(result.get().map(({ Id }) => Id));
    return this.libraries.find((lib) => ancestorIds.has(lib.externalKey))?.uuid;
  }
}

// Items that share a parent share a library, so one lookup covers all of them.
function getLibraryLookupId(item: TerminalProgram): string {
  switch (item.type) {
    case 'episode': {
      const showId = item.show?.externalId;
      return isNonEmptyString(showId) ? showId : item.externalId;
    }
    case 'track': {
      // Use the album, not the artist. An artist can span libraries, and many
      // exist only by name, with no library above them.

      const albumId = item.album?.externalId;
      return isNonEmptyString(albumId) ? albumId : item.externalId;
    }
    case 'movie':
    case 'music_video':
    case 'other_video':
    case 'remote_stream':
      return item.externalId;
  }
}
