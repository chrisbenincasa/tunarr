import {
  CreateRemoteProgramSchema,
  UpdateRemoteProgramSchema,
  isValidRemoteProviderBehavior,
} from '@tunarr/types/schemas';
import { eq } from 'drizzle-orm';
import tmp from 'tmp-promise';
import { v4 } from 'uuid';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { setGlobalOptions } from '../globals.ts';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { DBAccess } from './DBAccess.ts';
import {
  RemoteProgramSourceDB,
  toRemoteProgramDto,
} from './RemoteProgramSourceDB.ts';
import type { MediaSourceName } from './schema/base.ts';
import { ProgramSourceType } from './schema/base.ts';
import type { DrizzleDBAccess } from './schema/index.ts';
import { Program, ProgramType } from './schema/Program.ts';

type Fixture = {
  db: string;
  drizzle: DrizzleDBAccess;
  remoteSourceDB: RemoteProgramSourceDB;
};

const test = baseTest.extend<Fixture>({
  db: async ({}, use) => {
    const dbResult = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dbResult.path);
    setGlobalOptions({
      database: dbResult.path,
      log_level: 'info',
      verbose: 0,
    });
    await bootstrapTunarr();
    await use(dbResult.path);
    const dbPath = `${dbResult.path}/db.db`;
    await DBAccess.instance.closeConnection(dbPath);
    await dbResult.cleanup();
  },
  drizzle: async ({ db: _ }, use) => {
    await use(DBAccess.instance.drizzle!);
  },
  remoteSourceDB: async ({ drizzle }, use) => {
    await use(new RemoteProgramSourceDB(drizzle));
  },
});

describe('remoteSourceSchema', () => {
  test('validates allowed provider and durationBehavior combinations', () => {
    expect(isValidRemoteProviderBehavior('raw', 'finite')).toBe(true);
    expect(isValidRemoteProviderBehavior('raw', 'live')).toBe(true);
    expect(isValidRemoteProviderBehavior('yt-dlp', 'finite')).toBe(true);
    expect(isValidRemoteProviderBehavior('yt-dlp', 'live')).toBe(false);
    expect(isValidRemoteProviderBehavior('streamlink', 'live')).toBe(true);
    expect(isValidRemoteProviderBehavior('streamlink', 'finite')).toBe(false);
  });

  test('CreateRemoteProgramSchema rejects disallowed combinations and non-positive durations', () => {
    const valid = CreateRemoteProgramSchema.safeParse({
      title: 'Big Buck Bunny',
      streamUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      provider: 'yt-dlp',
      durationBehavior: 'finite',
      durationMs: 634_000,
    });
    expect(valid.success).toBe(true);

    const invalidYtDlpLive = CreateRemoteProgramSchema.safeParse({
      title: 'Live Stream',
      streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
      provider: 'yt-dlp',
      durationBehavior: 'live',
      durationMs: 1_800_000,
    });
    expect(invalidYtDlpLive.success).toBe(false);

    const invalidStreamlinkFinite = CreateRemoteProgramSchema.safeParse({
      title: 'VOD',
      streamUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      provider: 'streamlink',
      durationBehavior: 'finite',
      durationMs: 634_000,
    });
    expect(invalidStreamlinkFinite.success).toBe(false);

    const invalidZeroDuration = CreateRemoteProgramSchema.safeParse({
      title: 'Zero',
      streamUrl: 'https://example.com/stream.m3u8',
      provider: 'raw',
      durationBehavior: 'live',
      durationMs: 0,
    });
    expect(invalidZeroDuration.success).toBe(false);

    const partialUpdate = UpdateRemoteProgramSchema.safeParse({
      title: 'Renamed',
    });
    expect(partialUpdate.success).toBe(true);
  });
});

describe('RemoteProgramSourceDB', () => {
  test('creates, reads, updates, probes, lists, and deletes remote programs', async ({
    remoteSourceDB,
  }) => {
    const created = remoteSourceDB.create({
      title: 'Lofi Radio',
      description: '24/7 synthwave',
      thumbnailUrl: 'https://example.com/thumb.jpg',
      streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
      provider: 'streamlink',
      durationBehavior: 'live',
      durationMs: 1_800_000,
      qualityPreference: '720p',
    });

    expect(created.program.sourceType).toBe('remote_stream');
    expect(created.program.type).toBe('remote_stream');
    expect(created.program.mediaSourceId).toBeNull();
    expect(created.program.duration).toBe(1_800_000);
    expect(created.source.programId).toBe(created.program.uuid);

    const dto = toRemoteProgramDto(created);
    expect(dto.id).toBe(created.program.uuid);
    expect(dto.title).toBe('Lofi Radio');
    expect(dto.provider).toBe('streamlink');
    expect(dto.durationBehavior).toBe('live');

    const byProgramId = await remoteSourceDB.getByProgramId(
      created.program.uuid,
    );
    expect(byProgramId?.source.uuid).toBe(created.source.uuid);

    const byId = await remoteSourceDB.getById(created.source.uuid);
    expect(byId?.program.uuid).toBe(created.program.uuid);

    const updated = remoteSourceDB.update(created.program.uuid, {
      title: 'Lofi Synthwave',
      durationMs: 3_600_000,
      qualityPreference: 'best',
    });
    expect(updated?.program.title).toBe('Lofi Synthwave');
    expect(updated?.program.duration).toBe(3_600_000);
    expect(updated?.source.qualityPreference).toBe('best');

    const probedAt = Date.now();
    const probed = await remoteSourceDB.updateProbeResult(
      created.program.uuid,
      JSON.stringify({ codec: 'h264' }),
      probedAt,
    );
    expect(probed?.lastProbeAt).toBe(probedAt);
    expect(probed?.lastProbeResult).toBe('{"codec":"h264"}');

    const second = remoteSourceDB.create({
      title: 'Raw HLS',
      streamUrl: 'https://example.com/live.m3u8',
      provider: 'raw',
      durationBehavior: 'live',
      durationMs: 600_000,
    });

    const page1 = await remoteSourceDB.listAll({ page: 1, limit: 1 });
    expect(page1.total).toBe(2);
    expect(page1.items).toHaveLength(1);

    const deleted = await remoteSourceDB.delete(created.program.uuid);
    expect(deleted).toBe(true);

    const afterDelete = await remoteSourceDB.getByProgramId(
      created.program.uuid,
    );
    expect(afterDelete).toBeUndefined();

    const remaining = await remoteSourceDB.listAll();
    expect(remaining.total).toBe(1);
    expect(remaining.items[0]?.program.uuid).toBe(second.program.uuid);
  });

  test('rejects invalid provider and durationBehavior combinations on create and update', async ({
    remoteSourceDB,
  }) => {
    expect(() =>
      remoteSourceDB.create({
        title: 'Bad Combo',
        streamUrl: 'https://example.com/v',
        provider: 'yt-dlp',
        durationBehavior: 'live',
        durationMs: 60_000,
      }),
    ).toThrow(/does not support/);

    const created = remoteSourceDB.create({
      title: 'Raw Live',
      streamUrl: 'https://example.com/live.m3u8',
      provider: 'raw',
      durationBehavior: 'live',
      durationMs: 60_000,
    });

    expect(() =>
      remoteSourceDB.update(created.program.uuid, {
        provider: 'yt-dlp',
      }),
    ).toThrow(/does not support/);
  });

  test('delete only removes remote_stream programs', async ({
    drizzle,
    remoteSourceDB,
  }) => {
    const movieUuid = v4();
    const now = Date.now();
    await drizzle.insert(Program).values({
      uuid: movieUuid,
      createdAt: now,
      updatedAt: now,
      canonicalId: movieUuid,
      duration: 5_400_000,
      externalKey: 'plex-movie-1',
      externalSourceId: 'plex-server-1' as MediaSourceName,
      sourceType: ProgramSourceType.Plex,
      type: ProgramType.Movie,
      title: 'Regular Movie',
      state: 'ok',
    });

    const deleted = await remoteSourceDB.delete(movieUuid);
    expect(deleted).toBe(false);

    const rows = await drizzle
      .select()
      .from(Program)
      .where(eq(Program.uuid, movieUuid));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('Regular Movie');
  });

  test('update clears stored probe result when streamUrl, provider, or qualityPreference changes', async ({
    remoteSourceDB,
  }) => {
    const created = remoteSourceDB.create({
      title: 'Live Stream',
      streamUrl: 'https://www.twitch.tv/test',
      provider: 'streamlink',
      durationBehavior: 'live',
      durationMs: 1_800_000,
      qualityPreference: '720p',
    });

    const probeJson = JSON.stringify({
      probeHint: {
        video: [
          {
            stream_index: 0,
            codec: 'h264',
            width: 1280,
            height: 720,
            pix_fmt: 'yuv420p',
          },
        ],
      },
    });
    const probedAt = Date.now();
    await remoteSourceDB.updateProbeResult(
      created.program.uuid,
      probeJson,
      probedAt,
    );

    // Metadata-only update preserves the cached probe hint.
    const titleOnly = remoteSourceDB.update(created.program.uuid, {
      title: 'Renamed Live Stream',
      durationMs: 3_600_000,
    });
    expect(titleOnly?.source.lastProbeResult).toBe(probeJson);
    expect(titleOnly?.source.lastProbeAt).toBe(probedAt);

    // Changing qualityPreference invalidates the probe hint.
    const afterQuality = remoteSourceDB.update(created.program.uuid, {
      qualityPreference: '1080p',
    });
    expect(afterQuality?.source.lastProbeResult).toBeNull();
    expect(afterQuality?.source.lastProbeAt).toBeNull();

    // Re-populate and verify streamUrl change clears it too.
    await remoteSourceDB.updateProbeResult(
      created.program.uuid,
      probeJson,
      probedAt,
    );
    const afterUrl = remoteSourceDB.update(created.program.uuid, {
      streamUrl: 'https://www.twitch.tv/other',
    });
    expect(afterUrl?.source.lastProbeResult).toBeNull();
    expect(afterUrl?.source.lastProbeAt).toBeNull();

    // Re-populate and verify provider change clears it too.
    await remoteSourceDB.updateProbeResult(
      created.program.uuid,
      probeJson,
      probedAt,
    );
    const afterProvider = remoteSourceDB.update(created.program.uuid, {
      provider: 'raw',
    });
    expect(afterProvider?.source.lastProbeResult).toBeNull();
    expect(afterProvider?.source.lastProbeAt).toBeNull();
  });

  test('update treats empty qualityPreference as equivalent to null and preserves probe hint', async ({
    remoteSourceDB,
  }) => {
    const created = remoteSourceDB.create({
      title: 'Default Quality Stream',
      streamUrl: 'https://www.twitch.tv/defaultqual',
      provider: 'streamlink',
      durationBehavior: 'live',
      durationMs: 1_800_000,
    });
    expect(created.source.qualityPreference).toBeNull();

    const probeJson = JSON.stringify({
      probeHint: {
        video: [
          {
            stream_index: 0,
            codec: 'h264',
            width: 1280,
            height: 720,
            pix_fmt: 'yuv420p',
          },
        ],
      },
    });
    const probedAt = Date.now();
    await remoteSourceDB.updateProbeResult(
      created.program.uuid,
      probeJson,
      probedAt,
    );

    const afterEmptyQuality = remoteSourceDB.update(created.program.uuid, {
      title: 'Renamed Default Quality Stream',
      qualityPreference: '',
    });
    expect(afterEmptyQuality?.source.qualityPreference).toBeNull();
    expect(afterEmptyQuality?.source.lastProbeResult).toBe(probeJson);
    expect(afterEmptyQuality?.source.lastProbeAt).toBe(probedAt);
  });

  test('update clears description, thumbnailUrl, and qualityPreference when explicitly set to null', ({
    remoteSourceDB,
  }) => {
    const created = remoteSourceDB.create({
      title: 'Nullable Fields Stream',
      description: 'Initial description',
      thumbnailUrl: 'https://example.com/thumb.jpg',
      streamUrl: 'https://www.twitch.tv/livechan',
      provider: 'streamlink',
      durationBehavior: 'live',
      durationMs: 1_800_000,
      qualityPreference: '720p',
    });

    expect(created.program.summary).toBe('Initial description');
    expect(created.program.icon).toBe('https://example.com/thumb.jpg');
    expect(created.source.qualityPreference).toBe('720p');

    // Omitting fields preserves them
    const preserved = remoteSourceDB.update(created.program.uuid, {
      title: 'Renamed Stream',
    });
    expect(preserved?.program.summary).toBe('Initial description');
    expect(preserved?.program.icon).toBe('https://example.com/thumb.jpg');
    expect(preserved?.source.qualityPreference).toBe('720p');

    // Explicitly passing null clears them
    const cleared = remoteSourceDB.update(created.program.uuid, {
      description: null,
      thumbnailUrl: null,
      qualityPreference: null,
    });
    expect(cleared).toBeDefined();
    if (!cleared) {
      throw new Error('Expected cleared remote program');
    }
    expect(cleared.program.summary).toBeNull();
    expect(cleared.program.icon).toBeNull();
    expect(cleared.source.qualityPreference).toBeNull();

    const dto = toRemoteProgramDto(cleared);
    expect(dto.description).toBeUndefined();
    expect(dto.thumbnailUrl).toBeUndefined();
    expect(dto.qualityPreference).toBeUndefined();
  });
});
