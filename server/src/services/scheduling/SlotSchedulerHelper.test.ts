import type { TimeSlotSchedule } from '@tunarr/types/api';
import { randomUUID } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import type { CustomShowDB } from '../../db/CustomShowDB.ts';
import type { FillerDB } from '../../db/FillerListDB.ts';
import type { IChannelDB } from '../../db/interfaces/IChannelDB.ts';
import type { ProgramDB } from '../../db/ProgramDB.ts';
import type { ProgramGroupingType } from '../../db/schema/ProgramGrouping.ts';
import type { MediaSourceId } from '../../db/schema/base.js';
import type { SmartCollectionsDB } from '../../db/SmartCollectionsDB.ts';
import { createFakeProgramOrm } from '../../testing/fakes/entityCreators.ts';
import {
  SlotSchedulerHelper,
  collectSlotEntityIds,
} from './SlotSchedulerHelper.ts';

function makeMediaProgram(uuid: string, duration = 60_000) {
  return createFakeProgramOrm({
    uuid,
    title: uuid,
    type: 'movie',
    duration,
    mediaSourceId: 'ms-1' as MediaSourceId,
  });
}

describe('collectSlotEntityIds', () => {
  test('extracts distinct entity IDs across slot types and attached fillers', () => {
    const showId = randomUUID();
    const customShowId = randomUUID();
    const smartCollectionId = randomUUID();
    const filler1 = randomUUID();
    const filler2 = randomUUID();
    const redirectChannelId = randomUUID();

    const ids = collectSlotEntityIds([
      {
        id: randomUUID(),
        type: 'show',
        showId,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        seasonExcludeFilter: [],
        filler: [
          { types: ['pre'], fillerListId: filler1, fillerOrder: 'uniform' },
        ],
      },
      {
        id: randomUUID(),
        type: 'custom-show',
        customShowId,
        order: 'next',
        direction: 'asc',
        filler: [
          { types: ['post'], fillerListId: filler1, fillerOrder: 'uniform' },
        ],
      },
      {
        id: randomUUID(),
        type: 'smart-collection',
        smartCollectionId,
        order: 'shuffle',
        direction: 'asc',
      },
      {
        id: randomUUID(),
        type: 'filler',
        fillerListId: filler2,
        order: 'uniform',
        durationWeighting: 'linear',
        decayFactor: 0.5,
        recoveryFactor: 0.05,
      },
      { type: 'flex' },
      { type: 'redirect', channelId: redirectChannelId },
    ]);

    expect(ids.showIds).toEqual(new Set([showId]));
    expect(ids.customShowIds).toEqual(new Set([customShowId]));
    expect(ids.smartCollectionIds).toEqual(new Set([smartCollectionId]));
    expect(ids.fillerIds).toEqual(new Set([filler1, filler2]));
  });
});

describe('SlotSchedulerHelper ID-set materializers', () => {
  test('materializeShows, materializeCustomShowPrograms, materializeFillerLists, and materializeSmartCollections accept ReadonlySet<string>', async () => {
    const showId = randomUUID();
    const customShowId = randomUUID();
    const fillerId = randomUUID();
    const emptyFillerId = randomUUID();
    const smartCollectionId = randomUUID();

    const ep1 = makeMediaProgram('ep-1');
    const orphanEp = createFakeProgramOrm({
      uuid: 'orphan-ep',
      mediaSourceId: null,
    });
    const cs1 = makeMediaProgram('cs-1');
    const f1 = makeMediaProgram('filler-1');
    const scTerminal = makeMediaProgram('sc-terminal');
    const scSeasonEp = makeMediaProgram('sc-season-ep');

    const getShowPrograms = vi.fn().mockResolvedValue([cs1]);
    const getFillerPrograms = vi.fn((id: string) =>
      Promise.resolve(id === fillerId ? [f1] : []),
    );
    const getFiller = vi.fn().mockResolvedValue(undefined);
    const getProgramGroupingDescendants = vi.fn(
      (groupId: string, _type: ProgramGroupingType) => {
        if (groupId === showId) {
          return Promise.resolve([ep1, orphanEp]);
        }
        if (groupId === 'sc-season') {
          return Promise.resolve([scSeasonEp]);
        }
        return Promise.resolve([]);
      },
    );
    const getProgramsByIds = vi.fn().mockResolvedValue([scTerminal]);
    const materializeSmartCollection = vi.fn().mockResolvedValue([
      {
        id: 'sc-season',
        type: 'season',
        libraryId: 'lib',
        mediaSourceId: 'ms-1',
        sourceType: 'plex',
        title: 'Season 1',
      },
      {
        id: 'sc-terminal',
        type: 'movie',
        libraryId: 'lib',
        mediaSourceId: 'ms-1',
        sourceType: 'plex',
        title: 'Movie',
      },
    ]);

    const helper = new SlotSchedulerHelper(
      { getShowPrograms } as unknown as CustomShowDB,
      { getFillerPrograms, getFiller } as unknown as FillerDB,
      {
        getProgramGroupingDescendants,
        getProgramsByIds,
      } as unknown as ProgramDB,
      { materializeSmartCollection } as unknown as SmartCollectionsDB,
      {} as unknown as IChannelDB,
    );

    const [shows, customShows, fillers, smartCollections] = await Promise.all([
      helper.materializeShows(new Set([showId])),
      helper.materializeCustomShowPrograms(new Set([customShowId])),
      helper.materializeFillerLists(new Set([fillerId, emptyFillerId])),
      helper.materializeSmartCollections(new Set([smartCollectionId])),
    ]);

    expect(shows.map((p) => p.uuid)).toEqual(['ep-1']);
    expect(customShows[customShowId]?.map((p) => p.uuid)).toEqual(['cs-1']);
    expect(fillers[fillerId]?.map((p) => p.uuid)).toEqual(['filler-1']);
    expect(fillers[emptyFillerId]).toEqual([]);
    expect(getFiller).toHaveBeenCalledWith(emptyFillerId);
    expect(smartCollections[smartCollectionId]?.map((p) => p.uuid)).toEqual([
      'sc-season-ep',
      'sc-terminal',
    ]);
  });

  test('collectSlotProgramming deduplicates overlapping content across sources while keeping context', async () => {
    const sharedUuid = 'shared-program';
    const customShowId = randomUUID();
    const fillerId = randomUUID();

    const sharedFromChannel = makeMediaProgram(sharedUuid);
    const sharedFromCustomShow = makeMediaProgram(sharedUuid);
    const sharedFromFiller = makeMediaProgram(sharedUuid);

    const helper = new SlotSchedulerHelper(
      {
        getShowPrograms: vi.fn().mockResolvedValue([sharedFromCustomShow]),
      } as unknown as CustomShowDB,
      {
        getFillerPrograms: vi.fn().mockResolvedValue([sharedFromFiller]),
        getFiller: vi.fn(),
      } as unknown as FillerDB,
      {
        getProgramsByIds: vi.fn().mockResolvedValue([sharedFromChannel]),
        getProgramGroupingDescendants: vi.fn().mockResolvedValue([]),
      } as unknown as ProgramDB,
      {
        materializeSmartCollection: vi.fn().mockResolvedValue([]),
      } as unknown as SmartCollectionsDB,
      {} as unknown as IChannelDB,
    );

    const schedule: TimeSlotSchedule = {
      type: 'time',
      flexPreference: 'end',
      latenessMs: 0,
      maxDays: 1,
      overflow: { type: 'duration', maxMs: 0 },
      padMs: 1,
      period: 'day',
      timeZoneOffset: 0,
      slots: [
        {
          id: randomUUID(),
          startTime: 0,
          type: 'custom-show',
          customShowId,
          order: 'next',
          direction: 'asc',
          filler: [
            { types: ['pre'], fillerListId: fillerId, fillerOrder: 'uniform' },
          ],
        },
      ],
    };

    const collected = await helper.collectSlotProgramming({
      type: 'programs',
      programIds: [sharedUuid],
      schedule,
    });

    expect(collected).toHaveLength(1);
    expect(collected[0]?.parentCustomShows).toEqual([
      { customShowId, index: 0 },
    ]);
    expect(collected[0]?.parentFillerLists).toEqual([fillerId]);
  });
});
