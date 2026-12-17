import {
  useRemoteStreamToolsStatus,
  useUpdateRemoteStreamTools,
} from '@/hooks/useRemotePrograms.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  Button,
  Chip,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useSnackbar } from 'notistack';
import { Controller, useForm } from 'react-hook-form';

type ToolPathsFormData = {
  streamlinkExecutablePath: string;
  ytDlpExecutablePath: string;
};

export function RemoteStreamToolsStatus() {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const { data, isPending } = useRemoteStreamToolsStatus();
  const updateTools = useUpdateRemoteStreamTools();

  const streamlinkEnvOverride = Boolean(data?.streamlink.envOverride);
  const ytDlpEnvOverride = Boolean(data?.ytDlp.envOverride);

  const {
    control,
    handleSubmit,
    formState: { isDirty },
  } = useForm<ToolPathsFormData>({
    values: {
      streamlinkExecutablePath: data?.streamlink.configuredPath ?? '',
      ytDlpExecutablePath: data?.ytDlp.configuredPath ?? '',
    },
  });

  const onSave = (values: ToolPathsFormData) => {
    const body: {
      streamlinkExecutablePath?: string | null;
      ytDlpExecutablePath?: string | null;
    } = {};

    if (!streamlinkEnvOverride) {
      body.streamlinkExecutablePath =
        values.streamlinkExecutablePath.trim() || null;
    }
    if (!ytDlpEnvOverride) {
      body.ytDlpExecutablePath = values.ytDlpExecutablePath.trim() || null;
    }

    updateTools.mutate(
      { body },
      {
        onSuccess: () => {
          snackbar.enqueueSnackbar(t`Remote stream tool settings updated`, {
            variant: 'success',
          });
        },
        onError: (err) => {
          snackbar.enqueueSnackbar(
            err instanceof Error
              ? err.message
              : t`Failed to update remote stream tool settings`,
            { variant: 'error' },
          );
        },
      },
    );
  };

  const onRedetect = () => {
    updateTools.mutate(
      { body: {} },
      {
        onSuccess: () => {
          snackbar.enqueueSnackbar(t`Re-detected remote stream tools`, {
            variant: 'success',
          });
        },
        onError: (err) => {
          snackbar.enqueueSnackbar(
            err instanceof Error
              ? err.message
              : t`Failed to re-detect remote stream tools`,
            { variant: 'error' },
          );
        },
      },
    );
  };

  return (
    <Box component="form" onSubmit={handleSubmit(onSave)}>
      <Typography variant="h5" sx={{ mb: 1 }}>
        <Trans>Remote Stream Tools</Trans>
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        <Trans>
          External tools used for Streamlink and yt-dlp remote stream sources.
          Raw HTTP/HLS/DASH streams work without either tool. Leave paths empty
          to auto-detect from the server PATH.
        </Trans>
      </Typography>
      {isPending ? (
        <Skeleton variant="rectangular" height={140} />
      ) : (
        <Stack spacing={2.5} sx={{ maxWidth: 640 }}>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                Streamlink
              </Typography>
              <Chip
                size="small"
                color={data?.streamlink.available ? 'success' : 'default'}
                label={
                  data?.streamlink.available
                    ? (data.streamlink.version ?? t`Installed`)
                    : t`Not found`
                }
              />
              {data?.streamlink.available &&
                data.streamlink.executablePath &&
                !data.streamlink.configuredPath && (
                  <Typography variant="caption" color="text.secondary">
                    {data.streamlink.executablePath}
                  </Typography>
                )}
            </Stack>
            <Controller
              control={control}
              name="streamlinkExecutablePath"
              render={({ field }) => (
                <TextField
                  {...field}
                  size="small"
                  fullWidth
                  label={t`Streamlink Executable Path`}
                  placeholder={t`Auto-detect from PATH`}
                  disabled={streamlinkEnvOverride || updateTools.isPending}
                  error={Boolean(
                    data?.streamlink.configuredPath &&
                      !data.streamlink.available,
                  )}
                  helperText={
                    streamlinkEnvOverride
                      ? t`Overridden by TUNARR_STREAMLINK_PATH environment variable.`
                      : data?.streamlink.configuredPath &&
                          !data.streamlink.available
                        ? t`Could not run streamlink at this path. Check that the executable exists and is runnable.`
                        : t`Optional custom path to the streamlink executable (for non-Docker installs).`
                  }
                />
              )}
            />
          </Stack>

          <Stack spacing={1}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                yt-dlp
              </Typography>
              <Chip
                size="small"
                color={data?.ytDlp.available ? 'success' : 'default'}
                label={
                  data?.ytDlp.available
                    ? (data.ytDlp.version ?? t`Installed`)
                    : t`Not found`
                }
              />
              {data?.ytDlp.available &&
                data.ytDlp.executablePath &&
                !data.ytDlp.configuredPath && (
                  <Typography variant="caption" color="text.secondary">
                    {data.ytDlp.executablePath}
                  </Typography>
                )}
            </Stack>
            <Controller
              control={control}
              name="ytDlpExecutablePath"
              render={({ field }) => (
                <TextField
                  {...field}
                  size="small"
                  fullWidth
                  label={t`yt-dlp Executable Path`}
                  placeholder={t`Auto-detect from PATH`}
                  disabled={ytDlpEnvOverride || updateTools.isPending}
                  error={Boolean(
                    data?.ytDlp.configuredPath && !data.ytDlp.available,
                  )}
                  helperText={
                    ytDlpEnvOverride
                      ? t`Overridden by TUNARR_YT_DLP_PATH environment variable.`
                      : data?.ytDlp.configuredPath && !data.ytDlp.available
                        ? t`Could not run yt-dlp at this path. Check that the executable exists and is runnable.`
                        : t`Optional custom path to the yt-dlp executable (for non-Docker installs).`
                  }
                />
              )}
            />
          </Stack>

          <Stack direction="row" spacing={1.5} justifyContent="flex-end">
            <Button
              variant="outlined"
              disabled={updateTools.isPending}
              onClick={onRedetect}
            >
              <Trans>Re-detect</Trans>
            </Button>
            <Button
              type="submit"
              variant="contained"
              disabled={!isDirty || updateTools.isPending}
            >
              <Trans>Save</Trans>
            </Button>
          </Stack>
        </Stack>
      )}
    </Box>
  );
}
