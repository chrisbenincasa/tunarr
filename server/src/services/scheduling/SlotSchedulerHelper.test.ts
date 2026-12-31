import type { BaseSlot } from '@tunarr/types/api';
import { describe, expect, test, vi } from 'vitest';
import type { CustomShowDB } from '../../db/CustomShowDB.ts';
import type { FillerDB } from '../../db/FillerListDB.ts';
import type { IChannelDB } from '../../db/interfaces/IChannelDB.ts';
import type { ProgramDB } from '../../db/ProgramDB.ts';
import type { ProgramWithRelationsOrm } from '../../db/schema/derivedTypes.ts';
import type { SmartCollectionsDB } from '../../db/SmartCollectionsDB.ts';
import type { ProgramSearchDocument } from '../MeilisearchService.ts';
import { SlotSchedulerHelper } from './SlotSchedulerHelper.ts';

function makeProgram(uuid: string) {
  return {
    uuid,
    mediaSourceId: 'media-source-1',
  } as unknown as ProgramWithRelationsOrm;
}

function doc(id: string, type: ProgramSearchDocument['type']) {
  return { id, type } as ProgramSearchDocument;
}

function smartCollectionSlot(smartCollectionId: string) {
  return { type: 'smart-collection', smartCollectionId } as BaseSlot;
}

// Show 'show-1' holds episodes 'ep-1' and 'ep-2'.

function makeHelper(docsByCollection: Record<string, ProgramSearchDocument[]>) {
  const smartCollectionsDB = {
    materializeSmartCollection: vi.fn((id: string) =>
      Promise.resolve(docsByCollection[id] ?? []),
    ),
  } as unknown as SmartCollectionsDB;

  const programDB = {
    getProgramGroupingDescendants: vi
      .fn()
      .mockResolvedValue([makeProgram('ep-1'), makeProgram('ep-2')]),
    getProgramsByIds: vi.fn((ids: string[]) =>
      Promise.resolve(ids.map(makeProgram)),
    ),
  } as unknown as ProgramDB;

  return new SlotSchedulerHelper(
    {} as unknown as CustomShowDB,
    {} as unknown as FillerDB,
    programDB,
    smartCollectionsDB,
    {} as unknown as IChannelDB,
  );
}

async function materializeIds(
  docsByCollection: Record<string, ProgramSearchDocument[]>,
) {
  const result = await makeHelper(docsByCollection).materializeSmartCollections(
    Object.keys(docsByCollection).map(smartCollectionSlot),
  );
  return Object.fromEntries(
    Object.entries(result).map(([id, programs]) => [
      id,
      programs.map((program) => program.uuid).sort(),
    ]),
  );
}

describe('SlotSchedulerHelper.materializeSmartCollections', () => {
  test('keeps an episode in one collection when another collection matches its show', async () => {
    expect(
      await materializeIds({
        shows: [doc('show-1', 'show')],
        episodes: [doc('ep-1', 'episode'), doc('movie-1', 'movie')],
      }),
    ).toEqual({
      shows: ['ep-1', 'ep-2'],
      episodes: ['ep-1', 'movie-1'],
    });
  });

  test('adds an episode once when a collection matches both it and its show', async () => {
    expect(
      await materializeIds({
        both: [doc('show-1', 'show'), doc('ep-1', 'episode')],
      }),
    ).toEqual({ both: ['ep-1', 'ep-2'] });
  });

  test('logs structured collection and channel context when loading a program fails', async () => {
    const boom = new Error('db read failed');
    const helper = new SlotSchedulerHelper(
      {} as unknown as CustomShowDB,
      {} as unknown as FillerDB,
      {
        getProgramGroupingDescendants: vi.fn().mockResolvedValue([]),
        getProgramsByIds: vi.fn().mockResolvedValue([boom]),
      } as unknown as ProgramDB,
      {
        materializeSmartCollection: vi
          .fn()
          .mockResolvedValue([doc('movie-1', 'movie')]),
      } as unknown as SmartCollectionsDB,
      {} as unknown as IChannelDB,
    );
    const loggerWarn = vi.spyOn(
      (helper as unknown as { logger: { warn: (...args: unknown[]) => void } })
        .logger,
      'warn',
    );

    await helper.materializeSmartCollections(
      [smartCollectionSlot('col-1')],
      'channel-7',
    );

    expect(loggerWarn).toHaveBeenCalledWith(
      { err: boom, collectionIds: ['col-1'], channelId: 'channel-7' },
      'Error loading program for smart collection',
    );
  });
});
