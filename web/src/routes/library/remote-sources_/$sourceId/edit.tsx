import { remoteProgramQuery } from '@/hooks/useRemotePrograms.ts';
import EditRemoteSourcePage from '@/pages/library/EditRemoteSourcePage.tsx';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/library/remote-sources_/$sourceId/edit')(
  {
    loader: ({ context: { queryClient }, params: { sourceId } }) =>
      queryClient.ensureQueryData(remoteProgramQuery(sourceId)),
    component: EditRemoteSourcePage,
  },
);
