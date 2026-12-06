import { useLingui } from '@lingui/react/macro';
import { FilterList, Help, Save, Search } from '@mui/icons-material';
import {
  Box,
  Dialog,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Tooltip,
} from '@mui/material';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import type { MediaSourceId } from '@tunarr/shared';
import {
  isNonEmptyString,
  search,
  search as tunarrSearch,
} from '@tunarr/shared/util';
import type { MediaSourceContentType } from '@tunarr/types';
import type {
  KeywordSearchField,
  SearchFilter,
  SearchRequest,
} from '@tunarr/types/schemas';
import { useToggle } from '@uidotdev/usehooks';
import { isEqual } from 'lodash-es';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SubmitHandler } from 'react-hook-form';
import { Controller, FormProvider, useForm, useWatch } from 'react-hook-form';
import { match, P } from 'ts-pattern';
import { useSearchQueryParser } from '../../hooks/useSearchQueryParser.ts';
import useStore from '../../store/index.ts';
import {
  setSearchRequest,
  setSearchRestrictFields,
} from '../../store/programmingSelector/actions.ts';
import type { Maybe, Nullable } from '../../types/util.ts';
import { ProgramViewToggleButton } from '../base/ProgramViewToggleButton.tsx';
import { CreateSmartCollectionDialog } from '../smart_collections/CreateSmartCollectionDialog.tsx';
import { SearchFieldRestrictMenu } from './SearchFieldRestrictMenu.tsx';
import { toRestrictSearchRequestParam } from './searchFieldRestrict.ts';
import { SearchFilterBuilder } from './SearchFilterBuilder.tsx';

type Props = {
  mediaSourceId?: MediaSourceId;
  libraryId?: string;
  mediaType?: MediaSourceContentType;
  initialKeywords?: string;
  initialSearchFilter?: SearchFilter;
  showViewToggle?: boolean;
};

type SearchFilterFormInput =
  | {
      type: 'text';
      expression: string;
    }
  | {
      type: 'structured';
      filter: SearchFilter;
    };

export type QueryBuilderType = 'text' | 'click';

export type SearchForm = {
  keywords: string;
  filter: SearchFilterFormInput;
  queryBuilderType: QueryBuilderType;
};

function searchFormDefaultValues(
  initialSearchFilter?: SearchFilter,
  initialKeywords?: string,
): SearchForm {
  return {
    filter: {
      type: 'text',
      expression: initialSearchFilter
        ? tunarrSearch.searchFilterToString(initialSearchFilter)
        : '',
    },
    keywords: initialKeywords ?? '',
    queryBuilderType: 'text',
  };
}

type InitialQuery = {
  filter?: SearchFilter;
  keywords?: string;
  searchFields?: KeywordSearchField[] | null;
};

export const SearchInput = ({
  libraryId,
  mediaType,
  initialKeywords,
  initialSearchFilter,
  mediaSourceId,
  showViewToggle,
}: Props) => {
  const { t } = useLingui();
  const [savedInitialSearch, setInitialSearch] = useState(initialSearchFilter);
  const [savedKeywords, setKeywords] = useState(initialKeywords);
  const formMethods = useForm<SearchForm>({
    defaultValues: searchFormDefaultValues(
      initialSearchFilter,
      initialKeywords,
    ),
    mode: 'onChange',
  });

  const formState = formMethods.formState;

  const [filter, keywords] = useWatch({
    control: formMethods.control,
    name: ['filter', 'keywords'],
  });

  // Some insane stuff we have to do to get reasonable UX with react-hook-form
  useEffect(() => {
    if (
      !isEqual(initialSearchFilter, savedInitialSearch) ||
      initialKeywords !== savedKeywords
    ) {
      setInitialSearch(initialSearchFilter);
      setKeywords(initialKeywords);
      formMethods.reset(
        searchFormDefaultValues(initialSearchFilter, initialKeywords),
      );
    }
  }, [
    formMethods,
    initialKeywords,
    initialSearchFilter,
    filter,
    savedInitialSearch,
    savedKeywords,
  ]);

  const [smartCollectionModalOpen, toggleSmartCollectionModal] =
    useToggle(false);

  const { getSearchExpression, parseToSearchFilterOrNull } =
    useSearchQueryParser();

  const [searchRestrictEl, setSearchRestrictEl] =
    useState<Nullable<HTMLElement>>(null);

  const searchRestrictFields = useStore((s) => s.searchRestrictFields);
  const searchRestrictSet = useMemo<ReadonlySet<KeywordSearchField>>(
    () => new Set(searchRestrictFields),
    [searchRestrictFields],
  );
  const effectiveRestrictSearchTo = useMemo(
    () => toRestrictSearchRequestParam(searchRestrictSet, mediaType),
    [searchRestrictSet, mediaType],
  );

  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const handleSearchFieldsChanged = useCallback(
    (newFields: ReadonlySet<KeywordSearchField>) => {
      const nextList = [...newFields];
      const nextParam = toRestrictSearchRequestParam(newFields, mediaType);
      setSearchRestrictFields(nextList, nextParam);
      if (pathname === '/search') {
        void navigate({
          to: '/search',
          search: (prev: Record<string, unknown>) => ({
            ...prev,
            fields: nextParam ? nextParam.join(',') : undefined,
          }),
          replace: true,
        });
      }
    },
    [mediaType, navigate, pathname],
  );

  const handleSearch: SubmitHandler<SearchForm> = useCallback(
    (formData) => {
      let filter: Maybe<SearchFilter>;
      if (formData.filter.type === 'text') {
        const parsedFilter = getSearchExpression(formData.filter.expression);
        parsedFilter?.errors?.forEach((err) => console.error(err));
        filter =
          parsedFilter?.type === 'success'
            ? tunarrSearch.parsedSearchToRequest(parsedFilter.query)
            : undefined;
      } else {
        filter = formData.filter.filter;
      }

      const search: SearchRequest = {
        query: isNonEmptyString(formData.keywords)
          ? formData.keywords
          : undefined,
        filter,
        restrictSearchTo: effectiveRestrictSearchTo,
      };

      setSearchRequest(search);
    },
    [effectiveRestrictSearchTo, getSearchExpression],
  );

  const initialQuery = useMemo((): InitialQuery => {
    let parsedFilter = match(filter)
      .returnType<Maybe<SearchFilter>>()
      .with({ type: 'structured' }, (f) => f.filter)
      .with(
        { type: 'text', expression: P.nonNullable },
        ({ expression }) => parseToSearchFilterOrNull(expression) ?? undefined,
      )
      .otherwise(() => undefined);
    if (mediaSourceId || libraryId) {
      const newChildren: SearchFilter[] = [];
      if (parsedFilter) {
        newChildren.push(parsedFilter);
      }
      if (mediaSourceId) {
        newChildren.push(search.makeMediaSourceIdFilter(mediaSourceId));
      }
      if (libraryId) {
        newChildren.push(search.makeLibraryIdFilter(libraryId));
      }
      parsedFilter = {
        op: 'and',
        type: 'op',
        children: newChildren,
      };
    }

    return {
      keywords: keywords,
      filter: parsedFilter,
      searchFields: effectiveRestrictSearchTo ?? null,
    };
  }, [
    parseToSearchFilterOrNull,
    filter,
    keywords,
    mediaSourceId,
    libraryId,
    effectiveRestrictSearchTo,
  ]);

  return (
    <Box
      component="form"
      onSubmit={formMethods.handleSubmit(handleSearch, console.error)}
    >
      <FormProvider {...formMethods}>
        <Stack gap={2}>
          <Controller
            control={formMethods.control}
            name="keywords"
            render={({ field }) => (
              <TextField
                label={t`Keywords`}
                fullWidth
                {...field}
                slotProps={{
                  input: {
                    spellCheck: false,
                    endAdornment: (
                      <>
                        <InputAdornment position="end">
                          <Tooltip title={t`Restrict search fields`}>
                            <IconButton
                              color={
                                effectiveRestrictSearchTo
                                  ? 'primary'
                                  : undefined
                              }
                              onClick={(e) =>
                                setSearchRestrictEl(e.currentTarget)
                              }
                            >
                              <FilterList />
                            </IconButton>
                          </Tooltip>
                          <SearchFieldRestrictMenu
                            anchor={searchRestrictEl}
                            onClose={() => setSearchRestrictEl(null)}
                            searchFields={searchRestrictSet}
                            onSearchFieldsChanged={handleSearchFieldsChanged}
                            mediaType={mediaType}
                          />
                        </InputAdornment>
                        <InputAdornment position="end">
                          <Tooltip
                            title={t`Keywords perform full text search across all (or configured) fields`}
                            placement="top"
                            sx={{ textAlign: 'center' }}
                            slotProps={{
                              popper: {
                                sx: {
                                  textAlign: 'center',
                                },
                              },
                            }}
                          >
                            <Help />
                          </Tooltip>
                        </InputAdornment>
                      </>
                    ),
                  },
                }}
              />
            )}
          />
          <SearchFilterBuilder
            libraryId={libraryId}
            mediaSourceId={mediaSourceId}
          />
          <Box sx={{ width: '100%' }}>
            <Stack direction={'row'}>
              {showViewToggle && <ProgramViewToggleButton />}
              <Box sx={{ marginLeft: 'auto' }}>
                <Tooltip title={t`Save as Smart Collection`}>
                  <IconButton
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      toggleSmartCollectionModal(true);
                    }}
                    disabled={!!formState.errors.filter}
                  >
                    <Save />
                  </IconButton>
                </Tooltip>
                <IconButton type="submit">
                  <Search />
                </IconButton>
              </Box>
            </Stack>
          </Box>
        </Stack>
      </FormProvider>
      <Dialog
        fullWidth
        open={smartCollectionModalOpen}
        onClose={() => toggleSmartCollectionModal(false)}
      >
        <CreateSmartCollectionDialog
          onClose={() => toggleSmartCollectionModal(false)}
          initialQuery={initialQuery}
        />
      </Dialog>
    </Box>
  );
};
