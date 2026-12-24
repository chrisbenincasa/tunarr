import { RouterButtonLink } from '@/components/base/RouterButtonLink.tsx';
import { Trans } from '@lingui/react/macro';
import { Alert } from '@mui/material';
import type { VersionApiResponse } from '@tunarr/types/api';

type Props = {
  error: VersionApiResponse['ffmpegError'];
};

export const FfmpegErrorAlert = ({ error }: Props) => {
  if (!error) {
    return null;
  }

  return (
    <Alert
      variant="filled"
      severity="error"
      sx={{ mb: 2, display: 'flex', flexGrow: 1, width: '100%' }}
      action={
        <RouterButtonLink
          to={'/settings/ffmpeg'}
          size="small"
          sx={{
            color: 'inherit',
          }}
        >
          <Trans>Fix</Trans>
        </RouterButtonLink>
      }
    >
      {error.reason === 'not_found' ? (
        <Trans>
          FFmpeg not found. For all features to work, we recommend installing
          FFmpeg 9.1 (such as the ErsatzTV-ffmpeg build), or updating your
          FFmpeg executable path in settings.
        </Trans>
      ) : (
        <Trans>
          Tunarr found FFmpeg but could not run it. Check that the file is
          executable and built for this system. Error: {error.message}
        </Trans>
      )}
    </Alert>
  );
};
