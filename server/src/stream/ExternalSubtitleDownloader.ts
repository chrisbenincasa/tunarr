import { inject, injectable } from 'inversify';
import fs from 'node:fs/promises';
import path from 'path';
import type { MediaSourceId, ProgramSourceType } from '../db/schema/base.ts';
import type { QueryResult } from '../external/BaseApiClient.ts';
import { FileSystemService } from '../services/FileSystemService.ts';

import type { Maybe } from '../types/util.ts';
import { fileExists } from '../util/fsUtil.ts';
import { isDefined, isNonEmptyString } from '../util/index.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import {
  getSubtitleCacheFilePath,
  subtitleCodecToExt,
} from '../util/subtitles.ts';

export type GetSubtitleCallbackArgs = {
  extension: string;
};

type GetSubtitlesCallback = (
  cbArgs: GetSubtitleCallbackArgs,
) => Promise<QueryResult<string>>;

type ExternalItem = {
  externalKey: string;
  externalSourceId: MediaSourceId;
  sourceType: ProgramSourceType;
  uuid: string;
  title?: Maybe<string>;
  mediaSourceName?: Maybe<string>;
};

type ExternalSubtitleDetails = {
  streamIndex: Maybe<number>;
  codec: string;
  key?: Maybe<string>;
  subtitleId?: Maybe<string>;
  sourcePath?: Maybe<string>;
  language?: Maybe<string>;
};

@injectable()
export class ExternalSubtitleDownloader {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(FileSystemService) private fileSystemService: FileSystemService,
  ) {}

  /**
   * Given an item and an external subtitle stream belonging to that item, potentially download the external stream from
   * the source
   * @param item
   * @param details
   * @param getSubtitlesCb
   * @returns The full path to the downloaded subtitles
   */
  async downloadSubtitlesIfNecessary(
    item: ExternalItem,
    details: ExternalSubtitleDetails,
    getSubtitlesCb: GetSubtitlesCallback,
  ) {
    const logContext = {
      programId: item.uuid,
      programTitle: item.title,
      externalKey: item.externalKey,
      mediaSourceId: item.externalSourceId,
      mediaSourceName: item.mediaSourceName,
      sourceType: item.sourceType,
      subtitleId: details.subtitleId,
      subtitleKey: details.key,
      subtitleSourcePath: details.sourcePath,
      subtitleCodec: details.codec,
      subtitleLanguage: details.language,
      streamIndex: details.streamIndex,
    };

    const outPath = getSubtitleCacheFilePath(
      {
        externalKey: item.externalKey,
        externalSourceId: item.externalSourceId,
        externalSourceType: item.sourceType,
        id: item.uuid,
      },
      {
        codec: details.codec,
        streamIndex: details.streamIndex,
        key: details.key,
      },
    );
    const ext = subtitleCodecToExt(details.codec);

    if (!outPath || !ext) {
      this.logger.warn(
        logContext,
        'Was not able to calculate output path or extension for subtitle codec: %s',
        details.codec,
      );
      return;
    }

    // This should've been created on startup but double-check
    const cacheFolder = this.fileSystemService.getSubtitleCacheFolder();
    if (!(await fileExists(cacheFolder))) {
      await fs.mkdir(cacheFolder);
    }

    const fullPath = path.join(cacheFolder, outPath);

    await fs.mkdir(path.dirname(fullPath), { recursive: true });

    if (!(await fileExists(fullPath))) {
      const subtitlesRes = await getSubtitlesCb({ extension: ext });

      if (subtitlesRes.isFailure()) {
        const err = subtitlesRes.error;
        this.logger.warn(
          {
            ...logContext,
            err,
            errorType: err.type,
            httpStatus: err.httpStatus,
            requestUrl: err.url,
            responseData: err.responseData,
          },
          'Error while requesting external subtitle stream for program %s (%s) from %s%s: %s (key=%s, codec=%s%s)',
          isNonEmptyString(item.title) ? item.title : item.uuid,
          item.uuid,
          item.sourceType,
          isNonEmptyString(item.mediaSourceName)
            ? ` "${item.mediaSourceName}"`
            : '',
          isNonEmptyString(err.message) ? err.message : 'Unknown error',
          isNonEmptyString(details.key) ? details.key : 'n/a',
          details.codec,
          isDefined(err.httpStatus) ? `, status=${err.httpStatus}` : '',
        );
        return;
      }

      try {
        await fs.writeFile(fullPath, subtitlesRes.get());
        return fullPath;
      } catch (e) {
        this.logger.warn(
          { ...logContext, err: e, fullPath },
          'Error writing subtitle output file to %s',
          fullPath,
        );
        return;
      }
    }

    return fullPath;
  }
}
