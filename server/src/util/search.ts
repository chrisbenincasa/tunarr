import { isTerminalItemType } from '@tunarr/types';
import type { KeywordSearchField } from '@tunarr/types/schemas';
import { uniq } from 'lodash-es';
import type {
  ProgramGroupingSearchDocument,
  ProgramSearchableAttribute,
  ProgramSearchDocument,
  TerminalProgramSearchDocument,
} from '../services/MeilisearchService.ts';
import type { Maybe } from '../types/util.ts';

const KeywordSearchFieldToIndexAttribute = {
  title: 'title',
  show_title: 'grandparent.title',
  season_title: 'parent.title',
  actor: 'actors.name',
  director: 'director.name',
  writer: 'writer.name',
  tagline: 'tagline',
  summary: 'summary',
  plot: 'plot',
} as const satisfies Record<KeywordSearchField, ProgramSearchableAttribute>;

export function resolveRestrictSearchFields(
  fields?: readonly KeywordSearchField[],
): Maybe<ProgramSearchableAttribute[]> {
  if (!fields || fields.length === 0) {
    return;
  }

  return uniq(fields.map((field) => KeywordSearchFieldToIndexAttribute[field]));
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
