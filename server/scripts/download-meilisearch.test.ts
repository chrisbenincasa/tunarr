import fs from 'node:fs/promises';
import path from 'node:path';
import stream from 'node:stream';
import tmp from 'tmp-promise';
import { describe, expect, test } from 'vitest';
import {
  ShippedMeilisearchPlatforms,
  findMissingMeilisearchAssets,
  meilisearchAssetFor,
  readMeilisearchVersion,
  writeBinaryAtomically,
} from './download-meilisearch.ts';

function withTmpDir(fn: (dir: string) => Promise<void>) {
  return tmp.withDir(({ path }) => fn(path), { unsafeCleanup: true });
}

describe.skipIf(process.platform === 'win32')('readMeilisearchVersion', () => {
  test('reads the version a working binary prints', () =>
    withTmpDir(async (dir) => {
      const bin = path.join(dir, 'meilisearch');
      await fs.writeFile(bin, '#!/bin/sh\necho "meilisearch 1.56.1"\n', {
        mode: 0o755,
      });
      expect(readMeilisearchVersion(bin)).toBe('1.56.1');
    }));

  test('returns null for a binary that cannot run', () =>
    withTmpDir(async (dir) => {
      const bin = path.join(dir, 'meilisearch');
      await fs.writeFile(bin, 'partial download', { mode: 0o644 });
      expect(readMeilisearchVersion(bin)).toBeNull();
    }));

  test('returns null when the output has no version', () =>
    withTmpDir(async (dir) => {
      const bin = path.join(dir, 'meilisearch');
      await fs.writeFile(bin, '#!/bin/sh\necho "hello"\n', { mode: 0o755 });
      expect(readMeilisearchVersion(bin)).toBeNull();
    }));
});

describe('writeBinaryAtomically', () => {
  test('writes the data as an executable at the target path', () =>
    withTmpDir(async (dir) => {
      const target = path.join(dir, 'meilisearch');
      await writeBinaryAtomically(stream.Readable.from(['abc', 'def']), target);

      expect(await fs.readFile(target, 'utf-8')).toBe('abcdef');
      if (process.platform !== 'win32') {
        expect((await fs.stat(target)).mode & 0o111).toBe(0o111);
      }
      expect(await fs.readdir(dir)).toEqual(['meilisearch']);
    }));

  test('leaves the existing binary alone when the download fails', () =>
    withTmpDir(async (dir) => {
      const target = path.join(dir, 'meilisearch');
      await fs.writeFile(target, 'old binary');

      const failing = new stream.Readable({
        read() {
          this.push('partial');
          this.destroy(new Error('connection reset'));
        },
      });

      await expect(writeBinaryAtomically(failing, target)).rejects.toThrow(
        'connection reset',
      );
      expect(await fs.readFile(target, 'utf-8')).toBe('old binary');
      expect(await fs.readdir(dir)).toEqual(['meilisearch']);
    }));
});

describe('meilisearchAssetFor', () => {
  test('maps every shipped platform to an upstream asset', () => {
    for (const [platform, arch] of ShippedMeilisearchPlatforms) {
      expect(
        meilisearchAssetFor(platform, arch),
        `${platform}/${arch}`,
      ).not.toBeNull();
    }
  });

  test('maps Apple Silicon to the apple-silicon asset', () => {
    expect(meilisearchAssetFor('darwin', 'arm64')).toEqual({
      meilisearchPlatform: 'macos',
      meilisearchArch: 'apple-silicon',
    });
  });

  test('returns null for an unsupported platform', () => {
    expect(meilisearchAssetFor('freebsd', 'x64')).toBeNull();
  });
});

describe('findMissingMeilisearchAssets', () => {
  test('returns nothing when every asset exists', async () => {
    const urls: string[] = [];
    const missing = await findMissingMeilisearchAssets('1.56.1', (url) => {
      urls.push(url);
      return Promise.resolve(true);
    });
    expect(missing).toEqual([]);
    expect(urls).toHaveLength(ShippedMeilisearchPlatforms.length);
  });

  test('reports the asset upstream left out of a release', async () => {
    const missing = await findMissingMeilisearchAssets('1.56.2', (url) =>
      Promise.resolve(!url.endsWith('-macos-apple-silicon')),
    );
    expect(missing).toEqual([
      'https://github.com/meilisearch/meilisearch/releases/download/v1.56.2/meilisearch-macos-apple-silicon',
    ]);
  });
});
