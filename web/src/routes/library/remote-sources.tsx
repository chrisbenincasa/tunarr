import { remoteProgramsQuery } from '@/hooks/useRemotePrograms.ts';
import RemoteSourcesPage from '@/pages/library/RemoteSourcesPage.tsx';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/library/remote-sources')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(remoteProgramsQuery(1, 200)),
  component: RemoteSourcesPage,
});
