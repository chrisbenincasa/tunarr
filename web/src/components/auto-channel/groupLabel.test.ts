import { loadCatalog } from '@/i18n.ts';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { groupLabel } from './groupLabel.ts';

describe('groupLabel', () => {
  test('numbers the group in English', () => {
    expect(groupLabel(3)).toBe('Group 3');
  });
});

describe('groupLabel in Italian', () => {
  beforeEach(async () => {
    await loadCatalog('it');
  });

  afterEach(async () => {
    await loadCatalog('en');
  });

  test('numbers the group in Italian', () => {
    expect(groupLabel(3)).toBe('Gruppo 3');
  });
});
