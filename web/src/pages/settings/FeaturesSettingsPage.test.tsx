import type * as Gen from '@/generated/@tanstack/react-query.gen.ts';
import { getApiSystemFeatureFlagsQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import type { GetApiSystemFeatureFlagsResponse } from '@/generated/types.gen.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
  waitFor,
} from '@/test/utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import FeaturesSettingsPage from './FeaturesSettingsPage.tsx';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  dirty: vi.fn(),
}));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Gen>()),
  putApiSystemFeatureFlagsMutation: () => ({
    mutationFn: (vars: { body: GetApiSystemFeatureFlagsResponse['flags'] }) => {
      mocks.save(vars);
      return Promise.resolve({ flags: vars.body });
    },
  }),
}));

vi.mock('@/components/settings/UnsavedNavigationAlert.tsx', () => ({
  default: ({ isDirty }: { isDirty: boolean }) => {
    mocks.dirty(isDirty);
    return null;
  },
}));

const featureFlagsData: GetApiSystemFeatureFlagsResponse = {
  flags: {
    proxyArtwork: false,
    tonemapEnabled: false,
    webvttSidecarEnabled: true,
    xmltvCreditImagesEnabled: false,
    ersatzTvNextEnabled: false,
    disableSearchSnapshotInBackup: false,
    disableVulkan: false,
    disableVaapiPad: false,
  },
  metadata: [
    {
      key: 'proxyArtwork',
      displayName: 'Proxy Artwork',
      description: 'Route artwork requests through the Tunarr server.',
      category: 'experimental',
      envOverride: false,
    },
    {
      key: 'webvttSidecarEnabled',
      displayName: 'WebVTT Sidecar Subtitles',
      description: 'Generate WebVTT subtitle sidecar files.',
      category: 'experimental',
      envOverride: true,
    },
    {
      key: 'disableVulkan',
      displayName: 'Disable Vulkan (NVIDIA)',
      description: 'Disable Vulkan-based processing.',
      category: 'escape-hatch',
      envOverride: false,
    },
  ],
};

const renderPage = () =>
  renderWithProviders(<FeaturesSettingsPage />, {
    queryClient: seededQueryClient([
      [getApiSystemFeatureFlagsQueryKey(), featureFlagsData],
    ]),
  });

const lastDirty = () => mocks.dirty.mock.calls.at(-1)?.[0] as boolean;

describe('FeaturesSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('renders env-locked flags as disabled with a tag', () => {
    renderPage();

    const envSwitch = screen.getByLabelText('WebVTT Sidecar Subtitles');
    expect(envSwitch).toBeDisabled();
    expect(envSwitch).toBeChecked();
    expect(screen.getByText('Set by environment variable')).toBeVisible();
  });

  test('toggling flags saves and returns to clean state', async () => {
    const { user } = renderPage();

    await user.click(screen.getByLabelText('Proxy Artwork'));
    await user.click(screen.getByLabelText('Disable Vulkan (NVIDIA)'));

    expect(screen.getByRole('status')).toHaveTextContent('2 unsaved changes');
    expect(lastDirty()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const body = (
      mocks.save.mock.calls[0]?.[0] as {
        body: GetApiSystemFeatureFlagsResponse['flags'];
      }
    ).body;
    expect(body.proxyArtwork).toBe(true);
    expect(body.disableVulkan).toBe(true);

    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Unsaved changes' }),
      ).toBeNull(),
    );
    expect(lastDirty()).toBe(false);
  });

  test('Reset reverts toggled flags', async () => {
    const { user } = renderPage();

    const toggle = screen.getByLabelText('Proxy Artwork');
    await user.click(toggle);
    expect(toggle).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(toggle).not.toBeChecked();
    expect(lastDirty()).toBe(false);
  });

  test('every label with a for target points at a control', () => {
    renderPage();
    for (const label of document.querySelectorAll('label[for]')) {
      const target = label.getAttribute('for') ?? '';
      expect(
        document.getElementById(target),
        `"${label.textContent}"`,
      ).not.toBeNull();
    }
  });
});
