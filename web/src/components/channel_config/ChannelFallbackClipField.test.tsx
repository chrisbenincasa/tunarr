import type { TerminalProgram } from '@tunarr/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Sdk from '../../generated/sdk.gen.ts';
import { makeMovie } from '../../test/programFixtures.ts';

const mocks = vi.hoisted(() => ({
  programs: [] as TerminalProgram[],
  getProgram: vi.fn(),
}));

vi.mock('../ProgramSearchAutocomplete.tsx', () => ({
  ProgramSearchAutocomplete: ({
    value,
    onChange,
    onClear,
    error,
    helperText,
    name,
  }: {
    value: TerminalProgram | null;
    onChange: (program: TerminalProgram) => void;
    onClear?: () => void;
    error?: boolean;
    helperText?: string;
    name?: string;
  }) => (
    <div>
      <input aria-label="Clip search" name={name} aria-invalid={error} />
      <output aria-label="Selected clip">{value?.title ?? ''}</output>
      {helperText && <p>{helperText}</p>}
      {onClear && (
        <button type="button" onClick={onClear}>
          Clear
        </button>
      )}
      {mocks.programs.map((program) => (
        <button
          key={program.uuid}
          type="button"
          onClick={() => onChange(program)}
        >
          Pick {program.title}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('../../generated/sdk.gen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  getApiProgramsById: mocks.getProgram,
}));

const { renderWithProviders, screen } = await import('../../test/utils.tsx');
const { ChannelFallbackClipField, KeptFallbackClipField } = await import(
  './ChannelFallbackClipField.tsx'
);

const savedClip = makeMovie({ uuid: 'saved-clip', title: 'Test Pattern' });
const otherClip = makeMovie({ uuid: 'other-clip', title: 'Station ID' });

describe('ChannelFallbackClipField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.programs = [otherClip];
    mocks.getProgram.mockResolvedValue({ data: savedClip });
  });

  test('shows the saved clip by title', async () => {
    renderWithProviders(
      <ChannelFallbackClipField value="saved-clip" onChange={vi.fn()} />,
    );

    expect(await screen.findByText('Test Pattern')).toBeInTheDocument();
  });

  test('reports the picked clip ID and clearing', async () => {
    const onChange = vi.fn();
    const { user } = renderWithProviders(
      <ChannelFallbackClipField value="saved-clip" onChange={onChange} />,
    );

    await user.click(screen.getByRole('button', { name: 'Pick Station ID' }));
    expect(onChange).toHaveBeenLastCalledWith('other-clip');

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  test('marks the input invalid without duplicating helper text', () => {
    renderWithProviders(
      <ChannelFallbackClipField
        value={null}
        onChange={vi.fn()}
        error="Choose a clip to play during flex time."
      />,
    );

    expect(screen.getByLabelText('Clip search')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(
      screen.queryByText('Choose a clip to play during flex time.'),
    ).not.toBeInTheDocument();
  });
});

describe('KeptFallbackClipField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProgram.mockResolvedValue({ data: savedClip });
  });

  test('shows nothing when no clip is saved', () => {
    renderWithProviders(
      <KeptFallbackClipField value={null} onRemove={vi.fn()} />,
    );

    expect(
      screen.queryByRole('button', { name: 'Remove' }),
    ).not.toBeInTheDocument();
  });

  test('removes a clip kept in Image mode', async () => {
    const onRemove = vi.fn();
    const { user } = renderWithProviders(
      <KeptFallbackClipField value="saved-clip" onRemove={onRemove} />,
    );

    expect(
      await screen.findByText('Library Clip kept: Test Pattern'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalledOnce();
  });
});
