import { DeleteConfirmationDialog } from '@/components/DeleteConfirmationDialog.tsx';
import {
  RouterButtonLink,
  RouterIconButtonLink,
} from '@/components/base/RouterButtonLink.tsx';
import { DataTable } from '@/components/ui/table/DataTable.tsx';
import { actionsColumn } from '@/components/ui/table/columns.tsx';
import {
  createAppColumnHelper,
  useTunarrTable,
} from '@/components/ui/table/tunarrTable.ts';
import {
  deleteApiRemoteProgramsByIdMutation,
  getApiRemoteProgramsQueryKey,
  postApiRemoteProgramsByIdProbeMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { betterHumanize } from '@/helpers/dayjs.ts';
import { useRemotePrograms } from '@/hooks/useRemotePrograms.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Add, Delete, Edit, Troubleshoot } from '@mui/icons-material';
import {
  Alert,
  Box,
  Chip,
  IconButton,
  LinearProgress,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { RemoteProgram } from '@tunarr/types';
import dayjs from 'dayjs';
import { useSnackbar } from 'notistack';
import { useMemo, useState } from 'react';

const columnHelper = createAppColumnHelper<RemoteProgram>();

export default function RemoteSourcesPage() {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const { data, isPending } = useRemotePrograms(1, 200);
  const [deleteTarget, setDeleteTarget] = useState<RemoteProgram | null>(null);

  const deleteMutation = useMutation({
    ...deleteApiRemoteProgramsByIdMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: getApiRemoteProgramsQueryKey(),
      });
      snackbar.enqueueSnackbar(t`Remote stream deleted`, {
        variant: 'success',
      });
    },
    onError: (err) => {
      snackbar.enqueueSnackbar(
        err instanceof Error ? err.message : t`Failed to delete remote stream`,
        { variant: 'error' },
      );
    },
  });

  const probeMutation = useMutation({
    ...postApiRemoteProgramsByIdProbeMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: getApiRemoteProgramsQueryKey(),
      });
      snackbar.enqueueSnackbar(t`Stream probed successfully`, {
        variant: 'success',
      });
    },
    onError: (err) => {
      snackbar.enqueueSnackbar(
        err instanceof Error ? err.message : t`Failed to probe stream`,
        { variant: 'error' },
      );
    },
  });

  const items = useMemo(() => data?.result ?? [], [data?.result]);

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('title', {
          header: t`Title`,
          cell: ({ getValue }) => (
            <Box component="span" sx={{ fontWeight: 600 }}>
              {getValue()}
            </Box>
          ),
        }),
        columnHelper.accessor('streamUrl', {
          header: t`Stream URL`,
          cell: ({ getValue }) => (
            <Box
              component="span"
              sx={{
                display: 'inline-block',
                maxWidth: 280,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {getValue()}
            </Box>
          ),
        }),
        columnHelper.accessor('provider', {
          header: t`Provider`,
          cell: ({ getValue }) => <Chip label={getValue()} size="small" />,
        }),
        columnHelper.accessor('durationBehavior', {
          header: t`Behavior`,
          cell: ({ getValue }) => (
            <Chip label={getValue()} size="small" variant="outlined" />
          ),
        }),
        columnHelper.accessor('durationMs', {
          header: t`Duration`,
          cell: ({ getValue }) => betterHumanize(dayjs.duration(getValue())),
        }),
        columnHelper.accessor('lastProbeAt', {
          header: t`Last Probed`,
          cell: ({ getValue }) => {
            const ts = getValue();
            return ts ? dayjs(ts).format('YYYY-MM-DD HH:mm') : '—';
          },
        }),
        actionsColumn<RemoteProgram>({
          render: ({ original: item }) => (
            <>
              <Tooltip title={t`Probe stream`}>
                <IconButton
                  size="small"
                  aria-label={t`Probe stream`}
                  disabled={probeMutation.isPending}
                  onClick={() =>
                    probeMutation.mutate({ path: { id: item.id } })
                  }
                >
                  <Troubleshoot fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title={t`Edit`}>
                <RouterIconButtonLink
                  size="small"
                  aria-label={t`Edit`}
                  to="/library/remote-sources/$sourceId/edit"
                  params={{ sourceId: item.id }}
                >
                  <Edit fontSize="small" />
                </RouterIconButtonLink>
              </Tooltip>
              <Tooltip title={t`Delete`}>
                <IconButton
                  size="small"
                  aria-label={t`Delete`}
                  disabled={deleteMutation.isPending}
                  onClick={() => setDeleteTarget(item)}
                >
                  <Delete fontSize="small" />
                </IconButton>
              </Tooltip>
            </>
          ),
        }),
      ]),
    [t, probeMutation, deleteMutation],
  );

  const table = useTunarrTable({
    columns,
    data: items,
    getRowId: (item) => item.id,
  });

  return (
    <Box>
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="center"
        sx={{ mb: 2 }}
      >
        <Box>
          <Typography variant="h4">
            <Trans>Remote Streams</Trans>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            <Trans>
              Manage remote HTTP, yt-dlp, and Streamlink sources for ErsatzTV
              next channels.
            </Trans>
          </Typography>
        </Box>
        <RouterButtonLink
          to="/library/remote-sources/new"
          variant="contained"
          startIcon={<Add />}
        >
          <Trans>New Remote Stream</Trans>
        </RouterButtonLink>
      </Stack>

      {isPending && <LinearProgress sx={{ mb: 2 }} />}

      {!isPending && items.length === 0 ? (
        <Alert severity="info">
          <Trans>
            No remote streams yet. Click &ldquo;New Remote Stream&rdquo; to add
            a URL, YouTube video, or live stream.
          </Trans>
        </Alert>
      ) : (
        <DataTable table={table} />
      )}

      <DeleteConfirmationDialog
        open={!!deleteTarget}
        title={t`Delete Remote Stream?`}
        body={
          deleteTarget
            ? t`Delete "${deleteTarget.title}"? This will permanently remove the stream and remove it from any channel lineups that reference it.`
            : undefined
        }
        onConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate({ path: { id: deleteTarget.id } });
          }
        }}
        onClose={() => setDeleteTarget(null)}
      />
    </Box>
  );
}
