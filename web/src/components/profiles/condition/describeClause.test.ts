import { describe, expect, test } from 'vitest';
import { describeConditionClause } from './describeClause.ts';

describe('describeConditionClause', () => {
  test('formats common clause types as readable lines', () => {
    expect(describeConditionClause({ type: 'always' })).toBe('Always matches');
    expect(
      describeConditionClause({
        type: 'program_type',
        operator: 'eq',
        value: 'movie',
      }),
    ).toContain('Movie');
    expect(
      describeConditionClause({
        type: 'audio_channels',
        operator: 'gte',
        value: 6,
      }),
    ).toContain('≥ 6');
    expect(
      describeConditionClause({
        type: 'audio_language',
        operator: 'in',
        value: 'jpn',
      }),
    ).toContain('jpn');
    expect(
      describeConditionClause({
        type: 'show_title',
        operator: 'contains',
        value: 'Trek',
      }),
    ).toContain('"Trek"');
  });
});
