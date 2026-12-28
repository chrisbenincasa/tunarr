import {
  CLAUSE_TYPE_LABELS,
  COMPARISON_OPERATOR_LABELS,
  type ConditionClause,
  LIST_OPERATOR_LABELS,
  NUMERIC_OPERATOR_LABELS,
  PROGRAM_TYPES,
  TEXT_OPERATOR_LABELS,
} from './types.ts';
import { t } from '@lingui/core/macro';

// Turns a ConditionClause into a plain, readable line for the "read, then edit"
// view in ConditionGroupEditor.
export function describeConditionClause(clause: ConditionClause): string {
  switch (clause.type) {
    case 'always':
      return t`Always matches`;
    case 'program_type': {
      const pt = PROGRAM_TYPES.find((p) => p.value === clause.value);
      const value = pt ? t(pt.label) : clause.value;
      return `${t(CLAUSE_TYPE_LABELS.program_type)} ${t(COMPARISON_OPERATOR_LABELS[clause.operator])} ${value}`;
    }
    case 'audio_language':
      return `${t(CLAUSE_TYPE_LABELS.audio_language)} ${t(LIST_OPERATOR_LABELS[clause.operator])} ${clause.value}`;
    case 'subtitle_language':
      return `${t(CLAUSE_TYPE_LABELS.subtitle_language)} ${t(LIST_OPERATOR_LABELS[clause.operator])} ${clause.value}`;
    case 'audio_channels':
      return `${t(CLAUSE_TYPE_LABELS.audio_channels)} ${NUMERIC_OPERATOR_LABELS[clause.operator]} ${clause.value}`;
    case 'program_title':
      return `${t(CLAUSE_TYPE_LABELS.program_title)} ${t(TEXT_OPERATOR_LABELS[clause.operator])} "${clause.value}"`;
    case 'show_title':
      return `${t(CLAUSE_TYPE_LABELS.show_title)} ${t(TEXT_OPERATOR_LABELS[clause.operator])} "${clause.value}"`;
    case 'genre':
      return `${t(CLAUSE_TYPE_LABELS.genre)} ${t(LIST_OPERATOR_LABELS[clause.operator])} ${clause.value}`;
    case 'library':
      return `${t(CLAUSE_TYPE_LABELS.library)} ${t(COMPARISON_OPERATOR_LABELS[clause.operator])} ${clause.value || t`(unset)`}`;
  }
}
