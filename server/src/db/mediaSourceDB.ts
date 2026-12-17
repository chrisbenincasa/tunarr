import { BadRequestError } from '@/types/errors.js';
import { KEYS } from '@/types/inject.js';
import type { Maybe } from '@/types/util.js';
import { isNonEmptyString } from '@/util/index.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { booleanToNumber } from '@/util/sqliteUtil.js';
import { isSameMediaSourceUri } from '@tunarr/shared/util';
import { tag } from '@tunarr/types';
import type {
  InsertMediaSourceRequest,
  UpdateMediaSourceRequest,
} from '@tunarr/types/api';
import dayjs from 'dayjs';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import type { Kysely } from 'kysely';
import {
  chunk,
  differenceWith,
  first,
  head,
  isEmpty,
  isNil,
  trimEnd,
} from 'lodash-es';
import type { MarkRequired } from 'ts-essentials';
import { v4 } from 'uuid';
import type { MediaSourceApiFactory } from '../external/MediaSourceApiFactory.ts';
import type { MediaSourceLibraryRefresher } from '../services/MediaSourceLibraryRefresher.ts';

import type { ProgramStateRepository } from './program/ProgramStateRepository.ts';
import type {
  MediaSourceId,
  MediaSourceName,
  MediaSourceType,
} from './schema/base.js';
import { ChannelPrograms } from './schema/ChannelPrograms.ts';
import type { DB } from './schema/db.ts';
import type { MediaSourceWithRelations } from './schema/derivedTypes.js';
import type { DrizzleDBAccess } from './schema/index.ts';
import { MediaSource } from './schema/MediaSource.ts';
import type {
  MediaSourceLibraryUpdate,
  NewMediaSourceLibrary,
} from './schema/MediaSourceLibrary.ts';
import { MediaSourceLibrary } from './schema/MediaSourceLibrary.ts';
import { MediaSourceLibraryReplacePath } from './schema/MediaSourceLibraryReplacePath.ts';
import { Program } from './schema/Program.ts';
import { ProgramGrouping } from './schema/ProgramGrouping.ts';

export class AccessTokenRequiredForUriChangeError extends BadRequestError {
  constructor() {
    super(
      'Updating a remote media source URI requires providing a new accessToken.',
    );
    this.name = 'AccessTokenRequiredForUriChangeError';
  }
}

const logger = LoggerFactory.child({ className: 'MediaSourceDB' });

type MediaSourceUserInfo = {
  userId?: string;
  username?: string;
};

@injectable()
export class MediaSourceDB {
  constructor(
    @inject(KEYS.MediaSourceApiFactory)
    private mediaSourceApiFactory: () => MediaSourceApiFactory,
    @inject(KEYS.Database) private db: Kysely<DB>,
    @inject(KEYS.MediaSourceLibraryRefresher)
    private mediaSourceLibraryRefresher: () => MediaSourceLibraryRefresher,
    @inject(KEYS.DrizzleDB)
    private drizzleDB: DrizzleDBAccess,
    @inject(KEYS.ProgramStateRepository)
    private programStateRepo: ProgramStateRepository,
  ) {}

  async getAll(): Promise<MediaSourceWithRelations[]> {
    return await this.drizzleDB.query.mediaSource.findMany({
      with: {
        libraries: true,
        paths: true,
        replacePaths: true,
      },
    });
  }

  async getById(id: MediaSourceId): Promise<Maybe<MediaSourceWithRelations>> {
    return head(await this.getByIds([id]));
  }

  private async getByIds(
    ids: MediaSourceId[],
  ): Promise<MediaSourceWithRelations[]> {
    return await this.drizzleDB.query.mediaSource.findMany({
      where: (ms, { inArray }) => inArray(ms.uuid, ids),
      with: {
        libraries: true,
        paths: true,
        replacePaths: true,
      },
    });
  }

  async getLibrary(id: string) {
    return this.drizzleDB.query.mediaSourceLibrary.findFirst({
      where: (lib, { eq }) => eq(lib.uuid, id),
      with: {
        mediaSource: {
          with: {
            // The library detail route builds a LOCAL source's `paths` from
            // this relation, and the response schema requires that array to be
            // non-empty. Without it the route serialized `paths: []`, failed
            // schema validation and answered 500 for every local library
            // (#2200). Every other reader of this relation already asks for it.
            libraries: true,
            // `paths` stays loaded for now even though the DTO's `paths` is a
            // projection of `libraries` and no reader of this method touches the
            // relation: dropping it pushes the narrower type through the scanner
            // `getApiClient` signatures and the api factory (none of which reads
            // it, but all of which currently require it). That cleanup is its
            // own change (#2205 review).
            paths: true,
            replacePaths: true,
          },
        },
      },
    });
  }

  async findByType(
    type: MediaSourceType,
    nameOrId: MediaSourceId,
  ): Promise<MediaSourceWithRelations | undefined>;
  async findByType(type: MediaSourceType): Promise<MediaSourceWithRelations[]>;
  async findByType(
    type: MediaSourceType,
    nameOrId?: MediaSourceId,
  ): Promise<MediaSourceWithRelations[] | Maybe<MediaSourceWithRelations>> {
    const found = await this.drizzleDB.query.mediaSource.findMany({
      where: (ms, { eq, and }) => {
        if (isNonEmptyString(nameOrId)) {
          return and(eq(ms.type, type), eq(ms.uuid, nameOrId));
        } else {
          return eq(ms.type, type);
        }
      },
      with: {
        libraries: true,
        paths: true,
        replacePaths: true,
      },
    });

    if (isNonEmptyString(nameOrId)) {
      return first(found);
    } else {
      return found;
    }
  }

  async deleteMediaSource(id: MediaSourceId) {
    const deletedServer = await this.getById(id);
    if (isNil(deletedServer)) {
      throw new Error(`MediaSource not found: ${id}`);
    }

    // TODO: We need to update this to:
    // 1. handle different source types
    // 2. use program_external_id table
    // 3. not delete programs if they still have another reference via
    //    the external id table (program that exists on 2 servers)
    const allPrograms = await this.drizzleDB.query.program.findMany({
      where: (fields, { eq, and }) =>
        and(
          eq(fields.sourceType, deletedServer.type),
          eq(fields.mediaSourceId, deletedServer.uuid),
        ),
      columns: {
        uuid: true,
      },
    });

    const allGroupings = await this.db
      .selectFrom('programGrouping')
      .select('uuid')
      .where('sourceType', '=', deletedServer.type)
      .where('mediaSourceId', '=', deletedServer.uuid)
      .execute();

    // Remove all associations of this program
    for (const programChunk of chunk(allPrograms, 100)) {
      const programIds = programChunk.map((p) => p.uuid);
      this.drizzleDB.transaction((tx) => {
        tx.delete(Program).where(inArray(Program.uuid, programIds)).run();
      });
    }

    for (const programChunk of chunk(allGroupings, 100)) {
      await this.db
        .deleteFrom('programGrouping')
        .where(
          'uuid',
          'in',
          programChunk.map(({ uuid }) => uuid),
        )
        .execute();
    }
    await this.db
      .deleteFrom('mediaSource')
      .where('uuid', '=', id)
      .limit(1)
      .execute();

    const programIds = allPrograms.map((p) => p.uuid);
    const groupingIds = allGroupings.map((p) => p.uuid);

    return { deletedServer, programIds, groupingIds };
  }

  async updateMediaSource(updateReq: UpdateMediaSourceRequest) {
    const id = tag<MediaSourceId>(updateReq.id);

    const mediaSource = await this.getById(id);

    if (isNil(mediaSource)) {
      throw new Error("Server doesn't exist.");
    }

    if (updateReq.type === 'local') {
      const trashedProgramIds: string[] = [];
      const trashedGroupingIds: string[] = [];
      const restoredProgramIds: string[] = [];
      const restoredGroupingIds: string[] = [];

      this.drizzleDB.transaction((tx) => {
        tx.update(MediaSource)
          .set({
            mediaType: updateReq.mediaType,
            name: tag<MediaSourceName>(updateReq.name),
          })
          .where(eq(MediaSource.uuid, id))
          .run();

        const newPaths = differenceWith(
          updateReq.paths,
          mediaSource.libraries,
          (incomingPath, { externalKey }) => incomingPath === externalKey,
        );
        // A library that is already flagged is not removed again: it keeps its
        // externalKey, so it would otherwise be re-diffed as newly removed on
        // every later save, re-stamping the date and rewriting what is already
        // in the trash.
        const removedLibraries = differenceWith(
          mediaSource.libraries.filter((library) =>
            isNil(library.unavailableSince),
          ),
          updateReq.paths,
          ({ externalKey }, incomingPath) => externalKey === incomingPath,
        );

        // Removing a path keeps its library and moves what it held to the
        // trash instead of deleting it outright: the library row is flagged so
        // that scans leave it alone, and the user can still recover its
        // programs until the trash is emptied.
        if (removedLibraries.length > 0) {
          const removedIds = removedLibraries.map(({ uuid }) => uuid);

          tx.update(MediaSourceLibrary)
            .set({ unavailableSince: new Date() })
            .where(inArray(MediaSourceLibrary.uuid, removedIds))
            .run();

          trashedProgramIds.push(
            ...tx
              .select({ uuid: Program.uuid })
              .from(Program)
              .where(inArray(Program.libraryId, removedIds))
              .all()
              .map(({ uuid }) => uuid),
          );
          trashedGroupingIds.push(
            ...tx
              .select({ uuid: ProgramGrouping.uuid })
              .from(ProgramGrouping)
              .where(inArray(ProgramGrouping.libraryId, removedIds))
              .all()
              .map(({ uuid }) => uuid),
          );
        }

        // A path that comes back is the same library: clear the flag instead of
        // inserting a second row for it, which would strand the programs the
        // user is restoring in the trash.
        const restoredLibraries = mediaSource.libraries.filter(
          (library) =>
            !isNil(library.unavailableSince) &&
            updateReq.paths.includes(library.externalKey),
        );

        if (restoredLibraries.length > 0) {
          const restoredIds = restoredLibraries.map(({ uuid }) => uuid);

          tx.update(MediaSourceLibrary)
            .set({ unavailableSince: null })
            .where(inArray(MediaSourceLibrary.uuid, restoredIds))
            .run();

          // What the path held went to the trash with it, so it comes back
          // with it: the scan that follows leaves unchanged folders alone, and
          // nothing else would ever move these rows out of the trash.
          restoredProgramIds.push(
            ...tx
              .select({ uuid: Program.uuid })
              .from(Program)
              .where(inArray(Program.libraryId, restoredIds))
              .all()
              .map(({ uuid }) => uuid),
          );
          restoredGroupingIds.push(
            ...tx
              .select({ uuid: ProgramGrouping.uuid })
              .from(ProgramGrouping)
              .where(inArray(ProgramGrouping.libraryId, restoredIds))
              .all()
              .map(({ uuid }) => uuid),
          );
        }

        if (newPaths.length > 0) {
          tx.insert(MediaSourceLibrary)
            .values(
              newPaths.map((path) => ({
                externalKey: path,
                mediaSourceId: mediaSource.uuid,
                mediaType: updateReq.mediaType,
                name: path,
                uuid: v4(),
                enabled: true,
                lastScannedAt: null,
              })),
            )
            .run();
        }
      });

      // The ids are handed back so the caller can refresh the search index: the
      // DB layer cannot reach the search service (it depends on this class).
      // The transaction is committed by now, so a state write that fails must
      // not fail the whole update: the rows keep their old state and the next
      // save or scan repairs them.
      try {
        if (trashedProgramIds.length > 0) {
          await this.programStateRepo.updateProgramsState(
            trashedProgramIds,
            'missing',
          );
        }

        if (trashedGroupingIds.length > 0) {
          await this.programStateRepo.updateGroupingsState(
            trashedGroupingIds,
            'missing',
          );
        }

        if (restoredProgramIds.length > 0) {
          await this.programStateRepo.updateProgramsState(
            restoredProgramIds,
            'ok',
          );
        }

        if (restoredGroupingIds.length > 0) {
          await this.programStateRepo.updateGroupingsState(
            restoredGroupingIds,
            'ok',
          );
        }
      } catch (err) {
        logger.error(
          err,
          'Could not update the state of the programs of media source %s.',
          updateReq.id,
        );
      }

      return {
        programIds: trashedProgramIds,
        groupingIds: trashedGroupingIds,
        restoredProgramIds,
        restoredGroupingIds,
      };
    } else {
      const normalizedUri = trimEnd(updateReq.uri.trim(), '/');
      const hasNewAccessToken =
        isNonEmptyString(updateReq.accessToken) &&
        updateReq.accessToken.trim().length > 0;
      if (
        !isSameMediaSourceUri(mediaSource.uri, normalizedUri) &&
        !hasNewAccessToken
      ) {
        throw new AccessTokenRequiredForUriChangeError();
      }

      const sendGuideUpdates =
        updateReq.type === 'plex'
          ? (updateReq.sendGuideUpdates ?? false)
          : false;

      await this.db
        .updateTable('mediaSource')
        .set({
          name: tag<MediaSourceName>(updateReq.name),
          uri: normalizedUri,
          accessToken: updateReq.accessToken,
          sendGuideUpdates: booleanToNumber(sendGuideUpdates),
          sendPlayStatusUpdates:
            updateReq.type === 'plex' || updateReq.type === 'jellyfin'
              ? booleanToNumber(updateReq.sendPlayStatusUpdates ?? false)
              : 0,
          updatedAt: +dayjs(),
          // This allows clearing the values
          userId: updateReq.userId,
          username: updateReq.username,
        })
        .where('uuid', '=', id)
        .limit(1)
        .executeTakeFirst();

      await this.drizzleDB
        .delete(MediaSourceLibraryReplacePath)
        .where(eq(MediaSourceLibraryReplacePath.mediaSourceId, id));
      if (updateReq.pathReplacements.length > 0) {
        await this.drizzleDB.insert(MediaSourceLibraryReplacePath).values(
          updateReq.pathReplacements.map((path) => ({
            localPath: path.localPath,
            mediaSourceId: id,
            serverPath: path.serverPath,
            uuid: v4(),
          })),
        );
      }

      this.mediaSourceApiFactory().deleteCachedClient(mediaSource);

      return {
        programIds: [],
        groupingIds: [],
        restoredProgramIds: [],
        restoredGroupingIds: [],
      };
    }
  }

  async setClientIdentifier(
    mediaSourceId: MediaSourceId,
    clientIdentifier: string,
  ) {
    return await this.drizzleDB
      .update(MediaSource)
      .set({
        clientIdentifier,
      })
      .where(eq(MediaSource.uuid, mediaSourceId));
  }

  async setMediaSourceUserInfo(
    mediaSourceId: MediaSourceId,
    info: MediaSourceUserInfo,
  ) {
    if (isEmpty(info.userId) && isEmpty(info.username)) {
      return;
    }

    await this.db
      .updateTable('mediaSource')
      .$if(isNonEmptyString(info.userId), (eb) => eb.set('userId', info.userId))
      .$if(isNonEmptyString(info.username), (eb) =>
        eb.set('username', info.username),
      )
      .where('uuid', '=', mediaSourceId)
      .executeTakeFirstOrThrow();
  }

  async addMediaSource(
    server: InsertMediaSourceRequest,
  ): Promise<MediaSourceId> {
    const name = tag<MediaSourceName>(server.name);
    const sendGuideUpdates =
      server.type === 'plex' ? (server.sendGuideUpdates ?? false) : false;

    if (server.type === 'local' && isEmpty(server.paths)) {
      throw new Error(
        'Must have at least one path specified for a local media source',
      );
    }

    const index = await this.db
      .selectFrom('mediaSource')
      .select((eb) => eb.fn.count<number>('uuid').as('count'))
      .executeTakeFirst()
      .then((_) => _?.count ?? 0);

    const now = +dayjs();
    const newServer = this.drizzleDB.transaction((tx) => {
      const newServer = tx
        .insert(MediaSource)
        .values({
          uuid: tag<MediaSourceId>(v4()),
          name,
          uri: server.type === 'local' ? '' : trimEnd(server.uri, '/'),
          sendChannelUpdates: false,
          sendGuideUpdates: sendGuideUpdates,
          createdAt: now,
          updatedAt: now,
          index,
          type: server.type,
          userId:
            server.type === 'local'
              ? null
              : isNonEmptyString(server.userId)
                ? server.userId
                : null,
          username:
            server.type === 'local'
              ? null
              : isNonEmptyString(server.username)
                ? server.username
                : null,
          accessToken: server.type === 'local' ? '' : server.accessToken,
          mediaType: server.type === 'local' ? server.mediaType : null,
          clientIdentifier:
            server.type === 'plex' ? server.clientIdentifier : null,
        } satisfies typeof MediaSource.$inferInsert)
        .returning({ uuid: MediaSource.uuid })
        .get();

      if (server.type === 'local') {
        tx.insert(MediaSourceLibrary)
          .values(
            server.paths.map(
              (path) =>
                ({
                  externalKey: path,
                  mediaSourceId: newServer.uuid,
                  mediaType: server.mediaType,
                  name: path,
                  uuid: v4(),
                  enabled: true,
                  lastScannedAt: null,
                }) satisfies typeof MediaSourceLibrary.$inferInsert,
            ),
          )
          .run();
      }

      return newServer;
    });

    if (server.pathReplacements.length > 0) {
      await this.drizzleDB.insert(MediaSourceLibraryReplacePath).values(
        server.pathReplacements.map((path) => ({
          localPath: path.localPath,
          mediaSourceId: newServer.uuid,
          serverPath: path.serverPath,
          uuid: v4(),
        })),
      );
    }

    await this.mediaSourceLibraryRefresher().refreshMediaSource(newServer.uuid);

    return newServer?.uuid;
  }

  updateLibraries(updates: MediaSourceLibrariesUpdate) {
    this.drizzleDB.transaction((tx) => {
      if (!isEmpty(updates.addedLibraries)) {
        tx.insert(MediaSourceLibrary).values(updates.addedLibraries).run();
      }

      for (const update of updates.updatedLibraries) {
        tx.update(MediaSourceLibrary)
          .set(update)
          .where(eq(MediaSourceLibrary.uuid, update.uuid))
          .run();
      }

      for (const { uuid, unavailableSince } of updates.unavailableLibraries) {
        tx.update(MediaSourceLibrary)
          .set({ unavailableSince })
          .where(eq(MediaSourceLibrary.uuid, uuid))
          .run();
      }

      if (updates.availableLibraries.length > 0) {
        tx.update(MediaSourceLibrary)
          .set({ unavailableSince: null })
          .where(inArray(MediaSourceLibrary.uuid, updates.availableLibraries))
          .run();
      }

      // Library foreign keys cascade to programs and channel schedules, so
      // references must move to the kept library before duplicates are deleted.
      for (const { keepUuid, duplicateUuids } of updates.duplicateLibraries) {
        tx.update(Program)
          .set({ libraryId: keepUuid })
          .where(inArray(Program.libraryId, duplicateUuids))
          .run();
        tx.update(ProgramGrouping)
          .set({ libraryId: keepUuid })
          .where(inArray(ProgramGrouping.libraryId, duplicateUuids))
          .run();
        tx.delete(MediaSourceLibrary)
          .where(inArray(MediaSourceLibrary.uuid, duplicateUuids))
          .run();
      }
    });
  }

  /** Bumps the source's consecutive auth failures and returns the new total. */
  async recordAuthFailure(id: MediaSourceId): Promise<number> {
    const [updated] = await this.drizzleDB
      .update(MediaSource)
      .set({
        consecutiveAuthFailures: sql`${MediaSource.consecutiveAuthFailures} + 1`,
      })
      .where(eq(MediaSource.uuid, id))
      .returning({ count: MediaSource.consecutiveAuthFailures });

    return updated?.count ?? 0;
  }

  async clearAuthFailures(id: MediaSourceId) {
    await this.drizzleDB
      .update(MediaSource)
      .set({ consecutiveAuthFailures: 0 })
      .where(eq(MediaSource.uuid, id));
  }

  async getLibraryReferenceCounts(libraryIds: string[]) {
    const programCounts = await this.drizzleDB
      .select({ libraryId: Program.libraryId, count: count() })
      .from(Program)
      .where(inArray(Program.libraryId, libraryIds))
      .groupBy(Program.libraryId);

    const channelProgramCounts = await this.drizzleDB
      .select({ libraryId: Program.libraryId, count: count() })
      .from(ChannelPrograms)
      .innerJoin(Program, eq(ChannelPrograms.programUuid, Program.uuid))
      .where(inArray(Program.libraryId, libraryIds))
      .groupBy(Program.libraryId);

    return libraryIds.map((libraryId) => ({
      libraryId,
      programCount:
        programCounts.find((row) => row.libraryId === libraryId)?.count ?? 0,
      channelProgramCount:
        channelProgramCounts.find((row) => row.libraryId === libraryId)
          ?.count ?? 0,
    }));
  }

  async setLibraryEnabled(
    mediaSourceId: MediaSourceId,
    libraryId: string,
    enabled: boolean,
  ) {
    return await this.drizzleDB
      .update(MediaSourceLibrary)
      .set({
        enabled,
      })
      .where(
        and(
          eq(MediaSourceLibrary.mediaSourceId, mediaSourceId),
          eq(MediaSourceLibrary.uuid, libraryId),
        ),
      )
      .limit(1)
      .returning()
      .then((_) => head(_)!);
  }

  setLibraryLastScannedTime(libraryId: string, lastScannedAt: dayjs.Dayjs) {
    return this.db
      .updateTable('mediaSourceLibrary')
      .set({
        lastScannedAt: +lastScannedAt,
      })
      .where('uuid', '=', libraryId)
      .executeTakeFirstOrThrow();
  }
}

export type MediaSourceLibrariesUpdate = {
  addedLibraries: NewMediaSourceLibrary[];
  updatedLibraries: MarkRequired<MediaSourceLibraryUpdate, 'uuid'>[];
  unavailableLibraries: { uuid: string; unavailableSince: Date }[];
  availableLibraries: string[];
  duplicateLibraries: { keepUuid: string; duplicateUuids: string[] }[];
};
