import { isNonEmptyString, search } from '@tunarr/shared/util';
import type { SmartCollection as SmartCollectionDto } from '@tunarr/types';
import type { KeywordSearchField, SearchFilter } from '@tunarr/types/schemas';
import { KeywordSearchFieldSchema } from '@tunarr/types/schemas';
import { Mutex } from 'async-mutex';
import dayjs from 'dayjs';
import { and, eq } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import { head } from 'lodash-es';
import NodeCache from 'node-cache';
import type { StrictOmit } from 'ts-essentials';
import { v4 } from 'uuid';
import type { SearchClause } from '../../../shared/dist/src/util/searchUtil.js';
import type { ProgramSearchDocument } from '../services/MeilisearchService.ts';
import { MeilisearchService } from '../services/MeilisearchService.ts';
import { KEYS } from '../types/inject.ts';
import { Result } from '../types/result.ts';
import type { Maybe } from '../types/util.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import { resolveRestrictSearchFields } from '../util/search.ts';
import type { CollectionOrm } from './schema/Collection.ts';
import { Collection } from './schema/Collection.ts';
import type { DrizzleDBAccess } from './schema/index.ts';

const StoredSearchFieldsSchema = KeywordSearchFieldSchema.array().min(1);

export function parseSmartCollectionSearchFields(
  raw: string | null | undefined,
): Maybe<KeywordSearchField[]> {
  if (!isNonEmptyString(raw)) {
    return;
  }

  const parsedJson = Result.attempt(() => JSON.parse(raw) as unknown);
  if (parsedJson.isFailure()) {
    return;
  }

  const validated = StoredSearchFieldsSchema.safeParse(parsedJson.get());
  return validated.success ? validated.data : undefined;
}

@injectable()
export class SmartCollectionsDB {
  private static cache: NodeCache = new NodeCache({
    deleteOnExpire: true,
    stdTTL: dayjs.duration({ hours: 1 }).asSeconds(),
    checkperiod: dayjs.duration({ minutes: 1 }).asSeconds(),
  });
  private mu: Mutex = new Mutex();

  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(KEYS.DrizzleDB) private db: DrizzleDBAccess,
    @inject(search.SearchParser) private searchParser: search.SearchParser,
    @inject(MeilisearchService) private searchService: MeilisearchService,
  ) {}

  async getAll() {
    const collections = await this.db.query.collection.findMany({
      where: (fields, { eq }) => eq(fields.kind, 'smart'),
    });
    return Promise.all(
      collections.map((coll) => this.convertSmartCollectionDao(coll)),
    );
  }

  async getAllRaw() {
    return await this.db.query.collection.findMany({
      where: (fields, { eq }) => eq(fields.kind, 'smart'),
    });
  }

  async getById(id: string): Promise<Maybe<SmartCollectionDto>> {
    const smartCollection = await this.db.query.collection.findFirst({
      where: (fields, { and, eq }) =>
        and(eq(fields.uuid, id), eq(fields.kind, 'smart')),
    });

    if (!smartCollection) {
      return;
    }

    return this.convertSmartCollectionDao(smartCollection);
  }

  async parseFilterString(
    filterString: string | null | undefined,
    collectionId?: string,
    collectionName?: string,
  ): Promise<Maybe<SearchFilter>> {
    if (!isNonEmptyString(filterString)) {
      return;
    }

    const cached = SmartCollectionsDB.cache.get<SearchFilter>(filterString);
    if (cached) {
      return cached;
    }

    const parseResult = await this.parseSearchQueryString(filterString);
    if (parseResult.isFailure()) {
      this.logger.debug(parseResult.error);
      this.logger.warn(
        'Smart collection ID %s (%s) has unparseable filter (%s). Results will be wrong.',
        collectionId ?? 'unknown',
        collectionName ?? 'unknown',
        filterString,
      );
      return;
    }

    return parseResult.get();
  }

  private async convertSmartCollectionDao(
    smartCollection: CollectionOrm,
  ): Promise<SmartCollectionDto> {
    const searchFilter = await this.parseFilterString(
      smartCollection.filter,
      smartCollection.uuid,
      smartCollection.name,
    );

    const searchFields = parseSmartCollectionSearchFields(
      smartCollection.searchFields,
    );
    if (isNonEmptyString(smartCollection.searchFields) && !searchFields) {
      this.logger.warn(
        'Smart collection ID %s (%s) has invalid search_fields (%s). Falling back to all searchable fields.',
        smartCollection.uuid,
        smartCollection.name,
        smartCollection.searchFields,
      );
    }

    return {
      ...smartCollection,
      filter: searchFilter,
      filterString: isNonEmptyString(smartCollection.filter)
        ? smartCollection.filter
        : undefined,
      keywords: isNonEmptyString(smartCollection.keywords)
        ? smartCollection.keywords
        : '',
      searchFields: searchFields ?? null,
    };
  }

  async getByIds(ids: string[]) {
    if (ids.length === 0) {
      return [];
    }

    const colls = await this.db.query.collection.findMany({
      where: (fields, { and, eq, inArray }) =>
        and(inArray(fields.uuid, ids), eq(fields.kind, 'smart')),
    });

    return Promise.all(
      colls.map((coll) => this.convertSmartCollectionDao(coll)),
    );
  }

  async delete(id: string) {
    return await this.db
      .delete(Collection)
      .where(and(eq(Collection.uuid, id), eq(Collection.kind, 'smart')));
  }

  async insert(
    collection: StrictOmit<SmartCollectionDto, 'uuid'> & {
      streamSelectionProfileId?: string | null;
    },
  ): Promise<Result<SmartCollectionDto>> {
    const now = +dayjs();
    const insertResult = await Result.attemptAsync(() =>
      this.db
        .insert(Collection)
        .values({
          uuid: v4(),
          createdAt: now,
          updatedAt: now,
          kind: 'smart',
          keywords: collection.keywords,
          name: collection.name,
          filter: collection.filter
            ? search.searchFilterToString(collection.filter)
            : null,
          streamSelectionProfileId: collection.streamSelectionProfileId ?? null,
          searchFields: collection.searchFields
            ? JSON.stringify(collection.searchFields)
            : null,
        })
        .returning(),
    ).then((_) => _.map((r) => head(r)!));

    return insertResult.mapAsync((insert) => {
      return this.convertSmartCollectionDao(insert);
    });
  }

  async update(
    id: string,
    collection: Partial<
      StrictOmit<SmartCollectionDto, 'filter'> & {
        filter?: SearchFilter | null;
        streamSelectionProfileId?: string | null;
      }
    >,
  ): Promise<Result<SmartCollectionDto>> {
    return (
      await Result.attemptAsync(() =>
        this.db
          .update(Collection)
          .set({
            updatedAt: +dayjs(),
            name: collection.name,
            filter:
              collection.filter === null
                ? null
                : collection.filter
                  ? search.searchFilterToString(collection.filter)
                  : undefined,
            keywords: collection.keywords,
            streamSelectionProfileId: collection.streamSelectionProfileId,
            searchFields:
              collection.searchFields === undefined
                ? undefined
                : collection.searchFields
                  ? JSON.stringify(collection.searchFields)
                  : null,
          })
          .where(and(eq(Collection.uuid, id), eq(Collection.kind, 'smart')))
          .returning(),
      ).then((_) => _.map((r) => head(r)!))
    ).mapAsync((updated) => this.convertSmartCollectionDao(updated));
  }

  async materializeSmartCollection(
    id: string,
    failOnNotFound: boolean = false,
    options?: { throwOnParseError?: boolean },
  ) {
    const maybeCollection = await this.db.query.collection.findFirst({
      where: (fields, { and, eq }) =>
        and(eq(fields.uuid, id), eq(fields.kind, 'smart')),
    });

    if (!maybeCollection) {
      if (failOnNotFound) {
        throw new Error(`Smart collection ID = ${id} not found!`);
      } else {
        return [];
      }
    }

    let searchFilter: Maybe<SearchFilter>;
    if (maybeCollection.filter) {
      searchFilter = SmartCollectionsDB.cache.get<SearchFilter>(
        maybeCollection.filter,
      );
      if (!searchFilter) {
        const parseResult = await this.parseSearchQueryString(
          maybeCollection.filter,
        );

        if (parseResult.isSuccess()) {
          const filter = parseResult.get();
          if (filter) {
            searchFilter = filter;
            SmartCollectionsDB.cache.set(maybeCollection.filter, searchFilter);
          }
        } else if (parseResult.isFailure() && options?.throwOnParseError) {
          throw parseResult.error;
        }
      }
    }

    const parsedSearchFields = parseSmartCollectionSearchFields(
      maybeCollection.searchFields,
    );
    const restrictSearchTo = resolveRestrictSearchFields(parsedSearchFields);

    let page = isNonEmptyString(maybeCollection.keywords) ? 1 : 0;
    const results: ProgramSearchDocument[] = [];
    for (;;) {
      const pageResult = await this.searchService.search('programs', {
        paging: { page, limit: 100 },
        query: maybeCollection.keywords,
        filter: searchFilter,
        restrictSearchTo,
      });
      if (pageResult.results.length === 0) {
        break;
      }
      results.push(...pageResult.results);
      page++;
    }

    return results;
  }

  private async parseSearchQueryString(
    queryString: string,
  ): Promise<Result<Maybe<SearchFilter>>> {
    const tokenized = search.tokenizeSearchQuery(queryString);
    if (tokenized.errors.length > 0) {
      return Result.forError(
        new Error(
          `Could not tokenize search query when creating smart collection. \n${tokenized.errors.map((err) => err.message).join('\n')}`,
        ),
      );
    }

    const clauseResult: Result<SearchClause> = await this.mu.runExclusive(
      () => {
        this.searchParser.reset();
        this.searchParser.input = tokenized.tokens;
        const clause = this.searchParser.searchExpression();
        if (this.searchParser.errors.length > 0) {
          return Result.forError(
            new Error(
              `Could not parse search query from smart collection. \n${this.searchParser.errors.map((err) => err.message).join('\n')}. Original string: ${queryString}`,
            ),
          );
        }

        return Result.success(clause);
      },
    );

    if (clauseResult.isFailure()) {
      return clauseResult.recast();
    }

    const request = search.parsedSearchToRequest(clauseResult.get());

    SmartCollectionsDB.cache.set(queryString, request);

    return Result.success(request);
  }
}
