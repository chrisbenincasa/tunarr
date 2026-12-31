import { getApiFillerListsQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import useStore from '@/store/index.ts';
import {
  act,
  fireEvent,
  renderWithProviders,
  screen,
  seededQueryClient,
} from '@/test/utils';
import type { Channel, FillerList, SaveableChannel } from '@tunarr/types';
import type { UseFormReturn } from 'react-hook-form';
import { FormProvider, useForm } from 'react-hook-form';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ChannelFlexConfig } from './ChannelFlexConfig.tsx';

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
  subtitlesEnabled: false,
  streamSelectionProfileId: null,
  fillerRepeatCooldown: 30,
  fillerCollections: [],
};

function renderFlexConfig(
  fillerCollections: NonNullable<Channel['fillerCollections']>,
) {
  const channel: Channel = {
    ...baseChannel,
    fillerCollections,
  };

  useStore.setState((state) => {
    state.channelEditor.currentEntity = channel;
  });

  let formMethods: UseFormReturn<SaveableChannel> | null = null;

  const FormWrapper = () => {
    const methods = useForm<SaveableChannel>({ defaultValues: channel });
    formMethods = methods;
    return (
      <FormProvider {...methods}>
        <ChannelFlexConfig />
      </FormProvider>
    );
  };

  const utils = renderWithProviders(<FormWrapper />, {
    queryClient: seededQueryClient([
      [getApiFillerListsQueryKey(), fillerLists],
    ]),
  });

  return {
    ...utils,
    getForm: () => {
      if (!formMethods) {
        throw new Error('FormWrapper did not mount');
      }
      return formMethods;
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

describe('ChannelFlexConfig filler weights', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('normalizes incoming weights summing to > 100 on display without marking the form dirty', () => {
    const { getForm } = renderFlexConfig([
      { id: 'filler-1', weight: 65, cooldownSeconds: 30 },
      { id: 'filler-2', weight: 90, cooldownSeconds: 45 },
    ]);

    expect(screen.getByText('41.94%')).toBeInTheDocument();
    expect(screen.getByText('58.06%')).toBeInTheDocument();
    expect(getForm().formState.isDirty).toBe(false);
    // Raw form values stay untouched until the user edits them.
    expect(getForm().getValues('fillerCollections')).toEqual([
      { id: 'filler-1', weight: 65, cooldownSeconds: 30 },
      { id: 'filler-2', weight: 90, cooldownSeconds: 45 },
    ]);
  });

  test('updates smoothly during drag without snapping back and commits normalized weights on release', () => {
    vi.useFakeTimers();
    try {
      const { getForm } = renderFlexConfig([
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
      expect(getForm().formState.isDirty).toBe(false);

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
      expect(getForm().getValues('fillerCollections')).toEqual([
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
      const { getForm } = renderFlexConfig([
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
      expect(getForm().getValues('fillerCollections')).toEqual([
        { id: 'filler-1', weight: 25, cooldownSeconds: 30 },
        { id: 'filler-2', weight: 75, cooldownSeconds: 60 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('re-seeds displayed slider weights when the form is reset', () => {
    const { getForm } = renderFlexConfig([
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
    const { user, getForm } = renderFlexConfig([
      { id: 'filler-1', weight: 90, cooldownSeconds: 15 },
      { id: 'filler-2', weight: 10, cooldownSeconds: 45 },
    ]);

    await user.click(screen.getByText('Add a Filler List'));
    await user.click(screen.getByRole('option', { name: 'Trailers' }));

    expect(getForm().getValues('fillerCollections')).toEqual([
      { id: 'filler-3', weight: 33.33, cooldownSeconds: 30 },
      { id: 'filler-1', weight: 60, cooldownSeconds: 15 },
      { id: 'filler-2', weight: 6.67, cooldownSeconds: 45 },
    ]);
  });

  test('removing a filler list redistributes remaining weights without mutating fields', async () => {
    const { user, getForm } = renderFlexConfig([
      { id: 'filler-1', weight: 33.33, cooldownSeconds: 30 },
      { id: 'filler-2', weight: 60, cooldownSeconds: 15 },
      { id: 'filler-3', weight: 6.67, cooldownSeconds: 45 },
    ]);

    const deleteButtons = screen.getAllByTestId('DeleteIcon');
    const deleteButton = deleteButtons[0].closest('button');
    if (!deleteButton) {
      throw new Error('Could not find delete button');
    }
    await user.click(deleteButton);

    expect(getForm().getValues('fillerCollections')).toEqual([
      { id: 'filler-2', weight: 90, cooldownSeconds: 15 },
      { id: 'filler-3', weight: 10, cooldownSeconds: 45 },
    ]);
  });
});
