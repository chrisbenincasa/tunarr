import { i18n } from '@lingui/core';
import { afterEach, describe, expect, test } from 'vitest';
import { loadCatalog } from '../i18n.ts';
import {
  latenessOptions,
  overflowOptions,
  slotOrderOptions,
} from './slotSchedulerUtil.ts';

describe('slot option labels', () => {
  afterEach(async () => {
    await loadCatalog('en');
  });

  test('lateness labels follow the language chosen after import', async () => {
    await loadCatalog('it');
    expect(latenessOptions.map((opt) => i18n._(opt.description))).toEqual([
      '5 minuti',
      '10 minuti',
      '15 minuti',
      '30 minuti',
      '1 ora',
      '2 ore',
      '4 ore',
      '8 ore',
      'Non consentire',
      'Qualsiasi durata',
    ]);
  });

  test('overflow labels are translated', async () => {
    await loadCatalog('it');
    expect(i18n._(overflowOptions[0].description)).toBe('Non consentire');
    expect(i18n._(overflowOptions[7].description)).toBe('Un elemento in più');
  });

  test('the shuffle ordering has its own translation', async () => {
    await loadCatalog('it');
    expect(
      slotOrderOptions('show').map((opt) => i18n._(opt.description)),
    ).toEqual([
      'Episodio successivo',
      'Casuale (episodi in ordine)',
      'Casuale',
    ]);
  });

  test('English keeps the original labels', async () => {
    await loadCatalog('en');
    expect(i18n._(latenessOptions[4].description)).toBe('1 hour');
    expect(i18n._(slotOrderOptions('show')[2].description)).toBe('Shuffle');
  });
});
