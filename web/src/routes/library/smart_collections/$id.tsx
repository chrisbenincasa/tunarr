import { Trans } from '@lingui/react/macro';
import { Stack, Typography } from '@mui/material';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { isNonEmptyString } from '@tunarr/shared/util';
import type { SearchRequest } from '@tunarr/types/schemas';
import { LibraryProgramGrid } from '../../../components/library/LibraryProgramGrid.tsx';
import { AllSearchRestrictKeys } from '../../../components/search/searchFieldRestrict.ts';
import { SearchInput } from '../../../components/search/SearchInput.tsx';
import { getApiSmartCollectionsByIdOptions } from '../../../generated/@tanstack/react-query.gen.ts';
import { programSearchQueryOpts } from '../../../hooks/useProgramSearchQuery.ts';
import useStore from '../../../store/index.ts';

export const Route = createFileRoute('/library/smart_collections/$id')({
  loader: async ({ context: { queryClient }, params }) => {
    const smartCollection = await queryClient.ensureQueryData(
      getApiSmartCollectionsByIdOptions({
        path: {
          id: params.id,
        },
      }),
    );

    const searchRequest: SearchRequest = {
      filter: smartCollection.filter,
      query: isNonEmptyString(smartCollection.keywords)
        ? smartCollection.keywords
        : undefined,
      restrictSearchTo: smartCollection.searchFields ?? undefined,
    };
    await queryClient.prefetchInfiniteQuery(
      programSearchQueryOpts(undefined, undefined, searchRequest),
    );

    useStore.setState((s) => {
      s.currentSearchRequest = searchRequest;
      s.searchRestrictFields = smartCollection.searchFields
        ? [...smartCollection.searchFields]
        : [...AllSearchRestrictKeys];
    });

    return searchRequest satisfies SearchRequest;
  },
  component: RouteComponent,
});

function RouteComponent() {
  const { id } = Route.useParams();
  const { filter, query } = Route.useLoaderData();
  const { data: smartCollection } = useSuspenseQuery(
    getApiSmartCollectionsByIdOptions({ path: { id } }),
  );
  return (
    <Stack gap={2}>
      <Typography variant="h4">
        <Trans>Smart Collection: {smartCollection.name}</Trans>
      </Typography>
      <SearchInput
        initialSearchFilter={filter ?? undefined}
        initialKeywords={query ?? undefined}
      />
      <LibraryProgramGrid />
    </Stack>
  );
}
