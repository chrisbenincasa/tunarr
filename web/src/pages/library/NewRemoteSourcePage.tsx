import { RemoteSourceForm } from '@/components/remote_sources/RemoteSourceForm.tsx';
import {
  getApiRemoteProgramsQueryKey,
  postApiRemoteProgramsMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { Trans } from '@lingui/react/macro';
import { Box, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

export default function NewRemoteSourcePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const createMutation = useMutation({
    ...postApiRemoteProgramsMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: getApiRemoteProgramsQueryKey(),
      });
      await navigate({ to: '/library/remote-sources' });
    },
  });

  return (
    <Box>
      <Typography variant="h4" sx={{ mb: 2 }}>
        <Trans>New Remote Stream</Trans>
      </Typography>
      <RemoteSourceForm
        submitting={createMutation.isPending}
        errorMessage={
          createMutation.error instanceof Error
            ? createMutation.error.message
            : undefined
        }
        onSubmit={(values) => createMutation.mutate({ body: values })}
        onCancel={() => void navigate({ to: '/library/remote-sources' })}
      />
    </Box>
  );
}
