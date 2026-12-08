import { search as tunarrSearch } from '@tunarr/shared/util';
import { isTerminalItemType } from '@tunarr/types';
import type { KeywordSearchField } from '@tunarr/types/schemas';
import { uniq } from 'lodash-es';
import type {
  ProgramGroupingSearchDocument,
  ProgramSearchableAttribute,
  ProgramSearchDocument,
  TerminalProgramSearchDocument,
} from '../services/MeilisearchService.ts';
import { ProgramsSearchableAttributes } from '../services/MeilisearchService.ts';
import type { Maybe } from '../types/util.ts';

const SearchableAttributeSet: ReadonlySet<string> = new Set(
  ProgramsSearchableAttributes,
);

function isProgramSearchableAttribute(
  value: string,
): value is ProgramSearchableAttribute {
  return SearchableAttributeSet.has(value);
}

export function resolveRestrictSearchFields(
  fields?: readonly KeywordSearchField[],
): Maybe<ProgramSearchableAttribute[]> {
  if (!fields || fields.length === 0) {
    return;
  }

  const resolved = uniq(
    fields
      .map((field) => tunarrSearch.virtualFieldToIndexField[field] ?? field)
      .filter(isProgramSearchableAttribute),
  );

  return resolved.length > 0 ? resolved : undefined;
}

export function isTerminalProgramDocument(
  doc: ProgramSearchDocument,
): doc is TerminalProgramSearchDocument {
  return isTerminalItemType(doc.type);
}

export function isProgramGroupingDocument(
  doc: ProgramSearchDocument,
): doc is ProgramGroupingSearchDocument {
  return !isTerminalItemType(doc.type);
}

/**
 * Returns the ids of search documents whose program or grouping row is gone
 * from the DB. These documents are stale. They still count toward the index's
 * totals but can never be returned as results.
 */
export function findDanglingSearchDocumentIds(
  docs: readonly Pick<ProgramSearchDocument, 'id' | 'type'>[],
  programIds: ReadonlySet<string>,
  groupingIds: ReadonlySet<string>,
): string[] {
  return docs
    .filter((doc) =>
      isTerminalItemType(doc.type)
        ? !programIds.has(doc.id)
        : !groupingIds.has(doc.id),
    )
    .map((doc) => doc.id);
}
