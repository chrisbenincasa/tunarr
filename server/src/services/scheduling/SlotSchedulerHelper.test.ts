import type { BaseSlot } from '@tunarr/types/api';
import { randomUUID } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import type { CustomShowDB } from '../../db/CustomShowDB.ts';
import type { FillerDB } from '../../db/FillerListDB.ts';
import type { IChannelDB } from '../../db/interfaces/IChannelDB.ts';
import type { ProgramDB } from '../../db/ProgramDB.ts';
import type { ProgramWithRelationsOrm } from '../../db/schema/derivedTypes.ts';
import type { SmartCollectionsDB } from '../../db/SmartCollectionsDB.ts';
import { ScheduleValidationError } from '../../types/errors.ts';
import type { SmartCollectionMaterializer } from '../SmartCollectionMaterializer.ts';
import { SlotSchedulerHelper } from './SlotSchedulerHelper.ts';

function fakeProgram(uuid: string): ProgramWithRelationsOrm {
  return {
    uuid,
    title: `Program ${uuid}`,
    duration: 30_000,
    type: 'movie',
    mediaSourceId: 'ms-1',
    sourceType: 'plex',
    externalSourceId: 'plex',
    externalKey: uuid,
    externalIds: [],
  } as unknown as ProgramWithRelationsOrm;
}

describe('SlotSchedulerHelper lifted slot fillers', () => {
  const manualCollectionId = randomUUID();
  const smartCollectionId = randomUUID();
  const playlistId = randomUUID();
  const showId = randomUUID();

  const manualProgram = fakeProgram(randomUUID());
  const smartProgram = fakeProgram(randomUUID());
  const playlistProgram = fakeProgram(randomUUID());

  function makeHelper() {
    const customShowDB = {
      getShows: vi.fn((ids: string[]) =>
        Promise.resolve(
          ids
            .filter((id) => id === playlistId)
            .map((uuid) => ({ uuid, name: 'Test Playlist', contentCount: 1 })),
        ),
      ),
      getShow: vi.fn((id: string) =>
        Promise.resolve(
          id === playlistId
            ? { uuid: playlistId, name: 'Test Playlist' }
            : undefined,
        ),
      ),
      getShowPrograms: vi.fn((id: string) =>
        Promise.resolve(id === playlistId ? [playlistProgram] : []),
      ),
    } as unknown as CustomShowDB;

    const fillerDB = {
      getFillerListsByIds: vi.fn((ids: string[]) =>
        Promise.resolve(
          ids
            .filter(
              (id) => id === manualCollectionId || id === smartCollectionId,
            )
            .map((uuid) => ({
              uuid,
              name:
                uuid === smartCollectionId
                  ? 'Smart Collection'
                  : 'Manual Collection',
              kind: uuid === smartCollectionId ? 'smart' : 'manual',
              contentCount: 1,
            })),
        ),
      ),
      getFiller: vi.fn((id: string) =>
        Promise.resolve(
          id === manualCollectionId || id === smartCollectionId
            ? { uuid: id, name: 'Collection' }
            : undefined,
        ),
      ),
      getFillerPrograms: vi.fn((id: string) => {
        if (id === manualCollectionId) {
          return Promise.resolve([manualProgram]);
        }
        if (id === smartCollectionId) {
          return Promise.resolve([smartProgram]);
        }
        return Promise.resolve([]);
      }),
    } as unknown as FillerDB;

    const programDB = {
      getProgramsByIds: vi.fn().mockResolvedValue([]),
      getProgramGroupings: vi
        .fn()
        .mockResolvedValue({ [showId]: { uuid: showId } }),
      getProgramGroupingDescendants: vi.fn().mockResolvedValue([]),
    } as unknown as ProgramDB;

    const smartCollectionsDB = {
      getByIds: vi.fn().mockResolvedValue([]),
    } as unknown as SmartCollectionsDB;

    const channelDB = {
      getChannel: vi.fn().mockResolvedValue(undefined),
    } as unknown as IChannelDB;

    const smartCollectionMaterializer = {
      materialize: vi.fn().mockResolvedValue({}),
    } as unknown as SmartCollectionMaterializer;

    const helper = new SlotSchedulerHelper(
      customShowDB,
      fillerDB,
      programDB,
      smartCollectionsDB,
      channelDB,
      smartCollectionMaterializer,
    );

    return {
      helper,
      customShowDB,
      fillerDB,
      smartCollectionMaterializer,
    };
  }

  test('materializes slot fillers from manual collection, smart collection snapshot, and playlist without calling Meilisearch', async () => {
    const { helper, smartCollectionMaterializer } = makeHelper();

    const slots: BaseSlot[] = [
      {
        id: randomUUID(),
        type: 'show',
        showId,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        seasonExcludeFilter: [],
        filler: [
          {
            types: ['pre'],
            fillerListId: manualCollectionId,
            fillerSourceType: 'collection',
            fillerOrder: 'uniform',
          },
          {
            types: ['mid'],
            fillerListId: smartCollectionId,
            fillerSourceType: 'collection',
            fillerOrder: 'uniform',
          },
          {
            types: ['post'],
            fillerListId: playlistId,
            fillerSourceType: 'custom-show',
            fillerOrder: 'uniform',
          },
        ],
      },
    ];

    const materialized = await helper.materializeFillerLists(slots);

    expect(materialized[manualCollectionId]).toEqual([manualProgram]);
    expect(materialized[smartCollectionId]).toEqual([smartProgram]);
    expect(materialized[playlistId]).toEqual([playlistProgram]);
    expect(smartCollectionMaterializer.materialize).not.toHaveBeenCalled();
  });

  test('validates manual collection, smart collection, and playlist slot fillers in assertSlotReferences', async () => {
    const { helper } = makeHelper();

    const validSlots: BaseSlot[] = [
      {
        id: randomUUID(),
        type: 'show',
        showId,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        seasonExcludeFilter: [],
        filler: [
          {
            types: ['pre'],
            fillerListId: manualCollectionId,
            fillerSourceType: 'collection',
            fillerOrder: 'uniform',
          },
          {
            types: ['mid'],
            fillerListId: smartCollectionId,
            fillerSourceType: 'collection',
            fillerOrder: 'uniform',
          },
          {
            types: ['post'],
            fillerListId: playlistId,
            fillerSourceType: 'custom-show',
            fillerOrder: 'uniform',
          },
        ],
      },
    ];

    await expect(
      helper.assertSlotReferences(validSlots, []),
    ).resolves.toBeUndefined();
  });

  test('rejects a missing playlist slot filler in assertSlotReferences', async () => {
    const { helper } = makeHelper();
    const missingPlaylistId = randomUUID();

    const invalidSlots: BaseSlot[] = [
      {
        id: randomUUID(),
        type: 'show',
        showId,
        order: 'next',
        direction: 'asc',
        seasonFilter: [],
        seasonExcludeFilter: [],
        filler: [
          {
            types: ['post'],
            fillerListId: missingPlaylistId,
            fillerSourceType: 'custom-show',
            fillerOrder: 'uniform',
          },
        ],
      },
    ];

    await expect(helper.assertSlotReferences(invalidSlots, [])).rejects.toThrow(
      ScheduleValidationError,
    );
  });
});
