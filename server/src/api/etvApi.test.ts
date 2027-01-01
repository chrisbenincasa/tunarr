import type { ChannelStreamMode } from '@tunarr/types';
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import fsp from 'node:fs/promises';
import nodePath from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { StreamLineupItem } from '../db/derived_types/StreamLineup.ts';
import type { ChannelOrmWithTranscodeConfig } from '../db/schema/derivedTypes.ts';
import type { TranscodeConfigOrm } from '../db/schema/TranscodeConfig.ts';
import type { EtvNextBinaryResolver } from '../stream/etv/EtvNextBinaryResolver.ts';
import { EtvNextDynamicTokenRegistry } from '../stream/etv/EtvNextDynamicTokenRegistry.ts';
import { EtvNextHardwareProbe } from '../stream/etv/EtvNextHardwareProbe.ts';
import {
  EtvNextPlayoutWriter,
  MaxCallbacksPerWindow,
} from '../stream/etv/EtvNextPlayoutWriter.ts';
import type {
  AccelRuntime,
  RuntimeCapability,
} from '../stream/etv/generated/describe.ts';
import type { SubtitleMode } from '../stream/etv/generated/channelConfig.ts';
import type { PlayoutItem } from '../stream/etv/generated/playout.ts';
import { FileStreamSource } from '../stream/types.ts';
import { Result } from '../types/result.ts';
import type { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import type { ZodTypeProvider } from '../util/zod.ts';
import { EtvNextApiController } from './etvApi.ts';

// The diagnostics routes read the data directory, which no test server sets.
// Hoisted above the imports, so it cannot reach `os.tmpdir()`.
const { databaseDirectory } = vi.hoisted(() => ({
  databaseDirectory: `${process.env.TMPDIR ?? '/tmp'}/tunarr-etv-api-diagnostics`,
}));
vi.mock('../globals.ts', () => ({
  serverOptions: () => ({ databaseDirectory }),
}));

const channelUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const channelNumber = 7;
// The route rejects a header instant far from wall clock, so the fixture's
// moment has to be a live one rather than a fixed date.
const nowMs = Date.now();

const makeChannel = (errorScreen?: string) =>
  ({
    uuid: channelUuid,
    number: channelNumber,
    offline: { mode: 'pic', picture: '/media/offline.png' },
    transcodeConfig: {
      resolution: { widthPx: 1920, heightPx: 1080 },
      ...(errorScreen ? { errorScreen } : {}),
    },
  }) as unknown as ChannelOrmWithTranscodeConfig;

/** A config the backend takes as-is, which each compatibility case perturbs. */
const supportedTranscodeConfig = {
  videoFormat: 'h264',
  audioFormat: 'aac',
  hardwareAccelerationMode: 'none',
  vaapiDriver: 'system',
  threadCount: 0,
  videoPreset: null,
  videoProfile: null,
  audioVolumePercent: 100,
  fillerAudioVolumePercent: null,
  fillerAudioLoudnormConfig: null,
  normalizeFrameRate: false,
} as unknown as TranscodeConfigOrm;

const exampleDescribePath = nodePath.join(
  import.meta.dirname,
  '../stream/etv/schema/example-describe.json',
);

/**
 * Stands in for `ersatztv-channel describe --probe`. Like the worker's config
 * finalize, it fails an mpeg2video overlay that has no bitrate.
 */
function fakeDescribe(runtime: RuntimeCapability) {
  return vi.fn(async (_exe: string, args: string[]) => {
    const overlayPath = args[args.length - 1] ?? '';
    const overlay = JSON.parse(await fsp.readFile(overlayPath, 'utf-8')) as {
      normalization: { video: { format?: string; bitrate_kbps?: number } };
    };
    const { video } = overlay.normalization;
    if (video.format === 'mpeg2video' && video.bitrate_kbps === undefined) {
      throw new Error('ersatztv-channel exited with code 1');
    }

    const output = JSON.parse(
      await fsp.readFile(exampleDescribePath, 'utf-8'),
    ) as Record<string, unknown>;
    output.runtime_capability = runtime;
    return JSON.stringify(output);
  });
}

const programItem = (streamDuration: number): StreamLineupItem =>
  ({
    type: 'program',
    program: { uuid: 'prog-1', mediaSourceId: 'src-1' },
    infiniteLoop: false,
    programBeginMs: nowMs,
    duration: streamDuration,
    streamDuration,
    startOffset: 0,
  }) as unknown as StreamLineupItem;

/**
 * Mounts the route over a real writer, so a schedule failure is answered the
 * way it would be in production rather than by a stand-in.
 */
async function makeApp({
  lineupItem = programItem(600_000),
  scheduleFails = false,
  channelExists = true,
  errorScreen,
  transcodeConfig,
  probeRuntime = {
    ffmpeg: { path: 'ffmpeg', version: '8.1', hwaccels: [] },
    accels: [],
  },
  sessionModes = { streamMode: 'hls', subtitleMode: 'burn' },
}: {
  lineupItem?: StreamLineupItem;
  scheduleFails?: boolean;
  channelExists?: boolean;
  errorScreen?: string;
  transcodeConfig?: Partial<TranscodeConfigOrm>;
  probeRuntime?: RuntimeCapability;
  sessionModes?: {
    streamMode: ChannelStreamMode;
    subtitleMode: SubtitleMode;
  };
} = {}) {
  const programCalculator = {
    getCurrentLineupItem: vi.fn(() =>
      Promise.resolve(
        scheduleFails
          ? Result.failure<never>('no lineup')
          : Result.success({ lineupItem }),
      ),
    ),
  };

  const streamDetailsFetcher = {
    getStream: vi.fn(() =>
      Promise.resolve(
        Result.success({
          streamSource: new FileStreamSource('/media/a.mkv'),
          streamDetails: {},
        }),
      ),
    ),
  };

  const mediaSourceDB = {
    getById: vi.fn(() => Promise.resolve({ id: 'src-1' })),
  };
  const onDemandService = {
    getLiveTimestamp: vi.fn((_id: string, t: number) => Promise.resolve(t)),
  };

  const playoutWriter = new EtvNextPlayoutWriter(
    programCalculator as never,
    streamDetailsFetcher as never,
    mediaSourceDB as never,
    onDemandService as never,
    {
      selectAudioAndSubtitleStreams: vi.fn(() =>
        Promise.resolve({ audioStream: { index: 1 }, subtitleStream: null }),
      ),
    } as never,
    { resolve: vi.fn(() => Promise.resolve(undefined)) } as never,
    {
      resolveImageAsset: vi.fn((raw: string | undefined) =>
        Promise.resolve(raw),
      ),
      resolveSoundtrackAsset: vi.fn((raw: string | undefined) =>
        Promise.resolve(raw),
      ),
    } as never,
  );

  const channel = makeChannel(errorScreen);
  const channelDB = {
    getChannelOrm: vi.fn(() =>
      Promise.resolve(channelExists ? channel : undefined),
    ),
  };

  const etvSession = {
    stop: vi.fn(() => Promise.resolve()),
    recordResolvedItem: vi.fn(),
  };
  const sessionManager = { getEtvNextSession: vi.fn(() => etvSession) };

  const transcodeConfigDB = {
    getById: vi.fn(() =>
      Promise.resolve(
        transcodeConfig
          ? { ...supportedTranscodeConfig, ...transcodeConfig }
          : undefined,
      ),
    ),
  };

  const tokenRegistry = new EtvNextDynamicTokenRegistry();
  const token = tokenRegistry.issue({
    channelUuid,
    channelNumber,
    ...sessionModes,
  });

  const describeProbe = fakeDescribe(probeRuntime);
  const hardwareProbe = new EtvNextHardwareProbe(
    {
      resolveChecked: vi.fn(() => Promise.resolve('/opt/ersatztv-channel')),
    } as unknown as EtvNextBinaryResolver,
    { getStdout: describeProbe } as unknown as ChildProcessHelper,
  );

  const controller = new EtvNextApiController(
    tokenRegistry,
    channelDB as never,
    playoutWriter,
    hardwareProbe,
  );

  const app = Fastify().withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorateRequest('serverCtx', null);
  app.addHook('onRequest', (req, _res, done) => {
    (req as unknown as { serverCtx: unknown }).serverCtx = {
      sessionManager,
      transcodeConfigDB,
      settings: {
        ffmpegSettings: () => ({ ffmpegExecutablePath: '/usr/bin/ffmpeg' }),
      },
    };
    done();
  });
  await app.register(controller.mount);

  return {
    app,
    token,
    tokenRegistry,
    channelDB,
    programCalculator,
    onDemandService,
    sessionManager,
    etvSession,
    playoutWriter,
    transcodeConfigDB,
    describeProbe,
  };
}

function request(
  app: Awaited<ReturnType<typeof makeApp>>['app'],
  headers: Record<string, string>,
) {
  return app.inject({ method: 'GET', url: '/etv/playout-item', headers });
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('authorization', () => {
  test('answers a session token with the item it asked for', async () => {
    const { app, token } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-channel': `${channelNumber}`,
      'x-etv-now': new Date(nowMs).toISOString(),
    });

    expect(response.statusCode).toBe(200);
    const item = response.json<PlayoutItem>();
    expect(Date.parse(item.start)).toBe(nowMs);
    expect(item.source).toMatchObject({ source_type: 'local' });
  });

  test('refuses a request carrying no token', async () => {
    const { app } = await makeApp();

    expect((await request(app, {})).statusCode).toBe(401);
  });

  test('refuses a token no session holds', async () => {
    const { app } = await makeApp();

    expect((await request(app, bearer('not-a-real-token'))).statusCode).toBe(
      401,
    );
  });

  test('refuses a basic credential', async () => {
    const { app, token } = await makeApp();

    const response = await request(app, {
      authorization: `Basic ${token}`,
    });

    expect(response.statusCode).toBe(401);
  });

  // The token dies with the session, so a worker Tunarr has stopped cannot
  // keep pulling programming.
  test('refuses a token once its session has stopped', async () => {
    const { app, token, tokenRegistry } = await makeApp();
    tokenRegistry.revoke(channelUuid, token);

    expect((await request(app, bearer(token))).statusCode).toBe(401);
  });
});

describe('the requested channel', () => {
  // The header is the worker's word for which channel it is. The token is
  // Tunarr's, and only the token decides.
  test('comes from the token rather than the header', async () => {
    const { app, token, channelDB } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-channel': '999',
    });

    expect(response.statusCode).toBe(200);
    expect(channelDB.getChannelOrm).toHaveBeenCalledWith(channelUuid);
  });

  // The worker's config was written for the modes the session started with.
  // An item resolved for different ones would force a transcode or drop the
  // subtitles the playlist advertises.
  test('is resolved in the modes the session started with', async () => {
    const { app, token, playoutWriter } = await makeApp({
      sessionModes: { streamMode: 'hls_direct_v2', subtitleMode: 'convert' },
    });
    const resolve = vi.spyOn(playoutWriter, 'resolveDynamicItem');

    const response = await request(app, bearer(token));

    expect(response.statusCode).toBe(200);
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: expect.objectContaining({
          uuid: channelUuid,
          streamMode: 'hls_direct_v2',
        }),
        subtitleMode: 'convert',
      }),
    );
  });

  test('reports a channel that has been deleted underneath the worker', async () => {
    const { app, token } = await makeApp({ channelExists: false });

    expect((await request(app, bearer(token))).statusCode).toBe(404);
  });
});

describe('the requested instant', () => {
  test('is the transcode position, which runs ahead of wall clock', async () => {
    const { app, token, programCalculator } = await makeApp();
    const aheadMs = Date.now() + 44_000;

    await request(app, {
      ...bearer(token),
      'x-etv-now': new Date(aheadMs).toISOString(),
    });

    expect(programCalculator.getCurrentLineupItem).toHaveBeenCalledWith(
      expect.objectContaining({ startTime: aheadMs }),
    );
  });

  test('falls back to wall clock when the header is unusable', async () => {
    const { app, token, programCalculator } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': 'halfway through tuesday',
    });

    expect(response.statusCode).toBe(200);
    expect(programCalculator.getCurrentLineupItem).toHaveBeenCalled();
  });

  // Date.parse takes far more than RFC3339, and a wrong-but-parseable instant
  // resolves the schedule for the wrong moment instead of falling back.
  test('rejects a header Date.parse would take but RFC3339 would not', async () => {
    const { app, token, programCalculator } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': '5',
    });

    expect(response.statusCode).toBe(200);
    const [call] = programCalculator.getCurrentLineupItem.mock.calls;
    expect(call?.[0].startTime).toBeGreaterThan(Date.now() - 10_000);
  });

  test('rejects an instant too far from wall clock to be a transcode position', async () => {
    const { app, token, programCalculator } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': new Date(Date.now() + 400 * 86_400_000).toISOString(),
    });

    expect(response.statusCode).toBe(200);
    const [call] = programCalculator.getCurrentLineupItem.mock.calls;
    expect(call?.[0].startTime).toBeLessThan(Date.now() + 10_000);
  });

  // An expanded year renders back as a 5-digit-year timestamp, which the
  // playout schema rejects, which would answer the worker with a 500.
  test('answers an expanded-year instant with a playable item', async () => {
    const { app, token } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': '+012026-01-01T00:00:00.000Z',
    });

    expect(response.statusCode).toBe(200);
    const item = response.json<PlayoutItem>();
    expect(item.start).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(item.source ?? item.tracks).toBeDefined();
  });

  test('answers the largest instant Date.parse takes with a playable item', async () => {
    const { app, token } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': '+275760-09-13T00:00:00.000Z',
    });

    expect(response.statusCode).toBe(200);
    expect(Number.isNaN(Date.parse(response.json<PlayoutItem>().finish))).toBe(
      false,
    );
  });

  test('ignores an unusable window end rather than failing the request', async () => {
    const { app, token } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-until': '+275760-09-13T00:00:00.000Z',
    });

    expect(response.statusCode).toBe(200);
  });

  test('runs through the on-demand cursor', async () => {
    const { app, token, onDemandService } = await makeApp();

    await request(app, {
      ...bearer(token),
      'x-etv-now': new Date(nowMs).toISOString(),
    });

    expect(onDemandService.getLiveTimestamp).toHaveBeenCalledWith(
      channelUuid,
      nowMs,
    );
  });
});

describe('failure', () => {
  // An error status costs the viewer black video with nothing logged upstream,
  // so the schedule failing still has to come back as something playable.
  test('answers an unresolvable schedule with an error screen, not a 500', async () => {
    const { app, token } = await makeApp({ scheduleFails: true });

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': new Date(nowMs).toISOString(),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<PlayoutItem>().tracks?.video?.source).toMatchObject({
      source_type: 'lavfi',
    });
  });

  test('never answers with a dynamic source, which upstream rejects', async () => {
    const { app, token } = await makeApp();

    const response = await request(app, bearer(token));

    expect(JSON.stringify(response.json())).not.toContain('"dynamic"');
  });
});

// The session ends a worker that stops asking for items, so a successful
// resolve has to tell it when the next request is owed.
describe('the silence watchdog', () => {
  test("is fed the resolved item's end", async () => {
    const { app, token, etvSession } = await makeApp();

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': new Date(nowMs).toISOString(),
    });

    const { finish } = response.json() as { finish: string };
    expect(etvSession.recordResolvedItem).toHaveBeenCalledWith(
      Date.parse(finish),
    );
  });

  test('is not fed when no item could be resolved', async () => {
    const { app, token, etvSession } = await makeApp({
      scheduleFails: true,
      errorScreen: 'kill',
    });

    await request(app, bearer(token));

    expect(etvSession.recordResolvedItem).not.toHaveBeenCalled();
  });
});

// The worker writes a dossier per failed item and tells Tunarr nothing about
// them, so these routes are the only way anyone gets at them.
describe('diagnostic dossiers', () => {
  // These routes key on the path parameter rather than a session token, and
  // the parameter is validated as a UUID.
  const diagnosticsChannelUuid = '2f1a6d8e-9c4b-4a7e-8f10-3b5c7d9e0a12';
  const channelFolder = nodePath.join(
    databaseDirectory,
    'etv-diagnostics',
    diagnosticsChannelUuid,
  );

  async function writeDossier(name: string) {
    const full = nodePath.join(channelFolder, name);
    await fsp.mkdir(full, { recursive: true });
    await fsp.writeFile(nodePath.join(full, 'ffreport.log'), 'ffmpeg started');
  }

  afterEach(async () => {
    await fsp.rm(databaseDirectory, { recursive: true, force: true });
  });

  test('list what the worker left for a channel', async () => {
    const { app } = await makeApp();
    await writeDossier('7_0001');

    const response = await app.inject({
      method: 'GET',
      url: `/etv/channels/${diagnosticsChannelUuid}/diagnostics`,
    });

    expect(response.statusCode).toBe(200);
    const { dossiers } = response.json() as {
      dossiers: { name: string; sizeBytes: number }[];
    };
    expect(dossiers).toHaveLength(1);
    expect(dossiers[0]?.name).toBe('7_0001');
    expect(dossiers[0]?.sizeBytes).toBe('ffmpeg started'.length);
  });

  test('list nothing for a channel that has never failed', async () => {
    const { app } = await makeApp();

    const response = await app.inject({
      method: 'GET',
      url: `/etv/channels/${diagnosticsChannelUuid}/diagnostics`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ dossiers: [] });
  });

  test('come down as one zip', async () => {
    const { app } = await makeApp();
    await writeDossier('7_0001');
    await writeDossier('7_0002');

    const response = await app.inject({
      method: 'GET',
      url: `/etv/channels/${diagnosticsChannelUuid}/diagnostics.zip`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/zip');
    expect(response.headers['content-disposition']).toContain('attachment');
    // The local file header every zip entry starts with.
    expect(response.rawPayload.subarray(0, 4)).toEqual(
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    );
  });

  test('answer 404 rather than an empty zip', async () => {
    const { app } = await makeApp();

    const response = await app.inject({
      method: 'GET',
      url: `/etv/channels/${diagnosticsChannelUuid}/diagnostics.zip`,
    });

    expect(response.statusCode).toBe(404);
  });
});

// A channel whose error screen is 'kill' wants the stream over rather than a
// picture on it, and only the session can end it.
describe("the 'kill' error screen", () => {
  test('answers 503 and stops the session', async () => {
    const { app, token, sessionManager, etvSession } = await makeApp({
      scheduleFails: true,
      errorScreen: 'kill',
    });

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': new Date(nowMs).toISOString(),
    });

    expect(response.statusCode).toBe(503);
    expect(sessionManager.getEtvNextSession).toHaveBeenCalledWith(channelUuid);
    expect(etvSession.stop).toHaveBeenCalled();
  });

  test('still answers 503 when no session is registered', async () => {
    const { app, token, sessionManager } = await makeApp({
      scheduleFails: true,
      errorScreen: 'kill',
    });
    sessionManager.getEtvNextSession.mockReturnValue(
      undefined as unknown as { stop: () => Promise<void> },
    );

    const response = await request(app, bearer(token));

    expect(response.statusCode).toBe(503);
  });

  test('answers 503 rather than 500 when stopping the session fails', async () => {
    const { app, token, etvSession } = await makeApp({
      scheduleFails: true,
      errorScreen: 'kill',
    });
    etvSession.stop.mockReturnValue(Promise.reject(new Error('no')));

    const response = await request(app, bearer(token));

    expect(response.statusCode).toBe(503);
  });
});

describe('callback rate', () => {
  // A schedule that answers every instant with a millisecond of filler cannot
  // be walked forward to anything playable, so the walk gives up and the route
  // still answers with something the worker can play.
  test('answers a schedule of nothing but millisecond items with an error screen', async () => {
    const { app, token } = await makeApp({ lineupItem: programItem(1) });

    const response = await request(app, {
      ...bearer(token),
      'x-etv-now': new Date(nowMs).toISOString(),
    });

    expect(response.statusCode).toBe(200);
    const item = response.json<PlayoutItem>();
    expect(item.tracks?.video?.source).toMatchObject({
      source_type: 'lavfi',
    });
    expect(
      Date.parse(item.finish) - Date.parse(item.start),
    ).toBeGreaterThanOrEqual(1_000);
  });

  test('backs a flooding channel off instead of walking the schedule again', async () => {
    const { app, token, programCalculator } = await makeApp();

    for (let i = 0; i < MaxCallbacksPerWindow + 5; i++) {
      const response = await request(app, bearer(token));
      expect(response.statusCode).toBe(200);
    }

    expect(programCalculator.getCurrentLineupItem.mock.calls.length).toBe(
      MaxCallbacksPerWindow,
    );
  });
});

describe('transcode config compatibility', () => {
  const compatibility = (
    app: Awaited<ReturnType<typeof makeApp>>['app'],
    id = '11111111-2222-4333-8444-555555555555',
  ) =>
    app.inject({
      method: 'GET',
      url: `/etv/transcode_configs/${id}/compatibility`,
    });

  test('passes a config the backend can encode', async () => {
    const { app } = await makeApp({ transcodeConfig: {} });

    const response = await compatibility(app);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      supported: true,
      unsupported: [],
      ignored: [],
    });
  });

  test('refuses a codec the backend cannot encode, naming the field', async () => {
    const { app } = await makeApp({
      transcodeConfig: {
        audioFormat: 'mp3',
      } as Partial<TranscodeConfigOrm>,
    });

    const response = await compatibility(app);

    expect(response.statusCode).toBe(200);
    const body = response.json<{
      supported: boolean;
      unsupported: { field: string; value: string }[];
    }>();
    expect(body.supported).toBe(false);
    expect(body.unsupported).toEqual([
      expect.objectContaining({ field: 'audioFormat', value: 'mp3' }),
    ]);
  });

  test('reports a dropped setting without refusing the config', async () => {
    const { app } = await makeApp({
      transcodeConfig: { videoPreset: 'slow' } as Partial<TranscodeConfigOrm>,
    });

    const response = await compatibility(app);

    expect(response.statusCode).toBe(200);
    const body = response.json<{
      supported: boolean;
      ignored: { field: string }[];
    }>();
    expect(body.supported).toBe(true);
    expect(body.ignored.map((i) => i.field)).toEqual(['videoPreset']);
  });

  test('answers 404 for a config that does not exist', async () => {
    const { app } = await makeApp();

    const response = await compatibility(app);

    expect(response.statusCode).toBe(404);
  });
});

describe('transcode config hardware', () => {
  const hardware = (
    app: Awaited<ReturnType<typeof makeApp>>['app'],
    id = '11111111-2222-4333-8444-555555555555',
  ) =>
    app.inject({
      method: 'GET',
      url: `/etv/transcode_configs/${id}/hardware`,
    });

  const vaapi = (overrides: Partial<AccelRuntime> = {}): AccelRuntime => ({
    accel: 'vaapi',
    configured: true,
    status: 'available',
    error: null,
    device: '/dev/dri/renderD128',
    driver: null,
    decode: [],
    encode: [{ format: 'h264', bit_depths: [8] }],
    ...overrides,
  });

  const probed = (accels: AccelRuntime[]): RuntimeCapability => ({
    ffmpeg: { path: '/usr/bin/ffmpeg', version: '8.1', hwaccels: ['vaapi'] },
    accels,
  });

  test('warns when this machine cannot open the configured accel', async () => {
    const { app } = await makeApp({
      transcodeConfig: {
        hardwareAccelerationMode: 'vaapi',
        videoBitRate: 10000,
        videoBufferSize: 20000,
      } as Partial<TranscodeConfigOrm>,
      probeRuntime: probed([
        vaapi({ status: 'probe_failed', error: 'vaInitialize failed' }),
      ]),
    });

    const response = await hardware(app);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      warnings: [
        {
          field: 'hardwareAccelerationMode',
          reason:
            'could not open vaapi on /dev/dri/renderD128: vaInitialize failed',
        },
      ],
    });
  });

  test('warns about an mpeg2video config the accel cannot encode', async () => {
    const { app, describeProbe } = await makeApp({
      transcodeConfig: {
        hardwareAccelerationMode: 'vaapi',
        videoFormat: 'mpeg2video',
        videoBitRate: 6000,
        videoBufferSize: 12000,
      } as Partial<TranscodeConfigOrm>,
      probeRuntime: probed([vaapi()]),
    });

    const response = await hardware(app);

    expect(describeProbe).toHaveBeenCalledOnce();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      warnings: [
        {
          field: 'videoFormat',
          reason:
            'vaapi cannot encode mpeg2video on this machine, so it encodes in software',
        },
      ],
    });
  });

  test('is empty when the machine encodes the config in hardware', async () => {
    const { app } = await makeApp({
      transcodeConfig: {
        hardwareAccelerationMode: 'vaapi',
        videoBitRate: 10000,
        videoBufferSize: 20000,
      } as Partial<TranscodeConfigOrm>,
      probeRuntime: probed([vaapi()]),
    });

    const response = await hardware(app);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ warnings: [] });
  });

  test('is empty without probing for a config that encodes in software', async () => {
    const { app, describeProbe } = await makeApp({ transcodeConfig: {} });

    const response = await hardware(app);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ warnings: [] });
    expect(describeProbe).not.toHaveBeenCalled();
  });

  test('answers 404 for a config that does not exist', async () => {
    const { app } = await makeApp();

    const response = await hardware(app);

    expect(response.statusCode).toBe(404);
  });
});
