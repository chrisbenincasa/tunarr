import type { Channel, SaveableChannel, TunarrCollection } from '@tunarr/types';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { v4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { container } from '../src/container.ts';
import type { ChannelDB } from '../src/db/ChannelDB.ts';
import { CustomShowDB } from '../src/db/CustomShowDB.ts';
import { DBAccess } from '../src/db/DBAccess.ts';
import type { IFillerListDB } from '../src/db/interfaces/IFillerListDB.ts';
import { ChannelFiller } from '../src/db/schema/ChannelFiller.ts';
import { TranscodeConfigDB } from '../src/db/TranscodeConfigDB.ts';
import { CollectionSnapshotSyncService } from '../src/services/CollectionSnapshotSyncService.ts';
import { KEYS } from '../src/types/inject.ts';
import { getAvailablePort } from '../src/util/net.ts';
import { initTestApp } from './testServer.js';

let app: FastifyInstance;
let transcodeConfigId: string;
let mediaSourceId: string;
let programIdA: string;
let programIdB: string;

function seedMediaSourceAndPrograms() {
  const conn = DBAccess.instance.getConnection();
  if (!conn) {
    throw new Error('Expected a DB connection for the test');
  }
  const now = Date.now();
  mediaSourceId = v4();
  conn.sqlite
    .prepare(
      `INSERT INTO media_source (uuid, created_at, updated_at, name, type, uri, access_token, "index")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      mediaSourceId,
      now,
      now,
      'Test Local Source',
      'local',
      '/media',
      '',
      0,
    );

  const libraryId = v4();
  conn.sqlite
    .prepare(
      `INSERT INTO media_source_library (uuid, name, media_type, media_source_id, external_key, enabled)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(libraryId, 'Movies', 'movies', mediaSourceId, 'lib-1', 1);

  const insertProgram = (title: string) => {
    const uuid = v4();
    conn.sqlite
      .prepare(
        `INSERT INTO program (uuid, created_at, updated_at, source_type, external_source_id, external_key, title, type, duration, media_source_id, library_id, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        uuid,
        now,
        now,
        'local',
        'Test Local Source',
        `key-${uuid}`,
        title,
        'movie',
        60_000,
        mediaSourceId,
        libraryId,
        'ok',
      );
    return uuid;
  };

  programIdA = insertProgram('Filler Clip A');
  programIdB = insertProgram('Filler Clip B');
}

function makeContentProgramPayload(id: string) {
  return {
    type: 'custom' as const,
    id,
    customShowId: v4(),
    index: 0,
    duration: 60_000,
  };
}

beforeAll(async () => {
  app = await initTestApp(await getAvailablePort());
  const defaultConfig = await container
    .get(TranscodeConfigDB)
    .getDefaultConfig();
  if (!defaultConfig) {
    throw new Error('Default transcode config not found after bootstrap');
  }
  transcodeConfigId = defaultConfig.uuid;
  seedMediaSourceAndPrograms();
});

afterAll(async () => {
  await app?.close();
});

describe('/api/collections and lifted filler assignments', () => {
  test('CRUD for manual and smart collections, validation, and manual sync', async () => {
    const syncService = container.get(CollectionSnapshotSyncService);
    const syncSpy = vi
      .spyOn(syncService, 'syncCollection')
      .mockResolvedValue(true);

    try {
      // Manual collection requires at least 1 program
      const emptyManualRes = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          kind: 'manual',
          name: 'Empty Manual',
          programs: [],
        },
      });
      expect(emptyManualRes.statusCode).toBe(400);

      // Smart collection rejects non-empty programs
      const smartWithProgramsRes = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          kind: 'smart',
          name: 'Invalid Smart',
          keywords: 'action',
          programs: [makeContentProgramPayload(programIdA)],
        },
      });
      expect(smartWithProgramsRes.statusCode).toBe(400);

      // Invalid streamSelectionProfileId returns 400
      const invalidProfileRes = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          kind: 'manual',
          name: 'Bad Profile Manual',
          programs: [makeContentProgramPayload(programIdA)],
          streamSelectionProfileId: v4(),
        },
      });
      expect(invalidProfileRes.statusCode).toBe(400);

      // Create manual collection
      const createManualRes = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          kind: 'manual',
          name: 'Manual Bumpers',
          programs: [makeContentProgramPayload(programIdA)],
        },
      });
      expect(createManualRes.statusCode, createManualRes.body).toBe(201);
      const manualColl = createManualRes.json<TunarrCollection>();
      expect(manualColl.kind).toBe('manual');
      expect(manualColl.name).toBe('Manual Bumpers');
      expect(manualColl.contentCount).toBe(1);

      // Create smart collection triggers synchronous sync
      const createSmartRes = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          kind: 'smart',
          name: 'Smart Trailers',
          keywords: 'trailer',
        },
      });
      expect(createSmartRes.statusCode, createSmartRes.body).toBe(201);
      const smartColl = createSmartRes.json<TunarrCollection>();
      expect(smartColl.kind).toBe('smart');
      expect(smartColl.name).toBe('Smart Trailers');
      expect(smartColl.keywords).toBe('trailer');
      expect(syncSpy).toHaveBeenCalledWith(smartColl.id);

      // GET /collections with and without ?kind filter
      const allRes = await app.inject({
        method: 'GET',
        url: '/api/collections',
      });
      expect(allRes.statusCode).toBe(200);
      const allIds = allRes.json<TunarrCollection[]>().map((c) => c.id);
      expect(allIds).toContain(manualColl.id);
      expect(allIds).toContain(smartColl.id);

      const manualOnlyRes = await app.inject({
        method: 'GET',
        url: '/api/collections?kind=manual',
      });
      expect(manualOnlyRes.statusCode).toBe(200);
      expect(
        manualOnlyRes
          .json<TunarrCollection[]>()
          .every((c) => c.kind === 'manual'),
      ).toBe(true);

      const smartOnlyRes = await app.inject({
        method: 'GET',
        url: '/api/collections?kind=smart',
      });
      expect(smartOnlyRes.statusCode).toBe(200);
      expect(
        smartOnlyRes
          .json<TunarrCollection[]>()
          .every((c) => c.kind === 'smart'),
      ).toBe(true);

      // GET /collections/:id and /:id/programs
      const getManualRes = await app.inject({
        method: 'GET',
        url: `/api/collections/${manualColl.id}`,
      });
      expect(getManualRes.statusCode).toBe(200);
      expect(getManualRes.json<TunarrCollection>().id).toBe(manualColl.id);

      const getProgramsRes = await app.inject({
        method: 'GET',
        url: `/api/collections/${manualColl.id}/programs`,
      });
      expect(getProgramsRes.statusCode).toBe(200);
      expect(getProgramsRes.json()).toHaveLength(1);

      // PUT /collections/:id rejects non-empty programs on smart collection
      const badSmartUpdateRes = await app.inject({
        method: 'PUT',
        url: `/api/collections/${smartColl.id}`,
        payload: {
          programs: [makeContentProgramPayload(programIdA)],
        },
      });
      expect(badSmartUpdateRes.statusCode).toBe(400);

      // PUT /collections/:id on smart collection triggers sync
      syncSpy.mockClear();
      const smartUpdateRes = await app.inject({
        method: 'PUT',
        url: `/api/collections/${smartColl.id}`,
        payload: {
          name: 'Smart Trailers Updated',
          keywords: 'teaser',
        },
      });
      expect(smartUpdateRes.statusCode, smartUpdateRes.body).toBe(200);
      expect(smartUpdateRes.json<TunarrCollection>().name).toBe(
        'Smart Trailers Updated',
      );
      expect(syncSpy).toHaveBeenCalledWith(smartColl.id);

      // POST /collections/:id/sync returns 400 for manual collection
      const syncManualRes = await app.inject({
        method: 'POST',
        url: `/api/collections/${manualColl.id}/sync`,
      });
      expect(syncManualRes.statusCode).toBe(400);

      // POST /collections/:id/sync returns 200 on success and 503 on failure
      syncSpy.mockResolvedValueOnce(true);
      const syncSmartOk = await app.inject({
        method: 'POST',
        url: `/api/collections/${smartColl.id}/sync`,
      });
      expect(syncSmartOk.statusCode).toBe(200);

      syncSpy.mockResolvedValueOnce(false);
      const syncSmartFail = await app.inject({
        method: 'POST',
        url: `/api/collections/${smartColl.id}/sync`,
      });
      expect(syncSmartFail.statusCode).toBe(503);

      // Backwards-compatible /api/filler-lists sees manual collection
      const legacyFillersRes = await app.inject({
        method: 'GET',
        url: '/api/filler-lists',
      });
      expect(legacyFillersRes.statusCode).toBe(200);
      expect(
        legacyFillersRes.json<Array<{ id: string }>>().map((f) => f.id),
      ).toContain(manualColl.id);

      // Backwards-compatible /api/smart_collections triggers sync on create & update
      syncSpy.mockClear();
      const legacySmartCreate = await app.inject({
        method: 'POST',
        url: '/api/smart_collections',
        payload: {
          name: 'Legacy Smart',
          keywords: 'vintage',
        },
      });
      expect(legacySmartCreate.statusCode).toBe(200);
      const legacySmartId = legacySmartCreate.json<{ uuid: string }>().uuid;
      expect(syncSpy).toHaveBeenCalledWith(legacySmartId);

      syncSpy.mockClear();
      const legacySmartUpdate = await app.inject({
        method: 'PUT',
        url: `/api/smart_collections/${legacySmartId}`,
        payload: {
          name: 'Legacy Smart Updated',
        },
      });
      expect(legacySmartUpdate.statusCode).toBe(200);
      expect(syncSpy).toHaveBeenCalledWith(legacySmartId);

      // Clean up via DELETE /api/collections/:id
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/collections/${legacySmartId}`,
      });
      expect(delRes.statusCode).toBe(204);
    } finally {
      syncSpy.mockRestore();
    }
  });

  test('assigns smart collections and playlists as channel fillers and rebalances weights on delete', async () => {
    const syncService = container.get(CollectionSnapshotSyncService);
    const syncSpy = vi
      .spyOn(syncService, 'syncCollection')
      .mockResolvedValue(true);

    try {
      // Create a smart collection and populate its snapshot directly
      const smartRes = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          kind: 'smart',
          name: 'Channel Smart Filler',
          keywords: 'promo',
        },
      });
      expect(smartRes.statusCode).toBe(201);
      const smartId = smartRes.json<TunarrCollection>().id;

      const conn = DBAccess.instance.getConnection()!;
      conn.sqlite
        .prepare(
          'INSERT INTO collection_content (collection_uuid, program_uuid, "index") VALUES (?, ?, ?)',
        )
        .run(smartId, programIdA, 0);

      // Create a playlist (custom show)
      const customShowDB = container.get(CustomShowDB);
      const playlistId = await customShowDB.createShow({
        name: 'Channel Playlist Filler',
        programs: [
          {
            type: 'content',
            id: programIdB,
            duration: 60_000,
            persisted: true,
          },
        ],
        syncMediaSourceId: null,
        syncMediaSourceType: null,
        syncExternalPlaylistId: null,
      });

      // Create channel with both smart collection (sourceType omitted -> defaults to 'collection')
      // and playlist (sourceType: 'custom-show') as channel fillers
      const channelDB = container.get<ChannelDB>(KEYS.ChannelDB);
      const saved = await channelDB.saveChannel({
        name: 'Mixed Filler Channel',
        number: 950,
        duration: 60_000,
        groupTitle: 'test',
        guideMinimumDuration: 30_000,
        icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
        id: v4(),
        startTime: 0,
        stealth: false,
        offline: { mode: 'pic' },
        streamMode: 'hls',
        transcodeConfigId,
        disableFillerOverlay: false,
        subtitlesEnabled: false,
        fillerCollections: [
          { id: smartId, weight: 60, cooldownSeconds: 120 },
          {
            id: playlistId,
            sourceType: 'custom-show',
            weight: 40,
            cooldownSeconds: 180,
          },
        ],
      } as SaveableChannel);

      const channelId = saved.channel.uuid;

      // GET /api/channels/:id returns both fillers with their sourceType
      const getChRes = await app.inject({
        method: 'GET',
        url: `/api/channels/${channelId}`,
      });
      expect(getChRes.statusCode).toBe(200);
      const apiChannel = getChRes.json<Channel>();
      expect(apiChannel.fillerCollections).toEqual(
        expect.arrayContaining([
          {
            id: smartId,
            sourceType: 'collection',
            weight: 60,
            cooldownSeconds: 120,
          },
          {
            id: playlistId,
            sourceType: 'custom-show',
            weight: 40,
            cooldownSeconds: 180,
          },
        ]),
      );

      // FillerDB.getFillersFromChannel loads programs for both sources
      const fillerDB = container.get<IFillerListDB>(KEYS.FillerListDB);
      const channelFillers = await fillerDB.getFillersFromChannel(channelId);
      expect(channelFillers).toHaveLength(2);
      const smartEntry = channelFillers.find(
        (f) => f.fillerShowUuid === smartId,
      );
      const playlistEntry = channelFillers.find(
        (f) => f.fillerShowUuid === playlistId,
      );
      expect(smartEntry?.sourceType).toBe('collection');
      expect(smartEntry?.fillerContent.map((p) => p.uuid)).toEqual([
        programIdA,
      ]);
      expect(playlistEntry?.sourceType).toBe('custom-show');
      expect(playlistEntry?.fillerContent.map((p) => p.uuid)).toEqual([
        programIdB,
      ]);

      // Deleting the smart collection via DELETE /api/collections/:id rebalances the remaining playlist filler weight to 100
      const deleteSmartRes = await app.inject({
        method: 'DELETE',
        url: `/api/collections/${smartId}`,
      });
      expect(deleteSmartRes.statusCode).toBe(204);

      const drizzle = DBAccess.instance.drizzle!;
      const remainingRows = drizzle
        .select()
        .from(ChannelFiller)
        .where(eq(ChannelFiller.channelUuid, channelId))
        .all();
      expect(remainingRows).toHaveLength(1);
      expect(remainingRows[0]?.customShowUuid).toBe(playlistId);
      expect(remainingRows[0]?.weight).toBe(100);

      // Bulk assign playlist filler to the channel
      const bulkRes = await app.inject({
        method: 'POST',
        url: '/api/channels/bulk/fillers',
        payload: {
          channelIds: [channelId],
          fillers: [
            {
              fillerShowId: playlistId,
              sourceType: 'custom-show',
              weight: 75,
              cooldownSeconds: 90,
            },
          ],
          mode: 'add',
        },
      });
      expect(bulkRes.statusCode, bulkRes.body).toBe(200);
      expect(bulkRes.json()).toEqual({ added: 0, updated: 1 });
    } finally {
      syncSpy.mockRestore();
    }
  });
});
