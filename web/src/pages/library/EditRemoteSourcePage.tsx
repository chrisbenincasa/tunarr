import { RemoteSourceForm } from '@/components/remote_sources/RemoteSourceForm.tsx';
import {
  getApiRemoteProgramsByIdQueryKey,
  getApiRemoteProgramsQueryKey,
  putApiRemoteProgramsByIdMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { useRemoteProgram } from '@/hooks/useRemotePrograms.ts';
import { Route } from '@/routes/library/remote-sources_/$sourceId/edit.tsx';
import { Trans } from '@lingui/react/macro';
import { Alert, Box, LinearProgress, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

export default function EditRemoteSourcePage() {
  const { sourceId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, isPending, error } = useRemoteProgram(sourceId);

  const updateMutation = useMutation({
    ...putApiRemoteProgramsByIdMutation(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getApiRemoteProgramsQueryKey(),
        }),
        queryClient.invalidateQueries({
          queryKey: getApiRemoteProgramsByIdQueryKey({
            path: { id: sourceId },
          }),
        }),
      ]);
      await navigate({ to: '/library/remote-sources' });
    },
  });

  if (isPending) {
    return <LinearProgress />;
  }

  if (error || !data) {
    return (
      <Alert severity="error">
        <Trans>Remote stream not found.</Trans>
      </Alert>
    );
  }

  return (
    <Box>
      <Typography variant="h4" sx={{ mb: 2 }}>
        <Trans>Edit Remote Stream</Trans>
      </Typography>
      <RemoteSourceForm
        initial={data}
        submitting={updateMutation.isPending}
        errorMessage={
          updateMutation.error instanceof Error
            ? updateMutation.error.message
            : undefined
        }
        onSubmit={(values) =>
          updateMutation.mutate({ path: { id: sourceId }, body: values })
        }
        onCancel={() => void navigate({ to: '/library/remote-sources' })}
      />
    </Box>
  );
}
