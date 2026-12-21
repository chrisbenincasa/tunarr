import { isNonEmptyString, search } from '@tunarr/shared/util';
import type { SmartCollection } from '@tunarr/types';
import { inject, injectable } from 'inversify';
import {
  parseSmartCollectionSearchFields,
  SmartCollectionsDB,
} from '../../db/SmartCollectionsDB.ts';
import { CollectionSnapshotSyncService } from '../../services/CollectionSnapshotSyncService.ts';
import { InjectLogger } from '../../util/inject.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import Fixer from './fixer.ts';

@injectable()
export class FixSmartCollectionFilters extends Fixer {
  @InjectLogger() declare protected readonly logger: Logger;

  constructor(
    @inject(SmartCollectionsDB) private smartCollectionDB: SmartCollectionsDB,
    @inject(search.SearchParser) private searchParser: search.SearchParser,
    @inject(CollectionSnapshotSyncService)
    private collectionSnapshotSyncService: CollectionSnapshotSyncService,
  ) {
    super();
  }

  protected async runInternal(): Promise<void> {
    const allCollections = await this.smartCollectionDB.getAllRaw();

    for (const collection of allCollections) {
      if (!isNonEmptyString(collection.filter)) {
        continue;
      }

      const tokenized = search.tokenizeSearchQuery(collection.filter);
      this.searchParser.reset();
      this.searchParser.input = tokenized.tokens;
      this.searchParser.searchExpression();
      // This collection needs fixing
      if (this.searchParser.errors.length > 0) {
        if (isNonEmptyString(collection.keywords)) {
          this.logger.warn(
            'Collection %s has keywords set but an unparseable filter. It will not work as expected.',
            collection.name,
          );
          continue;
        }

        this.logger.debug(
          'Updating smart collection %s which had an unparseable filter',
          collection.name,
        );

        const newColl: SmartCollection = {
          ...collection,
          keywords: collection.filter,
          filter: undefined,
          searchFields:
            parseSmartCollectionSearchFields(collection.searchFields) ?? null,
        };

        const updateResult = await this.smartCollectionDB.update(
          collection.uuid,
          newColl,
        );
        if (updateResult.isSuccess()) {
          await this.collectionSnapshotSyncService.syncCollection(
            collection.uuid,
          );
        }
      }
    }
  }
}
