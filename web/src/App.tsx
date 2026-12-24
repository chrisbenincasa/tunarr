import { Trans } from '@lingui/react/macro';
import CssBaseline from '@mui/material/CssBaseline';
import { Outlet } from '@tanstack/react-router';
import React from 'react';
import './App.css';
import { RouterLink } from './components/base/RouterLink.tsx';
import { FfmpegErrorAlert } from './components/settings/ffmpeg/FfmpegErrorAlert.tsx';
import { NewMediaSourceLibrariesPrompt } from './components/settings/media_source/NewMediaSourceLibrariesPrompt.tsx';
import { AppShellContainer } from './components/shell/AppShellContainer.tsx';
import { useQueryErrorSnackbar } from './hooks/useQueryErrorSnackbar.tsx';
import { useServerEventsSnackbar } from './hooks/useServerEvents.ts';
import { useVersion } from './hooks/useVersion.tsx';
export function Root({ children }: { children?: React.ReactNode }) {
  useServerEventsSnackbar();
  useQueryErrorSnackbar();

  const { data: version } = useVersion();

  return (
    <>
      <CssBaseline />
      <AppShellContainer>
        <FfmpegErrorAlert error={version?.ffmpegError} />
        {children ?? <Outlet />}
        <NewMediaSourceLibrariesPrompt />
      </AppShellContainer>
    </>
  );
}

export default function App() {
  return (
    <>
      <RouterLink to={'/channels'}>
        <Trans>Channels</Trans>
      </RouterLink>
    </>
  );
}
