import type { MediaSourceId } from '@tunarr/shared';
import type { TerminalProgram } from '@tunarr/types';
import { untag } from '@tunarr/types';
import { inject, injectable } from 'inversify';
import { ApiProgramConverters } from '../api/ApiProgramConverters.ts';
import { MediaSourceDB } from '../db/mediaSourceDB.ts';
import type { ProgramWithRelationsOrm } from '../db/schema/derivedTypes.ts';

import { groupByUniq } from '../util/index.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';

@injectable()
export class MaterializeProgramsCommand {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(@inject(MediaSourceDB) private mediaSourceDB: MediaSourceDB) {}

  async execute(
    programs: ProgramWithRelationsOrm[],
  ): Promise<TerminalProgram[]> {
    if (programs.length === 0) {
      return [];
    }
    const mediaSources = await this.mediaSourceDB
      .getAll()
      .then((_) => groupByUniq(_, (ms) => untag<MediaSourceId>(ms.uuid)));

    const apiGroups: TerminalProgram[] = [];
    for (const program of programs) {
      if (
        program.sourceType === 'remote_stream' ||
        program.type === 'remote_stream'
      ) {
        const apiItem = ApiProgramConverters.convertProgram(program, undefined);
        if (apiItem) {
          apiGroups.push(apiItem);
        } else {
          this.logger.warn(
            'Unable to convert remote stream program %s to API representation',
            program.uuid,
          );
        }
        continue;
      }

      // const doc = searchDocs[group.uuid];
      // if (!doc || !isTerminalProgramDocument(doc)) continue;
      const maybeId = program.mediaSourceId
        ? untag(program.mediaSourceId)
        : null;

      if (!maybeId) {
        this.logger.warn(
          'Program (type %s) %s missing media_source_id. Try scanning',
          program.type,
          program.uuid,
        );
        continue;
      }

      const ms = mediaSources[maybeId];

      if (!ms) {
        this.logger.warn(
          `Program (type = %s) %s has media source ID that doesn't exist in DB`,
          program.type,
          program.uuid,
        );
        continue;
      }

      const library = ms.libraries.find(
        (lib) => lib.uuid === program.libraryId,
      );

      if (!library) {
        if (!program.libraryId) {
          this.logger.warn(
            'Program (type %s) %s does not have a library_id',
            program.type,
            program.uuid,
          );
        } else {
          this.logger.warn(
            `Program (type %s) %s has a library_id that is not associated with it's media source id (ID = %s)`,
            program.type,
            program.uuid,
            ms.uuid,
          );
        }
        continue;
      }

      // Specifically passing undefined for search doc now to avoid reliance on
      // search
      const apiItem = ApiProgramConverters.convertProgram(
        program,
        undefined,
        ms,
        library,
      );

      if (!apiItem) {
        this.logger.warn(
          'Unable to convert program grouping %s to API representation',
          program.uuid,
        );
        continue;
      }

      // ApiProgramConverters.convertProgramGrouping()
      switch (apiItem.type) {
        case 'episode': {
          if (program.type !== 'episode') {
            break;
          }
          if (program.season) {
            const convertedSeason = ApiProgramConverters.convertProgramGrouping(
              program.season,
              undefined,
              undefined,
              ms,
              library,
            );
            if (convertedSeason?.type === 'season') {
              apiItem.season = convertedSeason;
            }
          }
          if (program.show) {
            const convertedShow = ApiProgramConverters.convertProgramGrouping(
              program.show,
              undefined,
              undefined,
              ms,
              library,
            );
            if (convertedShow?.type === 'show') {
              apiItem.show = convertedShow;
            }
          }
          break;
        }
        case 'track': {
          if (program.type !== 'track') {
            break;
          }
          if (program.album) {
            const convertedAlbum = ApiProgramConverters.convertProgramGrouping(
              program.album,
              undefined,
              undefined,
              ms,
              library,
            );
            if (convertedAlbum?.type === 'album') {
              apiItem.album = convertedAlbum;
            }
          }
          if (program.artist) {
            const convertedArtist = ApiProgramConverters.convertProgramGrouping(
              program.artist,
              undefined,
              undefined,
              ms,
              library,
            );
            if (convertedArtist?.type === 'artist') {
              apiItem.artist = convertedArtist;
            }
          }
          break;
        }
        case 'movie':
        case 'music_video':
        case 'other_video':
        case 'remote_stream':
          break;
      }

      apiGroups.push(apiItem);
    }

    return apiGroups;
  }
}
