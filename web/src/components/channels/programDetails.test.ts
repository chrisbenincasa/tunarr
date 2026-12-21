import { loadCatalog } from '@/i18n.ts';
import type { TvGuideProgram } from '@tunarr/types';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { programDetails } from './ChannelNowPlayingCard.tsx';

const airing = { start: 0, stop: 60_000, isPaused: false, duration: 60_000 };

const flex = {
  ...airing,
  type: 'flex',
  title: 'Flex',
} satisfies TvGuideProgram;

const redirect = {
  ...airing,
  type: 'redirect',
  channel: 'channel-2',
  channelNumber: 2,
  channelName: 'News',
} satisfies TvGuideProgram;

// A custom show item whose program details didn't load.
const customWithoutProgram = {
  ...airing,
  type: 'custom',
  id: 'program-1',
  customShowId: 'show-1',
  index: 0,
} satisfies TvGuideProgram;

describe('programDetails', () => {
  test('names flex, redirect and custom items in English', () => {
    expect(programDetails(flex).title).toBe('Flex');
    expect(programDetails(redirect).title).toBe('Redirect to channel 2');
    expect(programDetails(customWithoutProgram).title).toBe('Custom');
  });

  describe('in Italian', () => {
    beforeEach(async () => {
      await loadCatalog('it');
    });

    afterEach(async () => {
      await loadCatalog('en');
    });

    test('translates the redirect and custom titles', () => {
      expect(programDetails(redirect).title).toBe('Reindirizza al canale 2');
      expect(programDetails(customWithoutProgram).title).toBe('Personalizzato');
    });
  });
});
