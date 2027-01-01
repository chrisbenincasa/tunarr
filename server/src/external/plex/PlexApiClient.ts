import { MediaSourceType } from '@/db/schema/base.js';
import type { MediaSourceLibrary } from '@/db/schema/MediaSourceLibrary.js';
import type { Nilable, Nullable } from '@/types/util.js';
import { type Maybe } from '@/types/util.js';
import dayjs from '@/util/dayjs.js';
import {
  caughtErrorToError,
  isDefined,
  isNonEmptyString,
  zipWithIndex,
} from '@/util/index.js';
import { getTunarrVersion } from '@/util/version.js';
import { PlexClientIdentifier } from '@tunarr/shared/constants';
import { seq } from '@tunarr/shared/util';
import type {
  Actor,
  Collection,
  Director,
  Library,
  MediaArtwork,
  MediaChapter,
  NamedEntity,
  Playlist,
  ProgramOrFolder,
  Writer,
} from '@tunarr/types';
import type { MediaSourceStatus, PagedResult } from '@tunarr/types/api';
import type {
  PlexEpisode as ApiPlexEpisode,
  PlexMovie as ApiPlexMovie,
  PlexMusicAlbum as ApiPlexMusicAlbum,
  PlexMusicArtist as ApiPlexMusicArtist,
  PlexMusicTrack as ApiPlexMusicTrack,
  PlexTvSeason as ApiPlexTvSeason,
  PlexTvShow as ApiPlexTvShow,
  PlexActor,
  PlexJoinItem,
  PlexLibraryCollection,
  PlexMediaAudioStream,
  PlexMediaContainerMetadata,
  PlexMediaContainerResponse,
  PlexMediaNoCollectionOrPlaylist,
  PlexMediaSubtitleStream,
  PlexMediaVideoStream,
  PlexTerminalMedia,
} from '@tunarr/types/plex';
import {
  isPlexItemOrGrouping,
  PlexContainerStatsSchema,
  type PlexDvr,
  type PlexDvrsResponse,
  PlexEpisodeMediaContainerResponseSchema,
  PlexFilterMediaContainerResponseSchema,
  PlexGenericMediaContainerResponseSchema,
  PlexLibrariesResponseSchema,
  PlexLibraryCollectionMediaContainerResponseSchema,
  type PlexMedia,
  PlexMediaContainerResponseSchema,
  PlexMediaNoCollectionPlaylist,
  PlexMediaNoCollectionPlaylistResponse,
  PlexMetadataIdentitySchema,
  type PlexMetadataResponse,
  PlexMovieMediaContainerResponseSchema,
  PlexMusicAlbumMediaContainerResponseSchema,
  PlexMusicArtistMediaContainerResponseSchema,
  PlexMusicTrackMediaContainerResponseSchema,
  PlexPlaylistMediaContainerResponseSchema,
  PlexRawMetadataContainerResponseSchema,
  type PlexResource,
  PlexResourcesResponseSchema,
  PlexTagResultSchema,
  PlexTvSeasonMediaContainerResponseSchema,
  PlexTvShowMediaContainerResponseSchema,
  PlexUserSchema,
} from '@tunarr/types/plex';
import {
  type AxiosRequestConfig,
  isAxiosError,
  type RawAxiosRequestHeaders,
} from 'axios';
import { XMLParser } from 'fast-xml-parser';
import {
  compact,
  filter,
  find,
  first,
  forEach,
  isEmpty,
  isError,
  isNil,
  isUndefined,
  map,
  maxBy,
  orderBy,
  sortBy,
} from 'lodash-es';
import { match, P } from 'ts-pattern';
import { v4 } from 'uuid';
import z from 'zod/v4';
import type { PageParams } from '../../db/interfaces/IChannelDB.ts';
import type { ArtworkType } from '../../db/schema/Artwork.ts';
import { ProgramType } from '../../db/schema/Program.ts';
import { ProgramGroupingType } from '../../db/schema/ProgramGrouping.ts';
import type { Canonicalizer } from '../../services/Canonicalizer.ts';
import type { WrappedError } from '../../types/errors.ts';
import type {
  MediaItem,
  MediaStream,
  PlexAlbum,
  PlexArtist,
  PlexEpisode,
  PlexItem,
  PlexMovie,
  PlexOtherVideo,
  PlexSeason,
  PlexShow,
  PlexTrack,
} from '../../types/Media.js';
import { Result } from '../../types/result.ts';
import { parsePlexGuid } from '../../util/externalIds.ts';
import iterators from '../../util/iterator.ts';
import { parseReleaseDate, titleToSortTitle } from '../../util/programs.ts';
import type { ApiClientOptions } from '../BaseApiClient.js';
import { QueryError, type QueryResult } from '../BaseApiClient.js';
import { MediaSourceApiClient } from '../MediaSourceApiClient.ts';
import { PlexRequestRedacter } from './PlexRequestRedacter.ts';

const PlexHeaders = {
  'X-Plex-Product': 'Tunarr',
  'X-Plex-Client-Identifier': PlexClientIdentifier,
};

type PlexTypes = {
  [ProgramType.Movie]: PlexMovie;
  [ProgramGroupingType.Show]: PlexShow;
  [ProgramGroupingType.Season]: PlexSeason;
  [ProgramType.Episode]: PlexEpisode;
  [ProgramGroupingType.Artist]: PlexArtist;
  [ProgramGroupingType.Album]: PlexAlbum;
  [ProgramType.Track]: PlexTrack;
};

export type PlexApiClientFactory = (opts: ApiClientOptions) => PlexApiClient;

export class PlexApiClient extends MediaSourceApiClient<PlexTypes> {
  protected redacter = new PlexRequestRedacter();

  constructor(
    private canonicalizer: Canonicalizer<PlexMedia>,
    opts: ApiClientOptions,
  ) {
    super({
      ...opts,
      extraHeaders: {
        ...PlexHeaders,
        'X-Plex-Version': getTunarrVersion(),
        'X-Plex-Token': opts.mediaSource.accessToken,
      },
      queueOpts: {
        concurrency: 5,
        interval: dayjs.duration({ seconds: 1 }),
      },
    });
  }

  get serverName() {
    return this.options.mediaSource.name;
  }

  get serverId() {
    return this.options.mediaSource.uuid;
  }

  getFullUrl(path: string): string {
    const url = super.getFullUrl(path);
    const parsed = new URL(url);
    parsed.searchParams.set(
      'X-Plex-Token',
      this.options.mediaSource.accessToken,
    );
    return parsed.toString();
  }

  // TODO: make all callers use this
  private async doGetResult<T extends PlexMediaContainerMetadata>(
    path: string,
    config: Partial<Omit<AxiosRequestConfig, 'method' | 'url'>> = {},
  ): Promise<QueryResult<T>> {
    const req: AxiosRequestConfig = {
      method: 'get',
      url: path,
      headers: config.headers,
    };

    if (this.options.mediaSource.accessToken === '') {
      throw new Error(
        'No Plex token provided. Please use the SignIn method or provide a X-Plex-Token in the Plex constructor.',
      );
    }

    try {
      const res = await this.doRequest<PlexMediaContainerResponse<T>>(req);
      if (isUndefined(res?.MediaContainer)) {
        this.logger.error(
          {
            mediaSourceId: this.options.mediaSource.uuid,
            path,
            responseType: typeof res,
          },
          'Expected MediaContainer in Plex response',
        );
        return this.makeErrorResult('parse_error');
      }

      return this.makeSuccessResult(res?.MediaContainer);
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 404) {
        return this.makeErrorResult('not_found');
      }

      const error = caughtErrorToError(err);

      return this.makeErrorResult('generic_request_error', error.message);
    }
  }

  // We're just keeping the old contract here right now...
  async doGetPath<T extends PlexMediaContainerMetadata>(
    path: string,
    optionalHeaders: RawAxiosRequestHeaders = {},
  ): Promise<Maybe<T>> {
    const result = await this.doGetResult<T>(path, {
      headers: optionalHeaders,
    });

    return result.orUndefined();
  }

  async getFilters(key: string) {
    return await this.doTypeCheckedGet(
      `/library/sections/${key}/all`,
      PlexFilterMediaContainerResponseSchema,
      {
        params: {
          includeMeta: '1',
          includeAdvanced: '1',
          'X-Plex-Container-Start': 0,
          'X-Plex-Container-Size': 0,
        },
      },
    ).then((res) => res.map((d) => d.MediaContainer));
  }

  async getTags(libraryKey: string, itemKey: string) {
    return await this.doTypeCheckedGet(
      `/library/sections/${libraryKey}/${itemKey}`,
      PlexTagResultSchema,
    );
  }

  getMovieLibraryContents(
    libraryId: string,
    pageSize: number = 50,
  ): AsyncIterable<PlexMovie> {
    return this.iterateChildItems(
      libraryId,
      PlexMovieMediaContainerResponseSchema,
      (movie, library) => this.plexMovieInjection(movie, library),
      pageSize,
    );
  }

  getTvShowLibraryContents(
    libraryId: string,
    pageSize: number = 50,
  ): AsyncGenerator<PlexShow> {
    return this.iterateChildItems(
      libraryId,
      PlexTvShowMediaContainerResponseSchema,
      (show, library) => this.plexShowInjection(show, library),
      pageSize,
    );
  }

  getShowSeasons(tvShowKey: string, pageSize: number = 50) {
    return this.iterateChildItems(
      tvShowKey,
      PlexTvSeasonMediaContainerResponseSchema,
      (season, library) => this.plexSeasonInjection(season, library),
      pageSize,
      `/library/metadata/${tvShowKey}/children`,
    );
  }

  getSeasonEpisodes(
    _: string,
    tvSeasonKey: string,
    pageSize: number = 50,
    materializeFull: boolean = false,
  ): AsyncIterable<PlexEpisode> {
    return this.iterateChildItems(
      tvSeasonKey,
      PlexEpisodeMediaContainerResponseSchema,
      (ep, library) => this.plexEpisodeInjection(ep, library),
      pageSize,
      `/library/metadata/${tvSeasonKey}/children`,
      materializeFull ? (ep) => this.getEpisode(ep.ratingKey) : undefined,
    );
  }

  getMusicLibraryContents(
    libraryId: string,
    pageSize: number = 50,
  ): AsyncIterable<PlexArtist> {
    return this.iterateChildItems(
      libraryId,
      PlexMusicArtistMediaContainerResponseSchema,
      (artist, library) => this.plexMusicArtistInjection(artist, library),
      pageSize,
    );
  }

  getArtistAlbums(
    artistKey: string,
    pageSize: number = 50,
  ): AsyncIterable<PlexAlbum> {
    return this.iterateChildItems(
      artistKey,
      PlexMusicAlbumMediaContainerResponseSchema,
      (album, library) => this.plexAlbumInjection(album, library),
      pageSize,
      `/library/metadata/${artistKey}/children`,
    );
  }

  getAlbumTracks(
    albumKey: string,
    pageSize: number = 50,
  ): AsyncIterable<PlexTrack> {
    return this.iterateChildItems(
      albumKey,
      PlexMusicTrackMediaContainerResponseSchema,
      (track, library) => this.plexTrackInjection(track, library),
      pageSize,
      `/library/metadata/${albumKey}/children`,
    );
  }

  async getMusicArtist(key: string): Promise<QueryResult<PlexArtist>> {
    const queryResult = await this.getItemMetadataInternal(
      key,
      PlexMusicArtistMediaContainerResponseSchema,
    );

    return queryResult.flatMap((artist) =>
      this.findLibraryFromPlexMedia(artist)
        .flatMap((library) => this.plexMusicArtistInjection(artist, library))
        .mapError((e) => QueryError.genericQueryError(e.message)),
    );
  }

  async getMusicAlbum(key: string): Promise<QueryResult<PlexAlbum>> {
    const queryResult = await this.getItemMetadataInternal(
      key,
      PlexMusicAlbumMediaContainerResponseSchema,
    );

    return queryResult.flatMap((album) =>
      this.findLibraryFromPlexMedia(album)
        .flatMap((library) => this.plexAlbumInjection(album, library))
        .mapError((e) => QueryError.genericQueryError(e.message)),
    );
  }

  async getMusicTrack(key: string): Promise<QueryResult<PlexTrack>> {
    const queryResult = await this.getItemMetadataInternal(
      key,
      PlexMusicTrackMediaContainerResponseSchema,
    );

    return queryResult.flatMap((track) =>
      this.findLibraryFromPlexMedia(track)
        .flatMap((library) => this.plexTrackInjection(track, library))
        .mapError((e) => QueryError.genericQueryError(e.message)),
    );
  }

  private async *iterateChildItems<OutType, ItemType extends PlexMedia>(
    libraryId: string,
    schema: z.ZodType<PlexMetadataResponse<ItemType>>,
    converter: (
      item: ItemType,
      libraryId: MediaSourceLibrary,
    ) => Result<OutType>,
    pageSize: number = 50,
    key: string = `/library/sections/${libraryId}/all`,
    materializeFull: Maybe<
      (item: ItemType) => Promise<QueryResult<OutType>>
    > = undefined,
  ): AsyncGenerator<OutType> {
    const count = await this.getChildCount(key);
    if (count.isFailure()) {
      throw count.error;
    }

    const totalPages = Math.ceil(count.get() / pageSize);
    for (let page = 0; page <= totalPages; page++) {
      const chunkResult = await this.doTypeCheckedGet(key, schema, {
        params: {
          'X-Plex-Container-Size': pageSize,
          'X-Plex-Container-Start': page * pageSize,
        },
      });

      if (chunkResult.isFailure()) {
        throw chunkResult.error;
      }

      const mediaContainer = chunkResult.get().MediaContainer;
      const responseLibraryId = mediaContainer.librarySectionID?.toString();
      for (const item of mediaContainer.Metadata ?? []) {
        const externalLibraryId =
          (isPlexItemOrGrouping(item)
            ? item.librarySectionID?.toString()
            : undefined) ??
          responseLibraryId ??
          libraryId;
        const library = this.findLibraryFromPlexMedia(item, externalLibraryId);

        if (library.isFailure()) {
          this.logger.warn(
            'Could not find matching library for Plex library ID %s. Try resyncing Plex libraries.',
            externalLibraryId,
          );
          continue;
        }

        let converted: Result<OutType>;
        if (materializeFull) {
          const materialized = await materializeFull(item);
          if (materialized.isFailure()) {
            this.logger.warn(
              materialized.error,
              'Failed to materialize full child item: %s',
              item.ratingKey,
            );
            continue;
          }
          converted = materialized;
        } else {
          converted = converter(item, library.get());
        }

        if (converted.isFailure()) {
          this.logger.warn(
            converted.error,
            'Failed to convert Plex API item %s',
            item.ratingKey,
          );
          continue;
        }

        yield converted.get();
      }
    }

    return;
  }

  async getLibrariesRaw() {
    return this.doTypeCheckedGet(
      '/library/sections',
      PlexLibrariesResponseSchema,
    );
  }

  async getLibraries() {
    const result = await this.getLibrariesRaw();
    return result.mapPure((data) =>
      data.MediaContainer.Directory.map(
        (lib) =>
          ({
            type: 'library',
            externalId: lib.key,
            locations:
              lib.Location?.map((loc) => ({
                type: 'local',
                path: loc.path,
              })) ?? [],
            sourceType: 'plex',
            title: lib.title,
            uuid: v4(), // May get replaced later if we have a match
          }) satisfies Library,
      ),
    );
  }

  async getLibraryCollections(
    libraryId: string,
    paging?: PageParams,
  ): Promise<QueryResult<PagedResult<Collection[]>>> {
    const pageParams = paging
      ? {
          'X-Plex-Container-Start': paging.offset,
          'X-Plex-Container-Size': paging.limit,
        }
      : {};
    const result = await this.doTypeCheckedGet(
      `/library/sections/${libraryId}/collections`,
      PlexLibraryCollectionMediaContainerResponseSchema,
      {
        params: {
          ...pageParams,
        },
      },
    );

    return result.flatMapPure<PagedResult<Collection[]>>((data) => {
      const library = this.options.mediaSource.libraries.find(
        (lib) => lib.externalKey === libraryId,
      );
      if (!library) {
        return this.makeErrorResult(
          'generic_request_error',
          `Could not find matching library in DB for key = ${libraryId}`,
        );
      }

      const collections = (data.MediaContainer.Metadata ?? []).map(
        (collection) => this.plexCollectionInject(library, collection),
      );

      return this.makeSuccessResult({
        size: collections.length,
        result: collections,
        total:
          data.MediaContainer.totalSize ??
          (isNil(paging?.offset) ? collections.length : 0),
        offset: paging?.offset,
      });
    });
  }

  private plexCollectionInject(
    library: MediaSourceLibrary,
    collection: PlexLibraryCollection,
  ): Collection {
    if (!collection.childCount) {
      this.logger.warn(
        {
          mediaSourceId: this.options.mediaSource.uuid,
          libraryId: library.uuid,
          ratingKey: collection.ratingKey,
          title: collection.title,
          subtype: collection.subtype,
          childCount: collection.childCount,
        },
        'Found Plex collection without childCount/subtype',
      );
    }
    return {
      type: 'collection',
      externalId: collection.ratingKey,
      libraryId: library.uuid,
      mediaSourceId: this.options.mediaSource.uuid,
      title: collection.title,
      uuid: v4(),
      sourceType: MediaSourceType.Plex,
      childCount: collection.childCount,
      childType: collection.subtype,
    };
  }

  getAllLibraryCollections(libraryId: string): AsyncGenerator<Collection> {
    const library = this.options.mediaSource.libraries.find(
      (lib) => lib.externalKey === libraryId,
    );
    if (!library) {
      throw new Error(
        `Could not find matching library in DB for key = ${libraryId}`,
      );
    }

    return this.iterateChildItems(
      libraryId,
      PlexLibraryCollectionMediaContainerResponseSchema,
      (item, library) =>
        Result.success(this.plexCollectionInject(library, item)),
      50,
      `/library/sections/${libraryId}/collections`,
    );
  }

  getCollectionItems(
    libraryId: string,
    collectionId: string,
  ): AsyncGenerator<ProgramOrFolder> {
    return this.iterateChildItems(
      libraryId,
      PlexMediaContainerResponseSchema,
      (item, library): Result<ProgramOrFolder> => {
        switch (item.type) {
          case 'movie':
            return this.plexMovieInjection(item, library);
          case 'show':
            return this.plexShowInjection(item, library);
          case 'artist':
            return this.plexMusicArtistInjection(item, library);
          case 'episode':
            return this.plexEpisodeInjection(item, library);
          case 'season':
          case 'album':
          case 'track':
          case 'playlist':
          case 'collection':
            return Result.failure(
              `Found collection with unsupported child: ${JSON.stringify(item)}`,
            );
        }
      },
      50,
      `/library/collections/${collectionId}/children`,
    );
  }

  async getLibraryCount(libraryId: string) {
    return this.getChildCount(`/library/sections/${libraryId}/all`);
  }

  async getItemChildCount(key: string) {
    return this.getChildCount(`/library/metadata/${key}/children`);
  }

  async getPlaylists(
    libraryId?: string,
    paging?: PageParams,
  ): Promise<QueryResult<PagedResult<Playlist[]>>> {
    const params = {};

    if (paging) {
      params['X-Plex-Container-Start'] = paging.offset;
      params['X-Plex-Container-Size'] = paging.limit;
    }

    if (libraryId) {
      params['sectionID'] = libraryId;
      params['type'] = '15';
    }

    const result = await this.doTypeCheckedGet(
      '/playlists',
      PlexPlaylistMediaContainerResponseSchema,
      {
        params,
      },
    );

    return result.mapPure((data) => {
      const playlists = (data.MediaContainer.Metadata ?? [])
        .filter((playlist) => playlist.playlistType !== 'photo')
        .map(
          (playlist) =>
            ({
              externalId: playlist.ratingKey,
              libraryId: '',
              mediaSourceId: this.options.mediaSource.uuid,
              sourceType: this.options.mediaSource.type,
              title: playlist.title,
              type: 'playlist',
              uuid: v4(),
              childCount: playlist.leafCount,
            }) satisfies Playlist,
        );

      return {
        result: playlists,
        size: playlists.length,
        total: data.MediaContainer.totalSize ?? playlists.length,
        offset: paging?.offset,
      };
    });
  }

  getResources() {
    return this.doTypeCheckedGet('/resources', PlexResourcesResponseSchema, {
      baseURL: 'https://plex.tv/api/v2',
    });
  }

  private getChildCount(key: string) {
    return this.doTypeCheckedGet(key, PlexContainerStatsSchema, {
      params: {
        'X-Plex-Container-Size': 0,
        'X-Plex-Container-Start': 0,
      },
    }).then((result) =>
      result.map(
        (stats) => stats.MediaContainer.totalSize ?? stats?.MediaContainer.size,
      ),
    );
  }

  private async getItemMetadataInternal<ItemType>(
    key: string,
    schema: z.ZodType<PlexMetadataResponse<ItemType>>,
  ): Promise<QueryResult<ItemType>> {
    const responseResult = await this.doTypeCheckedGet(
      `/library/metadata/${key}`,
      schema,
      {
        params: {
          includeMarkers: 1,
          includeChapters: 1,
          includeChildren: 1,
          includeLoudnessRamps: 1,
          includeExtras: 1,
        },
      },
    );

    return responseResult
      .flatMap<ItemType>((parsedResponse) => {
        const media = first(parsedResponse.MediaContainer.Metadata);
        if (!isUndefined(media)) {
          return this.makeSuccessResult<ItemType>(media);
        }
        this.logger.error(
          'Could not extract Metadata object for Plex media, key = %s',
          key,
        );
        return this.makeErrorResult('parse_error');
      })
      .mapError((e) =>
        QueryError.isQueryError(e)
          ? e
          : QueryError.genericQueryError(e.message),
      );
  }

  async getItemMetadataRaw(key: string): Promise<QueryResult<PlexMedia>> {
    return this.getItemMetadataInternal(key, PlexMediaContainerResponseSchema);
  }

  async getItemMetadata(key: string): Promise<Result<ProgramOrFolder>> {
    const rawResponse = await this.getItemMetadataRaw(key);
    return rawResponse.flatMap((media) => {
      return this.findLibraryFromPlexMedia(media).flatMap(
        (library): Result<ProgramOrFolder> => {
          switch (media.type) {
            case 'movie':
              return this.plexMovieInjection(media, library);
            case 'episode':
              return this.plexEpisodeInjection(media, library);
            case 'show':
              return this.plexShowInjection(media, library);
            case 'season':
              return this.plexSeasonInjection(media, library);
            case 'album':
              return this.plexAlbumInjection(media, library);
            case 'artist':
              return this.plexMusicArtistInjection(media, library);
            case 'track':
              return this.plexTrackInjection(media, library);
            case 'collection':
              throw new Error('Collections are not supported in this call');
            case 'playlist':
              throw new Error('Playlists are not supported in this call');
          }
        },
      );
    });
  }

  async getMovie(key: string): Promise<QueryResult<PlexMovie>> {
    return this.getMediaOfType(
      key,
      PlexMovieMediaContainerResponseSchema,
      (movie, library) => this.plexMovieInjection(movie, library),
    );
  }

  async getVideo(key: string): Promise<QueryResult<PlexOtherVideo>> {
    return this.getMediaOfType(
      key,
      PlexMediaNoCollectionPlaylistResponse,
      (video, library) => {
        if (video.type !== 'movie' || video.subtype !== 'clip') {
          return this.makeErrorResult(
            'generic_request_error',
            `Got unexpected Plex item of type ${video.type} (subtype = ${video.type === 'movie' ? video.subtype : 'none'})`,
          );
        }
        return this.plexOtherVideoInjection(video, library);
      },
    );
  }

  async getShow(externalKey: string): Promise<QueryResult<PlexShow>> {
    return this.getMediaOfType(
      externalKey,
      PlexTvShowMediaContainerResponseSchema,
      (show, library) => this.plexShowInjection(show, library),
    );
  }

  private async getMediaOfType<
    ItemType extends PlexMediaNoCollectionOrPlaylist,
    OutType,
  >(
    externalKey: string,
    schema: z.ZodType<PlexMetadataResponse<ItemType>>,
    converter: (
      plexItem: ItemType,
      library: MediaSourceLibrary,
    ) => Result<OutType>,
  ): Promise<QueryResult<OutType>> {
    const queryResult = await this.getItemMetadataInternal(externalKey, schema);
    return queryResult.flatMap((show) => {
      return this.findLibraryFromPlexMedia(show).flatMap((library) =>
        converter(show, library).ifNil(
          QueryError.create(
            'generic_request_error',
            `Could not convert Plex show ID = ${externalKey}`,
          ),
        ),
      );
    });
  }

  private findLibraryFromPlexMedia(
    media: PlexMedia,
    libraryId?: string,
  ): QueryResult<MediaSourceLibrary> {
    libraryId ??= isPlexItemOrGrouping(media)
      ? media.librarySectionID?.toString()
      : undefined;
    if (!isNonEmptyString(libraryId)) {
      return this.makeErrorResult(
        'generic_request_error',
        `Missing librarySectionID for Plex ${media.type} ID = ${media.ratingKey}`,
      );
    }

    const library = this.findMatchingLibrary(libraryId);

    if (!library) {
      return this.makeErrorResult(
        'generic_request_error',
        `Could not find matching library for Plex library ID ${libraryId}. Try syncing your libraries!`,
      );
    }

    return this.makeSuccessResult(library);
  }

  async getSeason(key: string): Promise<QueryResult<PlexSeason>> {
    return this.getMediaOfType(
      key,
      PlexTvSeasonMediaContainerResponseSchema,
      (season, library) => this.plexSeasonInjection(season, library),
    );
  }

  async getEpisode(key: string): Promise<QueryResult<PlexEpisode>> {
    return this.getMediaOfType(
      key,
      PlexEpisodeMediaContainerResponseSchema,
      (episode, library) => this.plexEpisodeInjection(episode, library),
    );
  }

  async search(
    key: string,
    pageParam: Maybe<{ offset: number; limit: number }>,
    searchParam: Maybe<string>,
    parent: Maybe<string>,
  ): Promise<Result<PagedResult<PlexItem[]>>> {
    const mediaSourceId = this.options.mediaSource.uuid;
    if (!mediaSourceId) {
      return Result.forError(
        new Error('Cannot request this resource without a mediaSourceId'),
      );
    }

    const plexQuery = new URLSearchParams();

    if (!isUndefined(pageParam)) {
      plexQuery.set('X-Plex-Container-Start', pageParam.offset.toString());
      plexQuery.set('X-Plex-Container-Size', pageParam.limit.toString());
    }

    // We cannot search when scoped to a parent
    if (isEmpty(parent)) {
      // HACK for now
      forEach(searchParam?.split('&'), (keyval) => {
        const idx = keyval.lastIndexOf('=');
        if (idx !== -1) {
          plexQuery.append(keyval.substring(0, idx), keyval.substring(idx + 1));
        }
      });
    }

    const path = match(parent)
      .with('collection', () => `/library/collections/${key}/children`)
      .with('playlist', () => `/playlists/${key}/items`)
      .with(P.nonNullable, () => {
        plexQuery.append('excludeAllLeaves', '1');
        return `/library/metadata/${key}/children`;
      })
      .otherwise(() => `/library/sections/${key}/all`);

    const result = await this.doTypeCheckedGet(
      path,
      PlexMediaNoCollectionPlaylistResponse,
      {
        params: plexQuery.entries().reduce(
          (acc, [key, val]) => {
            acc[key] = val;
            return acc;
          },
          {} as Record<string, string>,
        ),
      },
    );

    return result.map((data) => {
      const items = seq.collect(data.MediaContainer.Metadata, (m) =>
        this.convertPlexResponse(
          m,
          m.librarySectionID?.toString() ??
            data.MediaContainer.librarySectionID?.toString(),
        ),
      );

      return {
        total: data.MediaContainer.totalSize ?? -1,
        result: items,
        size: items.length,
      };
    });
  }

  async getItemChildren(
    key: string,
    itemType: 'item' | 'collection' | 'playlist',
  ): Promise<Result<ProgramOrFolder[]>> {
    const mediaSourceId = this.options.mediaSource.uuid;
    if (!mediaSourceId) {
      return Result.forError(
        new Error('Cannot request this resource without a mediaSourceId'),
      );
    }

    let path: string;
    switch (itemType) {
      case 'collection':
        path = `/library/collections/${key}/children`;
        break;
      case 'playlist':
        path = `/playlists/${key}/items`;
        break;
      case 'item':
        path = `/library/metadata/${key}/children`;
        break;
    }

    const pageSize = 50;
    // Bounds a server that ignores X-Plex-Container-Start and therefore never
    // hands back an empty page.
    const maxPages = 1_000;
    const allItems: ProgramOrFolder[] = [];
    let offset = 0;
    let page = 0;
    // Only ever set from totalSize. The container's `size` is the size of the
    // page, so treating it as the total stops after one page.
    let totalSize: number | undefined;

    for (; page < maxPages; page++) {
      const response = await this.doTypeCheckedGet(
        path,
        PlexRawMetadataContainerResponseSchema,
        {
          params: {
            includeChapters: 1,
            includeMarkers: 1,
            includeElements: [
              'Media',
              'Part',
              'Stream',
              'Genre',
              'Rating',
              'Collection',
              'Director',
              'Writer',
              'Role',
              'Producer',
            ].join(','),
            'X-Plex-Container-Start': offset,
            'X-Plex-Container-Size': pageSize,
          },
        },
      );

      // Returning the pages gathered so far would silently truncate the
      // listing, which callers cannot distinguish from a genuinely shorter
      // one. Custom show sync overwrites its contents with what it gets back,
      // so a truncated result destroys programming.
      if (response.isFailure()) {
        this.logger.error(
          response.error,
          'Failed to fetch page at offset %d for %s after collecting %d item(s); failing rather than returning a truncated listing',
          offset,
          path,
          allItems.length,
        );
        return Result.forError(response.error);
      }

      const data = response.get();
      totalSize ??= data.MediaContainer.totalSize;

      const metadata = data.MediaContainer.Metadata ?? [];
      // Terminates the listing when totalSize is absent, and guards against a
      // totalSize larger than what the server will actually serve.
      if (metadata.length === 0) {
        break;
      }

      allItems.push(
        ...seq.collect(metadata, (raw) => {
          const parsed = PlexMediaNoCollectionPlaylist.safeParse(raw);
          if (!parsed.success) {
            const identity = PlexMetadataIdentitySchema.safeParse(raw);
            this.logger.warn(
              'Dropping unsupported Plex item from %s (ratingKey=%s, type=%s, title=%s). Tunarr cannot model this item type. Issues: %s',
              path,
              identity.data?.ratingKey ?? '<unknown>',
              identity.data?.type ?? '<unknown>',
              identity.data?.title ?? '<unknown>',
              z.prettifyError(parsed.error),
            );
            return null;
          }

          const item = parsed.data;
          return this.convertPlexResponse(
            item,
            item.librarySectionID?.toString() ??
              data.MediaContainer.librarySectionID?.toString(),
          );
        }),
      );

      // Advance by what the server actually returned rather than by what was
      // requested: a short page means the next item starts before
      // offset + pageSize, and skipping ahead would drop the difference.
      // Note this counts raw entries, not converted ones — entries filtered
      // out above (unmodeled types, unsynced libraries) still occupy a
      // position in the server's listing.
      offset += metadata.length;

      // When the server reports a total we page exactly and skip the extra
      // request that empty-page detection would otherwise cost.
      if (totalSize !== undefined && offset >= totalSize) {
        break;
      }
    }

    if (page === maxPages) {
      this.logger.error(
        'Stopped paginating %s after %d pages (%d items collected). The server may be ignoring X-Plex-Container-Start.',
        path,
        maxPages,
        allItems.length,
      );
    }

    return Result.success(allItems);
  }

  getOtherVideosLibraryContents(
    parentId: string,
  ): AsyncIterable<PlexOtherVideo> {
    const generator = this.iterateChildItems(
      parentId,
      PlexMediaNoCollectionPlaylistResponse,
      (item, lib) => {
        if (item.type !== 'movie' || item.subtype !== 'clip') {
          return Result.success(null);
        }
        return this.plexOtherVideoInjection(item, lib);
      },
    );
    return iterators.compact(generator);
  }

  private convertPlexResponse(
    item: z.infer<typeof PlexMediaNoCollectionPlaylist>,
    externalLibraryId: Maybe<string>,
  ): Nullable<PlexItem> {
    const library = externalLibraryId
      ? this.findMatchingLibrary(externalLibraryId)
      : null;
    if (!library) {
      this.logger.debug(
        'Dropping Plex item %s (type=%s) — no matching library for librarySectionID=%s. Ensure the library is synced in Tunarr.',
        item.ratingKey,
        item.type,
        externalLibraryId ?? '<missing>',
      );
      return null;
    }

    let result: Result<PlexItem>;
    switch (item.type) {
      case 'album':
        result = this.plexAlbumInjection(item, library);
        break;
      case 'artist':
        result = this.plexMusicArtistInjection(item, library);
        break;
      case 'episode':
        result = this.plexEpisodeInjection(item, library);
        break;
      case 'season':
        result = this.plexSeasonInjection(item, library);
        break;
      case 'show':
        result = this.plexShowInjection(item, library);
        break;
      case 'movie':
        result = this.plexMovieInjection(item, library);
        break;
      case 'track':
        result = this.plexTrackInjection(item, library);
        break;
    }
    if (result.isFailure()) {
      this.logger.warn(
        {
          err: result.error,
          mediaSourceId: this.options.mediaSource.uuid,
          libraryId: library.uuid,
          ratingKey: item.ratingKey,
          itemType: item.type,
          title: item.title,
        },
        'Unable to convert Plex item',
      );
      return null;
    }
    return result.get();
  }

  async getSubtitles(key: string): Promise<QueryResult<string>> {
    try {
      const subtitlesResult = await this.doGet<string>({
        url: key,
      });

      return this.makeSuccessResult(subtitlesResult);
    } catch (e) {
      const err = caughtErrorToError(e);
      return this.makeErrorResult('generic_request_error', err.message);
    }
  }

  async checkServerStatus(): Promise<MediaSourceStatus> {
    try {
      const result = await this.doTypeCheckedGet(
        '/',
        PlexGenericMediaContainerResponseSchema,
      );

      if (result.isFailure()) {
        throw result.error;
      } else if (isUndefined(result)) {
        // Parse error - indicates that the URL is probably not a Plex server
        return {
          healthy: false,
          status: 'bad_response',
        };
      }

      return {
        healthy: true,
      };
    } catch (err) {
      return {
        healthy: false,
        status: this.getHealthStatus(err),
      } satisfies MediaSourceStatus;
    }
  }

  async getUser() {
    return this.doTypeCheckedGet('/api/v2/user', PlexUserSchema, {
      baseURL: 'https://clients.plex.tv',
    });
  }

  async getDvrs() {
    try {
      const result = await this.doGetPath<PlexDvrsResponse>('/livetv/dvrs');
      return result?.Dvr ?? [];
    } catch (err) {
      this.logger.error(
        {
          err,
          mediaSourceId: this.options.mediaSource.uuid,
          mediaSourceName: this.options.mediaSource.name,
        },
        'GET /livetv/dvrs failed',
      );
      throw err;
    }
  }

  async refreshGuide(_dvrs?: PlexDvr[]) {
    const dvrs = !isUndefined(_dvrs) ? _dvrs : await this.getDvrs();
    if (!dvrs) {
      throw new Error('Could not retrieve Plex DVRs');
    }

    for (const dvr of dvrs) {
      await this.doPost({ url: `/livetv/dvrs/${dvr.key}/reloadGuide` });
    }
  }

  async getDevices(): Promise<Maybe<PlexTvDevicesResponse>> {
    const response = await this.doRequest<string>({
      method: 'get',
      baseURL: 'https://plex.tv',
      url: '/devices.xml',
    });

    if (isError(response)) {
      this.logger.error(
        {
          err: response,
          mediaSourceId: this.options.mediaSource.uuid,
          mediaSourceName: this.options.mediaSource.name,
          url: 'https://plex.tv/devices.xml',
        },
        'Failed to fetch Plex devices',
      );
      return;
    }

    const parsed = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
    }).parse(response) as PlexTvDevicesResponse;
    return parsed;
  }

  getThumbUrl(opts: {
    itemKey: string;
    width?: number;
    height?: number;
    upscale?: string;
    imageType: 'poster' | 'background';
  }) {
    return PlexApiClient.getImageUrl({
      uri: this.options.mediaSource.uri,
      accessToken: this.options.mediaSource.accessToken,
      itemKey: opts.itemKey,
      width: opts.width,
      height: opts.height,
      upscale: opts.upscale,
      imageType: opts.imageType,
    });
  }

  protected override preRequestValidate<T>(
    req: AxiosRequestConfig,
  ): Maybe<QueryResult<T>> {
    if (isEmpty(this.options.mediaSource.accessToken)) {
      return Result.failure(
        QueryError.create(
          'no_access_token',
          'No Plex token provided. Please use the SignIn method or provide a X-Plex-Token in the Plex constructor.',
        ),
      );
    }
    return super.preRequestValidate(req);
  }

  static getImageUrl(opts: {
    uri: string;
    accessToken: string;
    itemKey: string;
    width?: number;
    height?: number;
    upscale?: string;
    imageType: 'poster' | 'background';
  }): string {
    const {
      uri,
      accessToken,
      itemKey,
      width,
      height,
      upscale,
      imageType = 'poster',
    } = opts;
    const cleanKey = itemKey.replaceAll(/\/library\/metadata\//g, '');
    let path: string;
    switch (imageType) {
      case 'poster':
        path = 'thumb';
        break;
      case 'background':
        path = 'art';
        break;
    }

    let thumbUrl: URL;
    const key = `/library/metadata/${cleanKey}/${path}?X-Plex-Token=${accessToken}`;
    if (isUndefined(height) || isUndefined(width)) {
      thumbUrl = new URL(`${uri}${key}`);
    } else {
      thumbUrl = new URL(`${uri}/photo/:/transcode`);
      thumbUrl.searchParams.append('url', key);
      thumbUrl.searchParams.append('X-Plex-Token', accessToken);
      thumbUrl.searchParams.append('width', width.toString());
      thumbUrl.searchParams.append('height', height.toString());
      thumbUrl.searchParams.append('upscale', (upscale ?? '1').toString());
    }
    return thumbUrl.toString();
  }

  private plexShowInjection(
    plexShow: ApiPlexTvShow,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexShow> {
    const artwork: MediaArtwork[] = compact([
      this.plexArtworkInject(plexShow.thumb, 'poster'),
      this.plexArtworkInject(plexShow.art, 'banner'),
    ]);

    const releaseDate = parseReleaseDate(plexShow.originallyAvailableAt);

    return Result.success({
      uuid: v4(),
      canonicalId: this.canonicalizer.getCanonicalId(plexShow),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      sourceType: MediaSourceType.Plex,
      title: plexShow.title,
      type: ProgramGroupingType.Show,
      year: plexShow.year ?? releaseDate?.year() ?? null,
      releaseDate: releaseDate?.valueOf() ?? null,
      releaseDateString: releaseDate?.format() ?? null,
      actors: plexActorInject(plexShow.Role),
      genres: plexJoinItemInject(plexShow.Genre),
      countries: plexJoinItemInject(plexShow.Country),
      collections: plexJoinItemInject(plexShow.Collection),
      plot: plexShow.summary ?? null,
      studios: isNonEmptyString(plexShow.studio)
        ? [{ name: plexShow.studio }]
        : [],
      rating: plexShow.contentRating ?? null,
      audienceRating: plexShow.audienceRating ?? null,
      criticRating: null,
      summary: null,
      tagline: plexShow.tagline ?? null,
      identifiers: [
        {
          type: 'plex',
          id: plexShow.ratingKey,
          sourceId: this.options.mediaSource.uuid,
        },
        {
          type: 'plex-guid',
          id: plexShow.guid,
        },
        ...seq.collect(plexShow.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      tags: plexShow.Label?.map((label) => label.tag) ?? [],
      externalId: plexShow.ratingKey,
      childCount: plexShow.childCount,
      grandchildCount: plexShow.leafCount,
      sortTitle: titleToSortTitle(plexShow.title),
      artwork,
    } satisfies PlexShow);
  }

  private plexSeasonInjection(
    plexSeason: ApiPlexTvSeason,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexSeason> {
    return Result.success({
      uuid: v4(),
      canonicalId: this.canonicalizer.getCanonicalId(plexSeason),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      sourceType: MediaSourceType.Plex,
      title: plexSeason.title,
      sortTitle: titleToSortTitle(plexSeason.title),
      type: ProgramGroupingType.Season,
      index: plexSeason.index ?? 1, // Not great
      releaseDate: null,
      releaseDateString: null,
      plot: plexSeason.summary ?? null,
      studios: isNonEmptyString(plexSeason.parentStudio)
        ? [{ name: plexSeason.parentStudio }]
        : [],
      summary: null,
      tagline: null,
      year: plexSeason.parentYear ?? null,
      identifiers: [
        {
          type: 'plex',
          id: plexSeason.ratingKey,
          sourceId: this.options.mediaSource.uuid,
        },
        {
          type: 'plex-guid',
          id: plexSeason.guid,
        },
        ...seq.collect(plexSeason.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      tags: plexSeason.Label?.map((label) => label.tag) ?? [],
      externalId: plexSeason.ratingKey,
      childCount: plexSeason.leafCount,
      artwork: compact([
        this.plexArtworkInject(plexSeason.thumb, 'poster'),
        this.plexArtworkInject(plexSeason.art, 'banner'),
      ]),
      show: plexSeason.parentRatingKey
        ? ({
            sortTitle: plexSeason.parentTitle
              ? titleToSortTitle(plexSeason.parentTitle)
              : '',
            externalId: plexSeason.parentRatingKey,
            identifiers: compact([
              plexSeason.parentRatingKey
                ? {
                    id: plexSeason.parentRatingKey,
                    type: 'plex',
                    sourceId: this.options.mediaSource.uuid,
                  }
                : null,
              plexSeason.parentGuid
                ? {
                    id: plexSeason.parentGuid,
                    type: 'plex-guid',
                  }
                : null,
            ]),
            mediaSourceId: this.options.mediaSource.uuid,
            libraryId: mediaLibrary.uuid,
            plot: null,
            releaseDate: null,
            releaseDateString: null,
            studios: [],
            sourceType: 'plex',
            title: plexSeason.parentTitle ?? '',
            summary: null,
            tagline: null,
            tags: [],
            uuid: v4(),
            type: 'show',
            year: null,
            canonicalId: '???',
            genres: [],
            actors: [],
            rating: null,
            artwork: compact([
              this.plexArtworkInject(plexSeason.parentThumb, 'poster'),
            ]),
          } satisfies PlexShow)
        : undefined,
    } satisfies PlexSeason);
  }

  private plexEpisodeInjection(
    plexEpisode: ApiPlexEpisode,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexEpisode> {
    if (isNil(plexEpisode.duration) || plexEpisode.duration <= 0) {
      return Result.forError(
        new Error(
          `Plex episode ID = ${plexEpisode.ratingKey} has invalid duration.`,
        ),
      );
    }

    if (isNil(plexEpisode.Media) || isEmpty(plexEpisode.Media)) {
      return Result.forError(
        new Error(
          `Plex episode ID = ${plexEpisode.ratingKey} has no Media streams`,
        ),
      );
    }

    const releaseDate = parseReleaseDate(plexEpisode.originallyAvailableAt);

    const episode: PlexEpisode = {
      uuid: v4(),
      canonicalId: this.canonicalizer.getCanonicalId(plexEpisode),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      type: ProgramType.Episode,
      sourceType: MediaSourceType.Plex,
      title: plexEpisode.title,
      sortTitle: titleToSortTitle(plexEpisode.title),
      originalTitle: null,
      year: releaseDate?.year() ?? null,
      summary: plexEpisode.summary ?? null,
      duration: plexEpisode.duration,
      actors: plexActorInject(plexEpisode.Role),
      directors: plexDirectorInject(plexEpisode.Director),
      writers: plexWriterInject(plexEpisode.Writer),
      episodeNumber: plexEpisode.index ?? 0,
      mediaItem: this.plexMediaStreamsInject(
        plexEpisode.ratingKey,
        plexEpisode,
      ).getOrElse(() => emptyMediaItem(plexEpisode)),
      genres: [],
      releaseDate: releaseDate?.valueOf() ?? null,
      releaseDateString: releaseDate?.format() ?? null,
      studios: [],
      identifiers: [
        {
          id: plexEpisode.ratingKey,
          type: 'plex',
          sourceId: this.options.mediaSource.uuid,
        },
        {
          id: plexEpisode.guid,
          type: 'plex-guid',
        },
        ...seq.collect(plexEpisode.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      tags: plexEpisode.Label?.map((label) => label.tag) ?? [],
      externalId: plexEpisode.ratingKey,
      artwork: compact([
        this.plexArtworkInject(plexEpisode.thumb, 'poster'),
        this.plexArtworkInject(plexEpisode.art, 'banner'),
      ]),
      state: 'ok',
      season: plexEpisode.parentRatingKey
        ? {
            externalId: plexEpisode.parentRatingKey,
            identifiers: compact([
              plexEpisode.parentRatingKey
                ? {
                    id: plexEpisode.parentRatingKey,
                    type: 'plex',
                    sourceId: this.options.mediaSource.uuid,
                  }
                : null,
              plexEpisode.parentGuid
                ? {
                    id: plexEpisode.parentGuid,
                    type: 'plex-guid',
                  }
                : null,
            ]),
            index: plexEpisode.parentIndex ?? 0,
            mediaSourceId: this.options.mediaSource.uuid,
            libraryId: mediaLibrary.uuid,
            plot: null,
            releaseDate: null,
            releaseDateString: null,
            studios: [],
            sourceType: 'plex',
            title: plexEpisode.parentTitle ?? '',
            sortTitle: plexEpisode.parentTitle
              ? titleToSortTitle(plexEpisode.parentTitle)
              : '',
            summary: null,
            tagline: null,
            tags: [],
            uuid: v4(),
            type: 'season',
            year: null,
            canonicalId: '???',
            artwork: compact([
              this.plexArtworkInject(plexEpisode.parentThumb, 'poster'),
            ]),
            show: plexEpisode.grandparentRatingKey
              ? ({
                  externalId: plexEpisode.grandparentRatingKey,
                  identifiers: compact([
                    plexEpisode.grandparentRatingKey
                      ? {
                          id: plexEpisode.grandparentRatingKey,
                          type: 'plex',
                          sourceId: this.options.mediaSource.uuid,
                        }
                      : null,
                    plexEpisode.grandparentGuid
                      ? {
                          id: plexEpisode.grandparentGuid,
                          type: 'plex-guid',
                        }
                      : null,
                  ]),
                  mediaSourceId: this.options.mediaSource.uuid,
                  libraryId: mediaLibrary.uuid,
                  plot: null,
                  releaseDate: null,
                  releaseDateString: null,
                  studios: [],
                  sourceType: 'plex',
                  title: plexEpisode.grandparentTitle ?? '',
                  sortTitle: plexEpisode.grandparentTitle
                    ? titleToSortTitle(plexEpisode.grandparentTitle)
                    : '',
                  summary: null,
                  tagline: null,
                  tags: [],
                  uuid: v4(),
                  type: 'show',
                  year: null,
                  canonicalId: '???',
                  genres: [],
                  actors: [],
                  rating: null,
                  artwork: compact([
                    this.plexArtworkInject(
                      plexEpisode.grandparentThumb,
                      'poster',
                    ),
                    this.plexArtworkInject(
                      plexEpisode.grandparentArt,
                      'banner',
                    ),
                  ]),
                } satisfies PlexShow)
              : undefined,
          }
        : undefined,
    };

    return Result.success(episode);
  }

  private plexMovieInjection(
    plexMovie: ApiPlexMovie,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexMovie> {
    if (isNil(plexMovie.duration) || plexMovie.duration <= 0) {
      return Result.forError(
        new Error(
          `Plex movie ID = ${plexMovie.ratingKey} has invalid duration.`,
        ),
      );
    }

    if (isNil(plexMovie.Media) || isEmpty(plexMovie.Media)) {
      return Result.forError(
        new Error(
          `Plex movie ID = ${plexMovie.ratingKey} has no Media streams`,
        ),
      );
    }

    const studios = isNonEmptyString(plexMovie.studio)
      ? [{ name: plexMovie.studio }]
      : [];

    const releaseDate = parseReleaseDate(plexMovie.originallyAvailableAt);

    return Result.success({
      uuid: v4(),
      type: ProgramType.Movie,
      canonicalId: this.canonicalizer.getCanonicalId(plexMovie),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      externalLibraryId: mediaLibrary.externalKey,
      sourceType: MediaSourceType.Plex,
      title: plexMovie.title,
      sortTitle: titleToSortTitle(plexMovie.title),
      originalTitle: null,
      year: plexMovie.year ?? releaseDate?.year() ?? null,
      releaseDate: releaseDate?.valueOf() ?? null,
      releaseDateString: releaseDate?.format() ?? null,
      mediaItem: this.plexMediaStreamsInject(
        plexMovie.ratingKey,
        plexMovie,
      ).getOrElse(() => emptyMediaItem(plexMovie)),
      duration: plexMovie.duration,
      actors: plexActorInject(plexMovie.Role),
      directors: plexDirectorInject(plexMovie.Director),
      writers: plexWriterInject(plexMovie.Writer),
      studios,
      genres: plexMovie.Genre?.map(({ tag }) => ({ name: tag })) ?? [],
      countries: plexJoinItemInject(plexMovie.Country),
      collections: plexJoinItemInject(plexMovie.Collection),
      summary: plexMovie.summary ?? null,
      plot: null,
      tagline: plexMovie.tagline ?? null,
      rating: plexMovie.contentRating ?? null,
      audienceRating: plexMovie.audienceRating ?? null,
      criticRating: plexMovie.rating ?? null,
      tags: plexMovie.Label?.map((label) => label.tag) ?? [],
      externalId: plexMovie.ratingKey,
      identifiers: [
        {
          id: plexMovie.ratingKey,
          type: 'plex',
          sourceId: this.options.mediaSource.uuid,
        },
        {
          id: plexMovie.guid,
          type: 'plex-guid',
        },
        ...seq.collect(plexMovie.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      artwork: compact([
        this.plexArtworkInject(plexMovie.thumb, 'poster'),
        this.plexArtworkInject(plexMovie.art, 'banner'),
      ]),
      state: 'ok',
    });
  }

  private plexOtherVideoInjection(
    plexClip: ApiPlexMovie,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexOtherVideo> {
    if (isNil(plexClip.duration) || plexClip.duration <= 0) {
      return Result.forError(
        new Error(
          `Plex movie ID = ${plexClip.ratingKey} has invalid duration.`,
        ),
      );
    }

    if (isNil(plexClip.Media) || isEmpty(plexClip.Media)) {
      return Result.forError(
        new Error(`Plex movie ID = ${plexClip.ratingKey} has no Media streams`),
      );
    }

    const studios = isNonEmptyString(plexClip.studio)
      ? [{ name: plexClip.studio }]
      : [];

    const releaseDate = parseReleaseDate(plexClip.originallyAvailableAt);

    return Result.success({
      uuid: v4(),
      type: ProgramType.OtherVideo,
      canonicalId: this.canonicalizer.getCanonicalId(plexClip),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      externalLibraryId: mediaLibrary.externalKey,
      sourceType: MediaSourceType.Plex,
      externalKey: plexClip.ratingKey,
      title: plexClip.title,
      sortTitle: titleToSortTitle(plexClip.title),
      originalTitle: null,
      year: plexClip.year ?? releaseDate?.year() ?? null,
      releaseDate: releaseDate?.valueOf() ?? null,
      releaseDateString: releaseDate?.format() ?? null,
      mediaItem: this.plexMediaStreamsInject(
        plexClip.ratingKey,
        plexClip,
      ).getOrElse(() => emptyMediaItem(plexClip)),
      duration: plexClip.duration,
      actors: plexActorInject(plexClip.Role),
      directors: plexDirectorInject(plexClip.Director),
      writers: plexWriterInject(plexClip.Writer),
      studios,
      genres: plexClip.Genre?.map(({ tag }) => ({ name: tag })) ?? [],
      summary: plexClip.summary ?? null,
      plot: null,
      tagline: plexClip.tagline ?? null,
      rating: plexClip.contentRating ?? null,
      tags: plexClip.Label?.map((label) => label.tag) ?? [],
      externalId: plexClip.ratingKey,
      artwork: compact([
        this.plexArtworkInject(plexClip.thumb, 'poster'),
        this.plexArtworkInject(plexClip.art, 'banner'),
      ]),
      identifiers: [
        {
          id: plexClip.ratingKey,
          type: 'plex',
          sourceId: this.options.mediaSource.uuid,
        },
        {
          id: plexClip.guid,
          type: 'plex-guid',
        },
        ...seq.collect(plexClip.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      state: 'ok',
    });
  }

  private plexMusicArtistInjection(
    plexArtist: ApiPlexMusicArtist,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexArtist> {
    return Result.success({
      uuid: v4(),
      canonicalId: this.canonicalizer.getCanonicalId(plexArtist),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      sourceType: MediaSourceType.Plex,
      title: plexArtist.title,
      sortTitle: titleToSortTitle(plexArtist.title),
      type: ProgramGroupingType.Artist,
      tagline: null,
      genres: plexJoinItemInject(plexArtist.Genre),
      summary: plexArtist.summary ?? null,
      plot: null,
      identifiers: [
        {
          type: 'plex',
          id: plexArtist.ratingKey,
          sourceId: this.options.mediaSource.uuid,
        },
        {
          type: 'plex-guid',
          id: plexArtist.guid,
        },
        ...seq.collect(plexArtist.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      tags: plexArtist.Label?.map((label) => label.tag) ?? [],
      externalId: plexArtist.ratingKey,
      artwork: compact([
        this.plexArtworkInject(plexArtist.thumb, 'poster'),
        this.plexArtworkInject(plexArtist.art, 'banner'),
      ]),
    } satisfies PlexArtist);
  }

  private plexAlbumInjection(
    plexAlbum: ApiPlexMusicAlbum,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexAlbum> {
    const releaseDate = parseReleaseDate(plexAlbum.originallyAvailableAt);
    return Result.success({
      uuid: v4(),
      canonicalId: this.canonicalizer.getCanonicalId(plexAlbum),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      externalLibraryId: mediaLibrary.externalKey,
      sourceType: MediaSourceType.Plex,
      title: plexAlbum.title,
      sortTitle: titleToSortTitle(plexAlbum.title),
      type: ProgramGroupingType.Album,
      index: plexAlbum.index,
      genres: plexJoinItemInject(plexAlbum.Genre),
      plot: plexAlbum.summary ?? null,
      studios: isNonEmptyString(plexAlbum.studio)
        ? [{ name: plexAlbum.studio }]
        : [],
      summary: null,
      tagline: null,
      identifiers: [
        {
          type: 'plex',
          id: plexAlbum.ratingKey,
          sourceId: this.options.mediaSource.uuid,
        },
        {
          type: 'plex-guid',
          id: plexAlbum.guid,
        },
        ...seq.collect(plexAlbum.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      tags: plexAlbum.Label?.map((label) => label.tag) ?? [],
      externalId: plexAlbum.ratingKey,
      year: plexAlbum.year ?? releaseDate?.year() ?? null,
      releaseDate: releaseDate?.valueOf() ?? null,
      releaseDateString: releaseDate?.format() ?? null,
      artwork: compact([
        this.plexArtworkInject(plexAlbum.thumb, 'poster'),
        this.plexArtworkInject(plexAlbum.art, 'banner'),
      ]),
      artist: plexAlbum.parentRatingKey
        ? ({
            externalId: plexAlbum.parentRatingKey,
            identifiers: compact([
              plexAlbum.parentRatingKey
                ? {
                    id: plexAlbum.parentRatingKey,
                    type: 'plex',
                    sourceId: this.options.mediaSource.uuid,
                  }
                : null,
              plexAlbum.parentGuid
                ? {
                    id: plexAlbum.parentGuid,
                    type: 'plex-guid',
                  }
                : null,
            ]),
            mediaSourceId: this.options.mediaSource.uuid,
            libraryId: mediaLibrary.uuid,
            plot: null,
            sourceType: 'plex',
            title: plexAlbum.parentTitle ?? '',
            sortTitle: plexAlbum.parentTitle
              ? titleToSortTitle(plexAlbum.parentTitle)
              : '',
            summary: null,
            tagline: null,
            tags: [],
            uuid: v4(),
            type: 'artist',
            canonicalId: '???',
            genres: [],
            artwork: [],
          } satisfies PlexArtist)
        : undefined,
    });
  }

  private plexTrackInjection(
    plexTrack: ApiPlexMusicTrack,
    mediaLibrary: MediaSourceLibrary,
  ): Result<PlexTrack, WrappedError> {
    if (isNil(plexTrack.duration) || plexTrack.duration <= 0) {
      return Result.forError(
        new Error(
          `Plex track ID = ${plexTrack.ratingKey} has invalid duration.`,
        ),
      );
    }

    if (isNil(plexTrack.Media) || isEmpty(plexTrack.Media)) {
      return Result.forError(
        new Error(
          `Plex track ID = ${plexTrack.ratingKey} has no Media streams`,
        ),
      );
    }

    return Result.success({
      uuid: v4(),
      canonicalId: this.canonicalizer.getCanonicalId(plexTrack),
      mediaSourceId: this.options.mediaSource.uuid,
      libraryId: mediaLibrary.uuid,
      type: ProgramType.Track,
      sourceType: MediaSourceType.Plex,
      title: plexTrack.title,
      sortTitle: titleToSortTitle(plexTrack.title),
      originalTitle: null,
      year: plexTrack.parentYear ?? null,
      duration: plexTrack.duration ?? 0,
      actors: [],
      directors: [],
      writers: [],
      genres: [],
      trackNumber: plexTrack.index ?? 0,
      mediaItem: this.plexMediaStreamsInject(
        plexTrack.ratingKey,
        plexTrack,
        false,
      ).getOrElse(() => emptyMediaItem(plexTrack)),
      // TODO:
      // genres: plexJoinItemInject(plexTrack.Genre),
      releaseDate: null,
      releaseDateString: null,
      studios: [],
      identifiers: [
        {
          id: plexTrack.ratingKey,
          type: 'plex',
          sourceId: this.options.mediaSource.uuid,
        },
        {
          id: plexTrack.guid,
          type: 'plex-guid',
        },
        ...seq.collect(plexTrack.Guid, (guid) => {
          const parsed = parsePlexGuid(guid.id);
          if (!parsed) return;
          return {
            id: parsed.externalKey,
            type: parsed.sourceType,
          };
        }),
      ],
      tags: plexTrack.Label?.map((label) => label.tag) ?? [],
      externalId: plexTrack.ratingKey,
      artwork: [],
      state: 'ok',
      album: plexTrack.parentRatingKey
        ? {
            externalId: plexTrack.parentRatingKey,
            identifiers: compact([
              plexTrack.parentRatingKey
                ? {
                    id: plexTrack.parentRatingKey,
                    type: 'plex',
                    sourceId: this.options.mediaSource.uuid,
                  }
                : null,
              plexTrack.parentGuid
                ? {
                    id: plexTrack.parentGuid,
                    type: 'plex-guid',
                  }
                : null,
            ]),
            index: plexTrack.parentIndex ?? 0,
            mediaSourceId: this.options.mediaSource.uuid,
            libraryId: mediaLibrary.uuid,
            plot: null,
            releaseDate: null,
            releaseDateString: null,
            studios: [],
            sourceType: 'plex',
            title: plexTrack.parentTitle ?? '',
            sortTitle: plexTrack.parentTitle
              ? titleToSortTitle(plexTrack.parentTitle)
              : '',
            summary: null,
            tagline: null,
            tags: [],
            uuid: v4(),
            type: 'album',
            year: null,
            canonicalId: '???',
            artwork: compact([
              this.plexArtworkInject(plexTrack.parentThumb, 'poster'),
            ]),
            artist: plexTrack.grandparentRatingKey
              ? ({
                  externalId: plexTrack.grandparentRatingKey,
                  identifiers: compact([
                    plexTrack.grandparentRatingKey
                      ? {
                          id: plexTrack.grandparentRatingKey,
                          type: 'plex',
                          sourceId: this.options.mediaSource.uuid,
                        }
                      : null,
                    plexTrack.grandparentGuid
                      ? {
                          id: plexTrack.grandparentGuid,
                          type: 'plex-guid',
                        }
                      : null,
                  ]),
                  mediaSourceId: this.options.mediaSource.uuid,
                  libraryId: mediaLibrary.uuid,
                  plot: null,
                  sourceType: 'plex',
                  title: plexTrack.grandparentTitle ?? '',
                  sortTitle: plexTrack.grandparentTitle
                    ? titleToSortTitle(plexTrack.grandparentTitle)
                    : '',
                  summary: null,
                  tagline: null,
                  tags: [],
                  uuid: v4(),
                  type: 'artist',
                  canonicalId: '???',
                  genres: [],
                  artwork: [],
                } satisfies PlexArtist)
              : undefined,
          }
        : undefined,
    } satisfies PlexTrack);
  }

  private plexArtworkInject(
    path: Nilable<string>,
    artworkType: ArtworkType,
  ): Maybe<MediaArtwork> {
    if (!isNonEmptyString(path)) {
      return;
    }

    try {
      const url = new URL(path, this.options.mediaSource.uri).href;
      // Explicitly returning empty ID because we cannot know if this artwork is
      // persisted yet or not.
      return {
        type: artworkType,
        path: url,
      };
    } catch {
      return;
    }
  }

  plexMediaStreamsInject(
    itemId: string,
    plexItem: PlexTerminalMedia,
    requireVideoStream: boolean = true,
  ): Result<MediaItem> {
    const plexMedia = plexItem.Media;
    if (isNil(plexMedia) || isEmpty(plexMedia)) {
      return Result.forError(
        new Error(`Plex item ID = ${itemId} has no Media streams`),
      );
    }

    const relevantMedia = maxBy(
      filter(
        plexMedia,
        (m) => (m.duration ?? 0) >= 0 && (m.Part?.length ?? 0) > 0,
      ),
      (m) => m.id,
    );

    if (!relevantMedia) {
      return Result.forError(
        new Error(
          `No Media items on Plex item ID = ${itemId} meet the necessary criteria.`,
        ),
      );
    }

    const relevantMediaPart = first(relevantMedia?.Part);
    const apiMediaStreams = relevantMediaPart?.Stream;

    if (!relevantMediaPart || isEmpty(apiMediaStreams)) {
      return Result.forError(
        new Error(`Could not extract a stream for Plex item ID ${itemId}`),
      );
    }

    const duration = relevantMedia.duration ?? relevantMediaPart.duration;
    if (isNil(duration)) {
      return Result.forError(
        new Error(`Plex item ID = ${itemId} has no duration`),
      );
    }

    const videoStreams = filter(
      apiMediaStreams,
      (stream): stream is PlexMediaVideoStream => stream.streamType === 1,
    );
    const videoStream = selectPlexVideoStream(videoStreams);

    if (videoStreams.length > 0 && videoStream === undefined) {
      this.logger.warn(
        'Plex item ID = %s has %d video stream(s), none with dimensions',
        itemId,
        videoStreams.length,
      );
    }

    if (requireVideoStream && !videoStream) {
      return Result.forError(
        new Error(
          videoStreams.length === 0
            ? `Plex item ID = ${itemId} has no video streams`
            : `Plex item ID = ${itemId} has no video streams with dimensions`,
        ),
      );
    }

    const streams: MediaStream[] = [];
    if (videoStream) {
      const videoDetails = {
        streamType: 'video',
        codec: videoStream.codec,
        bitDepth: videoStream.bitDepth ?? 8,
        languageCodeISO6392: videoStream.languageCode,
        default: videoStream.default,
        profile: videoStream.profile?.toLowerCase() ?? '',
        index: videoStream.index,
        frameRate: videoStream.frameRate,
        colorPrimaries: videoStream.colorPrimaries,
        colorRange: videoStream.colorRange,
        colorSpace: videoStream.colorSpace,
        colorTransfer: videoStream.colorTrc,
      } satisfies MediaStream;
      streams.push(videoDetails);
    }

    streams.push(
      ...map(
        sortBy(
          filter(apiMediaStreams, (stream): stream is PlexMediaAudioStream => {
            return stream.streamType === 2 && !isNil(stream.index);
          }),
          (stream) => [
            stream.selected ? -1 : 0,
            stream.default ? 0 : 1,
            stream.index,
          ],
        ),
        (audioStream) => {
          return {
            streamType: 'audio',
            // bitrate: audioStream.bitrate,
            channels: audioStream.channels,
            codec: audioStream.codec,
            index: audioStream.index,
            // Use the "selected" bit over the "default" if it exists
            // In plex, selected signifies that the user's preferences would choose
            // this stream over others, even if it is not the default
            // This is temporary until we have language preferences within Tunarr
            // to pick these streams.
            profile: audioStream.profile?.toLocaleLowerCase() ?? '',
            selected: audioStream.selected,
            default: audioStream.default,
            languageCodeISO6392: audioStream.languageCode,
            title: audioStream.displayTitle,
          } satisfies MediaStream;
        },
      ),
    );

    streams.push(
      ...map(
        sortBy(
          filter(
            apiMediaStreams,
            (stream): stream is PlexMediaSubtitleStream => {
              return stream.streamType === 3 && !stream.embeddedInVideo;
            },
          ),
          (stream) => [
            stream.selected ? -1 : 0,
            // stream.default ? 0 : 1,
            stream.index,
          ],
        ),
        (stream) => {
          const sdh = !![
            stream.title,
            stream.displayTitle,
            stream.extendedDisplayTitle,
          ]
            .filter(isNonEmptyString)
            .find((s) => s.toLocaleLowerCase().includes('sdh'));

          const details = {
            streamType: isDefined(stream.index)
              ? 'subtitles'
              : 'external_subtitles',
            codec: stream.codec.toLocaleLowerCase(),
            default: stream.default ?? false,
            index: stream.index ?? 0,
            title: stream.displayTitle,
            sdh,
            languageCodeISO6392: stream.languageCode,
            // A Plex stream key is a route to fetch the subtitle over HTTP; the
            // file attribute is where it actually sits on the Plex server.
            externalKey: stream.key,
            fileName: stream.file,
            forced: stream.forced ?? false,
          } satisfies MediaStream;
          return details;
        },
      ),
    );

    const chapters: MediaChapter[] =
      plexItem.type === 'movie' || plexItem.type === 'episode'
        ? (plexItem.Chapter?.map((chapter) => {
            return {
              index: chapter.index,
              endTime: chapter.endTimeOffset,
              startTime: chapter.startTimeOffset,
              chapterType: 'chapter',
              title: chapter.tag,
            } satisfies MediaChapter;
          }) ?? [])
        : [];

    const markers =
      plexItem.type === 'movie' || plexItem.type === 'episode'
        ? (plexItem.Marker ?? [])
        : [];
    const intros = zipWithIndex(
      orderBy(
        markers.filter((marker) => marker.type === 'intro'),
        (marker) => marker.startTimeOffset,
        'asc',
      ),
    ).map(
      ([marker, index]) =>
        ({
          chapterType: 'intro',
          endTime: marker.endTimeOffset,
          startTime: marker.startTimeOffset,
          index,
        }) satisfies MediaChapter,
    );
    const outros = zipWithIndex(
      orderBy(
        markers.filter((marker) => marker.type === 'credits'),
        (marker) => marker.startTimeOffset,
        'asc',
      ),
    ).map(
      ([marker, index]) =>
        ({
          chapterType: 'outro',
          endTime: marker.endTimeOffset,
          startTime: marker.startTimeOffset,
          index,
        }) satisfies MediaChapter,
    );

    chapters.push(...intros, ...outros);

    return Result.success({
      duration,
      sampleAspectRatio: isNonEmptyString(videoStream?.pixelAspectRatio)
        ? videoStream.pixelAspectRatio
        : '1:1',
      displayAspectRatio:
        (relevantMedia.aspectRatio ?? 0) === 0
          ? ''
          : (relevantMedia.aspectRatio?.toFixed(2) ?? ''),
      resolution:
        isDefined(relevantMedia.width) && isDefined(relevantMedia.height)
          ? { widthPx: relevantMedia.width, heightPx: relevantMedia.height }
          : videoStream
            ? { widthPx: videoStream.width, heightPx: videoStream.height }
            : undefined,
      frameRate: videoStream?.frameRate?.toFixed(2),
      streams,
      locations: [
        {
          type: 'remote',
          externalKey: relevantMediaPart.key,
          path: relevantMediaPart.file,
          sourceType: MediaSourceType.Plex,
        },
      ],
      chapters,
      scanKind:
        videoStream?.scanType === 'interlaced'
          ? 'interlaced'
          : videoStream?.scanType === 'progressive'
            ? 'progressive'
            : 'unknown',
    } satisfies MediaItem);
  }
}

type PlexTvDevicesResponse = {
  MediaContainer: { Device: PlexResource[] };
};

type PlexSizedVideoStream = PlexMediaVideoStream & {
  width: number;
  height: number;
};

/**
 * Picks the first video stream with nonzero dimensions. Plex lists
 * dimensionless streams for empty programs in broadcast recordings, and the
 * transcode pipeline cannot scale a stream of unknown size.
 */
export function selectPlexVideoStream(
  streams: PlexMediaVideoStream[],
): Maybe<PlexSizedVideoStream> {
  return find(
    streams,
    (stream): stream is PlexSizedVideoStream =>
      (stream.width ?? 0) > 0 && (stream.height ?? 0) > 0,
  );
}

function plexJoinItemInject(items: Nilable<PlexJoinItem[]>): NamedEntity[] {
  return items?.map(({ tag }) => ({ name: tag })) ?? [];
}

function plexActorInject(items: Nilable<PlexActor[]>): Actor[] {
  return (
    items?.map(
      ({ tag, role, thumb }, idx) =>
        ({ name: tag, role, thumb, order: idx }) satisfies Actor,
    ) ?? []
  );
}

function plexWriterInject(items: Nilable<PlexJoinItem[]>): Writer[] {
  return (
    items?.map(({ tag, thumb }, idx) => ({ name: tag, thumb, order: idx })) ??
    []
  );
}

function plexDirectorInject(items: Nilable<PlexJoinItem[]>): Director[] {
  return (
    items?.map(({ tag, thumb }, idx) => ({ name: tag, thumb, order: idx })) ??
    []
  );
}

function emptyMediaItem(item: PlexTerminalMedia): Maybe<MediaItem> {
  const media = maxBy(
    item.Media?.filter((m) => (m.Part?.length ?? 0) > 0),
    (m) => m.id,
  )!;
  const part = media.Part[0];
  if (!part) {
    return;
  }

  const duration = part?.duration ?? media.duration;

  if (isNil(duration) || duration <= 0) {
    return;
  }

  return {
    displayAspectRatio: '',
    duration,
    sampleAspectRatio: '',
    streams: [],
    resolution: { widthPx: media.width ?? 0, heightPx: media.height ?? 0 },
    locations: [
      {
        externalKey: part.key,
        path: part.file,
        sourceType: MediaSourceType.Plex,
        type: 'remote',
      },
    ],
  };
}
