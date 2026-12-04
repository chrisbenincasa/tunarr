import NewRemoteSourcePage from '@/pages/library/NewRemoteSourcePage.tsx';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/library/remote-sources_/new')({
  component: NewRemoteSourcePage,
});
