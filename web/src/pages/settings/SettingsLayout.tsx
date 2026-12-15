import { Trans } from '@lingui/react/macro';
import { Box, LinearProgress, Paper, Typography } from '@mui/material';
import { Outlet, useMatches } from '@tanstack/react-router';
import { Suspense } from 'react';

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    // Rebuilt settings pages draw their own heading and cards, so the layout
    // leaves out its Settings heading and Paper for them.
    rebuiltSettingsPage?: boolean;
  }
}

export function SettingsLayout() {
  const rebuilt = useMatches({
    select: (matches) =>
      matches.some((match) => match.staticData.rebuiltSettingsPage === true),
  });

  if (rebuilt) {
    return (
      <Suspense fallback={<LinearProgress />}>
        <Outlet />
      </Suspense>
    );
  }

  return (
    <Box>
      <Typography variant="h3" mb={2}>
        <Trans>Settings</Trans>
      </Typography>
      <Paper sx={{ p: [1, 2] }}>
        <Box sx={{ py: [1, 2] }}>
          <Suspense fallback={<LinearProgress />}>
            <Outlet />
          </Suspense>
        </Box>
      </Paper>
    </Box>
  );
}
