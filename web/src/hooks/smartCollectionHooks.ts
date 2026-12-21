import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import { useSnackbar } from 'notistack';
import {
  deleteApiSmartCollectionsByIdMutation,
  getApiSmartCollectionsByIdOptions,
  getApiSmartCollectionsOptions,
  postApiSmartCollectionsMutation,
  putApiSmartCollectionsByIdMutation,
} from '../generated/@tanstack/react-query.gen.ts';
import { invalidateTaggedQueries } from '../helpers/queryUtil.ts';

export const useSmartCollections = () => {
  return useSuspenseQuery({
    ...getApiSmartCollectionsOptions(),
  });
};

export const useSmartCollection = (id: string) => {
  return useSuspenseQuery({
    ...getApiSmartCollectionsByIdOptions({
      path: {
        id,
      },
    }),
  });
};

type MutationCallbacks = {
  onSuccess?: () => void;
};

export const useCreateSmartCollection = (callbacks?: MutationCallbacks) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  return useMutation({
    ...postApiSmartCollectionsMutation(),
    onSuccess: (vars) => {
      const name = vars.name;
      snackbar.enqueueSnackbar({
        variant: 'success',
        message: t`Successfully created Smart Collection "${name}"`,
      });
      queryClient
        .invalidateQueries({
          predicate: invalidateTaggedQueries('Smart Collections'),
        })
        .catch(console.error)
        .finally(() => callbacks?.onSuccess?.());
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Error saving new Smart Collection. Check server logs and browser console for details.`,
      });
    },
  });
};

export const useUpdateSmartCollection = (opts?: MutationCallbacks) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  return useMutation({
    ...putApiSmartCollectionsByIdMutation(),
    onSuccess: (vars) => {
      const name = vars.name;
      snackbar.enqueueSnackbar({
        variant: 'success',
        message: t`Successfully updated Smart Collection "${name}"`,
      });
      queryClient
        .invalidateQueries({
          predicate: invalidateTaggedQueries('Smart Collections'),
        })
        .catch(console.error)
        .finally(() => opts?.onSuccess?.());
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Error updating Smart Collection. Check server logs and browser console for details.`,
      });
    },
  });
};

export const useDeleteSmartCollection = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  return useMutation({
    ...deleteApiSmartCollectionsByIdMutation(),
    onSuccess: () => {
      snackbar.enqueueSnackbar({
        variant: 'success',
        message: t`Successfully deleted Smart Collection`,
      });
      queryClient
        .invalidateQueries({
          predicate: invalidateTaggedQueries('Smart Collections'),
        })
        .catch(console.error);
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Error deleting Smart Collection. Check server logs and browser console for details.`,
      });
    },
  });
};
