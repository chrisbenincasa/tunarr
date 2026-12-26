import { loadCatalog } from '@/i18n.ts';
import { renderWithProviders, screen } from '@/test/utils';
import { MidRollConfigSchema } from '@tunarr/types/api';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { FormProvider, useForm, useFormContext } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MidRollConfigPanel } from './MidRollConfigPanel.tsx';

function MidRollForm({ children }: { children: ReactNode }) {
  const form = useForm({
    defaultValues: {
      midRoll: {
        breakRule: { type: 'fixed_interval' as const, intervalMs: 600_000 },
        maxBreaks: 0,
        minProgramDurationMs: 0,
        tailBufferMs: 0,
        programTypes: [],
        strategy: 'eager' as const,
      },
    },
  });
  return <FormProvider {...form}>{children}</FormProvider>;
}

describe('MidRollConfigPanel', () => {
  beforeEach(async () => {
    await loadCatalog('it');
  });

  afterEach(async () => {
    await loadCatalog('en');
  });

  test('shows the break rule and limit labels in the UI language', () => {
    renderWithProviders(
      <MidRollForm>
        <MidRollConfigPanel />
      </MidRollForm>,
    );

    expect(screen.getAllByText('Regola delle pause').length).toBeGreaterThan(0);
    expect(screen.getByText('Limiti')).toBeInTheDocument();
    expect(screen.getByLabelText('Pause massime')).toBeInTheDocument();
  });

  test('labels the program type checkboxes in the UI language', () => {
    renderWithProviders(
      <MidRollForm>
        <MidRollConfigPanel />
      </MidRollForm>,
    );

    for (const label of [
      'Film',
      'Episodi',
      'Brani musicali',
      'Video musicali',
      'Altri video',
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });
});

describe('MidRollConfigPanel chapter markers', () => {
  let values: () => { breakRule?: unknown };

  function CaptureValues() {
    const { getValues } = useFormContext();
    values = () => getValues('midRoll');
    return null;
  }

  async function pickOption(label: string, option: string) {
    await userEvent.click(screen.getByLabelText(label));
    await userEvent.click(await screen.findByRole('option', { name: option }));
  }

  beforeEach(async () => {
    await loadCatalog('en');
    renderWithProviders(
      <MidRollForm>
        <MidRollConfigPanel />
        <CaptureValues />
      </MidRollForm>,
    );
    await pickOption('Break Rule', 'Chapter Markers');
  });

  test('starts with regular chapters spread evenly and no fallback', () => {
    expect(values().breakRule).toEqual({
      type: 'chapters',
      chapterTypes: ['chapter'],
      selection: 'spread',
    });
  });

  test('keeps at least one chapter type selected', async () => {
    expect(screen.getByLabelText('Chapters')).toBeDisabled();

    await userEvent.click(screen.getByLabelText('Intro'));
    await userEvent.click(screen.getByLabelText('Chapters'));

    expect(values().breakRule).toMatchObject({ chapterTypes: ['intro'] });
    expect(screen.getByLabelText('Intro')).toBeDisabled();
  });

  test('edits and clears the fallback rule', async () => {
    await pickOption('Fallback Rule', 'Fixed Interval');
    expect(
      screen.getByLabelText('Break Interval (minutes)'),
    ).toBeInTheDocument();
    expect(values().breakRule).toMatchObject({
      type: 'chapters',
      fallback: { type: 'fixed_interval', intervalMs: 1_800_000 },
    });

    await pickOption('Fallback Rule', 'Percentage-Based');
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(values().breakRule).toMatchObject({
      fallback: { type: 'percentage', points: [50] },
    });

    await pickOption('Fallback Rule', 'None (no breaks)');
    expect(
      screen.queryByLabelText('Break Interval (minutes)'),
    ).not.toBeInTheDocument();
    expect(
      MidRollConfigSchema.parse({ ...values(), breakDurationMs: 60_000 })
        .breakRule,
    ).toEqual({
      type: 'chapters',
      chapterTypes: ['chapter'],
      selection: 'spread',
    });
  });

  test('clears unsaved percentage input when switching fallback rules', async () => {
    await pickOption('Fallback Rule', 'Percentage-Based');
    const pointInput = screen.getByLabelText('Add point (%)');
    await userEvent.type(pointInput, '25');
    expect(pointInput).toHaveValue(25);

    await pickOption('Fallback Rule', 'Fixed Interval');
    await pickOption('Fallback Rule', 'Percentage-Based');
    expect(screen.getByLabelText('Add point (%)')).toHaveValue(null);
  });
});

describe('MidRollConfigPanel fallback dirty state', () => {
  test('marks the form dirty when only the fallback rule changes', async () => {
    await loadCatalog('en');

    function DirtyIndicator() {
      const {
        formState: { isDirty },
      } = useFormContext();
      return <span data-testid="dirty">{String(isDirty)}</span>;
    }

    function ChaptersForm({ children }: { children: ReactNode }) {
      const form = useForm({
        defaultValues: {
          midRoll: {
            breakRule: {
              type: 'chapters' as const,
              chapterTypes: ['chapter' as const],
              selection: 'spread' as const,
            },
            maxBreaks: 0,
            minProgramDurationMs: 0,
            tailBufferMs: 0,
            programTypes: [],
            strategy: 'eager' as const,
          },
        },
      });
      return <FormProvider {...form}>{children}</FormProvider>;
    }

    renderWithProviders(
      <ChaptersForm>
        <MidRollConfigPanel />
        <DirtyIndicator />
      </ChaptersForm>,
    );

    expect(screen.getByTestId('dirty')).toHaveTextContent('false');

    await userEvent.click(screen.getByLabelText('Fallback Rule'));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Fixed Interval' }),
    );

    expect(screen.getByTestId('dirty')).toHaveTextContent('true');
  });
});
