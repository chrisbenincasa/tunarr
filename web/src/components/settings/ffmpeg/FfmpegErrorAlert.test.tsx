import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import { renderWithProviders, screen } from '@/test/utils';
import type { VersionApiResponse } from '@tunarr/types/api';
import { describe, expect, test } from 'vitest';
import { FfmpegErrorAlert } from './FfmpegErrorAlert.tsx';

const renderAlert = (error: VersionApiResponse['ffmpegError']) =>
  renderWithProviders(
    <StoryRouter path="/">
      <div>Page</div>
      <FfmpegErrorAlert error={error} />
    </StoryRouter>,
  );

describe('FfmpegErrorAlert', () => {
  test('says ffmpeg was not found when the file is missing', async () => {
    renderAlert({ reason: 'not_found', message: 'spawn ffmpeg ENOENT' });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'FFmpeg not found',
    );
  });

  test('says ffmpeg could not run and shows the error', async () => {
    renderAlert({
      reason: 'failed_to_run',
      message: 'spawn /usr/bin/ffmpeg EACCES',
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('found FFmpeg but could not run it');
    expect(alert).toHaveTextContent('spawn /usr/bin/ffmpeg EACCES');
    expect(alert).not.toHaveTextContent('FFmpeg not found');
  });

  test('renders nothing without an error', async () => {
    renderAlert(undefined);

    expect(await screen.findByText('Page')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
