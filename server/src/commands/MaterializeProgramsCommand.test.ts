import type { MediaSourceDB } from '@/db/mediaSourceDB.js';
import type { ProgramWithRelationsOrm } from '@/db/schema/derivedTypes.js';
import { describe, expect, test, vi } from 'vitest';
import { MaterializeProgramsCommand } from './MaterializeProgramsCommand.ts';

describe('MaterializeProgramsCommand', () => {
  test('materializes remote_stream programs without mediaSourceId or libraryId', async () => {
    const mediaSourceDB = {
      getAll: vi.fn().mockResolvedValue([]),
    } as unknown as MediaSourceDB;

    const command = new MaterializeProgramsCommand(mediaSourceDB);

    const remoteProgram = {
      uuid: 'e6faac3a-04f1-4e62-bcb6-e3f20c211744',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      canonicalId: 'e6faac3a-04f1-4e62-bcb6-e3f20c211744',
      duration: 1_800_000,
      externalKey: 'e6faac3a-04f1-4e62-bcb6-e3f20c211744',
      externalSourceId: 'remote_stream',
      sourceType: 'remote_stream',
      type: 'remote_stream',
      title: 'My Live Stream',
      summary: null,
      icon: null,
      state: 'ok',
      mediaSourceId: null,
      libraryId: null,
      originalAirDate: null,
      year: null,
      artwork: [],
      genres: [],
      tags: [],
      externalIds: [],
    } as unknown as ProgramWithRelationsOrm;

    const result = await command.execute([remoteProgram]);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      uuid: 'e6faac3a-04f1-4e62-bcb6-e3f20c211744',
      type: 'remote_stream',
      sourceType: 'remote_stream',
      title: 'My Live Stream',
      duration: 1_800_000,
      mediaSourceId: '',
      libraryId: '',
    });
  });
});
