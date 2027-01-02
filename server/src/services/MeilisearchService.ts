import { nullToUndefined, seq } from '@tunarr/shared/util';
import type {
  Episode,
  FindChild,
  MediaStream,
  MusicTrack as MusicTrackType,
  MusicVideo,
  Tag,
  TerminalProgram,
  TupleToUnion,
} from '@tunarr/types';
import { isGroupingItemType, tag } from '@tunarr/types';
import type {
  ExternalIdType,
  SearchFilter,
  StringOperators,
} from '@tunarr/types/schemas';
import {
  isValidMultiExternalIdType,
  isValidSingleExternalIdType,
} from '@tunarr/types/schemas';
import { Mutex } from 'async-mutex';
import retry from 'async-retry';
import base32 from 'base32';
import dayjs from 'dayjs';
import type { ProcessInfo } from 'find-process';
import findProcess from 'find-process';
import { inject, injectable } from 'inversify';
import { chunk, compact, find, isEmpty, uniq } from 'lodash-es';
import type {
  EnqueuedTask,
  FacetDistribution,
  FacetStats,
  FilterableAttributes,
  SearchParams,
  Settings,
  Task,
} from 'meilisearch';
import { Meilisearch, MeilisearchApiError } from 'meilisearch';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import type { MarkRequired, Paths } from 'ts-essentials';
import { match, P } from 'ts-pattern';
import serverPackage from '../../package.json' with { type: 'json' };
import type { ISettingsDB } from '../db/interfaces/ISettingsDB.ts';
import { TagRepo } from '../db/TagRepo.ts';
import type { ProgramState } from '../db/schema/base.ts';
import type { ProgramType } from '../db/schema/Program.ts';
import { ProgramGroupingType } from '../db/schema/ProgramGrouping.ts';
import type { ServerOptions } from '../globals.ts';
import { autoFactoryKey, KEYS } from '../types/inject.ts';
import type {
  AlbumWithArtist,
  EpisodeWithAncestors2,
  HasMediaSourceAndLibraryId,
  MediaSourceEpisode,
  MediaSourceMusicAlbum,
  MediaSourceMusicTrack,
  MediaSourceSeason,
  Movie,
  MusicAlbum,
  MusicArtist,
  MusicTrackWithAncestors,
  OtherVideo,
  Season,
  SeasonWithShow,
  Show,
} from '../types/Media.ts';
import type { Path } from '../types/path.ts';
import { Result } from '../types/result.ts';
import type { Maybe, Nilable, Nullable } from '../types/util.ts';
import type { ChildProcessWrapper } from '../util/ChildProcessHelper.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import {
  getBooleanEnvVar,
  getEnvVar,
  getNumericEnvVar,
  TUNARR_ENV_VARS,
} from '../util/env.ts';
import { fileExists } from '../util/fsUtil.ts';
import { isNonEmptyString, isWindows, wait } from '../util/index.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import { getAvailablePort } from '../util/net.ts';
import { replaceLoneSurrogates, reverseByCodePoints } from '../util/strings.ts';
import throttle from '../util/throttle.ts';
import { FileSystemService } from './FileSystemService.ts';
import { LanguageService } from './LanguageService.ts';
import type { ISearchService } from './ISearchService.ts';
import { SearchParser } from './search/SearchParser.ts';
import { buildMeilisearchArgs } from './search/meilisearchArgs.ts';
import { prepareSearchIndexDirectory } from './search/searchIndexDirectory.ts';

type FlattenArrayTypes<T> = {
  [K in keyof T]-?: Exclude<T[K], undefined> extends Array<unknown>
    ? Exclude<T[K], undefined>[0]
    : T[K];
};

interface BaseDocument {
  id: string;
}

interface TunarrSearchIndex<Type extends BaseDocument> {
  name: string;
  primaryKey: string;
  filterable: Paths<FlattenArrayTypes<Type>>[];
  /**
   * Large text fields filtered with equality / contains / starts-with only
   * (no facetSearch or range comparison indexing).
   */
  equalityFilterable?: Paths<FlattenArrayTypes<Type>>[];
  sortable: Paths<FlattenArrayTypes<Type>>[];
  searchable?: Paths<FlattenArrayTypes<Type>>[];
  caseSensitiveFilters?: Path<FlattenArrayTypes<Type>>[];
}

type SingleCaseString = Tag<string, 'caseSensitiveString'>;

export type GenericTunarrSearchIndex = {
  name: string;
  primaryKey: string;
  filterable: string[];
  equalityFilterable?: string[];
  sortable: string[];
  searchable?: string[];
  caseSensitiveFilters?: string[];
};

export const ProgramsSearchableAttributes = [
  'title',
  'grandparent.title',
  'parent.title',
  'actors.name',
  'director.name',
  'writer.name',
  'tagline',
  'summary',
  'plot',
  'genres.name',
  'studio.name',
  'tags',
] as const satisfies Paths<FlattenArrayTypes<ProgramSearchDocument>>[];

export type ProgramSearchableAttribute =
  (typeof ProgramsSearchableAttributes)[number];

export const ProgramsIndex: TunarrSearchIndex<ProgramSearchDocument> = {
  name: 'programs' as const,
  primaryKey: 'id',
  filterable: [
    'duration',
    'externalIds.source',
    'externalIds.sourceId',
    'externalIds.id',
    'title',
    'type',
    'genres.name',
    'actors.name',
    'director.name',
    'writer.name',
    'rating',
    'originalReleaseDate',
    'originalReleaseYear',
    'addedAt',
    'seasonIndex',
    'externalIdsMerged',
    'grandparent.id',
    'grandparent.type',
    'grandparent.title',
    'grandparent.externalIdsMerged',
    'grandparent.tags',
    'grandparent.studio',
    'grandparent.genres',
    'grandparent.rating',
    'parent.id',
    'parent.type',
    'parent.title',
    'parent.externalIdsMerged',
    'parent.genres',
    'parent.studio',
    'parent.tags',
    'parent.rating',
    'mediaSourceId',
    'libraryId',
    'tags',
    'videoBitDepth',
    'videoCodec',
    'videoDynamicRange',
    'videoHeight',
    'videoWidth',
    'audioChannels',
    'audioCodec',
    'state',
    'studio.name',
    'parent.studio',
    'grandparent.studio',
    'audioLanguages',
    'subtitleLanguages',
    'audioTitles',
    'subtitleTitles',
    'countries.name',
    'collections.name',
    'audienceRating',
    'criticRating',
  ],
  equalityFilterable: ['summary', 'plot', 'tagline'],
  sortable: [
    'title',
    'sortTitle',
    'duration',
    'originalReleaseDate',
    'originalReleaseYear',
    'addedAt',
    'index',
    'audienceRating',
    'criticRating',
  ],
  searchable: [...ProgramsSearchableAttributes],
  caseSensitiveFilters: [
    'grandparent.id',
    'parent.id',
    'libraryId',
    'mediaSourceId',
    'externalIds.sourceId',
  ],
} satisfies TunarrSearchIndex<ProgramSearchDocument>;

const AllIndexes = [ProgramsIndex] as const;

const IndexesByName = {
  programs: ProgramsIndex,
} as const satisfies Record<
  TupleToUnion<typeof AllIndexes>['name'],
  GenericTunarrSearchIndex
>;

type IndexTypeByName<IndexName extends keyof typeof IndexesByName> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (typeof IndexesByName)[IndexName] extends TunarrSearchIndex<any>
    ? (typeof IndexesByName)[IndexName]
    : never;

type IndexDocumentTypeByName<IndexName extends keyof typeof IndexesByName> =
  (typeof IndexesByName)[IndexName] extends TunarrSearchIndex<
    infer IndexInferred
  >
    ? IndexInferred extends Record<string, unknown>
      ? IndexInferred
      : Record<string, unknown>
    : Record<string, unknown>;

type ExternalIdSubDoc = {
  id: string;
  source: ExternalIdType;
  sourceId?: SingleCaseString;
};

type MergedExternalId = `${ExternalIdType}|${string}|${string}`;
type MergedGroupingExternalId<GroupingType extends ProgramGroupingType> =
  `${GroupingType}_${MergedExternalId}`;

type ProgramGroupingDenormDocument<GroupingType extends ProgramGroupingType> = {
  id: SingleCaseString;
  type: GroupingType;
  title: string;
  index?: number;
  year?: number;
  externalIds: ExternalIdSubDoc[];
  externalIdsMerged: MergedGroupingExternalId<GroupingType>[];
  genres: string[];
  tags: string[];
  studio: string[];
  rating?: string;
};

type ProgramParentTypeLookup = [
  [typeof ProgramType.Episode, typeof ProgramGroupingType.Season],
  [typeof ProgramType.Track, typeof ProgramGroupingType.Album],
  [typeof ProgramGroupingType.Season, typeof ProgramGroupingType.Show],
  [typeof ProgramGroupingType.Album, typeof ProgramGroupingType.Artist],
];

type StringName = {
  name: string;
};

type Actor = StringName;
type Writer = StringName;
type Director = StringName;
type Studio = StringName;

type BaseProgramSearchDocument = {
  id: string;
  externalIds: ExternalIdSubDoc[];
  externalIdsMerged: MergedExternalId[];
  mediaSourceId: SingleCaseString;
  libraryId: SingleCaseString;
  title: string;
  titleReverse: string;
  sortTitle?: string;
  rating: Nullable<string>;
  summary: Nullable<string>;
  plot: Nullable<string>;
  tagline: Nullable<string>;
  originalReleaseDate: Nullable<number>;
  originalReleaseYear: Nullable<number>;
  index?: number;
  seasonIndex?: number;
  genres: StringName[];
  actors: Actor[];
  writer: Writer[];
  director: Director[];
  studio?: Studio[];
  tags: string[];
  state: ProgramState;
  addedAt: Nullable<number>;
  countries: StringName[];
  collections: StringName[];
  audienceRating: Nullable<number>;
  criticRating: Nullable<number>;
};

export type TerminalProgramSearchDocument<
  Type extends ProgramType = ProgramType,
> = BaseProgramSearchDocument & {
  type: Type;

  duration: number;

  parent?: ProgramGroupingDenormDocument<
    FindChild<Type, ProgramParentTypeLookup>
  >;
  grandparent?: ProgramGroupingDenormDocument<
    FindChild<FindChild<Type, ProgramParentTypeLookup>, ProgramParentTypeLookup>
  >;

  // Stream details
  videoCodec?: string;
  videoBitDepth?: number;
  videoDynamicRange?: 'sdr' | 'hdr';
  videoHeight?: number;
  videoWidth?: number;
  audioCodec?: string;
  audioChannels?: number;
  audioLanguages?: string[];
  subtitleLanguages?: string[];
  audioTitles?: string[];
  subtitleTitles?: string[];
};

export type ProgramSearchDocument =
  | TerminalProgramSearchDocument
  | ProgramGroupingSearchDocument;

export type ProgramGroupingSearchDocument<
  Type extends ProgramGroupingType = ProgramGroupingType,
> = BaseProgramSearchDocument & {
  type: Type;
  parent?: ProgramGroupingDenormDocument<
    FindChild<Type, ProgramParentTypeLookup>
  >;
  grandparent?: ProgramGroupingDenormDocument<
    FindChild<FindChild<Type, ProgramParentTypeLookup>, ProgramParentTypeLookup>
  >;
};

export type ProgramGroupingDocumentTypes = {
  [K in ProgramGroupingType]: ProgramGroupingSearchDocument<K>;
};

type SearchRequest<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TargetIndex extends TunarrSearchIndex<any>,
> = {
  //TODO  Make these typesafe against the target index.
  query?: string | null;
  filter?: SearchFilter | null;
  restrictSearchTo?: NonNullable<TargetIndex['searchable']>[number][];
  facets?: TargetIndex['filterable'][number][] | null;
  mediaSourceId?: string | null;
  libraryId?: string | null;
  paging: {
    page: number;
    limit: number;
  };
  sort?: Array<{ field: string; direction: 'asc' | 'desc' }>;
};

export type FreeSearchResponse<DocumentType extends Record<string, unknown>> = {
  type: 'search';
  results: DocumentType[];
  facetDistribution?: FacetDistribution;
  facetStats?: FacetStats;
  totalHits: number;
  hitsPerPage: number;
  page: number;
  totalPages: number;
};

export type FilterResponse<DocumentType extends Record<string, unknown>> = {
  type: 'filter';
  results: DocumentType[];
  limit?: number;
  offset?: number;
  total: number;
};

export type SearchResponse<DocumentType extends Record<string, unknown>> =
  | FreeSearchResponse<DocumentType>
  | FilterResponse<DocumentType>;

export type FacetSearchRequest = {
  facetName: string;
  facetQuery?: string;
  filter?: SearchFilter;
  mediaSourceId?: string;
  libraryId?: string;
};

export type ProgramIndexPartialUpdate =
  | MarkRequired<Partial<TerminalProgramSearchDocument<ProgramType>>, 'id'>
  | MarkRequired<
      Partial<ProgramGroupingSearchDocument<ProgramGroupingType>>,
      'id'
    >;

/**
 * ANDs a scope clause onto a filter. The filter is parenthesized because
 * Meilisearch binds AND tighter than OR, so an unwrapped top-level OR would
 * leak results from outside the scope.
 */
export function scopeFilter(filter: Maybe<string>, clause: string): string {
  return isNonEmptyString(filter) ? `(${filter}) AND ${clause}` : clause;
}

type RatingAndOriginSource = {
  audienceRating?: number | null;
  criticRating?: number | null;
  countries?: StringName[];
  collections?: StringName[];
};

type RatingAndOriginFields = {
  audienceRating: number | null;
  criticRating: number | null;
  countries: StringName[];
  collections: StringName[];
};

/**
 * Ratings, countries, and collections for an index document, defaulting
 * missing values to null or empty.
 */
export function ratingAndOriginFields(
  source: Maybe<RatingAndOriginSource>,
): RatingAndOriginFields {
  return {
    audienceRating: source?.audienceRating ?? null,
    criticRating: source?.criticRating ?? null,
    countries: source?.countries ?? [],
    collections: source?.collections ?? [],
  };
}

/**
 * Ratings, countries, and collections for a program's index document.
 * Episodes inherit all four from their show.
 */
export function programRatingAndOriginFields(
  program:
    | ({ type: 'movie' } & RatingAndOriginSource)
    | { type: 'episode'; season?: { show?: RatingAndOriginSource } }
    | { type: 'track' | 'other_video' | 'music_video' | 'remote_stream' },
): RatingAndOriginFields {
  switch (program.type) {
    case 'movie':
      return ratingAndOriginFields(program);
    case 'episode':
      return ratingAndOriginFields(program.season?.show);
    case 'track':
    case 'other_video':
    case 'music_video':
    case 'remote_stream':
      return ratingAndOriginFields(undefined);
  }
}

@injectable()
export class MeilisearchService implements ISearchService {
  private mutex = new Mutex();
  private started = false;
  private proc?: ChildProcessWrapper;
  private port?: number;
  #client?: Meilisearch;
  private resolveReady: () => void = () => {};
  private rejectReady: (reason?: unknown) => void = () => {};
  private readonly ready = new Promise<void>((resolve, reject) => {
    this.resolveReady = resolve;
    this.rejectReady = reject;
  });

  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(KEYS.ServerOptions) private serverOptions: ServerOptions,
    @inject(KEYS.SettingsDB) private settingsDB: ISettingsDB,
    @inject(ChildProcessHelper) private childProcessHelper: ChildProcessHelper,
    @inject(FileSystemService) private fileSystemService: FileSystemService,
    @inject(SearchParser) private searchParser: SearchParser,
    @inject(autoFactoryKey(TagRepo)) private tagRepoFactory: () => TagRepo,
  ) {}

  getPort() {
    return this.port;
  }

  waitUntilReady() {
    return this.ready;
  }

  async start() {
    return await this.mutex.runExclusive(async () => {
      if (this.started) {
        return;
      }

      // Clear out an index directory Meilisearch would refuse to open. This
      // runs before the existence check so that a cleared directory falls
      // through to the snapshot restore below.
      if (isMainThread) {
        await prepareSearchIndexDirectory(this.dbPath, this.logger);
      }

      const indexFolderExists = await fileExists(this.dbPath);

      // Check for update.
      // Only run updates on start of the main tunarr thread
      if (indexFolderExists && isMainThread) {
        const indexVersion = await this.getMeilisearchVersion();

        if (indexVersion === serverPackage.meilisearch.version) {
          this.logger.debug(
            'Index version matches package version. No update necessary',
          );
        } else {
          // TODO: Do snapshot and migrate search server
        }
      }

      this.port =
        getNumericEnvVar(TUNARR_ENV_VARS.SEARCH_PORT) ??
        this.serverOptions.searchPort ??
        (await getAvailablePort());

      // Main thread in charge
      if (isMainThread) {
        this.logger.info('Starting Meilisearch service...');

        await this.killOrphanedProcess();

        // Restore from snapshot if we don't have an index folder already
        const snapshotDir = this.fileSystemService.getMsSnapshotsPath();
        const snapshotPath = path.join(snapshotDir, 'data.ms.snapshot');
        const restoreSnapshot =
          !indexFolderExists && (await fileExists(snapshotPath));
        if (restoreSnapshot) {
          this.logger.debug(
            'Restoring search index from snapshot: %s',
            snapshotPath,
          );
        }

        const searchSettings =
          this.settingsDB.systemSettings().server.searchSettings;
        const indexingRamSetting =
          getEnvVar(TUNARR_ENV_VARS.SEARCH_MAX_RAM) ??
          searchSettings.maxIndexingMemory;

        const args = buildMeilisearchArgs({
          port: this.port,
          dbPath: this.dbPath,
          snapshotDir,
          snapshotIntervalSeconds: dayjs
            .duration({ hours: searchSettings.snapshotIntervalHours })
            .asSeconds(),
          importSnapshotPath: restoreSnapshot ? snapshotPath : undefined,
          maxIndexingMemory: indexingRamSetting
            ? `${indexingRamSetting}`
            : undefined,
          maxIndexingThreads:
            getNumericEnvVar(TUNARR_ENV_VARS.SEARCH_MAX_INDEXING_THREADS) ??
            undefined,
          reduceIndexingMemoryUsage:
            !isWindows() &&
            getBooleanEnvVar(
              TUNARR_ENV_VARS.SEARCH_REDUCE_INDEXER_MEMORY_USAGE,
              false,
            ),
        });

        const searchServerLogFile = path.join(
          this.settingsDB.systemSettings().logging.logsDirectory,
          'meilisearch.log',
        );

        if (await fileExists(searchServerLogFile)) {
          await fs.truncate(searchServerLogFile);
        }

        let executablePath: Maybe<string>;
        // Support the following filenames:
        // 1. meilisearch-{platform}-{arch}(.exe)?
        // 2. meilisearch(.exe)?
        // Then search for these names against these paths:
        // 1. the env var value
        // 2. cwd / bin / bin_name (docker, etc)
        // 3. cwd / bin_name (macOS bundle)
        const baseNames = [
          `meilisearch-${os.platform()}-${os.arch()}`,
          'meilisearch',
        ];
        const binaryNames = baseNames.map((n) =>
          os.platform() === 'win32' ? `${n}.exe` : n,
        );
        const envPath = getEnvVar(TUNARR_ENV_VARS.MEILISEARCH_PATH);
        const testPaths = binaryNames.flatMap((binaryName) => [
          envPath,
          isNonEmptyString(envPath) ? path.join(envPath, binaryName) : null,
          path.join(process.cwd(), 'bin', binaryName),
          path.join(process.cwd(), binaryName),
        ]);
        for (const testPath of testPaths) {
          if (!testPath) {
            continue;
          }

          if (await fileExists(testPath)) {
            executablePath = testPath;
            break;
          }
        }

        if (!isNonEmptyString(executablePath)) {
          throw new Error(
            `Could not find meilisearch binary at any of the tested paths: ${compact(testPaths).join(', ')}`,
          );
        }

        this.logger.trace(
          'Starting meilisearch with args: %s %s',
          executablePath,
          args.join(' '),
        );
        this.proc = await this.childProcessHelper.spawn(executablePath, args, {
          name: 'meilisearch',
          maxAttempts: 3,
          additionalOpts: {
            cwd: this.serverOptions.databaseDirectory,
          },
        });
        this.logger.info('Meilisearch service started on port %d', this.port);
        await this.writePidFile(this.proc.process?.pid);
        const outStream = createWriteStream(searchServerLogFile);
        this.proc.process?.stdout.pipe(outStream);
        this.proc.process?.stderr.pipe(outStream);
      }

      this.started = true;

      const client = this.client();
      await retry(async () => {
        const result = await client.health();
        this.logger.debug('Got health result from Meilisearch: %O', result);
      });

      return;
    });
  }

  async restart() {
    // TODO: implement
  }

  stop() {
    this.proc?.kill();
    // Best effort: if this shutdown is graceful the process is going away, so
    // the recorded pid is stale and should not be killed by the next start.
    void this.clearPidFile();
  }

  private get pidFilePath(): string {
    return path.join(this.serverOptions.databaseDirectory, 'meilisearch.pid');
  }

  /**
   * True if `name` looks like the Meilisearch binary.
   *
   * The binary is shipped per-platform as meilisearch-linux-x64,
   * meilisearch-darwin-arm64, meilisearch.exe and so on, so an equality test
   * against 'meilisearch' never matches. It used to be one, which is why the
   * stale process cleanup here has never actually fired.
   */
  private static looksLikeMeilisearch(name: string | undefined): boolean {
    return name !== undefined && name.toLowerCase().startsWith('meilisearch');
  }

  private async writePidFile(pid: number | undefined) {
    if (pid === undefined) {
      return;
    }
    try {
      await fs.writeFile(this.pidFilePath, String(pid), 'utf-8');
    } catch (e) {
      this.logger.warn(e, 'Could not record the Meilisearch pid');
    }
  }

  private async clearPidFile() {
    try {
      await fs.rm(this.pidFilePath, { force: true });
    } catch {
      // Nothing useful to do; a stale file is handled on the next start.
    }
  }

  /**
   * Kills a Meilisearch left behind by a previous run.
   *
   * Meilisearch is spawned as a child, and a child does not die with its
   * parent. On a clean shutdown `stop()` signals it, but a hard kill — OOM,
   * `docker kill`, a crash — leaves it running, reparented to init, holding its
   * port and its database directory forever.
   *
   * Two lookups are needed. The port lookup only finds an orphan if the new
   * process happens to pick the same port, which it usually does not: the port
   * is chosen by getAvailablePort() unless configured, and an orphan is still
   * holding the old one. So the pid recorded at spawn time is the reliable
   * handle, and the port lookup remains as a fallback for orphans predating the
   * pid file.
   */
  private async killOrphanedProcess() {
    const candidates: number[] = [];

    const recordedPid = await this.readRecordedPid();
    if (recordedPid !== undefined) {
      candidates.push(recordedPid);
    }

    if (this.port !== undefined) {
      const onPort: ProcessInfo[] = await findProcess.default(
        'port',
        this.port,
      );
      for (const proc of onPort) {
        if (
          MeilisearchService.looksLikeMeilisearch(proc.name) &&
          !candidates.includes(proc.pid)
        ) {
          candidates.push(proc.pid);
        }
      }
    }

    for (const pid of candidates) {
      await this.killIfMeilisearch(pid);
    }

    await this.clearPidFile();
  }

  private async readRecordedPid(): Promise<Maybe<number>> {
    try {
      const raw = await fs.readFile(this.pidFilePath, 'utf-8');
      const pid = Number.parseInt(raw.trim(), 10);
      return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Kills `pid`, but only after confirming it is actually Meilisearch.
   *
   * Pids are recycled. A recorded pid from a previous boot may by now belong to
   * something else entirely, and killing that would be considerably worse than
   * leaving an orphan alive.
   */
  private async killIfMeilisearch(pid: number) {
    const found: ProcessInfo[] = await findProcess.default('pid', pid);
    const proc = found[0];
    if (
      proc === undefined ||
      !MeilisearchService.looksLikeMeilisearch(proc.name)
    ) {
      return;
    }

    this.logger.info(
      'Killing orphaned Meilisearch process %d left by a previous run',
      pid,
    );

    try {
      process.kill(pid);
    } catch (e) {
      this.logger.warn(e, 'Could not signal orphaned Meilisearch %d', pid);
      return;
    }

    try {
      await retry(
        async () => {
          const results = await findProcess.default('pid', pid);
          if (results.length > 0) {
            throw new Error('Meilisearch process is not dead yet...');
          }
        },
        { retries: 5, minTimeout: 200 },
      );
    } catch {
      this.logger.warn(
        'Orphaned Meilisearch %d did not exit after SIGTERM; escalating',
        pid,
      );
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // It exited between the check and the signal.
      }
    }
  }

  async getMeilisearchVersion(): Promise<Maybe<string>> {
    const versionPath = path.join(this.dbPath, 'VERSION');
    return fs
      .readFile(versionPath)
      .then((buf) => {
        const version = buf.toString('utf-8').trim();
        this.logger.debug('Found Meilisearch index at version: %s', version);
        return version;
      })
      .catch((e) => {
        this.logger.debug(
          e,
          'Did not find existing Meilisearch VERSION file at %s',
          versionPath,
        );
        return undefined;
      });
  }

  client() {
    if (!this.started) {
      throw new Error('Service was not started yet');
    }
    if (!this.#client) {
      this.#client = new Meilisearch({ host: `http://localhost:${this.port}` });
    }

    return this.#client;
  }

  private async doSync() {
    await this.client().httpRequest.patch({
      path: '/experimental-features',
      body: {
        containsFilter: true,
      },
    });

    const existingIndexes = await this.client().getIndexes();

    const processes: Promise<void>[] = [];

    // Programs index
    const existingProgramsIndex = existingIndexes.results.find(
      (index) => index.uid === ProgramsIndex.name,
    );

    if (existingProgramsIndex) {
      this.logger.debug(
        'Programs index already exists. Ensuring it is up-to-date',
      );

      processes.push(this.syncIndexSettings(ProgramsIndex));
    } else {
      this.logger.debug('Creating programs index');
      const task = await this.client().createIndex(ProgramsIndex.name, {
        primaryKey: ProgramsIndex.primaryKey,
      });

      processes.push(
        this.waitForTaskResult(task.taskUid).then(() =>
          this.syncIndexSettings(ProgramsIndex),
        ),
      );
    }

    await Promise.all(processes);
  }

  async sync() {
    try {
      await this.doSync();
      this.resolveReady();
    } catch (e) {
      this.rejectReady(e);
      throw e;
    }
  }

  async getProgram(id: string) {
    try {
      return await this.#client!.index<ProgramSearchDocument>(
        ProgramsIndex.name,
      ).getDocument(id);
    } catch (e) {
      if (e instanceof MeilisearchApiError && e.response.status === 404) {
        return Promise.resolve(undefined);
      }
      throw e;
    }
  }

  async getPrograms(
    ids: string[],
    options?: { filter?: SearchFilter; idsOnly?: false },
  ): Promise<ProgramSearchDocument[]>;
  async getPrograms(
    ids: string[],
    options: { filter?: SearchFilter; idsOnly: true },
  ): Promise<Pick<ProgramSearchDocument, 'id'>[]>;
  async getPrograms(
    ids: string[],
    { filter, idsOnly }: { filter?: SearchFilter; idsOnly?: boolean } = {},
  ): Promise<Pick<ProgramSearchDocument, 'id'>[]> {
    if (ids.length === 0) {
      return [];
    }

    try {
      const filterExpression = filter
        ? MeilisearchService.buildFilterExpression(ProgramsIndex, filter)
        : '';
      const results: Pick<ProgramSearchDocument, 'id'>[] = [];
      const index = this.client().index<ProgramSearchDocument>(
        ProgramsIndex.name,
      );
      for (;;) {
        const page = await index.getDocuments({
          ids,
          offset: results.length,
          limit: Math.min(ids.length, 100),
          filter: filterExpression,
          ...(idsOnly ? { fields: ['id'] } : {}),
        });
        results.push(...page.results);
        if (page.results.length === 0 || results.length >= page.total) {
          return results;
        }
      }
    } catch (e) {
      if (e instanceof MeilisearchApiError && e.response.status === 404) {
        return [];
      }
      throw e;
    }
  }

  async indexMovie(programs: (Movie & HasMediaSourceAndLibraryId)[]) {
    if (isEmpty(programs)) {
      return;
    }

    await this.addProgramDocuments(
      programs.map((p) => this.convertProgramToSearchDocument(p)),
      100,
    );
  }

  async updateMovie(
    movies: MarkRequired<
      Partial<Movie & HasMediaSourceAndLibraryId>,
      'uuid' | 'type'
    >[],
  ) {
    if (isEmpty(movies)) {
      return;
    }

    await this.writeDocumentsInBatches(
      ProgramsIndex.name,
      movies.map((movie) => this.convertPartialProgramToSearchDocument(movie)),
      'update',
      100,
    );
  }

  async updatePrograms(programs: ProgramIndexPartialUpdate[]) {
    if (programs.length === 0) {
      return;
    }

    await this.writeDocumentsInBatches(
      ProgramsIndex.name,
      programs,
      'update',
      20,
    );
  }

  async indexOtherVideo(programs: (OtherVideo & HasMediaSourceAndLibraryId)[]) {
    if (isEmpty(programs)) {
      return;
    }

    await this.addProgramDocuments(
      programs.map((p) => this.convertProgramToSearchDocument(p)),
      100,
    );
  }

  async indexMusicVideo(programs: (MusicVideo & HasMediaSourceAndLibraryId)[]) {
    if (isEmpty(programs)) {
      return;
    }

    await this.addProgramDocuments(
      programs.map((p) => this.convertProgramToSearchDocument(p)),
      100,
    );
  }

  async indexShow(show: Show & HasMediaSourceAndLibraryId) {
    const externalIds = show.identifiers.map((eid) => ({
      id: eid.id,
      source: eid.type,
      sourceId: eid.sourceId ? encodeCaseSensitiveId(eid.sourceId) : undefined,
    }));

    const document: ProgramGroupingSearchDocument<'show'> = {
      id: show.uuid,
      originalReleaseDate: show.releaseDate,
      originalReleaseYear: show.year,
      summary: show.summary,
      plot: show.plot,
      tagline: show.tagline,
      title: show.title,
      titleReverse: reverseByCodePoints(show.title),
      sortTitle: show.sortTitle,
      rating: show.rating,
      genres: show.genres,
      actors: show.actors,
      director: [],
      libraryId: encodeCaseSensitiveId(show.libraryId),
      mediaSourceId: encodeCaseSensitiveId(show.mediaSourceId),
      type: ProgramGroupingType.Show,
      writer: [],
      externalIds,
      externalIdsMerged: show.identifiers.map(
        (eid) =>
          `${eid.type}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedExternalId,
      ),
      tags: show.tags,
      studio: show.studios,
      ...ratingAndOriginFields(show),
      state: 'ok',
      addedAt: show.createdAt ?? null,
    };

    await this.addProgramDocuments([document]);
  }

  async indexSeason<ShowT extends Show = Show>(
    season: SeasonWithShow<MediaSourceSeason, ShowT>,
  ) {
    const externalIds = season.identifiers.map((eid) => ({
      id: eid.id,
      source: eid.type,
      sourceId: eid.sourceId ? encodeCaseSensitiveId(eid.sourceId) : undefined,
    }));

    const showEids = season.show.identifiers.map((eid) => ({
      id: eid.id,
      source: eid.type,
      sourceId: eid.sourceId ? encodeCaseSensitiveId(eid.sourceId) : undefined,
    }));

    const document: ProgramGroupingDocumentTypes['season'] = {
      id: season.uuid,
      originalReleaseDate: null,
      originalReleaseYear: season.year,
      summary: season.summary,
      plot: season.plot,
      tagline: season.tagline,
      title: season.title,
      titleReverse: reverseByCodePoints(season.title),
      sortTitle: season.sortTitle,
      director: [],
      rating: null,
      actors: [],
      genres: [],
      studio: season.studios,
      libraryId: encodeCaseSensitiveId(season.libraryId),
      mediaSourceId: encodeCaseSensitiveId(season.mediaSourceId),
      type: ProgramGroupingType.Season,
      writer: [],
      externalIds,
      index: season.index,
      seasonIndex: season.index,
      externalIdsMerged: season.identifiers.map(
        (eid) =>
          `${eid.type}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedExternalId,
      ),
      tags: season.tags,
      countries: [],
      collections: [],
      audienceRating: null,
      criticRating: null,
      state: 'ok',
      addedAt: season.createdAt ?? null,
      parent: {
        id: encodeCaseSensitiveId(season.show.uuid),
        externalIds: showEids ?? [],
        type: ProgramGroupingType.Show,
        externalIdsMerged: showEids.map(
          (eid) =>
            `${season.show.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<
              typeof ProgramGroupingType.Show
            >,
        ),
        title: season.show.title,
        year: season.show.year ?? undefined,
        genres: season.show.genres?.map(({ name }) => name) ?? [],
        studio: season.show.studios?.map(({ name }) => name) ?? [],
        tags: season.show.tags ?? [],
        rating: season.show.rating ?? undefined,
      } satisfies ProgramGroupingDenormDocument<
        typeof ProgramGroupingType.Show
      >,
    };

    await this.addProgramDocuments([document]);
  }

  async indexEpisodes<
    ShowT extends Show = Show,
    SeasonT extends Season<ShowT> = Season<ShowT>,
  >(programs: EpisodeWithAncestors2<MediaSourceEpisode, ShowT, SeasonT>[]) {
    if (isEmpty(programs)) return;

    const episodeDocuments = programs.map((program) => {
      const document = this.convertProgramToSearchDocument(program);
      const seasonEids = program.season.identifiers.map((eid) => ({
        id: eid.id,
        source: eid.type,
        sourceId: eid.sourceId
          ? encodeCaseSensitiveId(eid.sourceId)
          : undefined,
      }));

      const showEids = program.season.show.identifiers.map((eid) => ({
        id: eid.id,
        source: eid.type,
        sourceId: eid.sourceId
          ? encodeCaseSensitiveId(eid.sourceId)
          : undefined,
      }));

      document.parent = {
        id: encodeCaseSensitiveId(program.season.uuid),
        externalIds: seasonEids ?? [],
        type: program.season.type,
        externalIdsMerged: seasonEids.map(
          (eid) =>
            `${program.season.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'season'>,
        ),
        title: program.season.title,
        year: program.season.year ?? undefined,
        genres: program.season.genres?.map(({ name }) => name) ?? [],
        studio: program.season.studios?.map(({ name }) => name) ?? [],
        tags: program.season.tags ?? [],
      } satisfies ProgramGroupingDenormDocument<
        typeof ProgramGroupingType.Season
      >;

      document.grandparent = {
        id: encodeCaseSensitiveId(program.season.show.uuid),
        type: program.season.show.type,
        externalIds: showEids,
        externalIdsMerged: showEids.map(
          (eid) =>
            `${program.season.show.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'show'>,
        ),
        title: program.season.show.title,
        year: program.season.show.year ?? undefined,
        genres: program.season.show.genres?.map(({ name }) => name) ?? [],
        studio: program.season.show.studios?.map(({ name }) => name) ?? [],
        tags: program.season.show.tags ?? [],
        rating: program.season.show.rating ?? undefined,
      };
      return document;
    });

    await this.addProgramDocuments(episodeDocuments, 100);
  }

  async indexMusicArtist(artist: MusicArtist & HasMediaSourceAndLibraryId) {
    const externalIds = artist.identifiers.map((eid) => ({
      id: eid.id,
      source: eid.type,
      sourceId: eid.sourceId ? encodeCaseSensitiveId(eid.sourceId) : undefined,
    }));

    const document: ProgramGroupingDocumentTypes['artist'] = {
      id: artist.uuid,
      originalReleaseDate: null,
      originalReleaseYear: null,
      summary: artist.summary,
      plot: artist.plot,
      tagline: artist.tagline,
      title: artist.title,
      titleReverse: reverseByCodePoints(artist.title),
      sortTitle: artist.sortTitle,
      rating: null,
      genres: artist.genres ?? [],
      actors: [],
      director: [],
      libraryId: encodeCaseSensitiveId(artist.libraryId),
      mediaSourceId: encodeCaseSensitiveId(artist.mediaSourceId),
      type: ProgramGroupingType.Artist,
      writer: [],
      externalIds,
      externalIdsMerged: artist.identifiers.map(
        (eid) =>
          `${eid.type}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedExternalId,
      ),
      tags: artist.tags,
      countries: [],
      collections: [],
      audienceRating: null,
      criticRating: null,
      state: 'ok',
      addedAt: artist.createdAt ?? null,
    };

    await this.addProgramDocuments([document]);
  }

  async indexMusicAlbum<ArtistT extends MusicArtist = MusicArtist>(
    album: AlbumWithArtist<MediaSourceMusicAlbum, ArtistT>,
  ) {
    const externalIds = album.identifiers.map((eid) => ({
      id: eid.id,
      source: eid.type,
      sourceId: eid.sourceId ? encodeCaseSensitiveId(eid.sourceId) : undefined,
    }));

    const artistEids = album.artist.identifiers.map((eid) => ({
      id: eid.id,
      source: eid.type,
      sourceId: eid.sourceId ? encodeCaseSensitiveId(eid.sourceId) : undefined,
    }));

    const document: ProgramGroupingDocumentTypes['album'] = {
      id: album.uuid,
      originalReleaseDate: null,
      originalReleaseYear: album.year,
      summary: album.summary,
      plot: album.plot,
      tagline: album.tagline,
      title: album.title,
      titleReverse: reverseByCodePoints(album.title),
      sortTitle: album.sortTitle,
      director: [],
      rating: null,
      actors: [],
      genres: album.genres ?? [],
      studio: album.studios,
      libraryId: encodeCaseSensitiveId(album.libraryId),
      mediaSourceId: encodeCaseSensitiveId(album.mediaSourceId),
      type: ProgramGroupingType.Album,
      writer: [],
      index: album.index,
      externalIds,
      externalIdsMerged: album.identifiers.map(
        (eid) =>
          `${eid.type}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedExternalId,
      ),
      tags: album.tags,
      countries: [],
      collections: [],
      audienceRating: null,
      criticRating: null,
      state: 'ok',
      addedAt: album.createdAt ?? null,
      parent: {
        id: encodeCaseSensitiveId(album.artist.uuid),
        externalIds: artistEids ?? [],
        type: ProgramGroupingType.Artist,
        externalIdsMerged: artistEids.map(
          (eid) =>
            `${album.artist.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<
              typeof ProgramGroupingType.Artist
            >,
        ),
        title: album.artist.title,
        genres: album.artist.genres?.map(({ name }) => name) ?? [],
        studio: [],
        tags: album.artist.tags ?? [],
      } satisfies ProgramGroupingDenormDocument<
        typeof ProgramGroupingType.Artist
      >,
    };

    await this.addProgramDocuments([document]);
  }

  async indexMusicTracks<
    ArtistT extends MusicArtist,
    AlbumT extends MusicAlbum<ArtistT> = MusicAlbum<ArtistT>,
  >(tracks: MusicTrackWithAncestors<MediaSourceMusicTrack, ArtistT, AlbumT>[]) {
    if (isEmpty(tracks)) return;

    const episodeDocuments = tracks.map((program) => {
      const document = this.convertProgramToSearchDocument(program);
      const seasonEids = program.album.identifiers.map((eid) => ({
        id: eid.id,
        source: eid.type,
        sourceId: eid.sourceId
          ? encodeCaseSensitiveId(eid.sourceId)
          : undefined,
      }));

      const showEids = program.album.artist.identifiers.map((eid) => ({
        id: eid.id,
        source: eid.type,
        sourceId: eid.sourceId
          ? encodeCaseSensitiveId(eid.sourceId)
          : undefined,
      }));

      document.parent = {
        id: encodeCaseSensitiveId(program.album.uuid),
        externalIds: seasonEids ?? [],
        type: program.album.type,
        externalIdsMerged: seasonEids.map(
          (eid) =>
            `${program.album.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'album'>,
        ),
        title: program.album.title,
        year: program.album.year ?? undefined,
        genres: program.album.genres?.map(({ name }) => name) ?? [],
        studio: program.album.studios?.map(({ name }) => name) ?? [],
        tags: program.album.tags ?? [],
      } satisfies ProgramGroupingDenormDocument<
        typeof ProgramGroupingType.Album
      >;

      document.grandparent = {
        id: encodeCaseSensitiveId(program.album.artist.uuid),
        type: program.album.artist.type,
        externalIds: showEids,
        externalIdsMerged: showEids.map(
          (eid) =>
            `${program.album.artist.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'artist'>,
        ),
        title: program.album.artist.title,
        genres: program.album.artist.genres?.map(({ name }) => name) ?? [],
        tags: program.album.artist.tags ?? [],
        studio: [],
      };
      return document;
    });

    await this.addProgramDocuments(episodeDocuments, 100);
  }

  async indexTerminalPrograms(
    programs: (TerminalProgram & HasMediaSourceAndLibraryId)[],
  ) {
    if (isEmpty(programs)) return;

    const tasks: Promise<unknown>[] = [];

    const episodes = programs.filter(
      (p): p is Episode & HasMediaSourceAndLibraryId => p.type === 'episode',
    );
    if (episodes.length > 0) {
      const docs = episodes.map((ep) => {
        const document = this.convertProgramToSearchDocument(ep);
        const season = ep.season;
        const show = season?.show ?? ep.show;
        if (season) {
          const seasonEids = (season.identifiers ?? []).map((eid) => ({
            id: eid.id,
            source: eid.type,
            sourceId: eid.sourceId
              ? encodeCaseSensitiveId(eid.sourceId)
              : undefined,
          }));
          document.parent = {
            id: encodeCaseSensitiveId(season.uuid),
            externalIds: seasonEids,
            type: season.type,
            externalIdsMerged: seasonEids.map(
              (eid) =>
                `${season.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'season'>,
            ),
            title: season.title,
            year: season.year ?? undefined,
            genres: season.genres?.map(({ name }) => name) ?? [],
            studio: season.studios?.map(({ name }) => name) ?? [],
            tags: season.tags ?? [],
          };
        }
        if (show) {
          const showEids = (show.identifiers ?? []).map((eid) => ({
            id: eid.id,
            source: eid.type,
            sourceId: eid.sourceId
              ? encodeCaseSensitiveId(eid.sourceId)
              : undefined,
          }));
          document.grandparent = {
            id: encodeCaseSensitiveId(show.uuid),
            type: show.type,
            externalIds: showEids,
            externalIdsMerged: showEids.map(
              (eid) =>
                `${show.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'show'>,
            ),
            title: show.title,
            year: show.year ?? undefined,
            genres: show.genres?.map(({ name }) => name) ?? [],
            studio: show.studios?.map(({ name }) => name) ?? [],
            tags: show.tags ?? [],
            rating: show.rating ?? undefined,
          };
        }
        return document;
      });
      tasks.push(this.addProgramDocuments(docs, 100));
    }

    const tracks = programs.filter(
      (p): p is MusicTrackType & HasMediaSourceAndLibraryId =>
        p.type === 'track',
    );
    if (tracks.length > 0) {
      const docs = tracks.map((track) => {
        const document = this.convertProgramToSearchDocument(track);
        const album = track.album;
        const artist = album?.artist;
        if (album) {
          const albumEids = (album.identifiers ?? []).map((eid) => ({
            id: eid.id,
            source: eid.type,
            sourceId: eid.sourceId
              ? encodeCaseSensitiveId(eid.sourceId)
              : undefined,
          }));
          document.parent = {
            id: encodeCaseSensitiveId(album.uuid),
            externalIds: albumEids,
            type: album.type,
            externalIdsMerged: albumEids.map(
              (eid) =>
                `${album.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'album'>,
            ),
            title: album.title,
            year: album.year ?? undefined,
            genres: album.genres?.map(({ name }) => name) ?? [],
            studio: album.studios?.map(({ name }) => name) ?? [],
            tags: album.tags ?? [],
          };
        }
        if (artist) {
          const artistEids = (artist.identifiers ?? []).map((eid) => ({
            id: eid.id,
            source: eid.type,
            sourceId: eid.sourceId
              ? encodeCaseSensitiveId(eid.sourceId)
              : undefined,
          }));
          document.grandparent = {
            id: encodeCaseSensitiveId(artist.uuid),
            type: artist.type,
            externalIds: artistEids,
            externalIdsMerged: artistEids.map(
              (eid) =>
                `${artist.type}_${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedGroupingExternalId<'artist'>,
            ),
            title: artist.title,
            genres: artist.genres?.map(({ name }) => name) ?? [],
            tags: artist.tags ?? [],
            studio: [],
          };
        }
        return document;
      });
      tasks.push(this.addProgramDocuments(docs, 100));
    }

    const others = programs.filter(
      (p) => p.type !== 'episode' && p.type !== 'track',
    );
    if (others.length > 0) {
      tasks.push(
        this.addProgramDocuments(
          others.map((p) => this.convertProgramToSearchDocument(p)),
          100,
        ),
      );
    }

    await Promise.all(tasks);
  }

  private async addProgramDocuments<
    T extends {
      id: string;
      type: ProgramType | ProgramGroupingType;
      tags: string[];
      parent?: { id: SingleCaseString; tags: string[] };
      grandparent?: { id: SingleCaseString; tags: string[] };
    },
  >(documents: T[], batchSize = 100): Promise<void> {
    if (documents.length === 0) {
      return;
    }

    const enriched = await this.enrichWithCollectionTags(documents);
    await this.writeDocumentsInBatches(
      ProgramsIndex.name,
      enriched,
      'add',
      batchSize,
    );
  }

  private async enrichWithCollectionTags<
    T extends {
      id: string;
      type: ProgramType | ProgramGroupingType;
      tags: string[];
      parent?: { id: SingleCaseString; tags: string[] };
      grandparent?: { id: SingleCaseString; tags: string[] };
    },
  >(documents: T[]): Promise<T[]> {
    if (!this.tagRepoFactory || documents.length === 0) {
      return documents;
    }

    const programIds: string[] = [];
    const groupingIds: string[] = [];

    for (const doc of documents) {
      if (isGroupingItemType(doc.type)) {
        groupingIds.push(doc.id);
      } else {
        programIds.push(doc.id);
      }
      if (doc.parent) {
        groupingIds.push(decodeCaseSensitiveId(doc.parent.id));
      }
      if (doc.grandparent) {
        groupingIds.push(decodeCaseSensitiveId(doc.grandparent.id));
      }
    }

    const tagRepo = this.tagRepoFactory();
    const [programTagsById, groupingTagsById] = await Promise.all([
      tagRepo.getCollectionTagsByProgramIds(programIds),
      tagRepo.getCollectionTagsByGroupingIds(groupingIds),
    ]);

    if (programTagsById.size === 0 && groupingTagsById.size === 0) {
      return documents;
    }

    return documents.map((doc) => {
      const directCollectionTags = isGroupingItemType(doc.type)
        ? groupingTagsById.get(doc.id)
        : programTagsById.get(doc.id);
      const parentCollectionTags = doc.parent
        ? groupingTagsById.get(decodeCaseSensitiveId(doc.parent.id))
        : undefined;
      const grandparentCollectionTags = doc.grandparent
        ? groupingTagsById.get(decodeCaseSensitiveId(doc.grandparent.id))
        : undefined;

      if (
        !directCollectionTags &&
        !parentCollectionTags &&
        !grandparentCollectionTags
      ) {
        return doc;
      }

      return {
        ...doc,
        tags: directCollectionTags
          ? uniq([...doc.tags, ...directCollectionTags])
          : doc.tags,
        ...(doc.parent && parentCollectionTags
          ? {
              parent: {
                ...doc.parent,
                tags: uniq([...doc.parent.tags, ...parentCollectionTags]),
              },
            }
          : {}),
        ...(doc.grandparent && grandparentCollectionTags
          ? {
              grandparent: {
                ...doc.grandparent,
                tags: uniq([
                  ...doc.grandparent.tags,
                  ...grandparentCollectionTags,
                ]),
              },
            }
          : {}),
      };
    });
  }

  async writeDocumentsInBatches<T extends { id?: string }>(
    indexName: string,
    documents: T[],
    operation: 'add' | 'update',
    batchSize = 100,
  ): Promise<void> {
    if (documents.length === 0) {
      return;
    }

    const batches = chunk(documents, batchSize);
    await Promise.all(
      batches.map((batch) =>
        this.submitDocumentBatch(
          indexName,
          batch.map((doc) => replaceLoneSurrogates(doc)),
          operation,
        ),
      ),
    );
  }

  private async submitDocumentBatch<T extends { id?: string }>(
    indexName: string,
    batch: T[],
    operation: 'add' | 'update',
  ): Promise<void> {
    if (batch.length === 0) {
      return;
    }

    const client = this.client();
    const index = client.index<T>(indexName);

    let failureReason: string | undefined;
    let failureError: unknown;

    try {
      const enqueued =
        operation === 'add'
          ? await index.addDocuments(batch)
          : await index.updateDocuments(batch);
      const task = await client.tasks.waitForTask(enqueued.taskUid, {
        timeout: 0,
      });

      if (task.status === 'succeeded') {
        return;
      }

      if (task.status === 'canceled') {
        this.logger.warn(
          { indexName, operation, taskUid: task.uid, batchSize: batch.length },
          'Meilisearch %s task %d for index %s was canceled',
          operation,
          task.uid,
          indexName,
        );
        return;
      }

      failureError = task.error;
      failureReason = task.error
        ? `${task.error.code}: ${task.error.message}`
        : `task ${task.uid} ended with status ${task.status}`;
    } catch (err) {
      if (
        err instanceof MeilisearchApiError &&
        err.response.status >= 400 &&
        err.response.status < 500
      ) {
        failureError = err.cause ?? err;
        failureReason = err.cause
          ? `${err.cause.code}: ${err.cause.message}`
          : err.message;
      } else {
        throw err;
      }
    }

    if (batch.length === 1) {
      const docId = batch[0]?.id ?? '<unknown>';
      this.logger.error(
        {
          documentId: docId,
          indexName,
          operation,
          error: failureError,
        },
        'Failed to %s search document %s in index %s: %s',
        operation,
        docId,
        indexName,
        failureReason,
      );
      return;
    }

    const mid = Math.floor(batch.length / 2);
    await this.submitDocumentBatch(indexName, batch.slice(0, mid), operation);
    await this.submitDocumentBatch(indexName, batch.slice(mid), operation);
  }

  async search<
    IndexName extends keyof typeof IndexesByName,
    IndexDocumentTypeT extends Record<
      string,
      unknown
    > = IndexDocumentTypeByName<IndexName>,
  >(
    indexName: IndexName,
    request: SearchRequest<IndexTypeByName<IndexName>>,
  ): Promise<SearchResponse<IndexDocumentTypeT>> {
    const index = IndexesByName[indexName];
    let filter: Maybe<string>;
    if (request.filter) {
      filter = MeilisearchService.buildFilterExpression(
        index,
        await this.searchParser.preprocessSearchFilter(request.filter),
      );
    }

    if (
      isNonEmptyString(request.libraryId) &&
      index.filterable.includes('libraryId')
    ) {
      const encodedLibraryId = encodeCaseSensitiveId(request.libraryId);
      filter = scopeFilter(filter, `libraryId = "${encodedLibraryId}"`);
    }

    if (
      isNonEmptyString(request.mediaSourceId) &&
      index.filterable.includes('mediaSourceId')
    ) {
      const encodedMediaSourceId = encodeCaseSensitiveId(request.mediaSourceId);
      filter = scopeFilter(filter, `mediaSourceId = "${encodedMediaSourceId}"`);
    }

    if (isNonEmptyString(request.query)) {
      const sort = request.sort?.map(
        ({ field, direction }) => `${field}:${direction}`,
      ) ?? ['sortTitle:asc'];
      const req = {
        filter,
        page: request.paging?.page,
        limit: request.paging?.limit,
        attributesToSearchOn: request.restrictSearchTo ?? undefined,
        facets: request.facets ?? undefined,
        sort,
      } satisfies SearchParams;

      this.logger.debug(
        'Issuing search: query = %s, filter: %O (parsed: %O), sort %O',
        request.query,
        request.filter ?? {},
        req,
        sort,
      );

      const searchResults = await this.client()
        .index<IndexDocumentTypeT>(index.name)
        .search(request.query, req);
      return {
        type: 'search',
        ...searchResults,
        results: searchResults.hits,
      };
    } else {
      const offset = request.paging
        ? request.paging.page * request.paging.limit
        : undefined;
      const sort = request.sort?.map(
        ({ field, direction }) => `${field}:${direction}`,
      ) ?? ['sortTitle:asc'];

      this.logger.debug(
        'Issuing get documents request: filter: "%s", sort: %O. offset: %d limit %d',
        filter ?? '',
        sort,
        offset ?? 0,
        request.paging?.limit ?? -1,
      );

      const results = await this.client()
        .index<IndexDocumentTypeT>(index.name)
        .getDocuments({
          filter: filter,
          limit: request.paging?.limit,
          offset,
          sort,
        });
      return {
        type: 'filter',
        ...results,
      };
    }
  }

  async facetSearch<IndexName extends keyof typeof IndexesByName>(
    indexName: IndexName,
    request: FacetSearchRequest,
  ) {
    const index = IndexesByName[indexName];

    let filter: Maybe<string>;
    if (request.filter) {
      filter = MeilisearchService.buildFilterExpression(
        index,
        await this.searchParser.preprocessSearchFilter(request.filter),
      );
    }

    if (
      isNonEmptyString(request.libraryId) &&
      index.filterable.includes('libraryId')
    ) {
      const encodedLibraryId = encodeCaseSensitiveId(request.libraryId);
      filter = scopeFilter(filter, `libraryId = "${encodedLibraryId}"`);
    }

    if (
      isNonEmptyString(request.mediaSourceId) &&
      index.filterable.includes('mediaSourceId')
    ) {
      const encodedMediaSourceId = encodeCaseSensitiveId(request.mediaSourceId);
      filter = scopeFilter(filter, `mediaSourceId = "${encodedMediaSourceId}"`);
    }

    this.logger.debug(
      'Issuing facet search: (query = %s) filter = %O (parsed: %s)',
      request.facetQuery,
      request.filter ?? {},
      filter,
    );

    return this.client()
      .index(index.name)
      .searchForFacetValues({
        facetName: request.facetName,
        facetQuery: request.facetQuery,
        filter,
        sort: [request.facetName],
      });
  }

  // AHHH!!!!
  async deleteAll() {
    return await this.#client!.index(ProgramsIndex.name).deleteAllDocuments();
  }

  async deleteByIds(ids: string[]) {
    if (ids.length === 0) {
      return;
    }

    return await this.client().index(ProgramsIndex.name).deleteDocuments(ids);
  }

  /**
   * Pages through the id and type of every document in the programs index.
   * Writes during the scan can shift offsets, so a document may be skipped or
   * seen twice.
   */
  async *allProgramDocumentRefs(
    pageSize: number,
  ): AsyncGenerator<Pick<ProgramSearchDocument, 'id' | 'type'>[]> {
    let offset = 0;
    for (;;) {
      await throttle();
      const page = await this.client()
        .index<ProgramSearchDocument>(ProgramsIndex.name)
        .getDocuments({ fields: ['id', 'type'], offset, limit: pageSize });

      if (page.results.length === 0) {
        return;
      }

      yield page.results;

      offset += page.results.length;
      if (offset >= page.total) {
        return;
      }
    }
  }

  async deleteByMediaSourceIds(ids: string[]) {
    if (ids.length === 0) {
      return;
    }

    const encodedIds = ids.map((id) => encodeCaseSensitiveId(id));
    const filter = `mediaSourceId NOT IN [${encodedIds.join(', ')}]`;

    return await this.#client!.index(ProgramsIndex.name).deleteDocuments({
      filter,
    });
  }

  async createSnapshot() {
    const taskResult = await this.#client!.createSnapshot();
    return taskResult.taskUid;
  }

  async monitorTask(id: number) {
    let task = await this.#client!.tasks.getTask(id);
    if (!task) {
      this.logger.info(
        'Attempted to monitor search task %d but it was not found',
        id,
      );
      return;
    }

    while (task.status === 'enqueued' || task.status === 'processing') {
      switch (task.status) {
        case 'enqueued':
          this.logger.debug('Task %d is enqueued', id);
          break;
        case 'processing':
          this.logger.debug('Task %d is still processing...', id);
          break;
      }

      await wait(3_000);

      task = await this.#client!.tasks.getTask(id);
      if (!task) {
        return;
      }
    }

    if (task.error) {
      this.logger.warn(
        task.error,
        'Task %d completed with status %s. %O',
        id,
        task.status,
        task.details ?? {},
      );
    } else {
      this.logger.info(
        'Task %d completed with status %s. %O',
        id,
        task.status,
        task.details ?? {},
      );
    }
  }

  static buildFilterExpression(
    index: GenericTunarrSearchIndex,
    query: SearchFilter,
    depth: number = 0,
    buf: string = '',
  ) {
    let v: string = '';
    switch (query.type) {
      case 'op': {
        if (query.children.length === 0) {
          return buf;
        }

        const op = query.op.toUpperCase();
        const children = query.children
          .map((q) => this.buildFilterExpression(index, q, depth + 1))
          .filter(isNonEmptyString);
        v = children.join(` ${op} `);
        // Nested grouped get parents to ensure the original intent is kept
        if (depth > 0 && children.length > 1) {
          v = `(${v})`;
        }
        break;
      }
      case 'value': {
        const maybeOpAndValue = match(query.fieldSpec)
          .with(
            { type: P.union('faceted_string', 'string'), value: P.array() },
            ({ value, op }) => {
              const filteredValue = seq.collect(value, (v) =>
                isNonEmptyString(v) ? v : null,
              );
              if (filteredValue.length === 0) {
                return null;
              } else if (filteredValue.length === 1) {
                const v = index.caseSensitiveFilters?.includes(
                  query.fieldSpec.key,
                )
                  ? encodeCaseSensitiveId(filteredValue[0]!)
                  : filteredValue[0]!;
                let mappedOp: StringOperators;
                switch (op) {
                  case 'in':
                    mappedOp = '=';
                    break;
                  case 'not in':
                    mappedOp = '!=';
                    break;
                  case '=':
                  case '!=':
                  case 'contains':
                  case 'not contains':
                  case 'starts with':
                    mappedOp = op;
                    break;
                }
                return `${mappedOp.toUpperCase()} '${v.replaceAll(`'`, `\\'`)}'`;
              } else if (op === 'in' || op === 'not in') {
                const searchOperator = op.toUpperCase();
                const v = index.caseSensitiveFilters?.includes(
                  query.fieldSpec.key,
                )
                  ? filteredValue.map(encodeCaseSensitiveId)
                  : filteredValue;
                return `${searchOperator} [${v.map((_) => `'${_.replaceAll(`'`, `\\'`)}'`).join(', ')}]`;
              } else {
                throw new Error(
                  `Unsupported search value configuration: ${JSON.stringify(query.fieldSpec)}`,
                );
              }
            },
          )
          .with(
            P.union(
              { type: 'numeric', value: [P.number, P.number] },
              {
                type: 'date',
                value: [P.number, P.number],
              },
            ),
            ({ value }) => {
              return `${value[0]} TO ${value[1]}`;
            },
          )
          .with(
            { type: 'numeric', value: P.number },
            ({ value, op }) => `${op.toUpperCase()} ${value}`,
          )
          .with(
            {
              type: 'date',
              relativeDate: { op: 'inthelast' },
              value: P.number,
            },
            ({ value }) => `>= ${value}`,
          )
          .with(
            {
              type: 'date',
              relativeDate: { op: 'notinthelast' },
              value: P.number,
            },
            ({ value }) => `< ${value}`,
          )
          .with(
            {
              type: 'date',
              value: P.number,
            },
            ({ value, op }) => `${op.toUpperCase()} ${value}`,
          )
          .otherwise(() => null);

        if (!maybeOpAndValue) {
          break;
        }

        v = `${query.fieldSpec.key} ${maybeOpAndValue}`;
        break;
      }
    }

    if (isNonEmptyString(v)) {
      return isNonEmptyString(buf) ? `${buf} ${v}` : v;
    }

    return buf;
  }

  private convertProgramToSearchDocument<
    ProgramT extends TerminalProgram & HasMediaSourceAndLibraryId,
  >(
    program: ProgramT,
  ): TerminalProgramSearchDocument<NoInfer<ProgramT['type']>> {
    const validEids = program.identifiers
      .map((eid) => ({
        id: eid.id,
        source: eid.type,
        sourceId: eid.sourceId
          ? encodeCaseSensitiveId(eid.sourceId)
          : undefined,
      }))
      .filter((eid) => {
        if (
          isValidMultiExternalIdType(eid.source) &&
          isNonEmptyString(eid.sourceId)
        ) {
          return true;
        } else if (
          isValidSingleExternalIdType(eid.source) &&
          isEmpty(eid.sourceId)
        ) {
          return true;
        }
        return false;
      });

    if (isEmpty(validEids) && program.sourceType !== 'local') {
      this.logger.warn('No external ids for item id %s', program.uuid);
    }

    const mergedExternalIds = validEids.map(
      (eid) =>
        `${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedExternalId,
    );

    const width = program.mediaItem?.resolution?.widthPx;
    const height = program.mediaItem?.resolution?.heightPx;
    const videoStream = find(program.mediaItem?.streams, {
      streamType: 'video',
    });
    const audioStream = find(program.mediaItem?.streams, {
      streamType: 'audio',
    });

    const { summary, plot } = extractProgramSummaryAndPlot(program);

    let rating: string | null;
    switch (program.type) {
      case 'movie':
        rating = program.rating;
        break;
      case 'episode':
        rating = program.season?.show?.rating ?? null;
        break;
      case 'track':
      case 'other_video':
      case 'music_video':
      case 'remote_stream':
        rating = null;
        break;
    }

    const { audienceRating, criticRating, countries, collections } =
      programRatingAndOriginFields(program);

    return {
      id: program.uuid,
      duration: program.duration ?? null,
      externalIds: validEids,
      externalIdsMerged: mergedExternalIds,
      originalReleaseDate: Result.attempt(() => dayjs(program.releaseDate))
        .map((_) => _.valueOf())
        .getOrElse(() => null),
      originalReleaseYear: program.year,
      summary,
      plot,
      tagline: program.type === 'movie' ? program.tagline : null,
      title: program.title,
      titleReverse: reverseByCodePoints(program.title),
      sortTitle: program.sortTitle,
      type: program.type,
      index:
        program.type === 'episode'
          ? program.episodeNumber
          : program.type === 'track'
            ? program.trackNumber
            : undefined,
      seasonIndex:
        program.type === 'episode' ? program.season?.index : undefined,
      rating,
      genres: program.genres ?? [],
      actors: program.actors ?? [],
      director: program.directors ?? [],
      writer: program.writers ?? [],
      studio: program.studios ?? [],
      tags: program.tags,
      addedAt: program.createdAt ?? null,
      countries,
      collections,
      audienceRating,
      criticRating,
      mediaSourceId: encodeCaseSensitiveId(program.mediaSourceId),
      libraryId: encodeCaseSensitiveId(program.libraryId),
      videoWidth: width,
      videoHeight: height,
      videoCodec: videoStream?.codec,
      videoBitDepth: nullToUndefined(videoStream?.bitDepth),
      videoDynamicRange: videoStream
        ? videoStream?.colorPrimaries === 'bt2020' ||
          videoStream?.colorTransfer === 'smpte2084' ||
          videoStream?.colorTransfer === 'arib-std-b67'
          ? 'hdr'
          : 'sdr'
        : undefined,
      audioCodec: audioStream?.codec,
      audioChannels: nullToUndefined(audioStream?.channels),
      audioLanguages: getUniqueStreamLanguages(program.mediaItem?.streams, [
        'audio',
      ]),
      subtitleLanguages: getSubtitleLanguages(
        program.mediaItem?.streams,
        program.externalSubtitles,
      ),
      ...getStreamTitleFields(program.mediaItem?.streams),
      state: 'ok',
    } satisfies TerminalProgramSearchDocument<typeof program.type>;
  }

  private convertPartialProgramToSearchDocument<
    ProgramT extends MarkRequired<
      Partial<TerminalProgram & HasMediaSourceAndLibraryId>,
      'uuid' | 'type'
    >,
  >(
    program: ProgramT,
  ): Partial<TerminalProgramSearchDocument<NoInfer<ProgramT['type']>>> {
    const validEids = program.identifiers
      ?.map((eid) => ({
        id: eid.id,
        source: eid.type,
        sourceId: eid.sourceId
          ? encodeCaseSensitiveId(eid.sourceId)
          : undefined,
      }))
      .filter((eid) => {
        if (
          isValidMultiExternalIdType(eid.source) &&
          isNonEmptyString(eid.sourceId)
        ) {
          return true;
        } else if (
          isValidSingleExternalIdType(eid.source) &&
          isEmpty(eid.sourceId)
        ) {
          return true;
        }
        return false;
      });

    if (isEmpty(validEids)) {
      this.logger.warn('No external ids for item id %s', program.uuid);
    }

    const mergedExternalIds = validEids?.map(
      (eid) =>
        `${eid.source}|${eid.sourceId ?? ''}|${eid.id}` satisfies MergedExternalId,
    );

    const width = program.mediaItem?.resolution?.widthPx;
    const height = program.mediaItem?.resolution?.heightPx;
    const videoStream = find(program.mediaItem?.streams, {
      streamType: 'video',
    });
    const audioStream = find(program.mediaItem?.streams, {
      streamType: 'audio',
    });

    const { summary, plot } = extractPartialProgramSummaryAndPlot(program);

    let rating: Nilable<string>;
    switch (program.type) {
      case 'movie':
        rating = program.rating;
        break;
      case 'episode':
        rating = program.season?.show?.rating ?? null;
        break;
      default:
        break;
    }

    return {
      id: program.uuid,
      duration: program.duration,
      externalIds: validEids,
      externalIdsMerged: mergedExternalIds,
      originalReleaseDate: Result.attempt(() => dayjs(program.releaseDate))
        .map((_) => _.valueOf())
        .getOrElse(() => null),
      originalReleaseYear: program.year,
      summary,
      plot,
      tagline: program.type === 'movie' ? program.tagline : null,
      title: program.title,
      titleReverse: program.title
        ? reverseByCodePoints(program.title)
        : program.title,
      type: program.type,
      index:
        program.type === 'episode'
          ? program.episodeNumber
          : program.type === 'track'
            ? program.trackNumber
            : undefined,
      seasonIndex:
        program.type === 'episode' ? program.season?.index : undefined,
      rating,
      genres: program.genres ?? [],
      actors: program.actors ?? [],
      director: program.directors ?? [],
      writer: program.writers ?? [],
      tags: program.tags,
      mediaSourceId: program.mediaSourceId
        ? encodeCaseSensitiveId(program.mediaSourceId)
        : undefined,
      libraryId: program.libraryId
        ? encodeCaseSensitiveId(program.libraryId)
        : undefined,
      videoWidth: width,
      videoHeight: height,
      videoCodec: videoStream?.codec,
      videoBitDepth: nullToUndefined(videoStream?.bitDepth),
      audioCodec: audioStream?.codec,
      audioChannels: nullToUndefined(audioStream?.channels),
      audioLanguages: getUniqueStreamLanguages(program.mediaItem?.streams, [
        'audio',
      ]),
      subtitleLanguages: getSubtitleLanguages(
        program.mediaItem?.streams,
        program.externalSubtitles,
      ),
      ...getStreamTitleFields(program.mediaItem?.streams),
    }; // satisfies TerminalProgramSearchDocument<typeof program.type>;
  }

  static buildFilterableAttributes(
    index: Pick<GenericTunarrSearchIndex, 'filterable' | 'equalityFilterable'>,
  ): FilterableAttributes {
    if (!index.equalityFilterable || index.equalityFilterable.length === 0) {
      return index.filterable;
    }

    return [
      ...index.filterable,
      {
        attributePatterns: index.equalityFilterable,
        features: {
          facetSearch: false,
          filter: {
            equality: true,
            comparison: false,
          },
        },
      },
    ];
  }

  private async syncIndexSettings(index: GenericTunarrSearchIndex) {
    const programsIndex = this.client().index(index.name);
    const settings = buildMeilisearchIndexSettings(index);
    const task = await programsIndex.updateSettings(settings);

    return this.waitForTaskResult(task.taskUid);
  }

  async waitForPendingIndexTasks(): Promise<void> {
    if (!this.started) return;
    // TODO: paginate if > 1000 tasks (requires multiple getTasks calls)
    const tasks = await this.client().tasks.getTasks({
      indexUids: [ProgramsIndex.name],
      statuses: ['enqueued', 'processing'],
      limit: 1000,
    });
    if (tasks.results.length === 0) return;
    this.logger.debug(
      'Waiting for %d pending index task(s) before collection scan',
      tasks.results.length,
    );
    await this.client().tasks.waitForTasks(
      tasks.results.map((t) => t.uid),
      { timeout: 0 },
    );
  }

  private async waitForTaskResult(
    taskId: number,
    canceledIsOk: boolean = false,
  ) {
    let status: EnqueuedTask['status'] = 'enqueued';
    let task: Task;
    do {
      task = await this.client().tasks.getTask(taskId);
      status = task.status;
      await wait(500);
    } while (
      status !== 'canceled' &&
      status !== 'failed' &&
      status !== 'succeeded'
    );

    if (status === 'succeeded' || (canceledIsOk && status === 'canceled')) {
      return;
    }

    throw new Error(
      `Task ${taskId} ended with status ${status}: ${task.error?.code} ${task?.error?.message}`,
    );
  }

  private get dbPath() {
    return path.join(this.serverOptions.databaseDirectory, 'data.ms');
  }
}

function encodeCaseSensitiveId(id: string): SingleCaseString {
  return tag(base32.encode(id));
}

export function decodeCaseSensitiveId(id: SingleCaseString): string {
  return base32.decode(id);
}

export function buildMeilisearchIndexSettings(
  index: GenericTunarrSearchIndex,
): Settings {
  return {
    filterableAttributes: MeilisearchService.buildFilterableAttributes(index),
    sortableAttributes: index.sortable,
    ...(index.searchable ? { searchableAttributes: index.searchable } : {}),
  };
}

export function extractProgramSummaryAndPlot(
  program: Pick<TerminalProgram, 'type'> & {
    summary?: string | null;
    plot?: string | null;
  },
): { summary: string | null; plot: string | null } {
  switch (program.type) {
    case 'movie':
      return {
        summary: program.summary ?? null,
        plot: program.plot ?? null,
      };
    case 'episode':
      return {
        summary: program.summary ?? null,
        plot: null,
      };
    case 'track':
    case 'other_video':
    case 'music_video':
    case 'remote_stream':
      return {
        summary: null,
        plot: null,
      };
  }
}

export function extractPartialProgramSummaryAndPlot(
  program: Pick<TerminalProgram, 'type'> & {
    summary?: Nilable<string>;
    plot?: Nilable<string>;
  },
): { summary: Nilable<string>; plot: Nilable<string> } {
  switch (program.type) {
    case 'movie':
      return {
        summary: program.summary,
        plot: program.plot,
      };
    case 'episode':
      return {
        summary: program.summary,
        plot: null,
      };
    case 'track':
    case 'other_video':
    case 'music_video':
    case 'remote_stream':
      return {
        summary: null,
        plot: null,
      };
  }
}

export function getStreamTitleFields(
  streams: Pick<MediaStream, 'streamType' | 'title'>[] | undefined,
): Pick<
  TerminalProgramSearchDocument<ProgramType>,
  'audioTitles' | 'subtitleTitles'
> {
  return {
    audioTitles: getUniqueStreamTitles(streams, ['audio']),
    subtitleTitles: getUniqueStreamTitles(streams, [
      'subtitles',
      'external_subtitles',
    ]),
  };
}
export function getUniqueStreamTitles(
  streams: Pick<MediaStream, 'streamType' | 'title'>[] | undefined,
  types: MediaStream['streamType'][],
): string[] {
  return uniq(
    seq.collect(streams, (s) =>
      types.includes(s.streamType) && isNonEmptyString(s.title)
        ? s.title
        : undefined,
    ),
  );
}

export function getUniqueStreamLanguages(
  streams:
    | Pick<MediaStream, 'streamType' | 'languageCodeISO6392'>[]
    | undefined,
  types: MediaStream['streamType'][],
): string[] {
  return uniq(
    seq.collect(streams, (s) =>
      types.includes(s.streamType) && isNonEmptyString(s.languageCodeISO6392)
        ? s.languageCodeISO6392
        : undefined,
    ),
  );
}

/**
 * Languages of every subtitle a program has. Local sidecar files are listed
 * apart from the media streams, so both sources are merged.
 */
export function getSubtitleLanguages(
  streams:
    | Pick<MediaStream, 'streamType' | 'languageCodeISO6392'>[]
    | undefined,
  sidecars: { language: string }[] | null | undefined,
): string[] {
  return uniq([
    ...getUniqueStreamLanguages(streams, ['subtitles', 'external_subtitles']),
    ...seq.collect(sidecars, (s) =>
      LanguageService.normalizeLanguageCode(s.language),
    ),
  ]);
}
