import { Mutex } from 'async-mutex';
import { performance } from 'node:perf_hooks';
import { describe, expect, test, vi } from 'vitest';
import type { MediaSourceDB } from '../../db/mediaSourceDB.ts';
import type { ReconcileProgramDurationsTask } from '../../tasks/ReconcileProgramDurationsTask.ts';
import { workBetween } from '../../util/activeWork.ts';
import type { EntityMutex } from '../EntityMutex.ts';
import type { GenericLocalMediaSourceScannerFactory } from './FileSystemScanner.ts';
import { MediaSourceScanCoordinator } from './MediaSourceScanCoordinator.ts';
import type { MediaSourceProgressService } from './MediaSourceProgressService.ts';
import type { GenericMediaSourceScannerFactory } from './MediaSourceScanner.ts';

vi.mock('../Scheduler.ts', () => ({ GlobalScheduler: { runTask: vi.fn() } }));

describe('MediaSourceScanCoordinator', () => {
  test('records a library scan as active work while it runs', async () => {
    const { promise: scanned, resolve } = withResolvers<string[]>();
    const scanner = {
      scan: vi.fn(() => {
        const now = performance.now();
        resolve(workBetween(now, now));
        return Promise.resolve();
      }),
      cancel: vi.fn(),
    };

    const coordinator = new MediaSourceScanCoordinator(
      {
        getLibrary: vi.fn().mockResolvedValue({
          uuid: 'library-1',
          name: 'Anime Shows',
          mediaType: 'shows',
          unavailableSince: null,
          mediaSource: { type: 'jellyfin' },
        }),
      } as unknown as MediaSourceDB,
      {
        getLockForLibrary: vi.fn().mockResolvedValue(new Mutex()),
      } as unknown as EntityMutex,
      (() => scanner) as unknown as GenericMediaSourceScannerFactory,
      (() => scanner) as unknown as GenericLocalMediaSourceScannerFactory,
      { scanQueued: vi.fn() } as unknown as MediaSourceProgressService,
      () => undefined,
      () => ({}) as ReconcileProgramDurationsTask,
    );

    await expect(
      coordinator.add({ libraryId: 'library-1', forceScan: false }),
    ).resolves.toBe(true);

    expect(await scanned).toContain('Library scan: Anime Shows');
    await coordinator.awaitAllFinished();
  });

  test('records a local media source scan as active work while it runs', async () => {
    const { promise: scanned, resolve } = withResolvers<string[]>();
    const scanner = {
      scan: vi.fn(() => {
        const now = performance.now();
        resolve(workBetween(now, now));
        return Promise.resolve();
      }),
      cancel: vi.fn(),
    };

    const coordinator = new MediaSourceScanCoordinator(
      {
        getById: vi.fn().mockResolvedValue({
          uuid: 'source-1',
          name: 'Home Movies',
          type: 'local',
          mediaType: 'movies',
        }),
      } as unknown as MediaSourceDB,
      {
        getLockForMediaSource: vi.fn().mockResolvedValue(new Mutex()),
      } as unknown as EntityMutex,
      (() => scanner) as unknown as GenericMediaSourceScannerFactory,
      (() => scanner) as unknown as GenericLocalMediaSourceScannerFactory,
      { scanQueued: vi.fn() } as unknown as MediaSourceProgressService,
      () => undefined,
      () => ({}) as ReconcileProgramDurationsTask,
    );

    await expect(
      coordinator.addLocal({ mediaSourceId: 'source-1', forceScan: false }),
    ).resolves.toBe(true);

    expect(await scanned).toContain('Media source scan: Home Movies');
    await coordinator.awaitAllFinished();
  });

  test('isolates collection-sync errors and continues scanning the next queued library', async () => {
    const scannedLibraries: string[] = [];
    const collectionScannedLibraries: string[] = [];

    const scanner = {
      scan: vi.fn(({ library }: { library: { uuid: string } }) => {
        scannedLibraries.push(library.uuid);
        return Promise.resolve();
      }),
      cancel: vi.fn(),
    };

    const collectionScanner = {
      scanLibrary: vi.fn(({ libraryId }: { libraryId: string }) => {
        collectionScannedLibraries.push(libraryId);
        if (libraryId === 'library-1') {
          return Promise.reject(new Error('timeout of 60000ms exceeded'));
        }
        return Promise.resolve();
      }),
    };

    const coordinator = new MediaSourceScanCoordinator(
      {
        getLibrary: vi.fn((id: string) =>
          Promise.resolve({
            uuid: id,
            name: id === 'library-1' ? 'Movies' : 'Shows',
            mediaType: id === 'library-1' ? 'movies' : 'shows',
            unavailableSince: null,
            mediaSource: { type: 'jellyfin' },
          }),
        ),
      } as unknown as MediaSourceDB,
      {
        getLockForLibrary: vi.fn(() => Promise.resolve(new Mutex())),
      } as unknown as EntityMutex,
      (() => scanner) as unknown as GenericMediaSourceScannerFactory,
      (() => scanner) as unknown as GenericLocalMediaSourceScannerFactory,
      { scanQueued: vi.fn() } as unknown as MediaSourceProgressService,
      () => collectionScanner as never,
      () => ({}) as ReconcileProgramDurationsTask,
    );

    const loggerError = vi.spyOn(
      (
        coordinator as unknown as {
          logger: { error: (...args: unknown[]) => void };
        }
      ).logger,
      'error',
    );

    await expect(
      coordinator.add({ libraryId: 'library-1', forceScan: false }),
    ).resolves.toBe(true);
    await expect(
      coordinator.add({ libraryId: 'library-2', forceScan: false }),
    ).resolves.toBe(true);

    await coordinator.awaitAllFinished();

    expect(scannedLibraries).toEqual(['library-1', 'library-2']);
    expect(collectionScannedLibraries).toEqual(['library-1', 'library-2']);
    expect(loggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        err: expect.any(Error),
        libraryId: 'library-1',
        libraryName: 'Movies',
      }),
      'Error syncing collections for library',
    );
    expect(loggerError).not.toHaveBeenCalledWith(
      expect.anything(),
      'Error scanning library',
    );
  });

  test('logs structured mediaSourceId when addLocal cannot find media source', async () => {
    const coordinator = new MediaSourceScanCoordinator(
      {
        getById: vi.fn().mockResolvedValue(undefined),
      } as unknown as MediaSourceDB,
      {} as EntityMutex,
      (() => undefined) as unknown as GenericMediaSourceScannerFactory,
      (() => undefined) as unknown as GenericLocalMediaSourceScannerFactory,
      { scanQueued: vi.fn() } as unknown as MediaSourceProgressService,
      () => undefined,
      () => ({}) as ReconcileProgramDurationsTask,
    );
    const loggerError = vi.spyOn(
      (
        coordinator as unknown as {
          logger: { error: (...args: unknown[]) => void };
        }
      ).logger,
      'error',
    );

    await expect(
      coordinator.addLocal({ mediaSourceId: 'missing-id', forceScan: false }),
    ).resolves.toBe(false);
    expect(loggerError).toHaveBeenCalledWith(
      { mediaSourceId: 'missing-id' },
      'No media source found',
    );
  });
});

function withResolvers<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}
