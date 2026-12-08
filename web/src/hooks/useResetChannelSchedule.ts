import { useMutation, useQueryClient } from '@tanstack/react-query';
import { resetChannelScheduleMutation } from '../generated/@tanstack/react-query.gen.ts';
import { invalidateTaggedQueries } from '../helpers/queryUtil.ts';

export const useResetChannelSchedule = (
  opts?: ReturnType<typeof resetChannelScheduleMutation>,
) => {
  const queryClient = useQueryClient();
  return useMutation({
    ...resetChannelScheduleMutation(),
    onSuccess: async (...args) => {
      await queryClient.invalidateQueries({
        predicate: invalidateTaggedQueries('Channels'),
      });

      if (opts?.onSuccess) {
        await opts.onSuccess(...args);
      }
    },
    onError: opts?.onError,
  });
};
