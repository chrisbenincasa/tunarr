import { Root } from '@/App';
import { TanStackRouterDevtools } from '@/dev/TanStackRouterDevtools';
import { ErrorPage } from '@/pages/ErrorPage';
import type { RouterContext } from '@/types/RouterContext';
import { Trans } from '@lingui/react/macro';
import { createRootRouteWithContext } from '@tanstack/react-router';
import { zodValidator } from '@tanstack/zod-adapter';
import { isNonEmptyString, search as tunarrSearch } from '@tunarr/shared/util';
import type { KeywordSearchField, SearchRequest } from '@tunarr/types/schemas';
import { KeywordSearchFieldSchema } from '@tunarr/types/schemas';
import { z } from 'zod/v4';
import { RouterLink } from '../components/base/RouterLink.tsx';
import { toRestrictSearchRequestParam } from '../components/search/searchFieldRestrict.ts';
import { programSearchQueryOpts } from '../hooks/useProgramSearchQuery.ts';
import { parseSearchQuery } from '../hooks/useSearchQueryParser.ts';
import useStore from '../store/index.ts';

function parseFieldsParam(
  raw: string | undefined,
): KeywordSearchField[] | undefined {
  if (!isNonEmptyString(raw)) {
    return;
  }

  const validFields = raw
    .split(',')
    .map((part) => part.trim())
    .filter(
      (part): part is KeywordSearchField =>
        KeywordSearchFieldSchema.safeParse(part).success,
    );

  return validFields.length > 0 ? validFields : undefined;
}

const searchQuerySchema = z.object({
  query: z.string().optional().catch(undefined),
  fields: z.string().optional().catch(undefined),
});

export type RootSearchQueryParams = z.infer<typeof searchQuerySchema>;

export const Route = createRootRouteWithContext<RouterContext>()({
  validateSearch: zodValidator(searchQuerySchema),
  loader: async ({
    context: { queryClient },
    location: { search, pathname },
  }) => {
    const parsed = search as RootSearchQueryParams;
    const parsedFields = parseFieldsParam(parsed.fields);
    if (parsedFields) {
      useStore.setState((s) => {
        s.searchRestrictFields = parsedFields;
      });
    }

    const activeFields =
      parsedFields ?? useStore.getState().searchRestrictFields;
    const restrictSearchTo = toRestrictSearchRequestParam(
      new Set(activeFields),
    );

    if (!isNonEmptyString(parsed.query)) {
      useStore.setState((s) => {
        if (s.currentSearchRequest) {
          delete s.currentSearchRequest.query;
          delete s.currentSearchRequest.filter;
          s.currentSearchRequest.restrictSearchTo = restrictSearchTo;
        }
      });
      return;
    }

    const parseResult = parseSearchQuery(parsed.query);

    const searchRequest: SearchRequest = {
      query: '',
      filter: null,
      sort: null,
      restrictSearchTo,
    };

    if (parseResult?.type === 'success') {
      searchRequest.filter = tunarrSearch.parsedSearchToRequest(
        parseResult.query,
      );
      searchRequest.query = null;
    } else {
      searchRequest.query = parsed.query;
    }

    console.log(pathname);
    await queryClient.prefetchInfiniteQuery(
      programSearchQueryOpts(undefined, undefined, searchRequest),
    );
    useStore.setState((s) => {
      s.currentSearchRequest = {
        ...s.currentSearchRequest,
        ...searchRequest,
      };
    });

    return {
      searchRequest,
    };
  },
  component: RootPage,
  notFoundComponent: () => (
    <div>
      <p>
        <Trans>Not found!</Trans>
      </p>
      <RouterLink to="/">
        <Trans>Go Home</Trans>
      </RouterLink>
    </div>
  ),
  errorComponent: ({ error, reset }) => {
    return (
      <Root>
        <ErrorPage error={error} resetRoute={reset} />
        <TanStackRouterDevtools />
      </Root>
    );
  },
});

function RootPage() {
  return (
    <>
      <Root />
      <TanStackRouterDevtools />
    </>
  );
}
