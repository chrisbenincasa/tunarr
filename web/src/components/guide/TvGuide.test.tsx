import { renderWithProviders, screen } from '@/test/utils.tsx';
import type { Channel, ChannelLineup } from '@tunarr/types';
import dayjs from 'dayjs';
import isBetween from 'dayjs/plugin/isBetween';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { TvGuide } from './TvGuide.tsx';

dayjs.extend(isBetween);
dayjs.extend(localizedFormat);

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

const useMediaQueryMock = vi.fn<() => boolean>(() => false);

vi.mock('@mui/material', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mui/material')>();
  return {
    ...actual,
    useMediaQuery: () => useMediaQueryMock(),
  };
});

vi.mock('../../hooks/useServerEvents.ts', () => ({
  useServerEvents: () => ({
    addListener: vi.fn(() => 'listener-1'),
    removeListener: vi.fn(),
  }),
}));

const useTvGuidesMock = vi.fn();
vi.mock('../../hooks/useTvGuide', () => ({
  useTvGuides: (...args: unknown[]) => useTvGuidesMock(...args),
  useTvGuidesPrefetch: vi.fn(),
}));

const useChannelsSuspenseMock = vi.fn();
vi.mock('../../hooks/useChannels.ts', () => ({
  useChannelsSuspense: () => useChannelsSuspenseMock(),
}));

const windowStart = dayjs('2026-12-09T20:00:00');
const windowEnd = dayjs('2026-12-09T22:00:00');
const programStart = dayjs('2026-12-09T20:05:00');
const programEnd = dayjs('2026-12-09T20:50:00');

const mockChannel = {
  id: 'ch-1',
  number: 1,
  name: 'Sci-Fi',
  stealth: false,
  icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
} as unknown as Channel;

const mockLineup: ChannelLineup[] = [
  {
    id: 'ch-1',
    name: 'Sci-Fi',
    number: 1,
    icon: mockChannel.icon,
    programs: [
      {
        type: 'content',
        id: 'ep-1',
        persisted: true,
        duration: programEnd.diff(programStart),
        start: +programStart,
        stop: +programEnd,
        isPaused: false,
        title: 'Pilot',
        subtype: 'episode',
        program: {
          type: 'episode',
          uuid: 'ep-1',
          title: 'Pilot',
          episodeNumber: 1,
          season: { index: 1, title: 'Season 1', uuid: 's-1' },
          show: { title: 'The X-Files', uuid: 'show-1' },
          sourceType: 'plex',
          duration: programEnd.diff(programStart),
        },
      },
    ],
  } as unknown as ChannelLineup,
];

describe('TvGuide', () => {
  beforeEach(() => {
    useChannelsSuspenseMock.mockReturnValue({ data: [mockChannel] });
    useTvGuidesMock.mockReturnValue({
      isPending: false,
      error: null,
      data: mockLineup,
    });
  });

  test('renders scheduled start and end time on mobile viewports when block exceeds threshold', () => {
    useMediaQueryMock.mockReturnValue(true);

    renderWithProviders(
      <TvGuide channelId="all" start={windowStart} end={windowEnd} />,
    );

    const expectedTime = `${programStart.format('LT')} - ${programEnd.format('LT')}`;
    expect(screen.getByText('The X-Files')).toBeInTheDocument();
    expect(screen.getByText(expectedTime)).toBeInTheDocument();
  });

  test('renders scheduled start and end time on desktop viewports', () => {
    useMediaQueryMock.mockReturnValue(false);

    renderWithProviders(
      <TvGuide channelId="all" start={windowStart} end={windowEnd} />,
    );

    const expectedTime = `${programStart.format('LT')} - ${programEnd.format('LT')}`;
    expect(screen.getByText('The X-Files')).toBeInTheDocument();
    expect(screen.getByText(expectedTime)).toBeInTheDocument();
  });
});
