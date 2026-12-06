import { useKnownMedia } from '@/store/programmingSelector/selectors.ts';
import type { ContentProgram } from '@tunarr/types';
import { flattenDeep, map } from 'lodash-es';
import { type MouseEventHandler, useCallback, useState } from 'react';
import { match, P } from 'ts-pattern';
import { getApiProgramsByIdDescendants } from '../../generated/sdk.gen.ts';
import { Imported } from '../../helpers/constants.ts';
import { sequentialPromises } from '../../helpers/util.ts';
import useStore from '../../store/index.ts';
import { clearSelectedMedia } from '../../store/programmingSelector/actions.ts';
import { type AddedMedia } from '../../types/index.ts';
import { useProgrammingSelectionContext } from '../useProgrammingSelectionContext.ts';

/**
 * Selecting a show along with its seasons or episodes expands the same program
 * more than once. Custom show items are kept as they are, because a custom show
 * can repeat a program on purpose.
 */
export function dedupeImportedMedia(items: AddedMedia[]): AddedMedia[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (item.type !== Imported) {
      return true;
    }

    if (seen.has(item.media.id)) {
      return false;
    }

    seen.add(item.media.id);
    return true;
  });
}

export const useAddSelectedItems = () => {
  const { onAddMediaSuccess, onAddSelectedMedia } =
    useProgrammingSelectionContext();
  const knownMedia = useKnownMedia();
  const selectedMedia = useStore((s) => s.selectedMedia);
  const [isLoading, setIsLoading] = useState(false);

  const addSelectedItems: MouseEventHandler = useCallback(
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      setIsLoading(true);
      sequentialPromises(selectedMedia, (selectedMedia) =>
        match(selectedMedia)
          .returnType<Promise<AddedMedia[]>>()
          .with({ type: 'custom-show' }, (selected) => {
            return Promise.resolve(
              map(selected.programs, (p) => ({
                type: 'custom-show',
                customShowId: selected.customShowId,
                totalDuration: selected.totalDuration,
                program: p,
              })),
            );
          })
          .with({ type: 'remote_stream' }, (selected) => {
            const { program } = selected;
            const contentProgram: ContentProgram = {
              type: 'content',
              id: program.id,
              duration: program.durationMs,
              icon: program.thumbnailUrl,
              program: {
                uuid: program.id,
                type: 'remote_stream',
                sourceType: 'remote_stream',
                title: program.title,
                sortTitle: program.title,
                originalTitle: null,
                year: null,
                releaseDate: null,
                releaseDateString: null,
                duration: program.durationMs,
                mediaSourceId: '',
                libraryId: '',
                canonicalId: program.id,
                externalId: program.id,
                identifiers: [],
                tags: [],
                artwork: [],
                state: 'ok',
              },
            };
            return Promise.resolve([
              {
                type: Imported,
                media: contentProgram,
              },
            ]);
          })
          .with({ type: P.select() }, async (typ, selected) => {
            const media = knownMedia.getMediaOfType(
              selected.mediaSource.id,
              selected.id,
              typ,
            );

            if (!media) {
              console.warn('Media not found in local map', selected);
              return [];
            }

            const { data } = await getApiProgramsByIdDescendants({
              path: {
                id: selected.id,
              },
              throwOnError: true,
            });

            return data.map((program) => ({
              media: program,
              type: Imported,
            }));
          })
          .exhaustive(),
      )
        .then(flattenDeep)
        .then(dedupeImportedMedia)
        .then(onAddSelectedMedia)
        .then(() => {
          clearSelectedMedia();
          setIsLoading(false);
          onAddMediaSuccess();
        })
        .catch(console.error);
    },
    [knownMedia, onAddMediaSuccess, onAddSelectedMedia, selectedMedia],
  );

  return { addSelectedItems, isLoading };
};
