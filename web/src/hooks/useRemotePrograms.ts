import {
  getApiRemoteProgramsByIdOptions,
  getApiRemoteProgramsOptions,
  getApiSystemRemoteStreamToolsOptions,
  getApiSystemRemoteStreamToolsQueryKey,
  putApiSystemRemoteStreamToolsMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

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
