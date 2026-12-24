import { QueryError } from '@/external/BaseApiClient.js';
import { Result } from '@/types/result.js';
import type { TerminalProgram } from '@tunarr/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JellyfinEmbyHierarchyTraversal } from './JellyfinEmbyHierarchyTraversal.ts';

const { fakeLogger } = vi.hoisted(() => {
  const fakeLogger = {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => fakeLogger,
  };
  return { fakeLogger };
});

vi.mock('@/util/logging/LoggerFactory.js', () => ({
  LoggerFactory: { child: () => fakeLogger, root: fakeLogger },
}));

const libraries = [
  { uuid: 'movies-uuid', externalKey: 'movies-key' },
  { uuid: 'shows-uuid', externalKey: 'shows-key' },
  { uuid: 'music-uuid', externalKey: 'music-key' },
];

function item(fields: Record<string, unknown>) {
  return { libraryId: '', ...fields } as unknown as TerminalProgram;
}

function makeClient(ancestors: Record<string, string[]>) {
  return {
    getItemAncestors: vi.fn((id: string) =>
      Promise.resolve(
        ancestors[id]
          ? Result.success<{ Id: string }[], QueryError>(
              ancestors[id].map((Id) => ({ Id })),
            )
          : Result.failure<{ Id: string }[], QueryError>(
              QueryError.create('not_found', id),
            ),
      ),
    ),
  };
}

describe('JellyfinEmbyHierarchyTraversal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sets the library whose key is among the ancestors', async () => {
    const client = makeClient({ m1: ['folder', 'movies-key', 'root'] });
    const movie = item({ type: 'movie', externalId: 'm1' });

    await new JellyfinEmbyHierarchyTraversal(
      client,
      libraries,
    ).resolveLibraries([movie]);

    expect(movie.libraryId).toBe('movies-uuid');
    expect(fakeLogger.warn).not.toHaveBeenCalled();
  });

  it('makes one lookup per show and album, through one of its items', async () => {
    const client = makeClient({
      e1: ['season', 'show1', 'shows-key'],
      t1: ['album-folder', 'music-key'],
      // Emby reports no ancestors for albums.
      album1: [],
    });
    const items = [
      item({
        type: 'episode',
        externalId: 'e1',
        show: { externalId: 'show1' },
      }),
      item({
        type: 'track',
        externalId: 't1',
        album: { externalId: 'album1' },
      }),
      item({
        type: 'episode',
        externalId: 'e2',
        show: { externalId: 'show1' },
      }),
      item({
        type: 'track',
        externalId: 't2',
        album: { externalId: 'album1' },
      }),
    ];

    await new JellyfinEmbyHierarchyTraversal(
      client,
      libraries,
    ).resolveLibraries(items);

    expect(items.map((i) => i.libraryId)).toEqual([
      'shows-uuid',
      'music-uuid',
      'shows-uuid',
      'music-uuid',
    ]);
    expect(client.getItemAncestors.mock.calls).toEqual([['e1'], ['t1']]);
  });

  it('resolves a track that has no album', async () => {
    const client = makeClient({ t1: ['music-key'], artist1: [] });
    const track = item({
      type: 'track',
      externalId: 't1',
      artist: { externalId: 'artist1' },
    });

    await new JellyfinEmbyHierarchyTraversal(
      client,
      libraries,
    ).resolveLibraries([track]);

    expect(track.libraryId).toBe('music-uuid');
    expect(client.getItemAncestors.mock.calls).toEqual([['t1']]);
  });

  it('leaves unknown libraries and failed lookups empty and keeps the rest', async () => {
    const client = makeClient({ m1: ['other-key'], m3: ['movies-key'] });
    const items = ['m1', 'm2', 'm3'].map((externalId) =>
      item({ type: 'movie', externalId }),
    );

    await new JellyfinEmbyHierarchyTraversal(
      client,
      libraries,
    ).resolveLibraries(items);

    expect(items.map((i) => i.libraryId)).toEqual(['', '', 'movies-uuid']);
    expect(fakeLogger.warn).toHaveBeenLastCalledWith(
      expect.stringContaining('Could not match'),
      2,
      3,
    );
  });
});
