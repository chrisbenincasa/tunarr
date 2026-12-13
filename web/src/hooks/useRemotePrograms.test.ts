import type { RemoteProgram } from '@tunarr/types';
import { describe, expect, test, vi } from 'vitest';
import { fetchAllRemotePrograms } from './useRemotePrograms.ts';

function makeRemoteProgram(index: number): RemoteProgram {
  return {
    id: `remote-${index}`,
    title: `Stream ${index}`,
    streamUrl: `https://example.com/stream-${index}.m3u8`,
    provider: 'raw',
    durationBehavior: 'live',
    durationMs: 1_800_000,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

describe('fetchAllRemotePrograms', () => {
  test('makes a single request when all items fit on page 1', async () => {
    const items = [makeRemoteProgram(1), makeRemoteProgram(2)];
    const fetchPage = vi.fn().mockResolvedValueOnce({
      total: 2,
      size: 2,
      result: items,
    });

    const result = await fetchAllRemotePrograms(fetchPage, 200);

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith(1, 200);
    expect(result).toEqual({ total: 2, size: 2, result: items });
  });

  test('fetches subsequent pages when total exceeds the page limit', async () => {
    const page1 = [makeRemoteProgram(1), makeRemoteProgram(2)];
    const page2 = [makeRemoteProgram(3), makeRemoteProgram(4)];
    const page3 = [makeRemoteProgram(5)];

    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ total: 5, size: 2, result: page1 })
      .mockResolvedValueOnce({ total: 5, size: 2, result: page2 })
      .mockResolvedValueOnce({ total: 5, size: 1, result: page3 });

    const result = await fetchAllRemotePrograms(fetchPage, 2);

    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(fetchPage).toHaveBeenNthCalledWith(1, 1, 2);
    expect(fetchPage).toHaveBeenNthCalledWith(2, 2, 2);
    expect(fetchPage).toHaveBeenNthCalledWith(3, 3, 2);
    expect(result.total).toBe(5);
    expect(result.size).toBe(5);
    expect(result.result.map((item) => item.id)).toEqual([
      'remote-1',
      'remote-2',
      'remote-3',
      'remote-4',
      'remote-5',
    ]);
  });

  test('stops if a subsequent page returns empty to avoid looping forever', async () => {
    const page1 = [makeRemoteProgram(1), makeRemoteProgram(2)];
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ total: 10, size: 2, result: page1 })
      .mockResolvedValueOnce({ total: 10, size: 0, result: [] });

    const result = await fetchAllRemotePrograms(fetchPage, 2);

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result.size).toBe(2);
    expect(result.result).toEqual(page1);
  });
});
