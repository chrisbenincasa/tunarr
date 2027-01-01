import { fileTypeFromBuffer } from 'file-type';
import { inject, injectable } from 'inversify';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path, { basename, dirname, extname } from 'node:path';
import type { ArtworkType } from '../db/schema/Artwork.ts';
import type { GlobalOptions } from '../globals.ts';
import { KEYS } from '../types/inject.ts';
import { Result } from '../types/result.ts';
import {
  BannerCacheFolderName,
  CacheFolderName,
  FanartCacheFolderName,
  LandscapeCacheFolderName,
  LogoCacheFolderName,
  PosterCacheFolderName,
  ThumbnailCacheFolderName,
  WatermarkCacheFolderName,
} from '../util/constants.ts';
import { fileExists, writeFileAtomic } from '../util/fsUtil.ts';
import { caughtErrorToError } from '../util/index.ts';
import { KnownImageFileExtensions } from './scanner/constants.ts';

type ImageCacheResult = {
  fullPath: string;
  cacheKey: string;
};

@injectable()
export class ImageCache {
  constructor(@inject(KEYS.GlobalOptions) private globalOpts: GlobalOptions) {}

  async addArtworkToCache(
    filePath: string,
    artworkType: ArtworkType,
  ): Promise<Result<ImageCacheResult>> {
    try {
      const stat = await fs.stat(filePath);
      const originalExtension = extname(filePath);
      const hashed = crypto
        .createHash('md5')
        .update(`${filePath}_${stat.mtimeMs}`)
        .digest('hex');
      const hashedWithExt = `${hashed}${originalExtension === '' ? '' : originalExtension}`;
      const outPath = this.getImagePath(hashedWithExt, artworkType);
      if (!(await fileExists(dirname(outPath)))) {
        await fs.mkdir(dirname(outPath), { recursive: true });
      }

      await fs.copyFile(filePath, outPath);

      return Result.success({
        fullPath: outPath,
        cacheKey: hashedWithExt,
      });
    } catch (e) {
      return Result.forError(caughtErrorToError(e));
    }
  }

  /**
   * Caches an image that is not a file of its own, such as a cover embedded in
   * an audio file. The key is a hash of the image itself, so the tracks of an
   * album that carry the same cover share one cached file.
   */
  async addImageDataToCache(
    data: Uint8Array,
    artworkType: ArtworkType,
  ): Promise<Result<ImageCacheResult>> {
    return Result.attemptAsync(async () => {
      // Detect the type instead of trusting the tag, which is often wrong.
      const fileType = await fileTypeFromBuffer(data);
      if (!fileType || !KnownImageFileExtensions.has(fileType.ext)) {
        throw new Error(
          `Unsupported image type: ${fileType?.mime ?? 'unknown'}`,
        );
      }

      const hashed = crypto.createHash('md5').update(data).digest('hex');
      const cacheKey = `${hashed}.${fileType.ext}`;
      const fullPath = this.getImagePath(cacheKey, artworkType);
      if (!(await fileExists(fullPath))) {
        await fs.mkdir(dirname(fullPath), { recursive: true });
        await writeFileAtomic(fullPath, data);
      }

      return { fullPath, cacheKey };
    });
  }

  /*
  TODO: We need to figure out a cross-platform solution to installing sharp
  async calculateBlurHash(
    cacheKey: string,
    artworkType: ArtworkType,
    xComponents: number,
    yComponents: number,
  ) {
    return Result.attemptAsync(async () => {
      const filePath = this.getImagePath(cacheKey, artworkType);
      const contents = await fs.readFile(filePath);
      const { data, info } = await timeNamedAsync(
        'read image file',
        this.logger,
        () =>
          sharp(contents)
            .raw()
            .ensureAlpha()
            .toBuffer({ resolveWithObject: true }),
      );
      const hash = timeNamedSync('calcualted blurhash', this.logger, () =>
        blurhash.encode(
          new Uint8ClampedArray(data),
          info.width,
          info.height,
          xComponents,
          yComponents,
        ),
      );
      return hash;
    });
  }
    */

  getImagePath(cacheKey: string, artworkType: ArtworkType) {
    const cacheKeyBaseName = basename(cacheKey);
    let base: string;
    switch (artworkType) {
      case 'banner':
        base = BannerCacheFolderName;
        break;
      case 'fanart':
        base = FanartCacheFolderName;
        break;
      case 'landscape':
        base = LandscapeCacheFolderName;
        break;
      case 'logo':
        base = LogoCacheFolderName;
        break;
      case 'poster':
        base = PosterCacheFolderName;
        break;
      case 'thumbnail':
        base = ThumbnailCacheFolderName;
        break;
      case 'watermark':
        base = WatermarkCacheFolderName;
        break;
    }
    return path.join(
      this.globalOpts.databaseDirectory,
      CacheFolderName,
      base,
      cacheKeyBaseName.slice(0, 2),
      cacheKeyBaseName.slice(cacheKeyBaseName.length - 2),
      cacheKey,
    );
  }
}
