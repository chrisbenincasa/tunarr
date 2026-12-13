import { allRemoteProgramsQuery } from '@/hooks/useRemotePrograms.ts';
import RemoteSourcesPage from '@/pages/library/RemoteSourcesPage.tsx';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/library/remote-sources')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(allRemoteProgramsQuery()),
  component: RemoteSourcesPage,
});
