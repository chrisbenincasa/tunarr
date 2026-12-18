import type { SaveableChannel } from '@tunarr/types';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { v4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { container } from '../src/container.ts';
import type { ChannelDB } from '../src/db/ChannelDB.ts';
import { DBAccess } from '../src/db/DBAccess.ts';
import { ChannelFiller } from '../src/db/schema/ChannelFiller.ts';
import type { IFillerListDB } from '../src/db/interfaces/IFillerListDB.ts';
import { TranscodeConfigDB } from '../src/db/TranscodeConfigDB.ts';
import { KEYS } from '../src/types/inject.ts';
import { getAvailablePort } from '../src/util/net.ts';
import { initTestApp } from './testServer.js';

let app: FastifyInstance;
const channelIds: string[] = [];
const fillerIds: string[] = [];

function insertFillerShow(name: string, kind: 'manual' | 'smart' = 'manual') {
  const conn = DBAccess.instance.getConnection();
  if (!conn) {
    throw new Error('Expected a DB connection for the test');
  }
  const uuid = v4();
  conn.sqlite
    .prepare(
      'INSERT INTO collection (uuid, created_at, updated_at, name, kind) VALUES (?, ?, ?, ?, ?)',
    )
    .run(uuid, 0, 0, name, kind);
  return uuid;
}

function fillersFor(channelId: string) {
  const drizzle = DBAccess.instance.drizzle;
  if (!drizzle) {
    throw new Error('Expected a Drizzle handle for the test');
  }
  return drizzle
    .select()
    .from(ChannelFiller)
    .where(eq(ChannelFiller.channelUuid, channelId))
    .all()
    .map((row) => ({
      channelUuid: row.channelUuid,
      fillerShowUuid: row.collectionUuid,
      weight: row.weight,
      cooldown: row.cooldown,
    }));
}

function bulkAssign(payload: unknown) {
  return app.inject({
    method: 'POST',
    url: '/api/channels/bulk/fillers',
    payload,
  });
}

beforeAll(async () => {
  app = await initTestApp(await getAvailablePort());
  const defaultConfig = await container
    .get(TranscodeConfigDB)
    .getDefaultConfig();
  if (!defaultConfig) {
    throw new Error('Default transcode config not found after bootstrap');
  }

  const channelDB = container.get<ChannelDB>(KEYS.ChannelDB);
  for (const number of [901, 902]) {
    const result = await channelDB.saveChannel({
      name: `Bulk Filler ${number}`,
      number,
      duration: 60000,
      groupTitle: 'test',
      guideMinimumDuration: 30000,
      icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
      id: v4(),
      startTime: 0,
      stealth: false,
      offline: { mode: 'pic' },
      streamMode: 'hls',
      transcodeConfigId: defaultConfig.uuid,
      disableFillerOverlay: false,
      subtitlesEnabled: false,
    } as SaveableChannel);
    channelIds.push(result.channel.uuid);
  }

  fillerIds.push(insertFillerShow('Bulk A'), insertFillerShow('Bulk B'));
});

afterAll(async () => {
  await app?.close();
});

describe('POST /channels/bulk/fillers', () => {
  test('rejects duplicate channel IDs with a 400', async () => {
    const res = await bulkAssign({
      channelIds: [channelIds[0], channelIds[0]],
      fillers: [{ fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 }],
      mode: 'add',
    });

    expect(res.statusCode, res.body).toBe(400);
  });

  test('rejects duplicate filler IDs with a 400', async () => {
    const res = await bulkAssign({
      channelIds,
      fillers: [
        { fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 },
        { fillerShowId: fillerIds[0], weight: 2, cooldownSeconds: 0 },
      ],
      mode: 'add',
    });

    expect(res.statusCode, res.body).toBe(400);
  });

  test('rejects more than 100 filler lists with a 400', async () => {
    const res = await bulkAssign({
      channelIds: [channelIds[0]],
      fillers: Array.from({ length: 101 }, () => ({
        fillerShowId: v4(),
        weight: 1,
        cooldownSeconds: 0,
      })),
      mode: 'add',
    });

    expect(res.statusCode, res.body).toBe(400);
    expect(res.json<{ message: string }>().message).toMatch(
      /^body\/fillers .*<=100 items/,
    );
  });

  test('rejects more than 1,000 channels with a 400', async () => {
    const res = await bulkAssign({
      channelIds: Array.from({ length: 1_001 }, () => v4()),
      fillers: [{ fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 }],
      mode: 'add',
    });

    expect(res.statusCode, res.body).toBe(400);
    expect(res.json<{ message: string }>().message).toMatch(
      /^body\/channelIds .*<=1000 items/,
    );
  });

  test('rejects an unknown channel ID with a 400 and writes nothing', async () => {
    const unknownId = v4();
    const res = await bulkAssign({
      channelIds: [channelIds[0], unknownId],
      fillers: [{ fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 }],
      mode: 'add',
    });

    expect(res.statusCode, res.body).toBe(400);
    expect(res.body).toContain(unknownId);
    expect(fillersFor(channelIds[0])).toHaveLength(0);
  });

  test('rejects an unknown filler ID with a 400 and writes nothing', async () => {
    const unknownId = v4();
    const res = await bulkAssign({
      channelIds,
      fillers: [
        { fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 },
        { fillerShowId: unknownId, weight: 1, cooldownSeconds: 0 },
      ],
      mode: 'replace',
    });

    expect(res.statusCode, res.body).toBe(400);
    expect(res.body).toContain(unknownId);
    for (const channelId of channelIds) {
      expect(fillersFor(channelId)).toHaveLength(0);
    }
  });

  test('assigns a smart collection as filler', async () => {
    const smartId = insertFillerShow('Bulk Smart', 'smart');
    const res = await bulkAssign({
      channelIds: [channelIds[0]],
      fillers: [{ fillerShowId: smartId, weight: 1, cooldownSeconds: 0 }],
      mode: 'add',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(fillersFor(channelIds[0])).toEqual([
      expect.objectContaining({ fillerShowUuid: smartId }),
    ]);

    DBAccess.instance.drizzle
      ?.delete(ChannelFiller)
      .where(eq(ChannelFiller.collectionUuid, smartId))
      .run();
  });

  test('add mode updates weight and cooldown on pairs that already exist', async () => {
    const first = await bulkAssign({
      channelIds: [channelIds[0]],
      fillers: [{ fillerShowId: fillerIds[0], weight: 5, cooldownSeconds: 30 }],
      mode: 'add',
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ added: 1, updated: 0 });

    const second = await bulkAssign({
      channelIds,
      fillers: [
        { fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 },
        { fillerShowId: fillerIds[1], weight: 1, cooldownSeconds: 0 },
      ],
      mode: 'add',
    });
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json()).toEqual({ added: 3, updated: 1 });

    const existing = fillersFor(channelIds[0]).find(
      (row) => row.fillerShowUuid === fillerIds[0],
    );
    expect(existing).toMatchObject({ weight: 1, cooldown: 0 });
    expect(fillersFor(channelIds[1])).toHaveLength(2);
  });

  test('replace mode drops every existing assignment on the channels', async () => {
    const res = await bulkAssign({
      channelIds,
      fillers: [{ fillerShowId: fillerIds[1], weight: 3, cooldownSeconds: 60 }],
      mode: 'replace',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ added: 2, updated: 0 });

    for (const channelId of channelIds) {
      const rows = fillersFor(channelId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        fillerShowUuid: fillerIds[1],
        weight: 3,
        cooldown: 60,
      });
    }
  });
});

describe('FillerDB.bulkAssignFillers in chunks', () => {
  const fillerDB = () => container.get<IFillerListDB>(KEYS.FillerListDB);

  test('finds unknown IDs across chunks', () => {
    const unknownId = v4();
    expect(() =>
      fillerDB().bulkAssignFillers(
        {
          channelIds: [...channelIds, unknownId],
          fillers: [
            { fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 },
          ],
          mode: 'add',
        },
        1,
      ),
    ).toThrow(unknownId);
  });

  test('add mode counts updated pairs across chunks', () => {
    const result = fillerDB().bulkAssignFillers(
      {
        channelIds,
        fillers: [
          { fillerShowId: fillerIds[0], weight: 2, cooldownSeconds: 10 },
          { fillerShowId: fillerIds[1], weight: 4, cooldownSeconds: 20 },
        ],
        mode: 'add',
      },
      1,
    );

    expect(result).toEqual({ added: 2, updated: 2 });
    for (const channelId of channelIds) {
      expect(fillersFor(channelId)).toHaveLength(2);
    }
  });

  test('replace mode clears every chunk of channels', () => {
    const result = fillerDB().bulkAssignFillers(
      {
        channelIds,
        fillers: [
          { fillerShowId: fillerIds[0], weight: 1, cooldownSeconds: 0 },
        ],
        mode: 'replace',
      },
      1,
    );

    expect(result).toEqual({ added: 2, updated: 0 });
    for (const channelId of channelIds) {
      expect(fillersFor(channelId)).toEqual([
        expect.objectContaining({ fillerShowUuid: fillerIds[0] }),
      ]);
    }
  });
});

describe('filler list routes and smart collections', () => {
  const collectionName = (uuid: string) =>
    DBAccess.instance
      .getConnection()
      ?.sqlite.prepare('SELECT name FROM collection WHERE uuid = ?')
      .get(uuid);

  test('GET, PUT, and DELETE treat a smart collection ID as unknown', async () => {
    const smartId = insertFillerShow('Smart Only', 'smart');

    const get = await app.inject({
      method: 'GET',
      url: `/api/filler-lists/${smartId}`,
    });
    expect(get.statusCode, get.body).toBe(404);

    const put = await app.inject({
      method: 'PUT',
      url: `/api/filler-lists/${smartId}`,
      payload: { name: 'Renamed' },
    });
    expect(put.statusCode, put.body).toBe(404);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/filler-lists/${smartId}`,
    });
    expect(del.statusCode, del.body).toBe(404);

    expect(collectionName(smartId)).toEqual({ name: 'Smart Only' });
  });
});
