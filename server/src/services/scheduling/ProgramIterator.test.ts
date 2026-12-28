import { describe, expect, test } from 'vitest';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import { getProgramOrderer } from './ProgramIterator.ts';
import { ContentProgramOrderedIterator } from './ProgramOrdereredIterator.ts';
import {
  filterProgramsBySeason,
  type SlotSchedulerProgram,
} from './slotSchedulerUtil.ts';

function makeEpisode(
  uuid: string,
  opts: {
    seasonIndex?: number;
    seasonNumber?: number;
    episode?: number;
  } = {},
): SlotSchedulerProgram {
  return {
    ...createFakeProgramOrm({
      uuid,
      title: uuid,
      type: 'episode',
      duration: 60_000,
      episode: opts.episode ?? null,
      seasonNumber: opts.seasonNumber ?? null,
      season:
        opts.seasonIndex !== undefined
          ? {
              uuid: `season-${opts.seasonIndex}`,
              type: 'season',
              title: `Season ${opts.seasonIndex}`,
              index: opts.seasonIndex,
              mediaSourceId: null,
              externalKey: null,
              sourceType: 'plex',
              createdAt: 0,
              updatedAt: 0,
              libraryId: 'lib',
              year: null,
              summary: null,
              plot: null,
              tagline: null,
              ratingKey: null,
              icon: null,
              parentUuid: null,
              grandparentUuid: null,
              artistUuid: null,
              showUuid: null,
              releaseDate: null,
              releaseDateString: null,
            }
          : null,
    }),
    parentFillerLists: [],
    parentCustomShows: [],
    parentSmartCollections: [],
  };
}

describe('programOrdererNext', () => {
  test('orders Season 0 specials by episode number instead of collapsing to 0', () => {
    const orderer = getProgramOrderer('next');

    const s0e3 = makeEpisode('s0e3', { seasonIndex: 0, episode: 3 });
    const s0e1 = makeEpisode('s0e1', { seasonIndex: 0, episode: 1 });
    const s0e2 = makeEpisode('s0e2', { seasonNumber: 0, episode: 2 });
    const s1e1 = makeEpisode('s1e1', { seasonIndex: 1, episode: 1 });

    expect(orderer(s0e1)).toBe(1);
    expect(orderer(s0e2)).toBe(2);
    expect(orderer(s0e3)).toBe(3);
    expect(orderer(s1e1)).toBe(100_001);

    const asc = new ContentProgramOrderedIterator(
      [s0e3, s1e1, s0e1, s0e2],
      orderer,
      true,
    );
    const ascIds = Array.from({ length: 4 }, () => {
      const curr = asc.current();
      asc.next();
      return curr?.id;
    });
    expect(ascIds).toEqual(['s0e1', 's0e2', 's0e3', 's1e1']);

    const desc = new ContentProgramOrderedIterator(
      [s0e3, s1e1, s0e1, s0e2],
      orderer,
      false,
    );
    const descIds = Array.from({ length: 4 }, () => {
      const curr = desc.current();
      desc.next();
      return curr?.id;
    });
    expect(descIds).toEqual(['s1e1', 's0e3', 's0e2', 's0e1']);
  });
});

describe('filterProgramsBySeason', () => {
  const s0ViaIndex = makeEpisode('s0-idx', { seasonIndex: 0, episode: 1 });
  const s0ViaNumber = makeEpisode('s0-num', { seasonNumber: 0, episode: 2 });
  const s1 = makeEpisode('s1', { seasonIndex: 1, episode: 1 });
  const s2 = makeEpisode('s2', { seasonNumber: 2, episode: 1 });
  const missingSeason = makeEpisode('missing', {});
  const all = [s0ViaIndex, s0ViaNumber, s1, s2, missingSeason];

  test('returns all programs when both filters are empty', () => {
    expect(filterProgramsBySeason(all, {}).map((p) => p.uuid)).toEqual([
      's0-idx',
      's0-num',
      's1',
      's2',
      'missing',
    ]);
  });

  test('seasonFilter includes Season 0 via season.index or seasonNumber and drops missing metadata', () => {
    expect(
      filterProgramsBySeason(all, { seasonFilter: [0] }).map((p) => p.uuid),
    ).toEqual(['s0-idx', 's0-num']);

    expect(
      filterProgramsBySeason(all, { seasonFilter: [0, 2] }).map((p) => p.uuid),
    ).toEqual(['s0-idx', 's0-num', 's2']);
  });

  test('seasonExcludeFilter excludes Season 0 while preserving episodes without season metadata', () => {
    expect(
      filterProgramsBySeason(all, { seasonExcludeFilter: [0] }).map(
        (p) => p.uuid,
      ),
    ).toEqual(['s1', 's2', 'missing']);
  });

  test('seasonFilter and seasonExcludeFilter combine cleanly', () => {
    expect(
      filterProgramsBySeason(all, {
        seasonFilter: [0, 1, 2],
        seasonExcludeFilter: [0, 2],
      }).map((p) => p.uuid),
    ).toEqual(['s1']);
  });
});
