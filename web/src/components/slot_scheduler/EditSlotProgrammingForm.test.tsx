import type { CommonSlotViewModel } from '@/model/CommonSlotModels.ts';
import { renderWithProviders, screen } from '@/test/utils';
import type { UseFormReturn } from 'react-hook-form';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, test, vi } from 'vitest';
import { EditSlotProgrammingForm } from './EditSlotProgrammingForm.tsx';
import { SlotProgrammingOptionsContext } from './SlotProgrammingOptionsContext.ts';

// These load filler lists and the whole schedule, which this form only hosts.
vi.mock('./FillerListSlotProgrammingForm.tsx', () => ({
  FillerListSlotProgrammingForm: () => null,
}));
vi.mock('./SlotLinkingControl.tsx', () => ({
  SlotLinkingControl: () => null,
}));

const linkedFillerSlot: CommonSlotViewModel = {
  id: '1b7e4c52-3a7c-4c0a-9a53-6f1d2e3c4b5a',
  type: 'filler',
  fillerListId: 'd5625f3b-bc72-4715-846d-f80de1e6327c',
  fillerList: null,
  order: 'shuffle_prefer_short',
  durationWeighting: 'linear',
  decayFactor: 0.5,
  recoveryFactor: 0.05,
  isMissing: false,
  iterationGroup: 'ee7770ff-6483-4c8c-bb60-f0891c4138af',
  linkMode: 'rerun',
  rerunOverflow: 'continue',
};

describe('EditSlotProgrammingForm', () => {
  test('drops the saved link of a filler slot when its type changes', async () => {
    let slotForm: UseFormReturn<CommonSlotViewModel> | undefined;
    const Harness = () => {
      const form = useForm<CommonSlotViewModel>({
        defaultValues: linkedFillerSlot,
      });
      slotForm = form;
      return (
        <FormProvider {...form}>
          <EditSlotProgrammingForm
            allSlots={[linkedFillerSlot]}
            newSlotForType={() => ({ type: 'flex' as const })}
          />
        </FormProvider>
      );
    };
    const { user } = renderWithProviders(
      <SlotProgrammingOptionsContext.Provider
        value={[{ type: 'flex', value: 'flex', description: 'Flex' }]}
      >
        <Harness />
      </SlotProgrammingOptionsContext.Provider>,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Flex' }));

    const saved = slotForm?.getValues();
    expect(saved?.type).toBe('flex');
    expect(saved).toMatchObject({
      iterationGroup: undefined,
      linkMode: undefined,
      rerunOverflow: undefined,
    });
  });
});
