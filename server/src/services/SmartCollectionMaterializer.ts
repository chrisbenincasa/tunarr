import { isNonEmptyString, seq } from '@tunarr/shared/util';
import { inject, injectable } from 'inversify';
import { flatten, isError, partition, uniq, values } from 'lodash-es';
import type { IProgramDB } from '../db/interfaces/IProgramDB.ts';
import type { ProgramWithRelationsOrm } from '../db/schema/derivedTypes.ts';
import { SmartCollectionsDB } from '../db/SmartCollectionsDB.ts';
import { KEYS } from '../types/inject.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import {
  isProgramGroupingDocument,
  isTerminalProgramDocument,
} from '../util/search.ts';
import { filterValues, flipMap } from '../util/seq.ts';

export type MaterializeSmartCollectionsOptions = {
  excludeMissing?: boolean;
  throwOnParseError?: boolean;
};

@injectable()
export class SmartCollectionMaterializer {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(SmartCollectionsDB)
    private smartCollectionsDB: SmartCollectionsDB,
    @inject(KEYS.ProgramDB) private programDB: IProgramDB,
  ) {}

  async materialize(
    collectionIds: string[],
    options?: MaterializeSmartCollectionsOptions,
  ): Promise<Record<string, ProgramWithRelationsOrm[]>> {
    const uniqueIds = uniq(collectionIds);
    if (uniqueIds.length === 0) {
      return {};
    }

    const excludeMissing = options?.excludeMissing ?? false;
    const throwOnParseError = options?.throwOnParseError ?? false;

    const resultsBySmartCollection = Object.fromEntries(
      await Promise.all(
        uniqueIds.map((id) =>
          this.smartCollectionsDB
            .materializeSmartCollection(id, false, { throwOnParseError })
            .then((results) => [id, results] as const),
        ),
      ),
    );

    const terminalProgramsToSmartCollection = flipMap(
      filterValues(resultsBySmartCollection, isTerminalProgramDocument),
      (v) => v.id,
    );
    const groupingsToSmartCollection = flipMap(
      filterValues(resultsBySmartCollection, isProgramGroupingDocument),
      (v) => v.id,
    );

    const [groups, programs] = partition(
      flatten(values(resultsBySmartCollection)),
      (doc) => isProgramGroupingDocument(doc),
    );

    const descendantsByGroupingId = Object.fromEntries(
      await Promise.all(
        groups.map((grouping) =>
          this.programDB
            .getProgramGroupingDescendants(grouping.id, grouping.type)
            .then((descendants) => [grouping.id, descendants] as const),
        ),
      ),
    );

    const materializedPrograms = new Map(
      flatten(values(descendantsByGroupingId)).map(
        (program) => [program.uuid, program] as const,
      ),
    );

    const needsMaterialization = programs.filter(
      (program) => !materializedPrograms.has(program.id),
    );

    const dbPrograms = seq.collect(
      await this.programDB.getProgramsByIds(
        needsMaterialization.map((program) => program.id),
      ),
      (programOrError) => {
        if (isError(programOrError)) {
          this.logger.warn(programOrError, 'Error loading program');
          return;
        }
        return programOrError;
      },
    );

    const isEligible = (program: ProgramWithRelationsOrm) => {
      if (!isNonEmptyString(program.mediaSourceId)) {
        return false;
      }
      if (excludeMissing && program.state === 'missing') {
        return false;
      }
      return true;
    };

    const programsBySmartCollectionId: Record<
      string,
      ProgramWithRelationsOrm[]
    > = {};
    const seenByCollection = new Map<string, Set<string>>();

    const pushIfNew = (
      collectionId: string,
      program: ProgramWithRelationsOrm,
    ) => {
      if (!isEligible(program)) {
        return;
      }
      let seen = seenByCollection.get(collectionId);
      if (!seen) {
        seen = new Set();
        seenByCollection.set(collectionId, seen);
      }
      if (seen.has(program.uuid)) {
        return;
      }
      seen.add(program.uuid);
      programsBySmartCollectionId[collectionId] ??= [];
      programsBySmartCollectionId[collectionId].push(program);
    };

    for (const [groupingId, descendants] of Object.entries(
      descendantsByGroupingId,
    )) {
      const smartCollectionIds = groupingsToSmartCollection[groupingId];
      if (!smartCollectionIds) {
        continue;
      }

      for (const smartCollectionId of smartCollectionIds) {
        for (const program of descendants) {
          pushIfNew(smartCollectionId, program);
        }
      }
    }

    // One collection can match an episode directly while another matches its
    // show, so the descendants need checking against direct matches too.
    for (const program of [...materializedPrograms.values(), ...dbPrograms]) {
      const smartCollectionIds =
        terminalProgramsToSmartCollection[program.uuid] ?? [];

      for (const id of smartCollectionIds) {
        pushIfNew(id, program);
      }
    }

    return programsBySmartCollectionId;
  }
}
