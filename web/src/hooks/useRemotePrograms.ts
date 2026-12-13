import {
  getApiRemoteProgramsByIdOptions,
  getApiRemoteProgramsOptions,
  getApiRemoteProgramsQueryKey,
  getApiSystemRemoteStreamToolsOptions,
  getApiSystemRemoteStreamToolsQueryKey,
  putApiSystemRemoteStreamToolsMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { getApiRemotePrograms } from '@/generated/sdk.gen.ts';
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { RemoteProgram } from '@tunarr/types';

export const REMOTE_PROGRAMS_MAX_PAGE_SIZE = 200;

export type RemoteProgramsPage = {
  total: number;
  size: number;
  result: RemoteProgram[];
};

export async function fetchAllRemotePrograms(
  fetchPage: (page: number, limit: number) => Promise<RemoteProgramsPage>,
  pageSize = REMOTE_PROGRAMS_MAX_PAGE_SIZE,
): Promise<RemoteProgramsPage> {
  const first = await fetchPage(1, pageSize);
  const all = [...first.result];
  let page = 2;

  while (all.length < first.total) {
    const next = await fetchPage(page, pageSize);
    if (next.result.length === 0) {
      break;
    }
    all.push(...next.result);
    if (next.result.length < pageSize) {
      break;
    }
    page += 1;
  }

  return {
    total: Math.max(first.total, all.length),
    size: all.length,
    result: all,
  };
}

export const remoteProgramsQuery = (page = 1, limit = 50) =>
  getApiRemoteProgramsOptions({
    query: {
      page,
      limit,
    },
  });

export const useRemotePrograms = (page = 1, limit = 50) => {
  return useQuery(remoteProgramsQuery(page, limit));
};

export const allRemoteProgramsQuery = () =>
  queryOptions({
    queryKey: [...getApiRemoteProgramsQueryKey(), 'all'] as const,
    queryFn: ({ signal }) =>
      fetchAllRemotePrograms(async (page, limit) => {
        const { data } = await getApiRemotePrograms({
          query: { page, limit },
          signal,
          throwOnError: true,
        });
        return data;
      }),
  });

export const useAllRemotePrograms = () => {
  return useQuery(allRemoteProgramsQuery());
};

export const remoteProgramQuery = (id: string) =>
  getApiRemoteProgramsByIdOptions({
    path: {
      id,
    },
  });

export const useRemoteProgram = (id: string) => {
  return useQuery(remoteProgramQuery(id));
};

export const useRemoteStreamToolsStatus = () => {
  return useQuery(getApiSystemRemoteStreamToolsOptions());
};

export const useUpdateRemoteStreamTools = () => {
  const queryClient = useQueryClient();

  return useMutation({
    ...putApiSystemRemoteStreamToolsMutation(),
    onSuccess: (response) => {
      queryClient.setQueryData(
        getApiSystemRemoteStreamToolsQueryKey(),
        response,
      );
    },
  });
};
