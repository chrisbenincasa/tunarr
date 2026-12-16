import { loadCatalog } from '@/i18n.ts';
import { renderWithProviders, screen } from '@/test/utils';
import type { ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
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
