import { renderWithProviders, screen } from '@/test/utils.tsx';
import type { TerminalProgram } from '@tunarr/types';
import { describe, expect, test, vi } from 'vitest';
import ProgramInfoBar from './ProgramInfoBar.tsx';

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

function makeProgram(
  overrides: Partial<TerminalProgram> & { type: TerminalProgram['type'] },
): TerminalProgram {
  const base = {
    uuid: 'prog-1',
    title: 'Pilot',
    sourceType: 'plex' as const,
    mediaSourceId: 'ms-1',
    libraryId: 'lib-1',
    externalId: 'ext-1',
    duration: 2_700_000,
    tags: [],
    identifiers: [],
    artwork: [],
    state: 'ok' as const,
    canonicalId: 'canon-1',
    rating: 'TV-14',
    releaseDate: '1993-09-10',
    genres: [],
  };

  return { ...base, ...overrides } as TerminalProgram;
}

describe('ProgramInfoBar', () => {
  test.each([
    'episode',
    'movie',
    'track',
    'other_video',
    'music_video',
  ] as const)(
    'renders scheduled time for %s programs when provided',
    (type) => {
      const program = makeProgram({ type });

      renderWithProviders(
        <ProgramInfoBar program={program} time="10:05 PM - 10:50 PM" />,
      );

      expect(screen.getByText('10:05 PM - 10:50 PM')).toBeInTheDocument();
    },
  );

  test('does not render scheduled time when omitted or null', () => {
    const program = makeProgram({ type: 'episode' });

    renderWithProviders(<ProgramInfoBar program={program} time={null} />);

    expect(screen.queryByText(/PM|AM/)).not.toBeInTheDocument();
    expect(screen.getByText('Plex')).toBeInTheDocument();
  });
});
