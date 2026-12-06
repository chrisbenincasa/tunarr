import type { TranscodeConfig } from '@tunarr/types';
import path from 'node:path';
import tmp from 'tmp-promise';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { setGlobalOptionsUnchecked } from '../globals.ts';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { transcodeConfigOrmToDto } from './converters/transcodeConfigConverters.ts';
import { DBAccess } from './DBAccess.ts';
import { TranscodeConfigDB } from './TranscodeConfigDB.ts';

type Fixture = {
  transcodeConfigDB: TranscodeConfigDB;
};

const test = baseTest.extend<Fixture>({
  transcodeConfigDB: async ({}, use) => {
    const dir = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dir.path);
    await bootstrapTunarr(
      setGlobalOptionsUnchecked({
        database: dir.path,
        log_level: 'error',
        verbose: 0,
      }),
    );
    const dbPath = path.join(dir.path, 'db.db');
    const drizzle = DBAccess.instance.getOrCreateConnection(dbPath).drizzle;
    await use(new TranscodeConfigDB(drizzle));
    await DBAccess.instance.closeConnection(dbPath);
    await dir.cleanup();
  },
});

function buildConfigInput(
  overrides: Partial<Omit<TranscodeConfig, 'id'>> = {},
): Omit<TranscodeConfig, 'id'> {
  return {
    name: 'Test Config',
    threadCount: 0,
    hardwareAccelerationMode: 'none',
    vaapiDriver: 'system',
    vaapiDevice: null,
    amfDevice: null,
    resolution: { widthPx: 1920, heightPx: 1080 },
    videoFormat: 'h264',
    videoProfile: null,
    videoPreset: null,
    videoBitDepth: 8,
    videoBitRate: 5000,
    videoBufferSize: 10000,
    audioChannels: 2,
    audioFormat: 'aac',
    audioBitRate: 192,
    audioBufferSize: 384,
    audioSampleRate: 48,
    audioVolumePercent: 100,
    audioLoudnormConfig: null,
    normalizeFrameRate: false,
    deinterlaceVideo: true,
    disableChannelOverlay: false,
    errorScreen: 'pic',
    errorScreenAudio: 'silent',
    isDefault: false,
    disableHardwareDecoder: false,
    disableHardwareEncoding: false,
    disableHardwareFilters: false,
    ...overrides,
  };
}

describe('TranscodeConfigDB', () => {
  test('reads migrated transcode configs including amfDevice column', async ({
    transcodeConfigDB,
  }) => {
    const configs = await transcodeConfigDB.getAll();
    expect(configs.length).toBeGreaterThanOrEqual(1);
    const defaultConfig = configs.find((c) => c.isDefault);
    expect(defaultConfig).toBeDefined();
    expect(defaultConfig?.amfDevice).toBeNull();
  });

  test('round-trips amf, rkmpp, and vulkan hardware acceleration modes and amfDevice', async ({
    transcodeConfigDB,
  }) => {
    const amfInserted = await transcodeConfigDB.insertConfig(
      buildConfigInput({
        name: 'AMF Config',
        hardwareAccelerationMode: 'amf',
        amfDevice: 1,
      }),
    );
    const amfLoaded = await transcodeConfigDB.getById(amfInserted.uuid);
    expect(amfLoaded?.hardwareAccelerationMode).toBe('amf');
    expect(amfLoaded?.amfDevice).toBe(1);

    if (!amfLoaded) {
      throw new Error('Expected inserted AMF config to exist');
    }

    await transcodeConfigDB.updateConfig(amfLoaded.uuid, {
      ...transcodeConfigOrmToDto(amfLoaded),
      amfDevice: 0,
    });
    const amfUpdated = await transcodeConfigDB.getById(amfLoaded.uuid);
    expect(amfUpdated?.amfDevice).toBe(0);

    const rkmppInserted = await transcodeConfigDB.insertConfig(
      buildConfigInput({
        name: 'RKMPP Config',
        hardwareAccelerationMode: 'rkmpp',
        amfDevice: null,
      }),
    );
    expect(
      (await transcodeConfigDB.getById(rkmppInserted.uuid))
        ?.hardwareAccelerationMode,
    ).toBe('rkmpp');

    const vulkanInserted = await transcodeConfigDB.insertConfig(
      buildConfigInput({
        name: 'Vulkan Config',
        hardwareAccelerationMode: 'vulkan',
        amfDevice: null,
      }),
    );
    expect(
      (await transcodeConfigDB.getById(vulkanInserted.uuid))
        ?.hardwareAccelerationMode,
    ).toBe('vulkan');
  });
});
