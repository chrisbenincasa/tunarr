import type { LocalProgramGroupingMatch } from './interfaces/IProgramDB.ts';
import type {
  IProgramDB,
  MinimalProgramGroupingLookup,
  MinimalProgramLookup,
  ProgramCanonicalIdLookupResult,
  ProgramGroupingCanonicalIdLookupResult,
  ProgramGroupingChildCounts,
  ProgramGroupingExternalIdLookup,
  UpsertResult,
  WithChannelIdFilter,
} from '@/db/interfaces/IProgramDB.js';
import { KEYS } from '@/types/inject.js';
import type { Maybe, PagedResult } from '@/types/util.js';
import { inject, injectable } from 'inversify';
import type { Dictionary, MarkOptional, StrictExclude } from 'ts-essentials';
import type { ProgramExternalIdType } from './custom_types/ProgramExternalIdType.js';
import type { PageParams } from './interfaces/IChannelDB.js';
import type { BasicProgramRepository } from './program/BasicProgramRepository.ts';
import type { ProgramExternalIdRepository } from './program/ProgramExternalIdRepository.ts';
import type { ProgramGroupingRepository } from './program/ProgramGroupingRepository.ts';
import type { ProgramGroupingUpsertRepository } from './program/ProgramGroupingUpsertRepository.ts';
import type { ProgramMetadataRepository } from './program/ProgramMetadataRepository.ts';
import type { ProgramSearchRepository } from './program/ProgramSearchRepository.ts';
import type { ProgramStateRepository } from './program/ProgramStateRepository.ts';
import type { ProgramUpsertRepository } from './program/ProgramUpsertRepository.ts';
import type { NewArtwork } from './schema/Artwork.js';
import type { NewGenre } from './schema/Genre.js';
import type { ProgramDao, ProgramType } from './schema/Program.js';
import type { ProgramChapter } from './schema/ProgramChapter.ts';
import type {
  MinimalProgramExternalId,
  NewProgramExternalId,
  NewSingleOrMultiExternalId,
  ProgramExternalId,
} from './schema/ProgramExternalId.js';
import type { ProgramGroupingType } from './schema/ProgramGrouping.js';
import type {
  MediaSourceId,
  MediaSourceType,
  ProgramExternalIdSourceType,
  ProgramState,
  RemoteSourceType,
} from './schema/base.js';
import type {
  MusicAlbumOrm,
  NewProgramGroupingWithRelations,
  NewProgramWithRelations,
  ProgramGroupingOrmWithRelations,
  ProgramOrmWithExternalIds,
  ProgramWithExternalIds,
  ProgramWithRelationsOrm,
  TvSeasonOrm,
} from './schema/derivedTypes.js';

@injectable()
export class ProgramDB implements IProgramDB {
  constructor(
    @inject(KEYS.BasicProgramRepository)
    private readonly basicProg: BasicProgramRepository,
    @inject(KEYS.ProgramGroupingRepository)
    private readonly progGrouping: ProgramGroupingRepository,
    @inject(KEYS.ProgramExternalIdRepository)
    private readonly externalIdRepo: ProgramExternalIdRepository,
    @inject(KEYS.ProgramUpsertRepository)
    private readonly upsertRepo: ProgramUpsertRepository,
    @inject(KEYS.ProgramMetadataRepository)
    private readonly metadataRepo: ProgramMetadataRepository,
    @inject(KEYS.ProgramGroupingUpsertRepository)
    private readonly groupingUpsertRepo: ProgramGroupingUpsertRepository,
    @inject(KEYS.ProgramSearchRepository)
    private readonly searchRepo: ProgramSearchRepository,
    @inject(KEYS.ProgramStateRepository)
    private readonly stateRepo: ProgramStateRepository,
  ) {}

  getProgramById(id: string): Promise<Maybe<ProgramOrmWithExternalIds>> {
    return this.basicProg.getProgramById(id);
  }

  getLineupProgramById(id: string): Promise<Maybe<ProgramOrmWithExternalIds>> {
    return this.basicProg.getLineupProgramById(id);
  }

  getStreamProgramById(id: string): Promise<Maybe<ProgramOrmWithExternalIds>> {
    return this.basicProg.getStreamProgramById(id);
  }

  getProgramExternalIds(
    id: string,
    externalIdTypes?: ProgramExternalIdType[],
  ): Promise<ProgramExternalId[]> {
    return this.basicProg.getProgramExternalIds(id, externalIdTypes);
  }

  getShowIdFromTitle(title: string): Promise<Maybe<string>> {
    return this.basicProg.getShowIdFromTitle(title);
  }

  updateProgramDuration(programId: string, duration: number): Promise<void> {
    return this.basicProg.updateProgramDuration(programId, duration);
  }

  clearExtractedSubtitle(uuid: string): Promise<void> {
    return this.metadataRepo.clearExtractedSubtitle(uuid);
  }

  setSubtitlePath(uuid: string, path: string): Promise<void> {
    return this.metadataRepo.setSubtitlePath(uuid, path);
  }

  getProgramsByIds(
    ids: string[] | readonly string[],
    batchSize?: number,
  ): Promise<ProgramOrmWithExternalIds[]> {
    return this.basicProg.getProgramsByIds(ids, batchSize);
  }

  getChaptersByProgramIds(
    ids: string[] | readonly string[],
    batchSize?: number,
  ): Promise<Map<string, ProgramChapter[]>> {
    return this.basicProg.getChaptersByProgramIds(ids, batchSize);
  }

  getGuideProgramsByIds(
    ids: string[] | readonly string[],
    opts: { includeCreditArtwork: boolean },
    batchSize?: number,
  ): Promise<ProgramWithRelationsOrm[]> {
    return this.basicProg.getGuideProgramsByIds(ids, opts, batchSize);
  }

  getLineupProgramsByIds(
    ids: string[] | readonly string[],
    batchSize?: number,
  ): Promise<ProgramOrmWithExternalIds[]> {
    return this.basicProg.getLineupProgramsByIds(ids, batchSize);
  }

  getProgramGrouping(
    id: string,
  ): Promise<Maybe<ProgramGroupingOrmWithRelations>> {
    return this.progGrouping.getProgramGrouping(id);
  }

  getProgramGroupings(
    ids: string[],
  ): Promise<Record<string, ProgramGroupingOrmWithRelations>> {
    return this.progGrouping.getProgramGroupings(ids);
  }

  getProgramGroupingByExternalId(
    eid: ProgramGroupingExternalIdLookup,
  ): Promise<Maybe<ProgramGroupingOrmWithRelations>> {
    return this.progGrouping.getProgramGroupingByExternalId(eid);
  }

  getLocalProgramGrouping(
    mediaSourceId: MediaSourceId,
    libraryId: string,
    type: 'show' | 'artist',
    match: LocalProgramGroupingMatch,
  ): Promise<Maybe<ProgramGroupingOrmWithRelations>> {
    return this.progGrouping.getLocalProgramGrouping(
      mediaSourceId,
      libraryId,
      type,
      match,
    );
  }

  getProgramGroupingsByExternalIds(
    eids:
      | Set<[RemoteSourceType, MediaSourceId, string]>
      | Set<readonly [RemoteSourceType, MediaSourceId, string]>,
    chunkSize?: number,
  ): Promise<ProgramGroupingOrmWithRelations[]> {
    return this.progGrouping.getProgramGroupingsByExternalIds(eids, chunkSize);
  }

  lookupProgramGroupingIdsByExternalIds(
    eids:
      | Set<[RemoteSourceType, MediaSourceId, string]>
      | Set<readonly [RemoteSourceType, MediaSourceId, string]>,
    chunkSize?: number,
  ): Promise<MinimalProgramGroupingLookup[]> {
    return this.progGrouping.lookupProgramGroupingIdsByExternalIds(
      eids,
      chunkSize,
    );
  }

  getChildren(
    parentId: string,
    parentType: 'season' | 'album',
    params?: WithChannelIdFilter<PageParams>,
  ): Promise<PagedResult<ProgramWithRelationsOrm>>;
  getChildren(
    parentId: string,
    parentType: 'artist',
    params?: WithChannelIdFilter<PageParams>,
  ): Promise<PagedResult<MusicAlbumOrm>>;
  getChildren(
    parentId: string,
    parentType: 'show',
    params?: WithChannelIdFilter<PageParams>,
  ): Promise<PagedResult<TvSeasonOrm>>;
  getChildren(
    parentId: string,
    parentType: 'artist' | 'show',
    params?: WithChannelIdFilter<PageParams>,
  ): Promise<PagedResult<ProgramGroupingOrmWithRelations>>;
  getChildren(
    parentId: string,
    parentType: ProgramGroupingType,
    params?: WithChannelIdFilter<PageParams>,
  ): Promise<
    | PagedResult<ProgramWithRelationsOrm>
    | PagedResult<ProgramGroupingOrmWithRelations>
  > {
    return this.progGrouping.getChildren(
      parentId,
      parentType as 'season' | 'album',
      params,
    );
  }

  lookupByExternalId(eid: {
    sourceType: RemoteSourceType;
    externalSourceId: string;
    externalKey: string;
  }): Promise<Maybe<ProgramOrmWithExternalIds>> {
    return this.externalIdRepo.lookupByExternalId(
      eid as Parameters<typeof this.externalIdRepo.lookupByExternalId>[0],
    );
  }

  lookupByExternalIds(
    ids:
      | Set<[RemoteSourceType, MediaSourceId, string]>
      | Set<readonly [RemoteSourceType, MediaSourceId, string]>,
    chunkSize?: number,
  ): Promise<ProgramOrmWithExternalIds[]> {
    return this.externalIdRepo.lookupByExternalIds(ids, chunkSize);
  }

  lookupProgramIdsByExternalIds(
    ids:
      | Set<[RemoteSourceType, MediaSourceId, string]>
      | Set<readonly [RemoteSourceType, MediaSourceId, string]>,
    chunkSize?: number,
  ): Promise<MinimalProgramLookup[]> {
    return this.externalIdRepo.lookupProgramIdsByExternalIds(ids, chunkSize);
  }

  programIdsByExternalIds(
    ids: Set<[string, string, string]>,
    chunkSize?: number,
  ): Promise<
    Record<`${ProgramExternalIdSourceType}.${string}.${string}`, string>
  > {
    return this.externalIdRepo.programIdsByExternalIds(
      ids as Set<[string, MediaSourceId, string]>,
      chunkSize ?? 50,
    );
  }

  updateProgramPlexRatingKey(
    programId: string,
    plexServerName: string,
    details: MarkOptional<
      Pick<
        ProgramExternalId,
        'externalKey' | 'directFilePath' | 'externalFilePath'
      >,
      'directFilePath' | 'externalFilePath'
    >,
  ): Promise<ProgramExternalId> {
    return this.externalIdRepo.updateProgramPlexRatingKey(
      programId,
      plexServerName as MediaSourceId,
      details,
    );
  }

  replaceProgramExternalId(
    programId: string,
    newExternalId: NewProgramExternalId,
    oldExternalId?: MinimalProgramExternalId,
  ): Promise<void> {
    this.externalIdRepo.replaceProgramExternalId(
      programId,
      newExternalId,
      oldExternalId,
    );
    return Promise.resolve();
  }

  upsertProgramExternalIds(
    externalIds: NewSingleOrMultiExternalId[],
    chunkSize?: number,
  ): Promise<Dictionary<ProgramExternalId[]>> {
    return Promise.resolve(
      this.externalIdRepo.upsertProgramExternalIds(externalIds, chunkSize),
    );
  }

  upsertPrograms(
    request: NewProgramWithRelations,
  ): Promise<ProgramWithExternalIds>;
  upsertPrograms(
    programs: NewProgramWithRelations[],
    programUpsertBatchSize?: number,
  ): Promise<ProgramWithExternalIds[]>;
  upsertPrograms(
    programs: NewProgramWithRelations | NewProgramWithRelations[],
    programUpsertBatchSize?: number,
  ): Promise<ProgramWithExternalIds | ProgramWithExternalIds[]> {
    if (Array.isArray(programs)) {
      return this.upsertRepo.upsertPrograms(programs, programUpsertBatchSize);
    } else {
      return this.upsertRepo.upsertPrograms(programs);
    }
  }

  upsertArtwork(artwork: NewArtwork[]): void {
    this.metadataRepo.upsertArtwork(artwork);
  }

  upsertProgramGroupingGenres(
    groupingId: string,
    genres: NewGenre[],
  ): Promise<void> {
    return this.metadataRepo
      .upsertProgramGroupingGenres(groupingId, genres)
      .then(() => {});
  }

  getProgramsForMediaSource(
    mediaSourceId: string,
    type?: ProgramType,
  ): Promise<ProgramDao[]> {
    return this.searchRepo.getProgramsForMediaSource(
      mediaSourceId as unknown as MediaSourceId,
      type,
    );
  }

  getMediaSourceLibraryPrograms(
    libraryId: string,
    params: PageParams,
  ): Promise<PagedResult<ProgramOrmWithExternalIds>> {
    return this.searchRepo.getMediaSourceLibraryPrograms(libraryId, params);
  }

  getProgramInfoForMediaSource(
    mediaSourceId: MediaSourceId,
    type: ProgramType,
    parentFilter?: [ProgramGroupingType, string],
  ): Promise<Dictionary<ProgramCanonicalIdLookupResult>> {
    return this.searchRepo.getProgramInfoForMediaSource(
      mediaSourceId,
      type,
      parentFilter,
    );
  }

  getProgramInfoForMediaSourceLibrary(
    mediaSourceLibraryId: string,
    type: ProgramType,
    parentFilter?: [ProgramGroupingType, string],
  ): Promise<Dictionary<ProgramCanonicalIdLookupResult>> {
    return this.searchRepo.getProgramInfoForMediaSourceLibrary(
      mediaSourceLibraryId,
      type,
      parentFilter,
    );
  }

  getProgramInfoForMediaSourceLibraryAsync(
    mediaSourceLibraryId: string,
    type: ProgramType,
    parentFilter?: [ProgramGroupingType, string],
  ): AsyncGenerator<ProgramCanonicalIdLookupResult> {
    return this.searchRepo.getProgramInfoForMediaSourceLibraryAsync(
      mediaSourceLibraryId,
      type,
      parentFilter,
    );
  }

  getExistingProgramGroupingDetails(
    mediaSourceLibraryId: string,
    type: ProgramGroupingType,
    sourceType: StrictExclude<MediaSourceType, 'local'>,
    parentFilter?: string,
  ): Promise<Dictionary<ProgramGroupingCanonicalIdLookupResult>> {
    return this.searchRepo.getExistingProgramGroupingDetails(
      mediaSourceLibraryId,
      type,
      sourceType,
      parentFilter,
    );
  }

  upsertProgramGrouping(
    newGroupingAndRelations: NewProgramGroupingWithRelations,
    forceUpdate?: boolean,
  ): Promise<UpsertResult<ProgramGroupingOrmWithRelations>> {
    return this.groupingUpsertRepo.upsertProgramGrouping(
      newGroupingAndRelations,
      forceUpdate,
    );
  }

  getProgramGroupingChildCounts(
    groupIds: string[],
  ): Promise<Record<string, ProgramGroupingChildCounts>> {
    return this.progGrouping.getProgramGroupingChildCounts(groupIds);
  }

  getProgramGroupingDescendants(
    groupId: string,
    groupTypeHint?: ProgramGroupingType,
  ): Promise<ProgramOrmWithExternalIds[]> {
    return this.progGrouping.getProgramGroupingDescendants(
      groupId,
      groupTypeHint,
    );
  }

  updateProgramsState(
    programIds: string[],
    newState: ProgramState,
  ): Promise<void> {
    return this.stateRepo.updateProgramsState(programIds, newState);
  }

  updateGroupingsState(
    groupingIds: string[],
    newState: ProgramState,
  ): Promise<void> {
    return this.stateRepo.updateGroupingsState(groupingIds, newState);
  }

  syncGroupingStatesForLibrary(
    libraryId: string,
    types: readonly ProgramGroupingType[],
  ): Promise<{ missingIds: string[]; restoredIds: string[] }> {
    return this.stateRepo.syncGroupingStatesForLibrary(libraryId, types);
  }
}
