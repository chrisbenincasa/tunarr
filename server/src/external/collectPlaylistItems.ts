import { Result } from '@/types/result.js';
import type { Nullable } from '@/types/util.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import type { ProgramOrFolder, TerminalProgram } from '@tunarr/types';
import { isTerminalItemType } from '@tunarr/types';
import type { QueryResult } from './BaseApiClient.ts';
import { QueryError } from './BaseApiClient.ts';

const PageSize = 50;

// Bounds a server that ignores the start index and so never returns the last
// page.
const MaxPages = 1_000;

type PlaylistApiItem = {
  Id: string;
  Type?: string;
  Name?: string | null;
};

type CollectPlaylistItemsRequest<ItemT extends PlaylistApiItem> = {
  playlistId: string;
  logger: Logger;
  fetchPage: (page: {
    offset: number;
    limit: number;
  }) => Promise<QueryResult<{ Items: ItemT[]; TotalRecordCount: number }>>;
  convert: (item: ItemT) => Nullable<ProgramOrFolder>;
};

/**
 * Reads every page of a Jellyfin or Emby playlist, in playlist order. Any
 * failed page fails the whole call, because custom show sync replaces a show's
 * contents with the result and cannot tell a truncated list from a short one.
 */
export async function collectPlaylistItems<ItemT extends PlaylistApiItem>({
  playlistId,
  logger,
  fetchPage,
  convert,
}: CollectPlaylistItemsRequest<ItemT>): Promise<
  QueryResult<TerminalProgram[]>
> {
  const programs: TerminalProgram[] = [];
  let offset = 0;

  for (let page = 0; page < MaxPages; page++) {
    const result = await fetchPage({ offset, limit: PageSize });
    if (result.isFailure()) {
      return result.recast();
    }

    const { Items: items, TotalRecordCount: total } = result.get();

    for (const item of items) {
      const converted = Result.attempt(() => convert(item));
      const program = converted.isSuccess() ? converted.get() : null;
      if (program && isTerminalItemType(program)) {
        programs.push(program);
        continue;
      }

      logger.warn(
        converted.isFailure() ? converted.error : {},
        'Dropping unsupported item from playlist %s (id = %s, type = %s, name = %s)',
        playlistId,
        item.Id,
        item.Type,
        item.Name,
      );
    }

    // Advance by what the server returned, since a page can be short.
    offset += items.length;
    if (items.length === 0 || offset >= total) {
      return Result.success(programs);
    }
  }

  return Result.failure(
    QueryError.create(
      'generic_request_error',
      `Playlist ${playlistId} did not end after ${MaxPages} pages`,
    ),
  );
}
