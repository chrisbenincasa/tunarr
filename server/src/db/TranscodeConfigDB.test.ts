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
    fillerAudioVolumePercent: null,
    fillerAudioLoudnormConfig: null,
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

  test('round-trips fillerAudioVolumePercent and fillerAudioLoudnormConfig', async ({
    transcodeConfigDB,
  }) => {
    const inserted = await transcodeConfigDB.insertConfig(
      buildConfigInput({
        name: 'Filler Audio Config',
        fillerAudioVolumePercent: 42,
        fillerAudioLoudnormConfig: { i: -30, lra: 7, tp: -2 },
      }),
    );

    const loaded = await transcodeConfigDB.getById(inserted.uuid);
    expect(loaded).toBeDefined();
    if (!loaded) {
      throw new Error('Expected inserted filler audio config to exist');
    }
    expect(loaded.fillerAudioVolumePercent).toBe(42);
    expect(loaded.fillerAudioLoudnormConfig).toEqual({
      i: -30,
      lra: 7,
      tp: -2,
    });

    const dto = transcodeConfigOrmToDto(loaded);
    expect(dto.fillerAudioVolumePercent).toBe(42);
    expect(dto.fillerAudioLoudnormConfig).toEqual({ i: -30, lra: 7, tp: -2 });

    await transcodeConfigDB.updateConfig(loaded.uuid, {
      ...dto,
      fillerAudioVolumePercent: null,
      fillerAudioLoudnormConfig: null,
    });

    const cleared = await transcodeConfigDB.getById(loaded.uuid);
    expect(cleared?.fillerAudioVolumePercent).toBeNull();
    expect(cleared?.fillerAudioLoudnormConfig).toBeNull();
  });

  baseTest(
    'preserves existing transcode_config rows when upgrading from 0056 to 0057',
    async () => {
      const dir = await tmp.dir({ unsafeCleanup: true });
      const dbPath = path.join(dir.path, 'db.db');
      const conn = DBAccess.instance.getOrCreateConnection(dbPath);

      try {
        await conn.syncMigrationTablesIfNecessary();
        await conn.runDBMigrations('migration1795387942');

        conn.sqlite
          .prepare(
            `INSERT INTO transcode_config (
              uuid, name, thread_count, hardware_acceleration_mode, vaapi_driver, vaapi_device,
              resolution, video_format, video_profile, video_preset, video_bit_depth,
              video_bit_rate, video_buffer_size, audio_channels, audio_format,
              audio_bit_rate, audio_buffer_size, audio_sample_rate, audio_volume_percent,
              audio_loudnorm_config, normalize_frame_rate, deinterlace_video,
              disable_channel_overlay, error_screen, error_screen_audio, is_default,
              disable_hardware_decoder, disable_hardware_encoding, disable_hardware_filters
            ) VALUES (
              'existing-uuid', 'Existing VAAPI', 4, 'vaapi', 'ihd', '/dev/dri/renderD128',
              '{"widthPx":1920,"heightPx":1080}', 'hevc', 'main', 'fast', 10,
              6000, 12000, 2, 'eac3',
              256, 512, 48, 100,
              NULL, 1, 0,
              1, 'blank', 'sine', 1,
              1, 0, 1
            )`,
          )
          .run();

        await conn.runDBMigrations('migration1796564541');

        const tableDdl = conn.sqlite
          .prepare(
            `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transcode_config'`,
          )
          .get() as { sql: string } | undefined;
        expect(tableDdl?.sql).toBeDefined();
        expect(tableDdl?.sql).not.toMatch(/CHECK\s*\(/i);

        // Finish remaining migrations so Drizzle's current schema matches the table.
        await conn.runDBMigrations();

        const transcodeConfigDB = new TranscodeConfigDB(conn.drizzle);
        const migrated = await transcodeConfigDB.getById('existing-uuid');
        expect(migrated).toBeDefined();
        expect(migrated?.name).toBe('Existing VAAPI');
        expect(migrated?.threadCount).toBe(4);
        expect(migrated?.hardwareAccelerationMode).toBe('vaapi');
        expect(migrated?.vaapiDriver).toBe('ihd');
        expect(migrated?.vaapiDevice).toBe('/dev/dri/renderD128');
        expect(migrated?.amfDevice).toBeNull();
        expect(migrated?.fillerAudioVolumePercent).toBeNull();
        expect(migrated?.fillerAudioLoudnormConfig).toBeNull();
        expect(migrated?.resolution).toEqual({ widthPx: 1920, heightPx: 1080 });
        expect(migrated?.videoFormat).toBe('hevc');
        expect(migrated?.videoProfile).toBe('main');
        expect(migrated?.videoPreset).toBe('fast');
        expect(migrated?.videoBitDepth).toBe(10);
        expect(migrated?.audioFormat).toBe('eac3');
        expect(migrated?.normalizeFrameRate).toBe(true);
        expect(migrated?.deinterlaceVideo).toBe(false);
        expect(migrated?.disableChannelOverlay).toBe(true);
        expect(migrated?.errorScreen).toBe('blank');
        expect(migrated?.errorScreenAudio).toBe('sine');
        expect(migrated?.isDefault).toBe(true);
        expect(migrated?.disableHardwareDecoder).toBe(true);
        expect(migrated?.disableHardwareEncoding).toBe(false);
        expect(migrated?.disableHardwareFilters).toBe(true);
      } finally {
        await DBAccess.instance.closeConnection(dbPath);
        await dir.cleanup();
      }
    },
  );
});
