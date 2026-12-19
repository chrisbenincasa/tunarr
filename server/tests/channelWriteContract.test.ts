import { SaveableChannel } from '@tunarr/types';
import { FastifyInstance } from 'fastify';
import { v4 } from 'uuid';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { container } from '../src/container.ts';
import { ChannelDB } from '../src/db/ChannelDB.ts';
import type { DrizzleDBAccess } from '../src/db/schema/index.ts';
import { Program, type ProgramType } from '../src/db/schema/Program.ts';
import { TranscodeConfigDB } from '../src/db/TranscodeConfigDB.ts';
import { KEYS } from '../src/types/inject.ts';
import { getAvailablePort } from '../src/util/net.ts';
import { initTestApp } from './testServer.js';

let app: FastifyInstance;
let transcodeConfigId: string;
let channelId: string;

function channelPayload(): Partial<SaveableChannel> {
  return {
    name: 'Write Contract Channel',
    number: 901,
    duration: 60000,
    groupTitle: 'test',
    guideMinimumDuration: 30000,
    icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
    id: '00000000-0000-0000-0000-000000000000',
    startTime: 0,
    stealth: false,
    offline: { mode: 'pic' },
    streamMode: 'hls',
    transcodeConfigId,
    disableFillerOverlay: false,
    subtitlesEnabled: false,
  };
}

beforeAll(async () => {
  app = await initTestApp(await getAvailablePort(), {
    registerGuideTask: true,
  });
  const defaultConfig = await container
    .get(TranscodeConfigDB)
    .getDefaultConfig();
  if (!defaultConfig) {
    throw new Error('Default transcode config not found after bootstrap');
  }
  transcodeConfigId = defaultConfig.uuid;

  const created = await container
    .get<ChannelDB>(KEYS.ChannelDB)
    .saveChannel(channelPayload() as SaveableChannel);
  channelId = created.channel.uuid;
});

afterAll(async () => {
  await app?.close();
});

async function put(body: Record<string, unknown>) {
  return await app.inject({
    method: 'PUT',
    url: `/api/channels/${channelId}`,
    payload: body,
  });
}

async function postNew(channel: Record<string, unknown>) {
  return await app.inject({
    method: 'POST',
    url: '/api/channels',
    payload: { type: 'new', channel },
  });
}

/**
 * These used to answer 200 and store a different value than the one submitted.
 * The channel *response* schema stays lenient, so existing rows still load —
 * only the request body is strict.
 */
describe('PUT /channels/:id - values are stored as submitted or rejected', () => {
  test('accepts a valid channel', async () => {
    const res = await put(channelPayload());
    expect(res.statusCode, res.body).toBe(200);
  });

  test('rejects a watermark opacity outside 0-100', async () => {
    const res = await put({
      ...channelPayload(),
      watermark: {
        enabled: true,
        width: 10,
        verticalMargin: 5,
        horizontalMargin: 5,
        opacity: 150,
      },
    });

    expect(res.statusCode).toBe(400);
  });

  test('rejects an unrecognised fadeConfig programType', async () => {
    const res = await put({
      ...channelPayload(),
      watermark: {
        enabled: true,
        width: 10,
        verticalMargin: 5,
        horizontalMargin: 5,
        fadeConfig: [{ programType: 'movies', periodMins: 5 }],
      },
    });

    expect(res.statusCode).toBe(400);
  });

  test('rejects a misspelled icon position', async () => {
    const res = await put({
      ...channelPayload(),
      icon: { path: '', width: 0, duration: 0, position: 'centre' },
    });

    expect(res.statusCode).toBe(400);
  });

  test('stores a valid watermark opacity as submitted', async () => {
    const res = await put({
      ...channelPayload(),
      watermark: {
        enabled: true,
        width: 10,
        verticalMargin: 5,
        horizontalMargin: 5,
        opacity: 42,
      },
    });

    expect(res.statusCode, res.body).toBe(200);

    const get = await app.inject({
      method: 'GET',
      url: `/api/channels/${channelId}`,
    });
    expect(get.statusCode).toBe(200);
    expect(get.json().watermark.opacity).toBe(42);
  });
});

describe('PUT /channels/:id - startTime changes only when submitted', () => {
  // Off-minute, like the exact values ReconcileProgramDurationsTask writes.
  const rebasedStartTime = 1_700_000_012_345;

  async function getChannel() {
    const res = await app.inject({
      method: 'GET',
      url: `/api/channels/${channelId}`,
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ name: string; startTime: number }>();
  }

  test('keeps a server-rebased startTime when the request omits it', async () => {
    await container
      .get<ChannelDB>(KEYS.ChannelDB)
      .updateChannelStartTime(channelId, rebasedStartTime);

    const { startTime: _, ...payload } = channelPayload();
    const res = await put({ ...payload, name: 'Renamed Channel' });
    expect(res.statusCode, res.body).toBe(200);

    const channel = await getChannel();
    expect(channel.name).toBe('Renamed Channel');
    expect(channel.startTime).toBe(rebasedStartTime);
  });

  test('rounds a submitted startTime down to the minute', async () => {
    const res = await put({
      ...channelPayload(),
      startTime: rebasedStartTime,
    });
    expect(res.statusCode, res.body).toBe(200);

    const channel = await getChannel();
    expect(channel.startTime).toBe(
      Math.floor(rebasedStartTime / 60_000) * 60_000,
    );
  });
});

describe('PUT /channels/:id - fallbackProgramId', () => {
  async function createProgram(type: ProgramType) {
    const uuid = v4();
    await container
      .get<DrizzleDBAccess>(KEYS.DrizzleDB)
      .insert(Program)
      .values({
        uuid,
        duration: 30000,
        type,
        sourceType: 'local',
        externalKey: v4(),
        externalSourceId: v4(),
        title: `Fallback ${type}`,
      });
    return uuid;
  }

  test('stores a video program and returns it on the channel', async () => {
    const programId = await createProgram('movie');

    const res = await put({
      ...channelPayload(),
      offline: { mode: 'clip' },
      fallbackProgramId: programId,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().fallbackProgramId).toBe(programId);

    const get = await app.inject({
      method: 'GET',
      url: `/api/channels/${channelId}`,
    });
    expect(get.json().fallbackProgramId).toBe(programId);
  });

  test('rejects a program that does not exist', async () => {
    const res = await put({ ...channelPayload(), fallbackProgramId: v4() });

    expect(res.statusCode).toBe(400);
  });

  test('rejects a program that is not a video', async () => {
    const programId = await createProgram('track');

    const res = await put({
      ...channelPayload(),
      fallbackProgramId: programId,
    });

    expect(res.statusCode).toBe(400);
  });

  test('POST /channels stores a video program and returns it on 201', async () => {
    const programId = await createProgram('movie');

    const res = await postNew({
      ...channelPayload(),
      id: v4(),
      number: 902,
      offline: { mode: 'clip' },
      fallbackProgramId: programId,
    });
    expect(res.statusCode, res.body).toBe(201);
    const created = res.json<{
      id: string;
      fallbackProgramId: string | null;
    }>();
    expect(created.fallbackProgramId).toBe(programId);

    const get = await app.inject({
      method: 'GET',
      url: `/api/channels/${created.id}`,
    });
    expect(get.statusCode).toBe(200);
    expect(get.json().fallbackProgramId).toBe(programId);
  });

  test('POST /channels rejects a program that does not exist', async () => {
    const res = await postNew({
      ...channelPayload(),
      id: v4(),
      number: 903,
      fallbackProgramId: v4(),
    });

    expect(res.statusCode).toBe(400);
  });

  test('POST /channels rejects a program that is not a video', async () => {
    const programId = await createProgram('track');

    const res = await postNew({
      ...channelPayload(),
      id: v4(),
      number: 904,
      fallbackProgramId: programId,
    });

    expect(res.statusCode).toBe(400);
  });
});
