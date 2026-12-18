import { isString } from 'lodash-es';

const KEYS = {
  GlobalOptions: Symbol.for('GlobalOptions'),
  ServerOptions: Symbol.for('ServerOptions'),

  LoggerFactory: Symbol.for('LoggerFactory'),
  RootLogger: Symbol.for('RootLogger'),
  Timer: Symbol.for('Timer'),
  MutexMap: Symbol.for('MutexMap'),

  Database: Symbol.for('Database'),
  DrizzleDB: Symbol.for('DrizzleDB'),
  DatabaseFactory: Symbol.for('DatabaseFactory'),
  DrizzleDatabaseFactory: Symbol.for('DrizzleDatabaseFactory'),
  ChannelDB: Symbol.for('ChannelDB'),
  ProgramDB: Symbol.for('ProgramDB'),
  CollectionDB: Symbol.for('CollectionDB'),
  FillerListDB: Symbol.for('FillerListDB'),
  SettingsDB: Symbol.for('SettingsDB'),
  MediaSourceApiFactory: Symbol.for('MediaSourceApiFactory'),
  TimeSlotSchedulerServiceFactory: Symbol.for(
    'TimeSlotSchedulerServiceFactory',
  ),
  MediaSourceLibraryRefresher: Symbol.for('MediaSourceLibraryRefresher'),
  ProgramDaoMinterFactory: Symbol.for('ProgramDaoMinterFactory'),
  FFmpegPath: Symbol.for('FFmpegPath'),
  FFprobePath: Symbol.for('FFprobePath'),

  // Streaming
  HlsSession: Symbol.for('HlsSession'),
  HlsSlowerSession: Symbol.for('HlsSlowerSession'),
  ConcatSession: Symbol.for('ConcatSession'),
  EtvNextSession: Symbol.for('EtvNextSession'),
  EtvNextTroubleshootRunner: Symbol.for('EtvNextTroubleshootRunner'),
  HlsSessionProvder: Symbol.for('HlsSessionProvider'),
  ProgramStreamFactory: Symbol.for('Factory<ProgramStream>'),
  ProgramStreamPlugin: Symbol.for('ProgramStreamPlugin'),
  JellyfinStreamDetails: Symbol.for('JellyfinStreamDetails'),
  JellyfinStreamDetailsFactory: Symbol.for('JellyfinStreamDetailsFactory'),
  PlexStreamDetails: Symbol.for('PlexStreamDetails'),
  PlexStreamDetailsFactory: Symbol.for('PlexStreamDetailsFactory'),
  EmbyStreamDetails: Symbol.for('EmbyStreamDetails'),
  EmbyStreamDetailsFactory: Symbol.for('EmbyStreamDetailsFactory'),
  LocalStreamDetailsFactory: Symbol.for('LocalStreamDetailsFactory'),
  FFmpegFactory: Symbol.for('FFmpegFactory'),
  ConcatStreamFactory: Symbol.for('ConcatStreamFactory'),
  PipelineBuilderFactory: Symbol.for('PipelineBuilderFactory'),
  UpdateXmlTvTaskFactory: Symbol.for('Factory<UpdateXmlTvTask>'),

  // Services
  HealthCheck: Symbol.for('HealthCheck'),
  StartupTask: Symbol.for('StartupTask'),
  Fixer: Symbol.for('Fixer'),
  WorkerPool: Symbol.for('WorkerPool'),
  WorkerPoolFactory: Symbol.for('WorkerPoolFactory'),
  PlexCanonicalizer: Symbol.for('PlexCanonicalizer'),
  JellyfinCanonicalizer: Symbol.for('JellyfinCanonicalizer'),
  EmbyCanonicalizer: Symbol.for('EmbyCanonicalizer'),
  LocalFolderCanonicalizer: Symbol.for('LocalFolderCanonicalizer'),
  LocalMediaCanonicalizer: Symbol.for('LocalMediaCanonicalizer'),
  ContentSourceUpdateFactory: Symbol.for('ContentSourceUpdateFactory'),

  ChannelLineupLock: Symbol.for('ChannelLineupLock'),
  FillerPicker: Symbol.for('FillerPicker'),
  ChannelCache: Symbol.for('ChannelCache'),
  SearchService: Symbol.for('SearchService'),
  PlexApiClientFactory: Symbol.for('PlexApiClientFactory'),
  JellyfinApiClientFactory: Symbol.for('JellyfinApiClientFactory'),
  EmbyApiClientFactory: Symbol.for('EmbyApiClientFactory'),
  MediaSourceMovieLibraryScanner: Symbol.for('MediaSourceMovieLibraryScanner'),
  MediaSourceTvShowLibraryScanner: Symbol.for(
    'MediaSourceTvShowLibraryScanner',
  ),
  MediaSourceMusicLibraryScanner: Symbol.for('MediaSourceMusicLibraryScanner'),
  MediaSourceOtherVideoLibraryScanner: Symbol.for(
    'MediaSourceOtherVideoLibraryScanner',
  ),
  MediaSourceMusicVideoLibraryScanner: Symbol.for(
    'MediaSourceMusicVideoLibraryScanner',
  ),
  MediaSourceLibraryScanner: Symbol.for('MediaSourceLibraryScanner'),
  LocalMediaSourceScanner: Symbol.for('LocalMediaSourceScanner'),
  ExternalCollectionScanner: Symbol.for('ExternalCollectionScanner'),
  ExternalCollectionScannerFactory: Symbol.for(
    'ExternalCollectionScannerFactory',
  ),

  // Tasks
  Task: Symbol.for('Task'),
  StartupTasks: Symbol.for('StartupTasks'),

  // ProgramDB repositories
  BasicProgramRepository: Symbol.for('BasicProgramRepository'),
  ProgramGroupingRepository: Symbol.for('ProgramGroupingRepository'),
  ProgramExternalIdRepository: Symbol.for('ProgramExternalIdRepository'),
  ProgramUpsertRepository: Symbol.for('ProgramUpsertRepository'),
  ProgramMetadataRepository: Symbol.for('ProgramMetadataRepository'),
  ProgramGroupingUpsertRepository: Symbol.for(
    'ProgramGroupingUpsertRepository',
  ),
  ProgramSearchRepository: Symbol.for('ProgramSearchRepository'),
  ProgramStateRepository: Symbol.for('ProgramStateRepository'),

  // Stream Selection
  CelEvaluationService: Symbol.for('CelEvaluationService'),
  StreamSelectionProfileResolver: Symbol.for('StreamSelectionProfileResolver'),

  // ChannelDB repositories
  BasicChannelRepository: Symbol.for('BasicChannelRepository'),
  ChannelProgramRepository: Symbol.for('ChannelProgramRepository'),
  ChannelReadOpsRepository: Symbol.for('ChannelReadOpsRepository'),
  LineupRepository: Symbol.for('LineupRepository'),
  ChannelConfigRepository: Symbol.for('ChannelConfigRepository'),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Constructor = { new (...args: any[]): any };

export function factoryKey(s: Constructor): symbol;
export function factoryKey(s: string): symbol;
export function factoryKey(s: Constructor | string): symbol {
  return Symbol.for(`Factory<${isString(s) ? s : s.name}>`);
}

export function autoFactoryKey(s: Constructor): symbol;
export function autoFactoryKey(s: string): symbol;
export function autoFactoryKey(s: Constructor | string): symbol {
  return Symbol.for(`AutoFactory<${isString(s) ? s : s.name}>`);
}

export { KEYS };
