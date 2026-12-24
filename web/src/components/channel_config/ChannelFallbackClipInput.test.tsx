import type { SaveableChannel, TerminalProgram } from '@tunarr/types';
import { FormProvider, useForm } from 'react-hook-form';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Sdk from '../../generated/sdk.gen.ts';
import { makeMovie } from '../../test/programFixtures.ts';

const mocks = vi.hoisted(() => ({
  programs: [] as TerminalProgram[],
  getProgram: vi.fn(),
}));

// The real search queries the search index. A button per program is enough to
// drive the input.
vi.mock('../ProgramSearchAutocomplete.tsx', () => ({
  ProgramSearchAutocomplete: ({
    value,
    onChange,
    onClear,
    helperText,
    name,
  }: {
    value: TerminalProgram | null;
    onChange: (program: TerminalProgram) => void;
    onClear?: () => void;
    helperText?: string;
    name?: string;
  }) => (
    <div>
      <input aria-label="Clip search" name={name} />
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
const { ChannelFallbackClipInput, KeptFallbackClip } = await import(
  './ChannelFallbackClipInput.tsx'
);
const { focusField } = await import('./editChannelTabs.ts');

const savedClip = makeMovie({ uuid: 'saved-clip', title: 'Test Pattern' });
const otherClip = makeMovie({ uuid: 'other-clip', title: 'Station ID' });

function Harness({
  fallbackProgramId,
  mode = 'clip',
  onSubmit,
  onDirtyChange = () => {},
}: {
  fallbackProgramId: string | null;
  mode?: 'clip' | 'pic';
  onSubmit: (values: SaveableChannel) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const methods = useForm<SaveableChannel>({
    defaultValues: { offline: { mode }, fallbackProgramId },
  });
  onDirtyChange(Boolean(methods.formState.dirtyFields.fallbackProgramId));
  return (
    <FormProvider {...methods}>
      <form onSubmit={methods.handleSubmit(onSubmit)}>
        {mode === 'clip' ? <ChannelFallbackClipInput /> : <KeptFallbackClip />}
        <button type="submit">Save</button>
      </form>
    </FormProvider>
  );
}

describe('ChannelFallbackClipInput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.programs = [otherClip];
    mocks.getProgram.mockResolvedValue({ data: savedClip });
  });

  test('shows the saved clip by title', async () => {
    renderWithProviders(
      <Harness fallbackProgramId="saved-clip" onSubmit={vi.fn()} />,
    );

    expect(await screen.findByText('Test Pattern')).toBeInTheDocument();
  });

  test('stores the picked clip ID', async () => {
    const onSubmit = vi.fn();
    const { user } = renderWithProviders(
      <Harness fallbackProgramId="saved-clip" onSubmit={onSubmit} />,
    );

    await user.click(screen.getByRole('button', { name: 'Pick Station ID' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByLabelText('Selected clip')).toHaveTextContent(
      'Station ID',
    );
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ fallbackProgramId: 'other-clip' }),
      expect.anything(),
    );
  });

  test('blocks saving clip mode without a clip', async () => {
    const onSubmit = vi.fn();
    const { user } = renderWithProviders(
      <Harness fallbackProgramId={null} onSubmit={onSubmit} />,
    );

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Choose a clip to play during flex time.'),
    ).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('names the search input so a failed save can focus it', () => {
    renderWithProviders(
      <Harness fallbackProgramId={null} onSubmit={vi.fn()} />,
    );

    focusField(document.body, 'fallbackProgramId');

    expect(screen.getByLabelText('Clip search')).toHaveFocus();
  });

  test('clearing the clip in Library Clip mode blocks the save', async () => {
    const onSubmit = vi.fn();
    const { user } = renderWithProviders(
      <Harness fallbackProgramId="saved-clip" onSubmit={onSubmit} />,
    );

    expect(await screen.findByText('Test Pattern')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByLabelText('Selected clip')).toHaveTextContent('');
    expect(
      await screen.findByText('Choose a clip to play during flex time.'),
    ).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('KeptFallbackClip', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProgram.mockResolvedValue({ data: savedClip });
  });

  test('shows nothing when no clip is saved', () => {
    renderWithProviders(
      <Harness fallbackProgramId={null} mode="pic" onSubmit={vi.fn()} />,
    );

    expect(
      screen.queryByRole('button', { name: 'Remove' }),
    ).not.toBeInTheDocument();
  });

  test('removes a clip kept in Image mode', async () => {
    const onSubmit = vi.fn();
    const onDirtyChange = vi.fn();
    const { user } = renderWithProviders(
      <Harness
        fallbackProgramId="saved-clip"
        mode="pic"
        onSubmit={onSubmit}
        onDirtyChange={onDirtyChange}
      />,
    );

    expect(
      await screen.findByText('Library Clip kept: Test Pattern'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.queryByText(/Library Clip kept/)).not.toBeInTheDocument();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ fallbackProgramId: null }),
      expect.anything(),
    );
  });
});
