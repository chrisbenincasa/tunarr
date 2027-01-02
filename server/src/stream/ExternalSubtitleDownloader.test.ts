import { tag } from '@tunarr/types';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import pino from 'pino';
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
      errorType: 'generic_request_error',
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

  test('preserves QueryError code in serialized pino output and falls back on empty title', async () => {
    const fileSystemService = {
      getSubtitleCacheFolder: () => cacheDir,
    } as unknown as FileSystemService;

    const lines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(String(chunk));
        callback();
      },
    });

    const downloader = new ExternalSubtitleDownloader(fileSystemService);
    Object.defineProperty(downloader, 'logger', {
      value: pino({ level: 'warn' }, destination),
      configurable: true,
    });

    const queryError = QueryError.create(
      'auth_error',
      'Request failed with 401',
      {
        httpStatus: 401,
        method: 'GET',
        url: 'http://emby.local:8096/Videos/item-2/Subtitles/1/Stream.srt',
        responseData: 'Unauthorized',
      },
    );

    await downloader.downloadSubtitlesIfNecessary(
      {
        uuid: 'program-uuid-2',
        title: '',
        externalKey: 'item-2',
        externalSourceId: tag<MediaSourceId>('source-uuid-2'),
        mediaSourceName: '',
        sourceType: 'emby',
      },
      {
        streamIndex: 1,
        codec: 'subrip',
        key: '/Videos/item-2/Subtitles/1/Stream.srt',
      },
      () => Promise.resolve(Result.failure(queryError)),
    );

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as {
      err: { type: string; message: string };
      errorType: string;
      httpStatus: number;
      msg: string;
    };
    expect(parsed.err.type).toBe('QueryError');
    expect(parsed.errorType).toBe('auth_error');
    expect(parsed.httpStatus).toBe(401);
    expect(parsed.msg).toContain(
      'for program program-uuid-2 (program-uuid-2) from emby: Request failed with 401',
    );
  });
});
