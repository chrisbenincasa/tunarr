import { ServerContext } from '@/ServerContext.js';
import { dbContainer } from '@/db/DBModule.js';
import type { SettingsFile } from '@/db/SettingsDB.js';
import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import { FFmpegModule } from '@/ffmpeg/FFmpegModule.js';
import {
  type GlobalOptions,
  type ServerOptions,
  globalOptions,
  serverOptions,
} from '@/globals.js';
import type { ITimer } from '@/interfaces/ITimer.js';
import { EventService } from '@/services/EventService.js';
import { HdhrService } from '@/services/HDHRService.js';
import { TVGuideService } from '@/services/TvGuideService.js';
import { HealthCheckModule } from '@/services/health_checks/HealthCheckModule.js';
import { StreamModule } from '@/stream/StreamModule.js';
import { TasksModule } from '@/tasks/TasksModule.js';
import { FixerModule } from '@/tasks/fixers/FixerModule.js';
import { autoFactoryKey, KEYS } from '@/types/inject.js';
import type { Maybe } from '@/types/util.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { MutexMap } from '@/util/mutexMap.js';
import { search } from '@tunarr/shared/util';
import type { Factory } from 'inversify';
import { Container, ContainerModule } from 'inversify';
import type { DeepPartial } from 'ts-essentials';
import { App } from './App.ts';
import { SettingsDBFactory } from './db/SettingsDBFactory.ts';
import { ExternalApiModule } from './external/ExternalApiModule.ts';
import { MediaSourceApiFactory } from './external/MediaSourceApiFactory.ts';
import { FfmpegPipelineBuilderModule } from './ffmpeg/builder/pipeline/PipelineBuilderFactory.ts';
import type { IWorkerPool } from './interfaces/IWorkerPool.ts';
import { ChannelLineupLock } from './services/ChannelLineupLock.ts';
import { EntityMutex } from './services/EntityMutex.ts';
import { FileSystemService } from './services/FileSystemService.ts';
import { M3uService } from './services/M3UService.ts';
import { MediaSourceLibraryRefresher } from './services/MediaSourceLibraryRefresher.js';
import { MeilisearchService } from './services/MeilisearchService.ts';
import { NoopWorkerPool } from './services/NoopWorkerPool.ts';
import { ServicesModule } from './services/ServicesModule.ts';
import { StartupService } from './services/StartupService.ts';
import { SystemDevicesService } from './services/SystemDevicesService.ts';
import {
  isWorkerPoolEnabled,
  TunarrWorkerPool,
} from './services/TunarrWorkerPool.ts';
import { TimeSlotSchedulerService } from './services/scheduling/TimeSlotSchedulerService.ts';
import { SearchParser } from './services/search/SearchParser.ts';
import { ChannelLineupMigratorStartupTask } from './services/startup/ChannelLineupMigratorStartupTask.ts';
import { ClearM3uCacheStartupTask } from './services/startup/ClearM3uCacheStartupTask.ts';
import { ClearStreamDirectoriesStartupTask } from './services/startup/ClearStreamDirectoriesStartupTask.ts';
import { GenerateGuideStartupTask } from './services/startup/GenerateGuideStartupTask.ts';
import { RefreshLibrariesStartupTask } from './services/startup/RefreshLibrariesStartupTask.ts';
import { ScheduleJobsStartupTask } from './services/startup/ScheduleJobsStartupTask.ts';
import { SeedFfmpegInfoCache } from './services/startup/SeedFfmpegInfoCache.ts';
import { DetectRemoteStreamToolsStartupTask } from './services/startup/DetectRemoteStreamToolsStartupTask.ts';
import { SeedSystemDevicesStartupTask } from './services/startup/SeedSystemDevicesStartupTask.ts';
import { FixerRunner } from './tasks/fixers/FixerRunner.ts';
import { ChildProcessHelper } from './util/ChildProcessHelper.ts';
import { Timer } from './util/Timer.ts';
import {
  getBooleanEnvVar,
  getNumericEnvVar,
  USE_WORKER_POOL_ENV_VAR,
  WORKER_POOL_SIZE_ENV_VAR,
} from './util/env.ts';

const container = new Container({ autobind: true });

const RootModule = new ContainerModule(({ bind }) => {
  bind<GlobalOptions>(KEYS.GlobalOptions).toDynamicValue(() => globalOptions());
  bind<ServerOptions>(KEYS.ServerOptions).toDynamicValue(() => serverOptions());

  bind<ITimer>(KEYS.Timer).to(Timer);

  bind(SettingsDBFactory).toSelf().inSingletonScope();

  bind<Factory<ISettingsDB>>('Factory<ISettingsDB>').toFactory((context) => {
    const inst = context.get(SettingsDBFactory);
    return (dbPath: string, initialSettings: DeepPartial<SettingsFile>) =>
      inst.get(dbPath, initialSettings);
  });

  bind<ISettingsDB>(KEYS.SettingsDB).toDynamicValue((ctx) => {
    return ctx.get<() => ISettingsDB>('Factory<ISettingsDB>')();
  });

  bind<string>(KEYS.FFmpegPath)
    .toDynamicValue(
      (ctx) =>
        ctx.get<ISettingsDB>(KEYS.SettingsDB).ffmpegSettings()
          .ffmpegExecutablePath,
    )
    .inTransientScope();

  bind<string>(KEYS.FFprobePath)
    .toDynamicValue(
      (ctx) =>
        ctx.get<ISettingsDB>(KEYS.SettingsDB).ffmpegSettings()
          .ffprobeExecutablePath,
    )
    .inTransientScope();

  bind<typeof LoggerFactory>(KEYS.LoggerFactory).toConstantValue(LoggerFactory);

  bind(ServerContext).toSelf().inSingletonScope();

  bind<MutexMap>(KEYS.MutexMap).toDynamicValue(() => new MutexMap());

  // One instance, or it serializes nothing. See ChannelLineupLock.
  bind(ChannelLineupLock).toSelf().inSingletonScope();
  bind(KEYS.ChannelLineupLock).toService(ChannelLineupLock);

  bind<Factory<MutexMap, [Maybe<number>]>>('Factory<MutexMax>').toFactory(
    () => (timeout?: number) => new MutexMap(timeout),
  );

  container.bind(MediaSourceApiFactory).toSelf().inSingletonScope();

  // If we need lazy init...
  // container
  //   .bind<MediaSourceApiFactory>(KEYS.MediaSourceApiFactory)
  //   .to(MediaSourceApiFactory)
  //   .inSingletonScope();

  bind(M3uService).toSelf().inSingletonScope();

  container
    .bind<Factory<MediaSourceApiFactory>>(KEYS.MediaSourceApiFactory)
    .toFactory(
      (ctx) => () => ctx.get<MediaSourceApiFactory>(MediaSourceApiFactory),
    );

  bind(FixerRunner).toSelf().inSingletonScope();
  bind(StartupService).toSelf().inSingletonScope();
  container
    .bind<
      Factory<MediaSourceLibraryRefresher>
    >(KEYS.MediaSourceLibraryRefresher)
    .toFactory(
      (ctx) => () =>
        ctx.get<MediaSourceLibraryRefresher>(MediaSourceLibraryRefresher),
    );

  bind(TVGuideService).toSelf().inSingletonScope();
  bind(EventService).toSelf().inSingletonScope();
  bind(HdhrService).toSelf().inSingletonScope();
  bind(SystemDevicesService).toSelf().inSingletonScope();
  bind(FileSystemService).toSelf().inSingletonScope();
  bind(TunarrWorkerPool).toSelf().inSingletonScope();
  bind<Factory<TimeSlotSchedulerService>>(
    KEYS.TimeSlotSchedulerServiceFactory,
  ).toFactory(
    (ctx) => () => ctx.get<TimeSlotSchedulerService>(TimeSlotSchedulerService),
  );

  bind(KEYS.StartupTask).to(SeedSystemDevicesStartupTask).inSingletonScope();
  bind(KEYS.StartupTask)
    .to(DetectRemoteStreamToolsStartupTask)
    .inSingletonScope();
  bind(KEYS.StartupTask).to(ClearM3uCacheStartupTask).inSingletonScope();
  bind(KEYS.StartupTask)
    .to(ClearStreamDirectoriesStartupTask)
    .inSingletonScope();
  bind(KEYS.StartupTask)
    .to(ChannelLineupMigratorStartupTask)
    .inSingletonScope();
  bind(KEYS.StartupTask).to(SeedFfmpegInfoCache).inSingletonScope();
  bind(KEYS.StartupTask).to(ScheduleJobsStartupTask).inSingletonScope();
  bind(KEYS.StartupTask).to(FixerRunner).inSingletonScope();
  bind(KEYS.StartupTask).to(GenerateGuideStartupTask).inSingletonScope();
  bind(KEYS.StartupTask).to(RefreshLibrariesStartupTask).inSingletonScope();

  if (
    isWorkerPoolEnabled(
      getBooleanEnvVar(USE_WORKER_POOL_ENV_VAR, true),
      getNumericEnvVar(WORKER_POOL_SIZE_ENV_VAR),
    )
  ) {
    bind(KEYS.WorkerPool).toService(TunarrWorkerPool);
  } else {
    bind(KEYS.WorkerPool).to(NoopWorkerPool).inSingletonScope();
  }

  bind<Factory<IWorkerPool>>(KEYS.WorkerPoolFactory).toFactory(
    (ctx) => () => ctx.get(KEYS.WorkerPool),
  );
  bind(EntityMutex).toSelf().inSingletonScope();
  bind(MeilisearchService).toSelf().inSingletonScope();
  bind(KEYS.SearchService).toService(MeilisearchService);

  bind(ChildProcessHelper).toSelf().inSingletonScope();

  bind(App).toSelf().inSingletonScope();

  bind(search.SearchParser).to(search.SearchParser);
  bind<Factory<SearchParser>>(autoFactoryKey(SearchParser)).toFactory(
    (ctx) => () => ctx.get<SearchParser>(SearchParser),
  );
});

container.load(RootModule);
container.load(dbContainer);
container.load(new StreamModule());
container.load(TasksModule);
container.load(HealthCheckModule);
container.load(FixerModule);
container.load(FFmpegModule);
container.load(FfmpegPipelineBuilderModule);
container.load(ServicesModule);
container.load(ExternalApiModule);

export { container };
