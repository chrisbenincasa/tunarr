import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import {
  getApiMediaSourcesQueryKey,
  getApiSystemHealthQueryKey,
  getApiSystemStateQueryKey,
  getChannelsQueryKey,
} from '@/generated/@tanstack/react-query.gen.ts';
import { renderWithProviders, screen, seededQueryClient } from '@/test/utils';
import type { HealthCheck } from '@tunarr/types';
import { describe, expect, test } from 'vitest';
import WelcomePage from './WelcomePage.tsx';

const renderPage = (isInContainer: boolean, ffmpegCheck: HealthCheck) =>
  renderWithProviders(
    <StoryRouter path="/welcome">
      <WelcomePage />
    </StoryRouter>,
    {
      queryClient: seededQueryClient([
        [getApiMediaSourcesQueryKey(), []],
        [getChannelsQueryKey(), []],
        [getApiSystemStateQueryKey(), { isInContainer }],
        [getApiSystemHealthQueryKey(), { FfmpegVersion: ffmpegCheck }],
      ]),
    },
  );

describe('WelcomePage FFmpeg step copy', () => {
  test('shows the recommended version copy in a container for info checks', async () => {
    renderPage(true, {
      type: 'info',
      context:
        'Found ffmpeg version 8.1.2. Tunarr recommends FFmpeg 9.1 (such as the ErsatzTV-ffmpeg build); other versions may not work as expected.',
    });

    expect(
      await screen.findByText(
        /Tunarr recommends FFmpeg 9\.1 \(such as the ErsatzTV-ffmpeg build\) to transcode streams\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Your container image includes it/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Found ffmpeg version 8\.1\.2/),
    ).toBeInTheDocument();
  });

  test('shows the container unavailable copy for error checks', async () => {
    renderPage(true, {
      type: 'error',
      context: "ffmpeg doesn't exist at configured path /usr/bin/ffmpeg.",
    });

    expect(
      await screen.findByText(
        /Your container image includes it, but Tunarr could not use it\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/ffmpeg doesn't exist at configured path/),
    ).toBeInTheDocument();
  });
});
