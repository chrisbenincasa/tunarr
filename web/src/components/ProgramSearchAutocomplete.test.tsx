import type { ProgramOrFolder, TerminalProgram } from '@tunarr/types';
import { isTerminalItemType } from '@tunarr/types';
import { describe, expect, test, vi } from 'vitest';
import { makeMovie } from '../test/programFixtures.ts';

vi.mock('../hooks/useProgramInfiniteSearch.ts', () => ({
  useProgramInfiniteSearch: () => ({
    data: { pages: [{ results: [] }] },
    isLoading: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
  }),
}));

const { renderWithProviders, screen } = await import('../test/utils.tsx');
const { ProgramSearchAutocomplete } = await import(
  './ProgramSearchAutocomplete.tsx'
);

function isVideo(item: ProgramOrFolder): item is TerminalProgram {
  return isTerminalItemType(item) && item.type !== 'track';
}

describe('ProgramSearchAutocomplete', () => {
  test('calls onClear when the clear button is clicked', async () => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    const clip = makeMovie({ uuid: 'clip-1', title: 'Test Pattern' });

    const { user } = renderWithProviders(
      <ProgramSearchAutocomplete<TerminalProgram>
        searchQuery={{ query: '' }}
        enabled={false}
        value={clip}
        includeItem={isVideo}
        onChange={onChange}
        onClear={onClear}
        onQueryChange={vi.fn()}
        label="Fallback Clip"
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Fallback Clip' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('puts the name on the search input', () => {
    renderWithProviders(
      <ProgramSearchAutocomplete<TerminalProgram>
        searchQuery={{ query: '' }}
        enabled={false}
        value={null}
        includeItem={isVideo}
        onChange={vi.fn()}
        onQueryChange={vi.fn()}
        label="Fallback Clip"
        name="fallbackProgramId"
      />,
    );

    expect(
      screen.getByRole('combobox', { name: 'Fallback Clip' }),
    ).toHaveAttribute('name', 'fallbackProgramId');
  });
});
