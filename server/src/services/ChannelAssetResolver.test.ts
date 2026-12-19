import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ChannelAssetResolver } from './ChannelAssetResolver.ts';
import { MaxMediaBytes } from './cacheImageService.ts';

let mockDatabaseDir = '/tmp/tunarr-test-db';

vi.mock('@/globals.js', () => ({
  globalOptions: () => ({ databaseDirectory: mockDatabaseDir }),
  serverOptions: () => ({ port: 8000 }),
}));

describe('ChannelAssetResolver', () => {
  const tempDirs: string[] = [];
  let audioUploadDir: string;

  beforeEach(async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-resolver-'));
    tempDirs.push(base);
    mockDatabaseDir = path.join(base, 'db');
    audioUploadDir = path.join(mockDatabaseDir, 'uploads', 'audio');
    await fs.mkdir(path.join(mockDatabaseDir, 'images', 'uploads'), {
      recursive: true,
    });
    await fs.mkdir(audioUploadDir, { recursive: true });
  });

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  });

  function makeResolver({
    imagePath = '/cache/images/abc',
    mediaPath = '/cache/media/xyz',
    downloadError,
  }: {
    imagePath?: string;
    mediaPath?: string;
    downloadError?: Error;
  } = {}) {
    const cacheImageService = {
      getOrDownloadImageUrl: vi.fn(() =>
        downloadError
          ? Promise.reject(downloadError)
          : Promise.resolve({ path: imagePath }),
      ),
      getOrDownloadMediaUrl: vi.fn(() =>
        downloadError
          ? Promise.reject(downloadError)
          : Promise.resolve({ path: mediaPath }),
      ),
    };

    const resolver = new ChannelAssetResolver(cacheImageService as never);
    const logger = {
      warn: vi.fn(),
      debug: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
    };
    Object.defineProperty(resolver, 'logger', { value: logger });

    return { resolver, cacheImageService, logger };
  }

  describe('validateChannelAssets', () => {
    test('rejects file:// and other non-http schemes', async () => {
      const { resolver } = makeResolver();

      expect(
        await resolver.validateChannelAssets({
          offline: { picture: 'file:///etc/passwd' },
        }),
      ).toContain('offline.picture');

      expect(
        await resolver.validateChannelAssets({
          watermark: { enabled: true, url: 'file://localhost/etc/passwd' },
        }),
      ).toContain('watermark.url');

      expect(
        await resolver.validateChannelAssets({
          watermark: { enabled: false, url: 'file://localhost/etc/passwd' },
        }),
      ).toBeUndefined();

      expect(
        await resolver.validateChannelAssets({
          offline: { soundtrack: 'concat:/etc/passwd' },
        }),
      ).toContain('offline.soundtrack');
    });

    test('rejects cloud metadata URLs via outboundRequestGuard rules', async () => {
      const { resolver } = makeResolver();

      expect(
        await resolver.validateChannelAssets({
          offline: { picture: 'http://169.254.169.254/latest/meta-data/' },
        }),
      ).toContain('blocked-address');

      expect(
        await resolver.validateChannelAssets({
          icon: { path: 'http://metadata.google.internal/computeMetadata/v1/' },
        }),
      ).toContain('blocked-address');
    });

    test('accepts uploaded images and uploaded audio soundtracks, rejects untrusted paths', async () => {
      const { resolver } = makeResolver();

      const uploadedImage = path.join(
        mockDatabaseDir,
        'images',
        'uploads',
        'logo.png',
      );
      const uploadedAudio = path.join(audioUploadDir, 'soundtrack.mp3');
      await fs.writeFile(uploadedImage, 'img');
      await fs.writeFile(uploadedAudio, 'mp3');

      expect(
        await resolver.validateChannelAssets({
          icon: { path: uploadedImage },
          offline: { picture: uploadedImage, soundtrack: uploadedAudio },
        }),
      ).toBeUndefined();

      expect(
        await resolver.validateChannelAssets({
          offline: { picture: '/etc/passwd' },
        }),
      ).toContain('trusted directory');

      // Image and audio roots are isolated from each other.
      expect(
        await resolver.validateChannelAssets({
          offline: { picture: uploadedAudio },
        }),
      ).toContain('trusted directory');
      expect(
        await resolver.validateChannelAssets({
          offline: { soundtrack: uploadedImage },
        }),
      ).toContain('trusted directory');
    });
  });

  describe('resolveImageAsset & resolveSoundtrackAsset', () => {
    test('returns own local /images/ URLs without caching', async () => {
      const { resolver, cacheImageService } = makeResolver();
      const url = 'http://localhost:8000/images/tunarr.png';

      expect(await resolver.resolveImageAsset(url)).toBe(url);
      expect(cacheImageService.getOrDownloadImageUrl).not.toHaveBeenCalled();
    });

    test('caches http://localhost.attacker.com through CacheImageService instead of bypassing', async () => {
      const { resolver, cacheImageService } = makeResolver();
      const url = 'http://localhost.attacker.com:8000/images/tunarr.png';

      expect(await resolver.resolveImageAsset(url)).toBe('/cache/images/abc');
      expect(cacheImageService.getOrDownloadImageUrl).toHaveBeenCalledWith(url);
    });

    test('rejects file://localhost/... without calling cache', async () => {
      const { resolver, cacheImageService } = makeResolver();

      expect(
        await resolver.resolveImageAsset('file://localhost/etc/passwd'),
      ).toBeUndefined();
      expect(cacheImageService.getOrDownloadImageUrl).not.toHaveBeenCalled();
    });

    test('downloads remote soundtracks with the 50 MiB media cap', async () => {
      const { resolver, cacheImageService } = makeResolver();
      const url = 'https://audio.example/loop.mp3';

      expect(await resolver.resolveSoundtrackAsset(url)).toBe(
        '/cache/media/xyz',
      );
      expect(cacheImageService.getOrDownloadMediaUrl).toHaveBeenCalledWith(
        url,
        MaxMediaBytes,
      );
    });

    test('allows uploaded audio soundtracks and drops untrusted local paths', async () => {
      const { resolver } = makeResolver();
      const uploadedTrack = path.join(audioUploadDir, 'ambient.mp3');
      await fs.writeFile(uploadedTrack, 'audio');

      expect(await resolver.resolveSoundtrackAsset(uploadedTrack)).toBe(
        await fs.realpath(uploadedTrack),
      );
      expect(
        await resolver.resolveSoundtrackAsset('/etc/passwd'),
      ).toBeUndefined();
    });

    test('allows already-cached paths at runtime while still rejecting them on API write', async () => {
      const { resolver } = makeResolver();
      const cachedImageDir = path.join(mockDatabaseDir, 'cache', 'images');
      await fs.mkdir(cachedImageDir, { recursive: true });
      const cachedImage = path.join(cachedImageDir, 'abc123');
      await fs.writeFile(cachedImage, 'png');

      expect(await resolver.resolveImageAsset(cachedImage)).toBe(
        await fs.realpath(cachedImage),
      );
      expect(
        await resolver.validateChannelAssets({
          watermark: { enabled: true, url: cachedImage },
        }),
      ).toContain('trusted directory');
    });

    test('returns undefined and negative-caches failed remote downloads', async () => {
      const { resolver, cacheImageService, logger } = makeResolver({
        downloadError: new Error('ETIMEDOUT'),
      });
      const url = 'https://unreachable.example/offline.png';

      expect(await resolver.resolveImageAsset(url)).toBeUndefined();
      expect(await resolver.resolveImageAsset(url)).toBeUndefined();

      expect(cacheImageService.getOrDownloadImageUrl).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });
  });
});
