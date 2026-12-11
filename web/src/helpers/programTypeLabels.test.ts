import { i18n } from '@lingui/core';
import { beforeAll, describe, expect, test } from 'vitest';
import { loadCatalog } from '../i18n.ts';
import { ProgramTypeLabels } from './programTypeLabels.ts';

describe('ProgramTypeLabels', () => {
  beforeAll(async () => {
    await loadCatalog('en');
  });

  test('labels remote streams', () => {
    expect(i18n._(ProgramTypeLabels.remote_stream)).toBe('Remote Stream');
  });
});
