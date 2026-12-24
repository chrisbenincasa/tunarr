import { describe, expect, test, vi } from 'vitest';
import type { TagRepo } from '../db/TagRepo.ts';
import { MeilisearchService } from './MeilisearchService.ts';

function createHarness(tagRepo?: Partial<TagRepo>) {
  const addDocuments = vi.fn((_docs: unknown[]) =>
    Promise.resolve({ taskUid: 1 }),
  );
  const updateDocuments = vi.fn((_docs: unknown[]) =>
    Promise.resolve({ taskUid: 2 }),
  );
  const waitForTask = vi.fn(() => Promise.resolve({ status: 'succeeded' }));

  const service = Object.create(
    MeilisearchService.prototype,
  ) as MeilisearchService;
  Object.defineProperty(service, 'logger', {
    value: { error: vi.fn(), warn: vi.fn(), debug: vi.fn(), info: vi.fn() },
  });
  Object.defineProperty(service, 'tagRepoFactory', {
    value: () =>
      ({
        getCollectionTagsByProgramIds: vi.fn().mockResolvedValue(new Map()),
        getCollectionTagsByGroupingIds: vi.fn().mockResolvedValue(new Map()),
        ...tagRepo,
      }) as unknown as TagRepo,
  });
  vi.spyOn(service, 'client').mockReturnValue({
    index: () => ({ addDocuments, updateDocuments }),
    tasks: { waitForTask },
  } as unknown as ReturnType<MeilisearchService['client']>);

  return { service, addDocuments, updateDocuments };
}

function makeMovie(uuid: string, tags: string[] = []) {
  return {
    type: 'movie' as const,
    uuid,
    title: 'Iron Man',
    sortTitle: 'iron man',
    duration: 7560000,
    releaseDate: '2008-05-02',
    year: 2008,
    summary: null,
    plot: null,
    tagline: null,
    rating: 'PG-13',
    genres: [],
    actors: [],
    directors: [],
    writers: [],
    studios: [],
    tags,
    identifiers: [],
    libraryId: 'library-1',
    mediaSourceId: 'source-1',
    createdAt: null,
  } as unknown as Parameters<MeilisearchService['indexMovie']>[0][number];
}

function makeShow(uuid: string, tags: string[] = []) {
  return {
    type: 'show' as const,
    uuid,
    releaseDate: null,
    year: 2021,
    summary: null,
    plot: null,
    tagline: null,
    title: 'Loki',
    sortTitle: 'loki',
    rating: null,
    genres: [],
    actors: [],
    libraryId: 'library-1',
    mediaSourceId: 'source-1',
    identifiers: [],
    tags,
    studios: [],
    createdAt: null,
  } as unknown as Parameters<MeilisearchService['indexShow']>[0];
}

function makeEpisode(
  uuid: string,
  seasonUuid: string,
  showUuid: string,
  opts?: {
    episodeTags?: string[];
    seasonTags?: string[];
    showTags?: string[];
  },
) {
  return {
    type: 'episode' as const,
    uuid,
    title: 'Glorious Purpose',
    sortTitle: 'glorious purpose',
    duration: 3000000,
    episodeNumber: 1,
    releaseDate: '2021-06-09',
    year: 2021,
    summary: null,
    plot: null,
    rating: null,
    genres: [],
    actors: [],
    directors: [],
    writers: [],
    studios: [],
    tags: opts?.episodeTags ?? [],
    identifiers: [],
    libraryId: 'library-1',
    mediaSourceId: 'source-1',
    createdAt: null,
    season: {
      uuid: seasonUuid,
      type: 'season' as const,
      title: 'Season 1',
      index: 1,
      year: 2021,
      identifiers: [],
      genres: [],
      studios: [],
      tags: opts?.seasonTags ?? [],
      show: {
        uuid: showUuid,
        type: 'show' as const,
        title: 'Loki',
        year: 2021,
        rating: 'TV-14',
        identifiers: [],
        genres: [],
        studios: [],
        tags: opts?.showTags ?? [],
      },
    },
  } as unknown as Parameters<MeilisearchService['indexEpisodes']>[0][number];
}

describe('MeilisearchService collection tag preservation', () => {
  test('indexMovie merges existing collection tags with media tags and deduplicates', async () => {
    const getCollectionTagsByProgramIds = vi
      .fn()
      .mockResolvedValue(
        new Map([['movie-1', ['Marvel Cinematic Universe', 'SharedLabel']]]),
      );
    const { service, addDocuments } = createHarness({
      getCollectionTagsByProgramIds,
    });

    await service.indexMovie([makeMovie('movie-1', ['SharedLabel', '4K'])]);

    expect(getCollectionTagsByProgramIds).toHaveBeenCalledWith(['movie-1']);
    const doc = addDocuments.mock.calls.at(0)?.[0].at(0) as {
      id: string;
      tags: string[];
    };
    expect(doc.tags).toEqual([
      'SharedLabel',
      '4K',
      'Marvel Cinematic Universe',
    ]);
  });

  test('indexShow preserves collection tags on the show grouping document', async () => {
    const getCollectionTagsByGroupingIds = vi
      .fn()
      .mockResolvedValue(new Map([['show-1', ['Marvel Cinematic Universe']]]));
    const { service, addDocuments } = createHarness({
      getCollectionTagsByGroupingIds,
    });

    await service.indexShow(makeShow('show-1', ['Sci-Fi']));

    expect(getCollectionTagsByGroupingIds).toHaveBeenCalledWith(['show-1']);
    const doc = addDocuments.mock.calls.at(0)?.[0].at(0) as {
      id: string;
      tags: string[];
    };
    expect(doc.tags).toEqual(['Sci-Fi', 'Marvel Cinematic Universe']);
  });

  test('indexEpisodes preserves collection tags on episode, parent season, and grandparent show', async () => {
    const getCollectionTagsByProgramIds = vi
      .fn()
      .mockResolvedValue(new Map([['ep-1', ['EpisodeCollection']]]));
    const getCollectionTagsByGroupingIds = vi.fn().mockResolvedValue(
      new Map([
        ['season-1', ['SeasonCollection']],
        ['show-1', ['Marvel Cinematic Universe']],
      ]),
    );
    const { service, addDocuments } = createHarness({
      getCollectionTagsByProgramIds,
      getCollectionTagsByGroupingIds,
    });

    await service.indexEpisodes([
      makeEpisode('ep-1', 'season-1', 'show-1', {
        episodeTags: ['MediaEpTag'],
        seasonTags: [],
        showTags: ['MediaShowTag'],
      }),
    ]);

    expect(getCollectionTagsByProgramIds).toHaveBeenCalledWith(['ep-1']);
    expect(getCollectionTagsByGroupingIds).toHaveBeenCalledWith([
      'season-1',
      'show-1',
    ]);
    const doc = addDocuments.mock.calls.at(0)?.[0].at(0) as {
      id: string;
      tags: string[];
      parent: { tags: string[] };
      grandparent: { tags: string[] };
    };
    expect(doc.tags).toEqual(['MediaEpTag', 'EpisodeCollection']);
    expect(doc.parent.tags).toEqual(['SeasonCollection']);
    expect(doc.grandparent.tags).toEqual([
      'MediaShowTag',
      'Marvel Cinematic Universe',
    ]);
  });
});
