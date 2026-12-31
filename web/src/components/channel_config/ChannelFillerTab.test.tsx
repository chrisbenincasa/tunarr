import { useFormStatus } from '@/components/ui/patterns/Form';
import { act, fireEvent, renderWithProviders, screen } from '@/test/utils';
import type { Channel, FillerList } from '@tunarr/types';
import { useState } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ChannelFillerTab } from './ChannelFillerTab.tsx';
import {
  type ChannelFormApi,
  type ChannelFormValues,
  channelFormSections,
  toChannelFormValues,
  useChannelForm,
} from './channelForm.ts';

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

const fillerLists: FillerList[] = [
  { id: 'filler-1', name: 'Commercials', contentCount: 5 },
  { id: 'filler-2', name: 'Bumpers', contentCount: 3 },
  { id: 'filler-3', name: 'Trailers', contentCount: 4 },
];

const baseChannel: Channel = {
  id: 'channel-1',
  number: 1,
  name: 'Test Channel',
  duration: 0,
  startTime: 0,
  icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
  groupTitle: 'tunarr',
  stealth: false,
  disableFillerOverlay: false,
  guideMinimumDuration: 30000,
  offline: { mode: 'pic' },
  streamMode: 'hls',
  transcodeConfigId: 'tc-1',
  useEtvNext: false,
  onDemand: { enabled: false },
  programCount: 0,
  streamSelectionProfileId: null,
  fillerRepeatCooldown: 30000,
  fillerCollections: [],
};

function renderFillerTab(
  fillerCollections: NonNullable<Channel['fillerCollections']>,
) {
  const channel: Channel = {
    ...baseChannel,
    fillerCollections,
  };

  let formApi: ChannelFormApi | null = null;
  let dirty = false;

  const Wrapper = () => {
    const [defaultValues] = useState<ChannelFormValues>(() =>
      toChannelFormValues(channel),
    );
    const form = useChannelForm(
      defaultValues,
      { existingNumbers: [1], initialNumber: 1 },
      async () => {},
    );
    const status = useFormStatus(form, defaultValues, channelFormSections);
    formApi = form;
    dirty = status.changes > 0;

    return (
      <ChannelFillerTab
        form={form}
        status={status}
        isNew={false}
        backendUri=""
        fillerLists={fillerLists}
        onUploadImage={(_file, name) => Promise.resolve(`/images/${name}`)}
        onUploadAudio={(file) => Promise.resolve(`/audio/${file.name}`)}
        renderFallbackClip={() => null}
        renderKeptFallbackClip={() => null}
      />
    );
  };

  const utils = renderWithProviders(<Wrapper />);

  return {
    ...utils,
    isDirty: () => dirty,
    getForm: () => {
      if (!formApi) {
        throw new Error('Wrapper did not mount');
      }
      return formApi;
    },
  };
}

function mockSliderTrackRect(sliderInput: HTMLElement) {
  const sliderRoot = sliderInput.closest('.MuiSlider-root');
  if (!sliderRoot) {
    throw new Error('Could not find .MuiSlider-root ancestor');
  }
  vi.spyOn(sliderRoot, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 1000,
    bottom: 20,
    width: 1000,
    height: 20,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  return sliderRoot;
}

describe('ChannelFillerTab filler weights', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('normalizes incoming weights summing to > 100 on display without marking the form dirty', () => {
    const { getForm, isDirty } = renderFillerTab([
      { id: 'filler-1', weight: 65, cooldownSeconds: 30 },
      { id: 'filler-2', weight: 90, cooldownSeconds: 45 },
    ]);

    expect(screen.getByText('41.94%')).toBeInTheDocument();
    expect(screen.getByText('58.06%')).toBeInTheDocument();
    expect(isDirty()).toBe(false);
    // Raw form values stay untouched until the user edits them.
    expect(getForm().state.values.fillerCollections).toEqual([
      { id: 'filler-1', weight: 65, cooldownSeconds: 30 },
      { id: 'filler-2', weight: 90, cooldownSeconds: 45 },
    ]);
  });

  test('updates smoothly during drag without snapping back and commits normalized weights on release', () => {
    vi.useFakeTimers();
    try {
      const { getForm, isDirty } = renderFillerTab([
        { id: 'filler-1', weight: 65, cooldownSeconds: 30 },
        { id: 'filler-2', weight: 90, cooldownSeconds: 45 },
      ]);

      const sliders = screen.getAllByRole('slider');
      const sliderRoot = mockSliderTrackRect(sliders[0]);

      // Start drag at 50%, move to 60%, then 70% while advancing timers mid-drag.
      fireEvent.mouseDown(sliderRoot, {
        buttons: 1,
        clientX: 500,
        clientY: 10,
      });
      expect(screen.getAllByText('50%')).toHaveLength(2);
      expect(isDirty()).toBe(false);

      act(() => {
        vi.advanceTimersByTime(60);
      });
      fireEvent.mouseMove(document, { buttons: 1, clientX: 600, clientY: 10 });
      expect(screen.getByText('60%')).toBeInTheDocument();
      expect(screen.getByText('40%')).toBeInTheDocument();

      // Advance past the old 100ms debounce window; slider must NOT snap back to 50%.
      act(() => {
        vi.advanceTimersByTime(120);
      });
      expect(screen.getByText('60%')).toBeInTheDocument();
      expect(screen.getByText('40%')).toBeInTheDocument();

      fireEvent.mouseMove(document, { buttons: 1, clientX: 700, clientY: 10 });
      expect(screen.getByText('70%')).toBeInTheDocument();
      expect(screen.getByText('30%')).toBeInTheDocument();

      // Release commits the normalized weights to the form and preserves cooldownSeconds.
      fireEvent.mouseUp(document, { clientX: 700, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(200);
      });

      expect(screen.getByText('70%')).toBeInTheDocument();
      expect(screen.getByText('30%')).toBeInTheDocument();
      expect(getForm().state.values.fillerCollections).toEqual([
        { id: 'filler-1', weight: 70, cooldownSeconds: 30 },
        { id: 'filler-2', weight: 30, cooldownSeconds: 45 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('single click on slider track commits without reverting', () => {
    vi.useFakeTimers();
    try {
      const { getForm } = renderFillerTab([
        { id: 'filler-1', weight: 50, cooldownSeconds: 30 },
        { id: 'filler-2', weight: 50, cooldownSeconds: 60 },
      ]);

      const sliders = screen.getAllByRole('slider');
      const sliderRoot = mockSliderTrackRect(sliders[0]);

      fireEvent.mouseDown(sliderRoot, {
        buttons: 1,
        clientX: 250,
        clientY: 10,
      });
      fireEvent.mouseUp(document, { clientX: 250, clientY: 10 });

      act(() => {
        vi.advanceTimersByTime(250);
      });

      expect(screen.getByText('25%')).toBeInTheDocument();
      expect(screen.getByText('75%')).toBeInTheDocument();
      expect(getForm().state.values.fillerCollections).toEqual([
        { id: 'filler-1', weight: 25, cooldownSeconds: 30 },
        { id: 'filler-2', weight: 75, cooldownSeconds: 60 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('re-seeds displayed slider weights when the form is reset', () => {
    const { getForm } = renderFillerTab([
      { id: 'filler-1', weight: 65, cooldownSeconds: 30 },
      { id: 'filler-2', weight: 90, cooldownSeconds: 45 },
    ]);

    const sliders = screen.getAllByRole('slider');
    const sliderRoot = mockSliderTrackRect(sliders[0]);

    fireEvent.mouseDown(sliderRoot, { buttons: 1, clientX: 800, clientY: 10 });
    fireEvent.mouseUp(document, { clientX: 800, clientY: 10 });

    expect(screen.getByText('80%')).toBeInTheDocument();
    expect(screen.getByText('20%')).toBeInTheDocument();

    fireEvent.blur(sliders[0]);
    act(() => {
      getForm().reset();
    });

    expect(screen.getByText('41.94%')).toBeInTheDocument();
    expect(screen.getByText('58.06%')).toBeInTheDocument();
  });

  test('adding a filler list with skewed weights produces non-negative weights summing to 100', async () => {
    const { user, getForm } = renderFillerTab([
      { id: 'filler-1', weight: 90, cooldownSeconds: 15 },
      { id: 'filler-2', weight: 10, cooldownSeconds: 45 },
    ]);

    await user.click(
      screen.getByRole('combobox', { name: 'Add a Filler List' }),
    );
    await user.click(screen.getByRole('option', { name: 'Trailers' }));

    expect(getForm().state.values.fillerCollections).toEqual([
      { id: 'filler-3', weight: 33.33, cooldownSeconds: 30 },
      { id: 'filler-1', weight: 60, cooldownSeconds: 15 },
      { id: 'filler-2', weight: 6.67, cooldownSeconds: 45 },
    ]);
  });

  test('removing a filler list redistributes remaining weights without mutating fields', async () => {
    const { user, getForm } = renderFillerTab([
      { id: 'filler-1', weight: 33.33, cooldownSeconds: 30 },
      { id: 'filler-2', weight: 60, cooldownSeconds: 15 },
      { id: 'filler-3', weight: 6.67, cooldownSeconds: 45 },
    ]);

    await user.click(
      screen.getByRole('button', { name: 'Remove Commercials' }),
    );

    expect(getForm().state.values.fillerCollections).toEqual([
      { id: 'filler-2', weight: 90, cooldownSeconds: 15 },
      { id: 'filler-3', weight: 10, cooldownSeconds: 45 },
    ]);
  });
});
