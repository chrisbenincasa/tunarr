import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { MediaSourceContentType } from '@tunarr/types';
import type { KeywordSearchField } from '@tunarr/types/schemas';
import type { NonEmptyArray } from 'ts-essentials';
import type { Maybe } from '../../types/util.ts';

export type SearchRestrictGroupId =
  | 'title'
  | 'show_title'
  | 'season_title'
  | 'cast_and_crew'
  | 'tagline'
  | 'summary';

export type SearchRestrictGroup = {
  id: SearchRestrictGroupId;
  // Translate with `t(group.label)` where it is shown.
  label: MessageDescriptor;
  keys: NonEmptyArray<KeywordSearchField>;
  defaultSelected: boolean;
  hiddenForLibraryTypes?: ReadonlyArray<MediaSourceContentType>;
};

export const SearchRestrictGroups: ReadonlyArray<SearchRestrictGroup> = [
  {
    id: 'title',
    label: msg`Title`,
    keys: ['title'],
    defaultSelected: true,
  },
  {
    id: 'show_title',
    label: msg`Show / Artist`,
    keys: ['show_title'],
    defaultSelected: true,
    hiddenForLibraryTypes: ['movies', 'other_videos'],
  },
  {
    id: 'season_title',
    label: msg`Season / Album`,
    keys: ['season_title'],
    defaultSelected: true,
    hiddenForLibraryTypes: ['movies', 'other_videos'],
  },
  {
    id: 'cast_and_crew',
    label: msg`Cast & Crew`,
    keys: ['actor', 'director', 'writer'],
    defaultSelected: true,
  },
  {
    id: 'tagline',
    label: msg`Tagline`,
    keys: ['tagline'],
    defaultSelected: true,
  },
  {
    id: 'summary',
    label: msg`Summary`,
    keys: ['summary', 'plot'],
    defaultSelected: false,
  },
];

export const AllSearchRestrictKeys: ReadonlySet<KeywordSearchField> = new Set(
  SearchRestrictGroups.flatMap((group) => group.keys),
);

export const DefaultSearchRestrictKeys: ReadonlySet<KeywordSearchField> =
  new Set(
    SearchRestrictGroups.filter((group) => group.defaultSelected).flatMap(
      (group) => group.keys,
    ),
  );

export function getVisibleSearchRestrictGroups(
  mediaType?: MediaSourceContentType,
): SearchRestrictGroup[] {
  if (!mediaType) {
    return [...SearchRestrictGroups];
  }

  return SearchRestrictGroups.filter(
    (group) => !group.hiddenForLibraryTypes?.includes(mediaType),
  );
}

export function getVisibleDefaultSearchRestrictKeys(
  mediaType?: MediaSourceContentType,
): ReadonlySet<KeywordSearchField> {
  return new Set(
    getVisibleSearchRestrictGroups(mediaType)
      .filter((group) => group.defaultSelected)
      .flatMap((group) => group.keys),
  );
}

export function isSearchRestrictGroupSelected(
  group: SearchRestrictGroup,
  selected: ReadonlySet<KeywordSearchField>,
): boolean {
  return group.keys.some((key) => selected.has(key));
}

export function toRestrictSearchRequestParam(
  selected: ReadonlySet<KeywordSearchField>,
  mediaType?: MediaSourceContentType,
): Maybe<KeywordSearchField[]> {
  const visibleGroups = getVisibleSearchRestrictGroups(mediaType);
  const selectedGroups = visibleGroups.filter((group) =>
    isSearchRestrictGroupSelected(group, selected),
  );

  if (selectedGroups.length === visibleGroups.length) {
    return;
  }

  if (selectedGroups.length === 0) {
    const fallback = getVisibleDefaultSearchRestrictKeys(mediaType);
    return fallback.size > 0 ? [...fallback] : undefined;
  }

  return selectedGroups.flatMap((group) => group.keys);
}
