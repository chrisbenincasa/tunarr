import type {
  CreateCustomShowData,
  CreateCustomShowResponse,
  GetApiTranscodeConfigsResponse,
  PostApiFillerListsData,
  PostApiFillerListsResponse,
  PostApiSmartCollectionsData,
  PostApiSmartCollectionsResponse,
} from '../../web/src/generated/types.gen.ts';
import { api } from '../fixture/api.ts';
import type { LibraryProgram } from '../fixture/seed.ts';
import {
  addLocalSource,
  contentItem,
  createChannel,
  newChannel,
  waitForPrograms,
} from '../fixture/seed.ts';
import {
  MOVIES,
  MOVIES_DIR,
  SHORTS,
  SHORTS_DIR,
  SHOWS,
  SHOWS_DIR,
} from './media.ts';

export type DemoIds = {
  channelIds: Record<'cinema' | 'tv' | 'cartoons' | 'horror', string>;
  moviesLibraryId: string;
  fillerListId: string;
  customShowId: string;
  transcodeConfigId: string;

  // For slot schedules, which reference shows and need their episode IDs.
  shows: Record<'hillbillies' | 'loneRanger', DemoShow>;
};

type DemoShow = { showId: string; programIds: string[] };

function demoShow(episodes: LibraryProgram[]): DemoShow {
  const [first] = episodes;
  const showId =
    first?.program.type === 'episode' ? first.program.show?.uuid : undefined;
  if (!showId) {
    throw new Error('Demo show has no scanned episodes');
  }
  return { showId, programIds: episodes.map((p) => p.id) };
}

const HORROR = new Set(
  MOVIES.filter((m) => m.genre === 'Horror').map((m) => m.title),
);

// Lineups follow catalog order, so channels don't open on the same movie.
function inCatalogOrder(programs: LibraryProgram[]) {
  const rank = new Map(MOVIES.map((m, i) => [m.title, i]));
  return programs
    .slice()
    .sort(
      (a, b) =>
        (rank.get(a.program.title) ?? 0) - (rank.get(b.program.title) ?? 0),
    );
}

function episodesOf(programs: LibraryProgram[], show: string) {
  return programs
    .filter(
      (p) => p.program.type === 'episode' && p.program.show?.title === show,
    )
    .sort((a, b) => {
      const ea = a.program.type === 'episode' ? a.program.episodeNumber : 0;
      const eb = b.program.type === 'episode' ? b.program.episodeNumber : 0;
      return (ea ?? 0) - (eb ?? 0);
    });
}

export async function seedDemo(): Promise<DemoIds> {
  const moviesSourceId = await addLocalSource('Movies', 'movies', MOVIES_DIR);
  const showsSourceId = await addLocalSource('TV Shows', 'shows', SHOWS_DIR);
  const shortsSourceId = await addLocalSource(
    'Shorts',
    'other_videos',
    SHORTS_DIR,
  );

  const episodeCount = SHOWS.reduce((n, s) => n + s.episodes.length, 0);
  const movies = await waitForPrograms(moviesSourceId, MOVIES.length);
  const episodes = await waitForPrograms(showsSourceId, episodeCount);
  const shorts = await waitForPrograms(shortsSourceId, SHORTS.length);

  const [transcodeConfig] = await api<GetApiTranscodeConfigsResponse>(
    'GET',
    '/transcode_configs',
  );
  if (transcodeConfig === undefined) {
    throw new Error('Server started without a default transcode config');
  }

  const fillerList = await api<PostApiFillerListsResponse>(
    'POST',
    '/filler-lists',
    {
      name: 'Classic Shorts',
      programs: shorts.programs.filter((p) => p.duration > 5 * 60_000),
    } satisfies PostApiFillerListsData['body'],
  );
  await api<PostApiFillerListsResponse>('POST', '/filler-lists', {
    name: 'Station Breaks',
    programs: shorts.programs.filter((p) => p.duration <= 5 * 60_000),
  } satisfies PostApiFillerListsData['body']);

  const loneRanger = episodesOf(episodes.programs, 'The Lone Ranger');
  const customShow = await api<CreateCustomShowResponse>(
    'POST',
    '/custom-shows',
    {
      name: 'Western Nights',
      programs: loneRanger.map((p) => ({
        type: 'content',
        id: p.id,
        duration: p.duration,
      })),
      syncMediaSourceId: null,
      syncMediaSourceType: null,
      syncExternalPlaylistId: null,
    } satisfies CreateCustomShowData['body'],
  );

  await api<PostApiSmartCollectionsResponse>('POST', '/smart_collections', {
    name: 'Horror Movies',
    filterString: 'type:movie AND genre:Horror',
    keywords: '',
  } satisfies PostApiSmartCollectionsData['body']);

  const sortedMovies = inCatalogOrder(movies.programs);
  const cinema = await createChannel(
    newChannel(1, 'Classic Cinema', transcodeConfig.id, fillerList.id),
    sortedMovies.map(contentItem),
  );

  const hillbillies = episodesOf(episodes.programs, 'The Beverly Hillbillies');
  const tvLineup = [...hillbillies, ...loneRanger];
  const tv = await createChannel(
    newChannel(2, 'Golden Age TV', transcodeConfig.id),
    tvLineup.map(contentItem),
  );

  const cartoons = await createChannel(
    newChannel(3, 'Saturday Cartoons', transcodeConfig.id),
    episodesOf(episodes.programs, 'Superman').map(contentItem),
  );

  const horror = await createChannel(
    newChannel(4, 'Midnight Horror', transcodeConfig.id),
    sortedMovies.filter((p) => HORROR.has(p.program.title)).map(contentItem),
  );

  await api('PUT', '/system/onboarding', { complete: true });

  return {
    channelIds: {
      cinema: cinema.id,
      tv: tv.id,
      cartoons: cartoons.id,
      horror: horror.id,
    },
    moviesLibraryId: movies.libraryId,
    fillerListId: fillerList.id,
    customShowId: customShow.id,
    transcodeConfigId: transcodeConfig.id,
    shows: {
      hillbillies: demoShow(hillbillies),
      loneRanger: demoShow(loneRanger),
    },
  };
}
