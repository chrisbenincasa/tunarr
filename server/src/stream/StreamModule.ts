import { OnDemandChannelService } from '@/services/OnDemandChannelService.js';
import type { ConcatSessionFactory } from '@/stream/ConcatSession.js';
import { ConcatSession } from '@/stream/ConcatSession.js';
import type { ConcatStreamFactory } from '@/stream/ConcatStream.js';
import { ConcatStream } from '@/stream/ConcatStream.js';
import { SessionManager } from '@/stream/SessionManager.js';
import { StreamProgramCalculator } from '@/stream/StreamProgramCalculator.js';
import type {
  HlsSessionProvider,
  HlsSlowerSessionProvider,
} from '@/stream/hls/HlsSession.js';
import { HlsSession } from '@/stream/hls/HlsSession.js';
import { HlsSlowerSession } from '@/stream/hls/HlsSlowerSession.js';
import { EtvNextBinaryResolver } from '@/stream/etv/EtvNextBinaryResolver.js';
import { EtvNextHardwareProbe } from '@/stream/etv/EtvNextHardwareProbe.js';
import { EtvNextDynamicTokenRegistry } from '@/stream/etv/EtvNextDynamicTokenRegistry.js';
import { EtvNextPlayoutWriter } from '@/stream/etv/EtvNextPlayoutWriter.js';
import type { EtvNextSessionProvider } from '@/stream/etv/EtvNextSession.js';
import { EtvNextSession } from '@/stream/etv/EtvNextSession.js';
import { EtvNextTroubleshootRunner } from '@/stream/etv/EtvNextTroubleshootRunner.js';
import { autoFactoryKey, KEYS } from '@/types/inject.js';
import type { ContainerModuleLoadOptions, Factory } from 'inversify';
import { ContainerModule } from 'inversify';
import type { ISettingsDB } from '../db/interfaces/ISettingsDB.ts';
import type { FFmpegAssistedFactory } from '../ffmpeg/FFmpegModule.ts';
import { FillerPickerV2 } from '../services/scheduling/FillerPickerV2.ts';
import { FeatureFlagService } from '../services/FeatureFlagService.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import { bindAssistedFactory } from '../util/assistedInject.ts';
import { bindAutoFactory } from '../util/inject.ts';
import { ProgramStream } from './ProgramStream.ts';
import { ProgramStreamDetailsFetcher } from './ProgramStreamDetailsFetcher.ts';
import type { ProgramStreamFactory } from './ProgramStreamFactory.ts';
import { JellyfinPlayStatusUpdaterPlugin } from './plugins/JellyfinPlayStatusUpdaterPlugin.ts';
import { PlexPlayStatusUpdaterPlugin } from './plugins/PlexPlayStatusUpdaterPlugin.ts';
import { RemoteStreamResolver } from './remote/RemoteStreamResolver.ts';
import { RemoteUrlCache } from './remote/RemoteUrlCache.ts';

const configure = ({ bind }: ContainerModuleLoadOptions) => {
  bind(SessionManager).toSelf().inSingletonScope();

  bindAssistedFactory(bind, KEYS.ProgramStreamFactory, ProgramStream);

  bind<Factory<HlsSession, Parameters<HlsSessionProvider>>>(
    KEYS.HlsSession,
  ).toFactory((ctx) => {
    return (channel, options) => {
      return new HlsSession(
        channel,
        options,
        ctx.get(StreamProgramCalculator),
        ctx.get<ISettingsDB>(KEYS.SettingsDB),
        ctx.get(OnDemandChannelService),
        ctx.get<ProgramStreamFactory>(KEYS.ProgramStreamFactory),
      );
    };
  });

  bind<Factory<HlsSlowerSession, Parameters<HlsSlowerSessionProvider>>>(
    KEYS.HlsSlowerSession,
  ).toFactory((ctx) => {
    return (channel, options) => {
      return new HlsSlowerSession(
        channel,
        options,
        ctx.get(StreamProgramCalculator),
        ctx.get<ProgramStreamFactory>(KEYS.ProgramStreamFactory),
        ctx.get<FFmpegAssistedFactory>(KEYS.FFmpegFactory),
      );
    };
  });

  bind(EtvNextBinaryResolver).toSelf().inSingletonScope();
  bind(EtvNextHardwareProbe).toSelf().inSingletonScope();
  bind(RemoteUrlCache).toSelf().inSingletonScope();
  bind(RemoteStreamResolver).toSelf().inSingletonScope();

  // EtvNextPlayoutWriter is left to autobind. Its import chain reaches back
  // into container.ts, so binding it here would read the class while it is
  // still uninitialized. The factory below touches it lazily, which is safe.

  bind<Factory<EtvNextSession, Parameters<EtvNextSessionProvider>>>(
    KEYS.EtvNextSession,
  ).toFactory((ctx) => {
    return (channel, options) => {
      return new EtvNextSession(
        channel,
        options,
        ctx.get(EtvNextBinaryResolver),
        ctx.get(EtvNextPlayoutWriter),
        ctx.get(ChildProcessHelper),
        ctx.get<ISettingsDB>(KEYS.SettingsDB),
        ctx.get(FeatureFlagService),
        ctx.get(EtvNextDynamicTokenRegistry),
      );
    };
  });

  bind<EtvNextTroubleshootRunner>(KEYS.EtvNextTroubleshootRunner)
    .toDynamicValue(
      (ctx) =>
        new EtvNextTroubleshootRunner(
          ctx.get(EtvNextBinaryResolver),
          ctx.get(EtvNextPlayoutWriter),
          ctx.get(ChildProcessHelper),
        ),
    )
    .inSingletonScope();

  bind<Factory<ConcatSession, Parameters<ConcatSessionFactory>>>(
    KEYS.ConcatSession,
  ).toFactory((ctx) => {
    const concatStreamFactory = ctx.get<ConcatStreamFactory>(
      KEYS.ConcatStreamFactory,
    );
    return (channel, options) => {
      return new ConcatSession(channel, options, concatStreamFactory);
    };
  });

  bind(ProgramStreamDetailsFetcher).toSelf();
  bindAutoFactory(
    bind,
    autoFactoryKey(ProgramStreamDetailsFetcher),
    ProgramStreamDetailsFetcher,
  );

  bind<Factory<ConcatStream, Parameters<ConcatStreamFactory>>>(
    KEYS.ConcatStreamFactory,
  ).toFactory((ctx) => {
    const ffmpegFactory = ctx.get<FFmpegAssistedFactory>(KEYS.FFmpegFactory);
    return (channel, streamMode) => {
      return new ConcatStream(channel, streamMode, ffmpegFactory);
    };
  });

  bind(KEYS.FillerPicker).to(FillerPickerV2).inSingletonScope();

  bind(KEYS.ProgramStreamPlugin).to(PlexPlayStatusUpdaterPlugin);
  bind(KEYS.ProgramStreamPlugin).to(JellyfinPlayStatusUpdaterPlugin);
};

class StreamModule extends ContainerModule {
  constructor() {
    super(configure);
  }
}

export { StreamModule };
