import { useRemoteStreamToolsStatus } from '@/hooks/useRemotePrograms.ts';
import { Trans } from '@lingui/react/macro';
import { Box, Chip, Skeleton, Stack, Typography } from '@mui/material';

export function RemoteStreamToolsStatus() {
  const { data, isPending } = useRemoteStreamToolsStatus();

  return (
    <Box>
      <Typography variant="h6" sx={{ mb: 1 }}>
        <Trans>Remote Stream Tools</Trans>
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        <Trans>
          External tools detected on the server PATH for yt-dlp and Streamlink
          remote stream sources. Raw HTTP/HLS/DASH streams work without either
          tool.
        </Trans>
      </Typography>
      {isPending ? (
        <Skeleton variant="rectangular" height={56} />
      ) : (
        <Stack spacing={1}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Typography variant="body2" sx={{ minWidth: 100 }}>
              Streamlink
            </Typography>
            <Chip
              size="small"
              color={data?.streamlink.available ? 'success' : 'default'}
              label={
                data?.streamlink.available
                  ? (data.streamlink.version ?? 'Installed')
                  : 'Not found'
              }
            />
          </Stack>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Typography variant="body2" sx={{ minWidth: 100 }}>
              yt-dlp
            </Typography>
            <Chip
              size="small"
              color={data?.ytDlp.available ? 'success' : 'default'}
              label={
                data?.ytDlp.available
                  ? (data.ytDlp.version ?? 'Installed')
                  : 'Not found'
              }
            />
          </Stack>
        </Stack>
      )}
    </Box>
  );
}
