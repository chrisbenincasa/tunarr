import { StoryRouter } from '@/components/ui/patterns/AppShell/storyComponents.tsx';
import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import {
  getApiFfmpegSettingsQueryKey,
  getApiSystemStateQueryKey,
  getApiVersionQueryKey,
} from '@/generated/@tanstack/react-query.gen.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import type { FfmpegSettings } from '@tunarr/types';
import { defaultFfmpegSettings } from '@tunarr/types';
import type { VersionApiResponse } from '@tunarr/types/api';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import FfmpegSettingsPage from './FfmpegSettingsPage.tsx';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  dirty: vi.fn(),
}));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Gen>()),
  putApiFfmpegSettingsMutation: () => ({
    mutationFn: (vars: { body: FfmpegSettings }) => {
      mocks.save(vars);
      return Promise.resolve(vars.body);
    },
  }),
}));

vi.mock('@/components/settings/UnsavedNavigationAlert.tsx', () => ({
  default: ({ isDirty }: { isDirty: boolean }) => {
    mocks.dirty(isDirty);
    return null;
  },
}));

vi.mock('@/components/settings/general/RemoteStreamToolsStatus.tsx', () => ({
  RemoteStreamToolsStatus: () => <div>Remote tools panel</div>,
}));

vi.stubGlobal('__TUNARR_VERSION__', 'v1.0.0');

const baseSettings: FfmpegSettings = {
  ...defaultFfmpegSettings,
  ffmpegExecutablePath: '/usr/local/bin/ffmpeg',
  ffprobeExecutablePath: '/usr/local/bin/ffprobe',
};

const renderPage = (
  isInContainer = false,
  settings = baseSettings,
  ffmpegVersion = '7.1.1',
  ffmpegError?: VersionApiResponse['ffmpegError'],
) =>
  renderWithProviders(
    <StoryRouter path="/settings/ffmpeg">
      <FfmpegSettingsPage />
    </StoryRouter>,
    {
      queryClient: seededQueryClient([
        [getApiFfmpegSettingsQueryKey(), settings],
        [getApiSystemStateQueryKey(), { isInContainer }],
        [
          getApiVersionQueryKey(),
          { tunarr: 'v1.0.0', ffmpeg: ffmpegVersion, ffmpegError },
        ],
      ]),
    },
  );

const lastDirty = () => mocks.dirty.mock.calls.at(-1)?.[0] as boolean;

describe('FfmpegSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('hides executable paths when running in a container', async () => {
    renderPage(true);

    expect(
      await screen.findByLabelText('Transcode Folder'),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText('FFmpeg Executable'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('FFprobe Executable'),
    ).not.toBeInTheDocument();
  });

  test('edits across tabs save together and clear dirty state', async () => {
    const { user } = renderPage();

    const transcodeDir = await screen.findByLabelText('Transcode Folder');
    await user.type(transcodeDir, '/tmp/tunarr');

    await user.click(screen.getByRole('tab', { name: 'Logging' }));
    await user.click(screen.getByRole('button', { name: 'File' }));

    await user.click(screen.getByRole('tab', { name: 'Subtitles' }));
    await user.click(screen.getByLabelText('Extract Embedded Subtitles'));

    expect(screen.getByRole('status')).toHaveTextContent(
      '3 unsaved changes on 3 tabs',
    );
    expect(lastDirty()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const body = (mocks.save.mock.calls[0]?.[0] as { body: FfmpegSettings })
      .body;
    expect(body).toMatchObject({
      transcodeDirectory: '/tmp/tunarr',
      enableLogging: false,
      enableFileLogging: true,
      enableSubtitleExtraction: true,
    });

    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Unsaved changes' }),
      ).toBeNull(),
    );
    expect(lastDirty()).toBe(false);
  });

  test('Restore defaults stages default values without saving', async () => {
    const { user } = renderPage();

    await user.click(
      await screen.findByRole('button', { name: 'Restore defaults' }),
    );
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getByLabelText('FFmpeg Executable')).toHaveValue(
      defaultFfmpegSettings.ffmpegExecutablePath,
    );
    expect(lastDirty()).toBe(true);
  });

  test('Reset after Restore defaults puts the saved values back', async () => {
    const { user } = renderPage();

    await user.click(
      await screen.findByRole('button', { name: 'Restore defaults' }),
    );
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    expect(screen.getByLabelText('FFmpeg Executable')).toHaveValue(
      baseSettings.ffmpegExecutablePath,
    );
    expect(lastDirty()).toBe(false);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  test('saving keeps settings the page does not show', async () => {
    const { user } = renderPage(false, {
      ...baseSettings,
      scalingAlgorithm: 'lanczos',
      deinterlaceFilter: 'yadif=1',
    });

    await user.type(
      await screen.findByLabelText('Transcode Folder'),
      '/tmp/tunarr',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(
      (mocks.save.mock.calls[0]?.[0] as { body: FfmpegSettings }).body,
    ).toMatchObject({
      transcodeDirectory: '/tmp/tunarr',
      scalingAlgorithm: 'lanczos',
      deinterlaceFilter: 'yadif=1',
    });
  });

  test('shows the remote tools panel on its own tab', async () => {
    const { user } = renderPage();

    await user.click(await screen.findByRole('tab', { name: 'Remote tools' }));

    expect(screen.getByText('Remote tools panel')).toBeVisible();
  });

  test('reports the ffmpeg version it found', async () => {
    renderPage();
    expect(await screen.findByText('Found ffmpeg 7.1.1')).toBeInTheDocument();
  });

  test('says ffmpeg was found but could not run', async () => {
    renderPage(false, baseSettings, 'unknown', {
      reason: 'failed_to_run',
      message: 'spawn EACCES',
    });
    expect(
      await screen.findByText(
        'Found ffmpeg, but could not run it: spawn EACCES',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/not found/)).not.toBeInTheDocument();
  });

  test('says when ffmpeg runs but its version is unreadable', async () => {
    renderPage(false, baseSettings, 'unknown');
    expect(
      await screen.findByText('Found ffmpeg, but could not read its version'),
    ).toBeInTheDocument();
  });

  test('says ffmpeg was not found when the file is missing', async () => {
    renderPage(false, baseSettings, 'unknown', {
      reason: 'not_found',
      message: 'spawn ENOENT',
    });
    expect(
      await screen.findByText('FFmpeg not found at this path'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Found ffmpeg/)).not.toBeInTheDocument();
  });

  test('invalid log retention count blocks Save and marks Logging tab', async () => {
    const { user } = renderPage();

    await user.click(await screen.findByRole('tab', { name: 'Logging' }));
    const keep = screen.getByLabelText('Log Files to Keep');
    await user.clear(keep);
    await user.type(keep, '0');

    expect(
      screen.getByRole('tab', { name: /Logging has an error/ }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('every label with a for target points at a control on every tab', async () => {
    const { user } = renderPage();

    for (const tab of ['General', 'Logging', 'Subtitles']) {
      await user.click(
        await screen.findByRole('tab', { name: new RegExp(tab) }),
      );
      for (const label of document.querySelectorAll('label[for]')) {
        const target = label.getAttribute('for') ?? '';
        expect(
          document.getElementById(target),
          `${tab}: "${label.textContent}"`,
        ).not.toBeNull();
      }
    }
  });
});
