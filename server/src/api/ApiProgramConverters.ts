import dayjs from '@/util/dayjs.js';
import type {
  Actor,
  Episode,
  Identifier,
  MediaArtwork,
  Movie,
  MusicAlbum,
  MusicArtist,
  MusicTrack,
  MusicVideo,
  OtherVideo,
  ProgramGrouping,
  Season,
  Show,
  Studio,
  TerminalProgram,
} from '@tunarr/types';
import { orderBy } from 'lodash-es';
import type { ProgramGroupingChildCounts } from '../db/interfaces/IProgramDB.ts';
import type { CreditType } from '../db/schema/Credit.ts';
import type {
  CreditWithArtwork,
  MediaSourceWithRelations,
  ProgramGroupingOrmWithRelations,
  ProgramWithRelationsOrm,
} from '../db/schema/derivedTypes.ts';
import type { MediaSourceLibrary } from '../db/schema/MediaSourceLibrary.ts';
import type {
  ProgramGroupingSearchDocument,
  TerminalProgramSearchDocument,
} from '../services/MeilisearchService.ts';
import type { Maybe, Nullable } from '../types/util.ts';
import { isNonEmptyString } from '../util/index.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import { LoggerFactory } from '../util/logging/LoggerFactory.ts';
import { parseAirDate } from '../util/airDate.ts';
import { titleToSortTitle } from '../util/programs.ts';

export class ApiProgramConverters {
  private static _logger?: Logger;
  private static get logger() {
    return (this._logger ??= LoggerFactory.child({
      className: ApiProgramConverters.name,
    }));
  }

  private constructor() {}

  static convertProgram(
    program: ProgramWithRelationsOrm,
    searchDoc: Maybe<TerminalProgramSearchDocument>,
    mediaSource?: MediaSourceWithRelations,
    mediaLibrary?: MediaSourceLibrary,
    parent?: ProgramGroupingOrmWithRelations,
    grandparent?: ProgramGroupingOrmWithRelations,
  ): Nullable<TerminalProgram> {
    if (!program.canonicalId) {
      this.logger.warn(`Program %s doesn't have a canonicalId!`, program.uuid);
    }

    const externalId = program.externalKey;

    if (!externalId && program.sourceType !== 'local') {
      throw new Error('No external Id found');
    }

    const parsed = parseAirDate(program.originalAirDate);
    const releaseDate = parsed ? +parsed : null;
    const year =
      program.year && program.year > 0
        ? program.year
        : (parsed?.year() ?? null);

    const identifiers =
      program.externalIds?.map((eid) => ({
        id: eid.externalKey,
        sourceId: isNonEmptyString(eid.mediaSourceId)
          ? eid.mediaSourceId
          : undefined,
        type: eid.sourceType,
      })) ?? [];

    const uuid = program.uuid;

    if (
      program.sourceType === 'remote_stream' ||
      program.type === 'remote_stream'
    ) {
      return {
        mediaSourceId: program.mediaSourceId ?? '',
        libraryId: program.libraryId ?? '',
        releaseDate,
        releaseDateString: program.originalAirDate,
        externalId: externalId ?? program.externalKey,
        sourceType: 'remote_stream',
        sortTitle: titleToSortTitle(program.title),
        artwork:
          program.artwork?.map(
            (art) =>
              ({
                id: art.uuid,
                type: art.artworkType,
                path: URL.canParse(art.sourcePath) ? art.sourcePath : null,
              }) satisfies MediaArtwork,
          ) ?? [],
        genres: program.genres
          ?.map((g) => g.genre)
          .map((genre) => ({
            name: genre.name,
          })),
        state: program.state,
        uuid,
        identifiers,
        year: year && year > 0 ? year : null,
        title: program.title,
        duration: program.duration,
        canonicalId: program.canonicalId ?? program.uuid,
        tags: program.tags?.map((tag) => tag.tag.tag) ?? searchDoc?.tags ?? [],
        originalTitle: null,
        type: 'remote_stream',
      };
    }

    if (!program.mediaSourceId && !mediaSource) {
      this.logger.warn(
        'Attempted to convert program without mediaSourceId without passing media source.',
      );
      return null;
    } else if (!program.libraryId && !mediaLibrary) {
      this.logger.warn(
        'Attempted to convert program without libraryId without passing media library.',
      );
      return null;
    }

    const base = {
      mediaSourceId: program.mediaSourceId ?? mediaSource!.uuid,
      libraryId: program.libraryId ?? mediaLibrary!.uuid,
      // externalLibraryId: mediaLibrary.externalKey,
      releaseDate: releaseDate,
      releaseDateString: program.originalAirDate,
      externalId: externalId ?? program.externalKey,
      sourceType: program.sourceType,
      sortTitle: titleToSortTitle(program.title),
      artwork:
        program.artwork?.map(
          (art) =>
            ({
              id: art.uuid,
              type: art.artworkType,
              path: URL.canParse(art.sourcePath) ? art.sourcePath : null,
            }) satisfies MediaArtwork,
        ) ?? [],
      genres: program.genres
        ?.map((g) => g.genre)
        .map((genre) => ({
          name: genre.name,
        })),
      state: program.state,
      uuid,
      identifiers,
      year: year && year > 0 ? year : null,
      title: program.title,
      duration: program.duration,
      canonicalId: program.canonicalId ?? '',
      tags: program.tags?.map((tag) => tag.tag.tag) ?? searchDoc?.tags ?? [],
      // Omitted when credits were not loaded, so an empty list always means
      // the program has none.
      actors: program.credits
        ? convertCreditWithArtwork(program.credits, 'cast')
        : undefined,
      writers: program.credits
        ? convertCreditWithArtwork(program.credits, 'writer')
        : undefined,
      directors: program.credits
        ? convertCreditWithArtwork(program.credits, 'director')
        : undefined,
      studios: program.studios?.map(
        (studio) =>
          ({
            uuid: studio.studio.uuid,
            name: studio.studio.name,
          }) satisfies Studio,
      ),
    } satisfies Partial<TerminalProgram>;

    const convertedParent =
      parent && mediaSource && mediaLibrary
        ? ApiProgramConverters.convertProgramGrouping(
            parent,
            undefined,
            undefined,
            mediaSource,
            mediaLibrary,
          )
        : null;
    const convertedGrandparent =
      grandparent && mediaSource && mediaLibrary
        ? ApiProgramConverters.convertProgramGrouping(
            grandparent,
            undefined,
            undefined,
            mediaSource,
            mediaLibrary,
          )
        : null;

    switch (program.type) {
      case 'episode':
        return {
          ...base,
          type: 'episode',
          summary: program.summary,
          originalTitle: null,
          episodeNumber: program.episode ?? 0,
          season:
            convertedParent?.type === 'season' ? convertedParent : undefined,
          show:
            convertedGrandparent?.type === 'show'
              ? convertedGrandparent
              : undefined,
          seasonId: program.seasonUuid,
          showId: program.tvShowUuid,
        } satisfies Episode;
      case 'movie':
        return {
          ...base,
          type: 'movie',
          originalTitle: null,
          plot: program.plot,
          rating: program.rating,
          audienceRating: program.audienceRating,
          criticRating: program.criticRating,
          summary: program.summary,
          tagline: program.tagline,
        } satisfies Movie;
      case 'track':
        return {
          ...base,
          type: 'track',
          originalTitle: null,
          trackNumber: program.episode ?? 0,
          album:
            convertedParent?.type === 'album' ? convertedParent : undefined,
          artist:
            convertedGrandparent?.type === 'artist'
              ? convertedGrandparent
              : undefined,
          albumId: program.albumUuid,
          artistId: program.artistUuid,
        } satisfies MusicTrack;
      case 'other_video':
        return {
          ...base,
          type: 'other_video',
          originalTitle: null,
          summary: program.summary,
          plot: program.plot,
          tagline: program.tagline,
        } satisfies OtherVideo;
      case 'music_video':
        return {
          ...base,
          type: 'music_video',
          originalTitle: null,
        } satisfies MusicVideo;
    }
  }

  static convertProgramGrouping(
    grouping: ProgramGroupingOrmWithRelations,
    doc: Maybe<ProgramGroupingSearchDocument>,
    childCounts: Maybe<ProgramGroupingChildCounts>,
    mediaSource: MediaSourceWithRelations,
    mediaLibrary: MediaSourceLibrary,
  ): Nullable<ProgramGrouping> {
    if (!grouping.canonicalId) {
      this.logger.warn(
        `Grouping %s (type = %s) doesn't have a canonicalId!`,
        grouping.uuid,
        grouping.type,
      );
    }

    const childCount = childCounts?.childCount;
    const grandchildCount = childCounts?.grandchildCount;

    const identifiers = grouping.externalIds.map(
      (eid) =>
        ({
          id: eid.externalKey,
          sourceId: eid.mediaSourceId ?? undefined,
          type: eid.sourceType,
        }) satisfies Identifier,
    );

    const uuid = grouping.uuid;
    const studios =
      grouping?.studios?.map(({ studio }) => ({ name: studio.name })) ?? [];

    const externalId =
      grouping.externalKey ??
      grouping.externalIds.find((eid) => eid.sourceType === mediaSource.type)
        ?.externalKey;

    if (!externalId && mediaSource.type !== 'local') {
      throw new Error(`Program grouping ${grouping.uuid} has no external ID!`);
    }

    const releaseDateObj = grouping.releaseDate
      ? dayjs(grouping.releaseDate)
      : null;

    let year = releaseDateObj?.year();
    if (!year || year <= 0) {
      year = grouping.year ?? undefined;
    }

    const base = {
      sortTitle: '',
      mediaSourceId: mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      // externalLibraryId: mediaLibrary.externalKey,
      releaseDate: releaseDateObj?.valueOf() ?? null,
      releaseDateString: releaseDateObj?.format('YYYY-MM-DD') ?? null,
      externalId: externalId ?? '',
      sourceType: mediaSource.type,
      artwork:
        grouping.artwork?.map(
          (art) =>
            ({
              id: art.uuid,
              type: art.artworkType,
              path: URL.canParse(art.sourcePath) ? art.sourcePath : null,
            }) satisfies MediaArtwork,
        ) ?? [],
      index: grouping.index ?? 0,
      uuid,
      identifiers,
      year: year && year > 0 ? year : null,
      canonicalId: grouping.canonicalId ?? '',
      title: grouping.title,
      summary: grouping.summary,
      plot: grouping.plot,
      tagline: grouping.tagline,
      tags: grouping.tags?.map((tag) => tag.tag.tag) ?? doc?.tags ?? [],
      genres: grouping.genres?.map(({ genre }) => ({ name: genre.name })) ?? [],
      actors: convertCreditWithArtwork(grouping.credits ?? [], 'cast'),
    } satisfies Partial<ProgramGrouping>;

    switch (grouping.type) {
      case 'season':
        return {
          ...base,
          type: 'season',
          studios,
          childCount,
          grandchildCount,
        } satisfies Season;
      case 'show':
        return {
          ...base,
          type: 'show',
          studios,
          childCount,
          grandchildCount,
          rating: grouping.rating,
        } satisfies Show;
      case 'album':
        return {
          ...base,
          type: 'album',
          childCount,
          grandchildCount,
        } satisfies MusicAlbum;
      case 'artist':
        return {
          ...base,
          type: 'artist',
          childCount,
          grandchildCount,
        } satisfies MusicArtist;
    }
  }
}

function convertCreditWithArtwork(
  credits: CreditWithArtwork[],
  creditType: CreditType,
) {
  return orderBy(
    credits.filter((credit) => credit.type === creditType),
    (credit, idx) => credit.index ?? idx,
    'asc',
  ).map((credit, index) => {
    const maybeThumbPath = credit.artwork?.find(
      (art) => art.artworkType === 'thumbnail',
    )?.sourcePath;
    const thumb =
      maybeThumbPath && URL.canParse(maybeThumbPath) ? maybeThumbPath : null;
    return {
      uuid: credit.uuid,
      name: credit.name,
      order: index,
      role: credit.role,
      thumb,
    } satisfies Actor;
  });
}
