import { faker } from '@faker-js/faker';
import { tag } from '@tunarr/types';
import dayjs from 'dayjs';
import { now, sum, sumBy } from 'lodash-es';
import { DeepPartial } from 'ts-essentials';
import { anything, capture, instance, mock, verify, when } from 'ts-mockito';
import { test as baseTest } from 'vitest';
import { Lineup, LineupItem } from '../db/derived_types/Lineup.ts';
import {
  REMOTE_MEDIA_SOURCE_ID,
  StreamLineupItem,
} from '../db/derived_types/StreamLineup.ts';
import { IChannelDB } from '../db/interfaces/IChannelDB.ts';
import { IFillerListDB } from '../db/interfaces/IFillerListDB.ts';
import { IProgramDB } from '../db/interfaces/IProgramDB.ts';
import { calculateStartTimeOffsets } from '../db/lineupUtil.ts';
import { ProgramPlayHistoryDB } from '../db/ProgramPlayHistoryDB.ts';
import { MediaSourceId, ProgramSourceType } from '../db/schema/base.ts';
import { IFillerPicker } from '../services/interfaces/IFillerPicker.ts';
import {
  createChannelOrm,
  createFakeProgram,
  createFakeProgramOrm,
} from '../testing/fakes/entityCreators.ts';
import {
  calculateStreamDuration,
  StreamProgramCalculator,
} from './StreamProgramCalculator.ts';

describe('StreamProgramCalculator', () => {
  baseTest('getCurrentLineupItem simple', async () => {
    const fillerDB = mock<IFillerListDB>();
    const channelDB = mock<IChannelDB>();
    const programDB = mock<IProgramDB>();
    const fillerPicker = mock<IFillerPicker>();
    const playHistoryDB = mock<ProgramPlayHistoryDB>();

    const startTime = dayjs(new Date(2025, 8, 17, 8));
    const channelId = faker.string.uuid();
    const programId1 = faker.string.uuid();
    const programId2 = faker.string.uuid();

    const lineup: LineupItem[] = [
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId1,
      },
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId2,
      },
    ];

    when(programDB.getStreamProgramById(programId1)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId1,
          duration: lineup[0].durationMs,
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    when(programDB.getStreamProgramById(programId2)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId2,
          duration: lineup[1].durationMs,
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    const channel = createChannelOrm({
      uuid: channelId,
      number: 1,
      startTime: +startTime.subtract(1, 'hour'),
      duration: sumBy(lineup, ({ durationMs }) => durationMs),
    });

    when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));

    when(channelDB.loadLineup(channelId)).thenReturn(
      Promise.resolve({
        version: 1,
        items: lineup,
        startTimeOffsets: calculateStartTimeOffsets(lineup),
        lastUpdated: now(),
      }),
    );

    // Mock play history - program not currently playing
    when(
      playHistoryDB.isProgramCurrentlyPlaying(
        anything(),
        anything(),
        anything(),
      ),
    ).thenReturn(Promise.resolve(false));
    when(playHistoryDB.create(anything())).thenReturn(
      Promise.resolve(undefined),
    );

    const calc = new StreamProgramCalculator(
      instance(fillerDB),
      instance(channelDB),
      instance(programDB),
      instance(fillerPicker),
      instance(playHistoryDB),
    );

    const out = (
      await calc.getCurrentLineupItem({
        allowSkip: false,
        channelId: 1,
        startTime: +startTime,
      })
    ).get();

    expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
      streamDuration: +dayjs.duration(6, 'minutes'),
      program: {
        uuid: programId1,
      },
      infiniteLoop: false,
      programBeginMs: +startTime - +dayjs.duration(16, 'minutes'),
      startOffset: +dayjs.duration(16, 'minutes'),
    });

    // Wait for async play history recording
    await new Promise((resolve) => setTimeout(resolve, 10));

    verify(
      playHistoryDB.isProgramCurrentlyPlaying(
        channelId,
        programId1,
        +startTime,
      ),
    ).once();
    verify(playHistoryDB.create(anything())).once();
  });

  baseTest('getCurrentLineupItem filler lineup item', async () => {
    const fillerDB = mock<IFillerListDB>();
    const channelDB = mock<IChannelDB>();
    const programDB = mock<IProgramDB>();
    const fillerPicker = mock<IFillerPicker>();
    const playHistoryDB = mock<ProgramPlayHistoryDB>();

    const startTime = dayjs(new Date(2025, 8, 17, 8));
    const channelId = faker.string.uuid();
    const programId1 = faker.string.uuid();
    const programId2 = faker.string.uuid();
    const fillerListId = faker.string.uuid();

    const lineup: LineupItem[] = [
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId1,
        fillerListId: fillerListId,
      },
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId2,
      },
    ];

    when(programDB.getStreamProgramById(programId1)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId1,
          duration: lineup[0].durationMs,
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    when(programDB.getStreamProgramById(programId2)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId2,
          duration: lineup[1].durationMs,
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    const channel = createChannelOrm({
      uuid: channelId,
      number: 1,
      startTime: +startTime.subtract(1, 'hour'),
      duration: sumBy(lineup, ({ durationMs }) => durationMs),
    });

    when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));

    when(channelDB.loadLineup(channelId)).thenReturn(
      Promise.resolve({
        version: 1,
        items: lineup,
        startTimeOffsets: calculateStartTimeOffsets(lineup),
        lastUpdated: now(),
      }),
    );

    // Mock play history - program not currently playing
    when(
      playHistoryDB.isProgramCurrentlyPlaying(
        anything(),
        anything(),
        anything(),
      ),
    ).thenReturn(Promise.resolve(false));
    when(playHistoryDB.create(anything())).thenReturn(
      Promise.resolve(undefined),
    );

    const calc = new StreamProgramCalculator(
      instance(fillerDB),
      instance(channelDB),
      instance(programDB),
      instance(fillerPicker),
      instance(playHistoryDB),
    );

    const out = (
      await calc.getCurrentLineupItem({
        allowSkip: false,
        channelId: 1,
        startTime: +startTime,
      })
    ).get();

    expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
      streamDuration: +dayjs.duration(6, 'minutes'),
      program: {
        uuid: programId1,
      },
      infiniteLoop: false,
      programBeginMs: +startTime - +dayjs.duration(16, 'minutes'),
      startOffset: +dayjs.duration(16, 'minutes'),
      fillerListId: fillerListId,
      type: 'commercial',
    });

    // Wait for async play history recording
    await new Promise((resolve) => setTimeout(resolve, 10));

    verify(
      playHistoryDB.isProgramCurrentlyPlaying(
        channelId,
        programId1,
        +startTime,
      ),
    ).once();
    verify(playHistoryDB.create(anything())).once();
  });

  baseTest('getCurrentLineupItem loop filler lineup item', async () => {
    const fillerDB = mock<IFillerListDB>();
    const channelDB = mock<IChannelDB>();
    const programDB = mock<IProgramDB>();
    const fillerPicker = mock<IFillerPicker>();
    const playHistoryDB = mock<ProgramPlayHistoryDB>();

    const startTime = dayjs(new Date(2025, 8, 17, 8));
    const channelId = faker.string.uuid();
    const programId1 = faker.string.uuid();
    const programId2 = faker.string.uuid();
    const fillerListId = faker.string.uuid();

    const lineup: LineupItem[] = [
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId1,
        fillerListId: fillerListId,
      },
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId2,
      },
    ];

    when(programDB.getStreamProgramById(programId1)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId1,
          duration: +dayjs.duration({ minutes: 3 }),
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    when(programDB.getStreamProgramById(programId2)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId2,
          duration: lineup[1].durationMs,
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    const channel = createChannelOrm({
      uuid: channelId,
      number: 1,
      startTime: +startTime.subtract(1, 'hour'),
      duration: sumBy(lineup, ({ durationMs }) => durationMs),
    });

    when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));

    when(channelDB.loadLineup(channelId)).thenReturn(
      Promise.resolve({
        version: 1,
        items: lineup,
        startTimeOffsets: calculateStartTimeOffsets(lineup),
        lastUpdated: now(),
      }),
    );

    // Mock play history - program not currently playing
    when(
      playHistoryDB.isProgramCurrentlyPlaying(
        anything(),
        anything(),
        anything(),
      ),
    ).thenReturn(Promise.resolve(false));
    when(playHistoryDB.create(anything())).thenReturn(
      Promise.resolve(undefined),
    );

    const calc = new StreamProgramCalculator(
      instance(fillerDB),
      instance(channelDB),
      instance(programDB),
      instance(fillerPicker),
      instance(playHistoryDB),
    );

    const out = (
      await calc.getCurrentLineupItem({
        allowSkip: false,
        channelId: 1,
        startTime: +startTime,
      })
    ).get();

    expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
      streamDuration: +dayjs.duration(6, 'minutes'),
      program: { uuid: programId1 },
      infiniteLoop: true,
      programBeginMs: +startTime - +dayjs.duration(16, 'minutes'),
      // 16 minutes into the slot is 1 minute into the sixth loop of the 3 minute clip
      startOffset: +dayjs.duration(1, 'minutes'),
      fillerListId: fillerListId,
      type: 'commercial',
      duration: +dayjs.duration(22, 'minutes'),
    });

    // Wait for async play history recording
    await new Promise((resolve) => setTimeout(resolve, 10));

    verify(
      playHistoryDB.isProgramCurrentlyPlaying(
        channelId,
        programId1,
        +startTime,
      ),
    ).once();
    verify(playHistoryDB.create(anything())).once();
  });

  baseTest('records play history for new playback', async () => {
    const fillerDB = mock<IFillerListDB>();
    const channelDB = mock<IChannelDB>();
    const programDB = mock<IProgramDB>();
    const fillerPicker = mock<IFillerPicker>();
    const playHistoryDB = mock<ProgramPlayHistoryDB>();

    const startTime = dayjs(new Date(2025, 8, 17, 8));
    const channelId = faker.string.uuid();
    const programId1 = faker.string.uuid();
    const programId2 = faker.string.uuid();

    const lineup: LineupItem[] = [
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId1,
      },
      {
        type: 'content',
        durationMs: +dayjs.duration({ minutes: 22 }),
        id: programId2,
      },
    ];

    when(programDB.getStreamProgramById(programId1)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId1,
          duration: lineup[0].durationMs,
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    when(programDB.getStreamProgramById(programId2)).thenReturn(
      Promise.resolve(
        createFakeProgram({
          uuid: programId2,
          duration: lineup[1].durationMs,
          mediaSourceId: tag<MediaSourceId>('mediasource-123'),
        }),
      ),
    );

    const channel = createChannelOrm({
      uuid: channelId,
      number: 1,
      startTime: +startTime.subtract(1, 'hour'),
      duration: sumBy(lineup, ({ durationMs }) => durationMs),
    });

    when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));

    when(channelDB.loadLineup(channelId)).thenReturn(
      Promise.resolve({
        version: 1,
        items: lineup,
        startTimeOffsets: calculateStartTimeOffsets(lineup),
        lastUpdated: now(),
      }),
    );

    // Mock play history - program NOT currently playing
    when(
      playHistoryDB.isProgramCurrentlyPlaying(
        anything(),
        anything(),
        anything(),
      ),
    ).thenReturn(Promise.resolve(false));
    when(playHistoryDB.create(anything())).thenReturn(
      Promise.resolve(undefined),
    );

    const calc = new StreamProgramCalculator(
      instance(fillerDB),
      instance(channelDB),
      instance(programDB),
      instance(fillerPicker),
      instance(playHistoryDB),
    );

    await calc.getCurrentLineupItem({
      allowSkip: false,
      channelId: 1,
      startTime: +startTime,
    });

    // Wait for async play history recording
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Verify play history was checked
    verify(
      playHistoryDB.isProgramCurrentlyPlaying(
        channelId,
        programId1,
        +startTime,
      ),
    ).once();

    // Verify play history was created since program was not currently playing
    verify(playHistoryDB.create(anything())).once();
  });

  baseTest(
    'does not record duplicate play history when program is already playing',
    async () => {
      const fillerDB = mock<IFillerListDB>();
      const channelDB = mock<IChannelDB>();
      const programDB = mock<IProgramDB>();
      const fillerPicker = mock<IFillerPicker>();
      const playHistoryDB = mock<ProgramPlayHistoryDB>();

      const startTime = dayjs(new Date(2025, 8, 17, 8));
      const channelId = faker.string.uuid();
      const programId1 = faker.string.uuid();
      const programId2 = faker.string.uuid();

      const lineup: LineupItem[] = [
        {
          type: 'content',
          durationMs: +dayjs.duration({ minutes: 22 }),
          id: programId1,
        },
        {
          type: 'content',
          durationMs: +dayjs.duration({ minutes: 22 }),
          id: programId2,
        },
      ];

      when(programDB.getStreamProgramById(programId1)).thenReturn(
        Promise.resolve(
          createFakeProgram({
            uuid: programId1,
            duration: lineup[0].durationMs,
            mediaSourceId: tag<MediaSourceId>('mediasource-123'),
          }),
        ),
      );

      when(programDB.getStreamProgramById(programId2)).thenReturn(
        Promise.resolve(
          createFakeProgram({
            uuid: programId2,
            duration: lineup[1].durationMs,
            mediaSourceId: tag<MediaSourceId>('mediasource-123'),
          }),
        ),
      );

      const channel = createChannelOrm({
        uuid: channelId,
        number: 1,
        startTime: +startTime.subtract(1, 'hour'),
        duration: sumBy(lineup, ({ durationMs }) => durationMs),
      });

      when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));

      when(channelDB.loadLineup(channelId)).thenReturn(
        Promise.resolve({
          version: 1,
          items: lineup,
          startTimeOffsets: calculateStartTimeOffsets(lineup),
          lastUpdated: now(),
        }),
      );

      // Mock play history - program IS currently playing (simulates another client already connected)
      when(
        playHistoryDB.isProgramCurrentlyPlaying(
          anything(),
          anything(),
          anything(),
        ),
      ).thenReturn(Promise.resolve(true));

      const calc = new StreamProgramCalculator(
        instance(fillerDB),
        instance(channelDB),
        instance(programDB),
        instance(fillerPicker),
        instance(playHistoryDB),
      );

      await calc.getCurrentLineupItem({
        allowSkip: false,
        channelId: 1,
        startTime: +startTime,
      });

      // Wait for async play history recording
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Verify play history was checked
      verify(
        playHistoryDB.isProgramCurrentlyPlaying(
          channelId,
          programId1,
          +startTime,
        ),
      ).once();

      // Verify play history was NOT created since program was already playing
      verify(playHistoryDB.create(anything())).never();
    },
  );

  baseTest(
    'mid-roll break: startOffset should not double-count startOffsetMs',
    async () => {
      const fillerDB = mock<IFillerListDB>();
      const channelDB = mock<IChannelDB>();
      const programDB = mock<IProgramDB>();
      const fillerPicker = mock<IFillerPicker>();
      const playHistoryDB = mock<ProgramPlayHistoryDB>();

      const channelId = faker.string.uuid();
      const programId = faker.string.uuid();

      // Simulate a 22-min episode split by mid-roll into:
      //   segment 1: 8 min of content (startOffsetMs=0)
      //   flex break: 3 min
      //   segment 2: 14 min of content (startOffsetMs=8min)
      const seg1Duration = +dayjs.duration({ minutes: 8 });
      const breakDuration = +dayjs.duration({ minutes: 3 });
      const seg2Duration = +dayjs.duration({ minutes: 14 });
      const seg2StartOffset = seg1Duration; // 8 min into the source media

      const lineup: LineupItem[] = [
        {
          type: 'content',
          durationMs: seg1Duration,
          id: programId,
          startOffsetMs: 0,
        },
        {
          type: 'offline',
          durationMs: breakDuration,
        },
        {
          type: 'content',
          durationMs: seg2Duration,
          id: programId,
          startOffsetMs: seg2StartOffset,
        },
      ];

      const totalDuration = sumBy(lineup, (i) => i.durationMs);

      // Channel started exactly at totalDuration ago, so we're at the
      // start of the first cycle.
      const channelStartTime = 0;
      // "now" is 2 minutes into segment 2:
      // seg1(8min) + break(3min) + 2min = 13min
      const twoMinutes = +dayjs.duration({ minutes: 2 });
      const currentTime = seg1Duration + breakDuration + twoMinutes;

      when(programDB.getStreamProgramById(programId)).thenReturn(
        Promise.resolve(
          createFakeProgram({
            uuid: programId,
            duration: seg1Duration + seg2Duration, // full episode duration
            mediaSourceId: tag<MediaSourceId>('mediasource-123'),
          }),
        ),
      );

      const channel = createChannelOrm({
        uuid: channelId,
        number: 1,
        startTime: channelStartTime,
        duration: totalDuration,
      });

      when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));

      when(channelDB.loadLineup(channelId)).thenReturn(
        Promise.resolve({
          version: 1,
          items: lineup,
          startTimeOffsets: calculateStartTimeOffsets(lineup),
          lastUpdated: now(),
        }),
      );

      when(
        playHistoryDB.isProgramCurrentlyPlaying(
          anything(),
          anything(),
          anything(),
        ),
      ).thenReturn(Promise.resolve(false));
      when(playHistoryDB.create(anything())).thenReturn(
        Promise.resolve(undefined),
      );

      const calc = new StreamProgramCalculator(
        instance(fillerDB),
        instance(channelDB),
        instance(programDB),
        instance(fillerPicker),
        instance(playHistoryDB),
      );

      const out = (
        await calc.getCurrentLineupItem({
          allowSkip: false,
          channelId: 1,
          startTime: currentTime,
        })
      ).get();

      // We are 2 minutes into segment 2 which starts at 8 min in the source.
      // The correct seek position is 8min + 2min = 10min.
      // NOT 8min + 2min + 8min = 18min (double-counted).
      const expectedStartOffset = seg2StartOffset + twoMinutes;
      expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
        type: 'program',
        program: { uuid: programId },
        startOffset: expectedStartOffset,
        streamDuration: seg2Duration - twoMinutes,
      });
    },
  );

  describe('short flex gaps with allowSkip', () => {
    // A=60s, flex, B=60s
    async function lookupAt(flexMs: number, startTime: number) {
      const fillerDB = mock<IFillerListDB>();
      const channelDB = mock<IChannelDB>();
      const programDB = mock<IProgramDB>();
      const fillerPicker = mock<IFillerPicker>();
      const playHistoryDB = mock<ProgramPlayHistoryDB>();

      const channelId = faker.string.uuid();
      const programIdA = faker.string.uuid();
      const programIdB = faker.string.uuid();
      const lineup: LineupItem[] = [
        { type: 'content', durationMs: 60_000, id: programIdA },
        { type: 'offline', durationMs: flexMs },
        { type: 'content', durationMs: 60_000, id: programIdB },
      ];

      for (const id of [programIdA, programIdB]) {
        when(programDB.getStreamProgramById(id)).thenReturn(
          Promise.resolve(
            createFakeProgram({
              uuid: id,
              duration: 60_000,
              mediaSourceId: tag<MediaSourceId>('mediasource-123'),
            }),
          ),
        );
      }

      const channel = createChannelOrm({
        uuid: channelId,
        number: 1,
        startTime: 0,
        duration: sumBy(lineup, (i) => i.durationMs),
      });
      when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));
      when(channelDB.loadLineup(channelId)).thenReturn(
        Promise.resolve({
          version: 1,
          items: lineup,
          startTimeOffsets: calculateStartTimeOffsets(lineup),
          lastUpdated: now(),
        }),
      );
      when(fillerDB.getFillersFromChannel(channelId)).thenReturn(
        Promise.resolve([]),
      );
      when(
        fillerPicker.pickFiller(
          anything(),
          anything(),
          anything(),
          anything(),
          anything(),
        ),
      ).thenReturn(
        Promise.resolve({
          filler: null,
          fillerListId: null,
          minimumWait: Number.MAX_SAFE_INTEGER,
        }),
      );
      when(
        playHistoryDB.isProgramCurrentlyPlaying(
          anything(),
          anything(),
          anything(),
        ),
      ).thenReturn(Promise.resolve(false));

      const calc = new StreamProgramCalculator(
        instance(fillerDB),
        instance(channelDB),
        instance(programDB),
        instance(fillerPicker),
        instance(playHistoryDB),
      );
      const out = await calc.getCurrentLineupItem({
        allowSkip: true,
        channelId: 1,
        startTime,
      });
      return { out: out.get(), programIdB };
    }

    test('plays a flex gap of a few seconds instead of skipping it', async () => {
      const { out } = await lookupAt(5_000, 60_000);
      expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
        type: 'offline',
        streamDuration: 5_000,
      });
    });

    test('skips the final sub-second tail of a flex gap', async () => {
      // 900ms of a 1.5s gap remain. The gap is too short for the
      // calculateStreamDuration skip, so the offline skip handles it.
      const { out, programIdB } = await lookupAt(1_500, 60_600);
      expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
        type: 'program',
        program: { uuid: programIdB },
      });
    });
  });

  describe('channel fallback clip', () => {
    // A=60s, flex=120s, B=60s, looked up at the start of the flex
    async function lookupFlex(
      offlineMode: 'pic' | 'clip',
      clipDurationMs = 30_000,
    ) {
      const fillerDB = mock<IFillerListDB>();
      const channelDB = mock<IChannelDB>();
      const programDB = mock<IProgramDB>();
      const fillerPicker = mock<IFillerPicker>();
      const playHistoryDB = mock<ProgramPlayHistoryDB>();

      const channelId = faker.string.uuid();
      const fallbackId = faker.string.uuid();
      const lineup: LineupItem[] = [
        { type: 'content', durationMs: 60_000, id: faker.string.uuid() },
        { type: 'offline', durationMs: 120_000 },
        { type: 'content', durationMs: 60_000, id: faker.string.uuid() },
      ];

      const fallback = createFakeProgramOrm({
        uuid: fallbackId,
        duration: clipDurationMs,
        mediaSourceId: tag<MediaSourceId>('mediasource-123'),
      });
      when(channelDB.getChannelFallbackPrograms(channelId)).thenReturn(
        Promise.resolve(fallback),
      );
      when(programDB.getStreamProgramById(fallbackId)).thenReturn(
        Promise.resolve(fallback),
      );

      const channel = createChannelOrm({
        uuid: channelId,
        number: 1,
        startTime: 0,
        duration: sumBy(lineup, (i) => i.durationMs),
        offline: { mode: offlineMode },
      });
      when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));
      when(channelDB.loadLineup(channelId)).thenReturn(
        Promise.resolve({
          version: 1,
          items: lineup,
          startTimeOffsets: calculateStartTimeOffsets(lineup),
          lastUpdated: now(),
        }),
      );
      when(fillerDB.getFillersFromChannel(channelId)).thenReturn(
        Promise.resolve([]),
      );
      when(
        fillerPicker.pickFiller(
          anything(),
          anything(),
          anything(),
          anything(),
          anything(),
        ),
      ).thenReturn(
        Promise.resolve({
          filler: null,
          fillerListId: null,
          minimumWait: Number.MAX_SAFE_INTEGER,
        }),
      );

      const calc = new StreamProgramCalculator(
        instance(fillerDB),
        instance(channelDB),
        instance(programDB),
        instance(fillerPicker),
        instance(playHistoryDB),
      );
      const out = await calc.getCurrentLineupItem({
        allowSkip: true,
        channelId: 1,
        startTime: 60_000,
      });
      return { out: out.get(), fallbackId };
    }

    test('plays the fallback clip when no filler is eligible', async () => {
      const { out, fallbackId } = await lookupFlex('clip');
      expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
        type: 'fallback',
        program: { uuid: fallbackId },
        startOffset: 0,
        streamDuration: 30_000,
      });
    });

    test('plays the tail of a fallback clip longer than the gap', async () => {
      const { out, fallbackId } = await lookupFlex('clip', 300_000);
      expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
        type: 'fallback',
        program: { uuid: fallbackId },
        startOffset: 180_000,
        streamDuration: 120_000,
      });
    });

    test('ignores the fallback clip in pic mode', async () => {
      const { out } = await lookupFlex('pic');
      expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
        type: 'offline',
      });
    });
  });

  describe('calculateStreamDuration', () => {
    test('first channel cycle', () => {
      const lineupItems: LineupItem[] = [
        { type: 'content', id: '1', durationMs: 2000 },
        { type: 'content', id: '2', durationMs: 3000 },
        { type: 'content', id: '3', durationMs: 4000 },
      ];
      const offsets = calculateStartTimeOffsets(lineupItems);
      const lineup: Lineup = {
        version: 1,
        items: lineupItems,
        startTimeOffsets: offsets,
        lastUpdated: now(),
      };
      const duration = sum(lineupItems.map((i) => i.durationMs));
      // we are one "tick" into the 2nd show. there are 2 ticks
      // remaining
      // |--|---|----|
      //     ^
      const { streamDuration } = calculateStreamDuration(
        3000,
        0,
        duration,
        lineup,
        0,
      );
      expect(streamDuration).toEqual(2000);
    });

    test('next channel cycle', () => {
      const lineupItems: LineupItem[] = [
        { type: 'content', id: '1', durationMs: 2000 },
        { type: 'content', id: '2', durationMs: 3000 },
        { type: 'content', id: '3', durationMs: 4000 },
      ];
      const offsets = calculateStartTimeOffsets(lineupItems);
      const lineup: Lineup = {
        version: 1,
        items: lineupItems,
        startTimeOffsets: offsets,
        lastUpdated: now(),
      };
      const duration = sum(lineupItems.map((i) => i.durationMs));
      // we are one "tick" into the 2nd show. there are 2 ticks
      // remaining. the channel has cycled once
      // |--|---|----|
      //     ^
      const { streamDuration } = calculateStreamDuration(
        duration + 3000,
        0,
        duration,
        lineup,
        0,
      );
      expect(streamDuration).toEqual(2000);
    });

    test('loop appropriately on last item', () => {
      const lineupItems: LineupItem[] = [
        { type: 'content', id: '1', durationMs: 2000 },
        { type: 'content', id: '2', durationMs: 3000 },
        { type: 'content', id: '3', durationMs: 4000 },
      ];
      const offsets = calculateStartTimeOffsets(lineupItems);
      const lineup: Lineup = {
        version: 1,
        items: lineupItems,
        startTimeOffsets: offsets,
        lastUpdated: now(),
      };
      const duration = sum(lineupItems.map((i) => i.durationMs));
      // we are one "tick" into the 3rd show. there are 3 ticks
      // remaining in the current program.
      // |--|---|----|
      //         ^
      // The next program (after current finishes) is the first program in the channel
      const { streamDuration } = calculateStreamDuration(
        6_000,
        0,
        duration,
        lineup,
        0,
      );
      expect(streamDuration).toEqual(3000);
    });

    function makeLineup(durations: number[]): Lineup {
      const items: LineupItem[] = durations.map((durationMs, i) => ({
        type: 'content',
        id: String(i),
        durationMs,
      }));
      return {
        version: 1,
        items,
        startTimeOffsets: calculateStartTimeOffsets(items),
        lastUpdated: now(),
      };
    }

    test('plays a short item when the lookup lands on its start', () => {
      // A=60s, B=8s, C=60s. The previous program ended exactly at B's start.
      const lineup = makeLineup([60_000, 8_000, 60_000]);
      const result = calculateStreamDuration(60_000, 0, 128_000, lineup);
      expect(result).toEqual({
        currentProgramIndex: 1,
        timeElapsed: 0,
        streamDuration: 8_000,
      });
    });

    test('plays the rest of an item shorter than twice the slack', () => {
      const lineup = makeLineup([60_000, 1_500, 60_000]);
      const result = calculateStreamDuration(61_200, 0, 121_500, lineup);
      expect(result).toEqual({
        currentProgramIndex: 1,
        timeElapsed: 1_200,
        streamDuration: 300,
      });
    });

    test('plays a long program with seconds left instead of skipping it', () => {
      const lineup = makeLineup([60_000, 60_000]);
      const result = calculateStreamDuration(55_000, 0, 120_000, lineup);
      expect(result).toEqual({
        currentProgramIndex: 0,
        timeElapsed: 55_000,
        streamDuration: 5_000,
      });
    });

    test('skips the final sub-second tail of a long program', () => {
      const lineup = makeLineup([60_000, 60_000]);
      const result = calculateStreamDuration(59_500, 0, 120_000, lineup);
      expect(result).toEqual({
        currentProgramIndex: 1,
        timeElapsed: 0,
        streamDuration: 60_000,
      });
    });

    test('keeps a session on schedule across short items', () => {
      // Advance the lookup time the way HlsSession advances transcodedUntil.
      const durations = [60_000, 8_000, 5_000, 60_000];
      const lineup = makeLineup(durations);
      const total = sum(durations);
      const played: number[] = [];
      let t = 5_000;
      for (let i = 0; i < 8; i++) {
        const result = calculateStreamDuration(t, 0, total, lineup);
        played.push(result.currentProgramIndex);
        const scheduledBegin =
          Math.floor(t / total) * total +
          (lineup.startTimeOffsets[result.currentProgramIndex] ?? NaN) +
          result.timeElapsed;
        expect(scheduledBegin).toEqual(t);
        t += result.streamDuration;
      }
      expect(played).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    });
  });

  describe('remote stream programs', () => {
    baseTest(
      'accepts a remote_stream content program with null mediaSourceId',
      async () => {
        const fillerDB = mock<IFillerListDB>();
        const channelDB = mock<IChannelDB>();
        const programDB = mock<IProgramDB>();
        const fillerPicker = mock<IFillerPicker>();
        const playHistoryDB = mock<ProgramPlayHistoryDB>();

        const startTime = dayjs(new Date(2025, 8, 17, 8));
        const channelId = faker.string.uuid();
        const programId = faker.string.uuid();

        const lineup: LineupItem[] = [
          {
            type: 'content',
            durationMs: +dayjs.duration({ minutes: 30 }),
            id: programId,
          },
        ];

        when(programDB.getStreamProgramById(programId)).thenReturn(
          Promise.resolve(
            createFakeProgram({
              uuid: programId,
              duration: lineup[0].durationMs,
              sourceType: ProgramSourceType.RemoteStream,
              mediaSourceId: null,
            }),
          ),
        );

        const channel = createChannelOrm({
          uuid: channelId,
          number: 1,
          startTime: +startTime.subtract(10, 'minutes'),
          duration: lineup[0].durationMs,
        });

        when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));
        when(channelDB.loadLineup(channelId)).thenReturn(
          Promise.resolve({
            version: 1,
            items: lineup,
            startTimeOffsets: calculateStartTimeOffsets(lineup),
            lastUpdated: now(),
          }),
        );
        when(
          playHistoryDB.isProgramCurrentlyPlaying(
            anything(),
            anything(),
            anything(),
          ),
        ).thenReturn(Promise.resolve(false));
        when(playHistoryDB.create(anything())).thenReturn(
          Promise.resolve(undefined),
        );

        const calc = new StreamProgramCalculator(
          instance(fillerDB),
          instance(channelDB),
          instance(programDB),
          instance(fillerPicker),
          instance(playHistoryDB),
        );

        const out = (
          await calc.getCurrentLineupItem({
            allowSkip: false,
            channelId: 1,
            startTime: +startTime,
          })
        ).get();

        expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
          type: 'program',
          program: {
            uuid: programId,
            mediaSourceId: REMOTE_MEDIA_SOURCE_ID,
          },
        });
      },
    );

    baseTest(
      'accepts a remote_stream filler program with null mediaSourceId',
      async () => {
        const fillerDB = mock<IFillerListDB>();
        const channelDB = mock<IChannelDB>();
        const programDB = mock<IProgramDB>();
        const fillerPicker = mock<IFillerPicker>();
        const playHistoryDB = mock<ProgramPlayHistoryDB>();

        const startTime = dayjs(new Date(2025, 8, 17, 8));
        const channelId = faker.string.uuid();
        const fillerId = faker.string.uuid();
        const fillerListId = faker.string.uuid();

        const lineup: LineupItem[] = [
          {
            type: 'offline',
            durationMs: +dayjs.duration({ minutes: 10 }),
          },
        ];

        const fillerProgram = createFakeProgram({
          uuid: fillerId,
          duration: +dayjs.duration({ minutes: 5 }),
          sourceType: ProgramSourceType.RemoteStream,
          mediaSourceId: null,
        });

        when(programDB.getStreamProgramById(fillerId)).thenReturn(
          Promise.resolve(fillerProgram),
        );

        const channel = createChannelOrm({
          uuid: channelId,
          number: 1,
          startTime: +startTime.subtract(1, 'minute'),
          duration: lineup[0].durationMs,
        });

        when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));
        when(channelDB.loadLineup(channelId)).thenReturn(
          Promise.resolve({
            version: 1,
            items: lineup,
            startTimeOffsets: calculateStartTimeOffsets(lineup),
            lastUpdated: now(),
          }),
        );
        when(fillerDB.getFillersFromChannel(channelId)).thenReturn(
          Promise.resolve([]),
        );
        when(
          fillerPicker.pickFiller(
            anything(),
            anything(),
            anything(),
            anything(),
            anything(),
          ),
        ).thenReturn({
          filler: fillerProgram,
          fillerListId,
          minimumWait: 0,
        });
        when(
          playHistoryDB.isProgramCurrentlyPlaying(
            anything(),
            anything(),
            anything(),
          ),
        ).thenReturn(Promise.resolve(false));
        when(playHistoryDB.create(anything())).thenReturn(
          Promise.resolve(undefined),
        );

        const calc = new StreamProgramCalculator(
          instance(fillerDB),
          instance(channelDB),
          instance(programDB),
          instance(fillerPicker),
          instance(playHistoryDB),
        );

        const out = (
          await calc.getCurrentLineupItem({
            allowSkip: false,
            channelId: 1,
            startTime: +startTime,
          })
        ).get();

        expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
          type: 'commercial',
          fillerListId,
          program: {
            uuid: fillerId,
            mediaSourceId: REMOTE_MEDIA_SOURCE_ID,
          },
        });
      },
    );
  });

  describe('scheduled playlist slot fillers', () => {
    baseTest(
      'preserves fillerSourceType and records fillerCustomShowId in play history',
      async () => {
        const fillerDB = mock<IFillerListDB>();
        const channelDB = mock<IChannelDB>();
        const programDB = mock<IProgramDB>();
        const fillerPicker = mock<IFillerPicker>();
        const playHistoryDB = mock<ProgramPlayHistoryDB>();

        const startTime = dayjs(new Date(2025, 8, 17, 8));
        const channelId = faker.string.uuid();
        const fillerId = faker.string.uuid();
        const playlistId = faker.string.uuid();

        const lineup: LineupItem[] = [
          {
            type: 'content',
            durationMs: +dayjs.duration({ minutes: 5 }),
            id: fillerId,
            fillerListId: playlistId,
            fillerSourceType: 'custom-show',
            fillerType: 'pre',
          },
        ];

        when(programDB.getStreamProgramById(fillerId)).thenReturn(
          Promise.resolve(
            createFakeProgram({
              uuid: fillerId,
              duration: lineup[0].durationMs,
              sourceType: ProgramSourceType.Plex,
              mediaSourceId: tag<MediaSourceId>(faker.string.uuid()),
            }),
          ),
        );

        const channel = createChannelOrm({
          uuid: channelId,
          number: 1,
          startTime: +startTime.subtract(1, 'minute'),
          duration: lineup[0].durationMs,
        });

        when(channelDB.getChannelOrm(1)).thenReturn(Promise.resolve(channel));
        when(channelDB.loadLineup(channelId)).thenReturn(
          Promise.resolve({
            version: 1,
            items: lineup,
            startTimeOffsets: calculateStartTimeOffsets(lineup),
            lastUpdated: now(),
          }),
        );
        when(
          playHistoryDB.isProgramCurrentlyPlaying(
            anything(),
            anything(),
            anything(),
          ),
        ).thenReturn(Promise.resolve(false));
        when(playHistoryDB.create(anything())).thenReturn(
          Promise.resolve(undefined),
        );

        const calc = new StreamProgramCalculator(
          instance(fillerDB),
          instance(channelDB),
          instance(programDB),
          instance(fillerPicker),
          instance(playHistoryDB),
        );

        const out = (
          await calc.getCurrentLineupItem({
            allowSkip: false,
            channelId: 1,
            startTime: +startTime,
          })
        ).get();

        expect(out.lineupItem).toMatchObject<DeepPartial<StreamLineupItem>>({
          type: 'commercial',
          fillerListId: playlistId,
          fillerSourceType: 'custom-show',
        });

        const [recorded] = capture(playHistoryDB.create).last();
        expect(recorded).toMatchObject({
          programUuid: fillerId,
          channelUuid: channelId,
          fillerListId: undefined,
          fillerCustomShowId: playlistId,
        });
      },
    );
  });
});
