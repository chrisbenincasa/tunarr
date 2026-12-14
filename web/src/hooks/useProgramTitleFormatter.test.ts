import type { ContentProgram } from '@tunarr/types';
import { describe, expect, test } from 'vitest';
import { formatContentTitle } from './useProgramTitleFormatter.ts';

describe('formatContentTitle', () => {
  test('returns the title for remote_stream programs', () => {
    const program: ContentProgram['program'] = {
      uuid: 'e6faac3a-04f1-4e62-bcb6-e3f20c211744',
      type: 'remote_stream',
      sourceType: 'remote_stream',
      title: 'My Live Stream',
      sortTitle: 'My Live Stream',
      originalTitle: null,
      year: null,
      releaseDate: null,
      releaseDateString: null,
      duration: 1_800_000,
      mediaSourceId: '',
      libraryId: '',
      canonicalId: 'e6faac3a-04f1-4e62-bcb6-e3f20c211744',
      externalId: 'e6faac3a-04f1-4e62-bcb6-e3f20c211744',
      identifiers: [],
      tags: [],
      artwork: [],
      state: 'ok',
    };

    expect(formatContentTitle(program)).toBe('My Live Stream');
  });
});
