import { tag } from '@tunarr/types';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MediaSourceId } from '../db/schema/base.ts';
import { QueryError } from '../external/BaseApiClient.ts';
import type { FileSystemService } from '../services/FileSystemService.ts';
import { Result } from '../types/result.ts';
import { ExternalSubtitleDownloader } from './ExternalSubtitleDownloader.ts';

describe('ExternalSubtitleDownloader', () => {
  let cacheDir: string;

  beforeEach(async () => {
    cacheDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'tunarr-subtitle-downloader-'),
    );
  });

  afterEach(async () => {
    await fs.rm(cacheDir, { recursive: true, force: true });
  });

  test('logs program, subtitle, and HTTP error context when fetching fails', async () => {
    const fileSystemService = {
      getSubtitleCacheFolder: () => cacheDir,
    } as unknown as FileSystemService;

    const downloader = new ExternalSubtitleDownloader(fileSystemService);
    const warnSpy = vi.fn();
    Object.defineProperty(downloader, 'logger', {
      value: { warn: warnSpy },
      configurable: true,
    });

    const queryError = QueryError.create(
      'generic_request_error',
      'Request failed with status code 400',
      {
        httpStatus: 400,
        method: 'GET',
        url: 'http://jellyfin.local:8096/Videos/item-1/item-1/Subtitles/0/Stream.srt',
        responseData: 'Error processing request.',
      },
    );

    const result = await downloader.downloadSubtitlesIfNecessary(
      {
        uuid: 'program-uuid-1',
        title: 'Example Movie',
        externalKey: 'item-1',
        externalSourceId: tag<MediaSourceId>('source-uuid-1'),
        mediaSourceName: 'Living Room Jellyfin',
        sourceType: 'jellyfin',
      },
      {
        streamIndex: 0,
        codec: 'subrip',
        key: '/Videos/item-1/item-1/Subtitles/0/Stream.srt',
        subtitleId: 'subtitle-uuid-1',
        sourcePath: '/media/movies/Example Movie/Example Movie.en.srt',
        language: 'eng',
      },
      () => Promise.resolve(Result.failure(queryError)),
    );

    expect(result).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledOnce();

    const [loggedContext, loggedMessage] = warnSpy.mock.calls[0] as [
      Record<string, unknown>,
      string,
    ];
    expect(loggedMessage).toContain(
      'Error while requesting external subtitle stream',
    );
    expect(loggedContext).toMatchObject({
      err: queryError,
      programId: 'program-uuid-1',
      programTitle: 'Example Movie',
      externalKey: 'item-1',
      mediaSourceId: 'source-uuid-1',
      mediaSourceName: 'Living Room Jellyfin',
      sourceType: 'jellyfin',
      subtitleId: 'subtitle-uuid-1',
      subtitleKey: '/Videos/item-1/item-1/Subtitles/0/Stream.srt',
      subtitleSourcePath: '/media/movies/Example Movie/Example Movie.en.srt',
      subtitleCodec: 'subrip',
      subtitleLanguage: 'eng',
      streamIndex: 0,
      httpStatus: 400,
      requestUrl:
        'http://jellyfin.local:8096/Videos/item-1/item-1/Subtitles/0/Stream.srt',
      responseData: 'Error processing request.',
    });
  });
});
