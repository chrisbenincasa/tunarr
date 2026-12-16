// The store has to load before its action modules, which import it back
// through a cycle, the way the app's entry point loads it.
import useStore from '../../store/index.ts';
import { loadCatalog } from '@/i18n.ts';
import type { RandomSlotForm } from '@/model/SlotModels.ts';
import { defaultRandomSlotSchedule } from '@/model/SlotModels.ts';
import { renderWithProviders, screen } from '@/test/utils';
import type { ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { RandomSlotSettingsForm } from './RandomSlotSettingsForm.tsx';

function SettingsForm({
  values,
  children,
}: {
  values: Partial<RandomSlotForm>;
  children: ReactNode;
}) {
  const form = useForm<RandomSlotForm>({
    defaultValues: { ...defaultRandomSlotSchedule, ...values },
  });
  return <FormProvider {...form}>{children}</FormProvider>;
}

describe('RandomSlotSettingsForm', () => {
  beforeEach(async () => {
    useStore.setState((state) => {
      state.channelEditor.currentEntity = undefined;
    });
    await loadCatalog('it');
  });

  afterEach(async () => {
    await loadCatalog('en');
  });

  test('shows the selected distribution in the UI language', () => {
    renderWithProviders(
      <SettingsForm values={{ randomDistribution: 'weighted' }}>
        <RandomSlotSettingsForm />
      </SettingsForm>,
    );

    expect(screen.getByText('Ponderata')).toBeInTheDocument();
  });

  test('shows the selected pad style in the UI language', () => {
    renderWithProviders(
      <SettingsForm values={{ padMs: 5 * 60 * 1000, padStyle: 'episode' }}>
        <RandomSlotSettingsForm />
      </SettingsForm>,
    );

    expect(screen.getByText('Allinea gli episodi')).toBeInTheDocument();
  });
});
