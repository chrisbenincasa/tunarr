import { LinearProgress } from '@mui/material';
import { Outlet } from '@tanstack/react-router';
import { Suspense } from 'react';

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    // Deprecated: kept optional so in-flight settings PRs don't conflict.
    rebuiltSettingsPage?: boolean;
  }
}

export function SettingsLayout() {
  return (
    <Suspense fallback={<LinearProgress />}>
      <Outlet />
    </Suspense>
  );
}
