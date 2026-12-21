import type { CommonSlotViewModel } from '@/model/CommonSlotModels.ts';
import type {
  TimeSlotForm,
  TimeSlotViewModel,
} from '@/model/TimeSlotModels.ts';
import { renderWithProviders, screen } from '@/test/utils';
import type { ReactNode } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { FormProvider, useFieldArray, useForm } from 'react-hook-form';
import { describe, expect, test } from 'vitest';
import { SlotLinkingControl } from './SlotLinkingControl.tsx';
import { TimeSlotFormContext } from './TimeSlotFormContext.tsx';

const OneDayMs = 24 * 60 * 60 * 1000;
const OneHourMs = 60 * 60 * 1000;
const UuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A Tuesday 08:00 playlist slot that the slot being edited links to.
const tuesdaySlot: TimeSlotViewModel = {
  id: 'a3c1f1de-6d1b-4e8e-9f53-2f0c0b6f7a10',
  type: 'custom-show',
  startTime: 2 * OneDayMs + 8 * OneHourMs,
  customShowId: '5d0b8a59-55d6-4a43-9c42-5f3a3c1e2b77',
  customShow: null,
  order: 'next',
  direction: 'asc',
  isMissing: false,
};

function TimeSlotFormProvider({
  slots,
  children,
}: {
  slots: TimeSlotViewModel[];
  children: ReactNode;
}) {
  const form = useForm<TimeSlotForm>({
    defaultValues: {
      type: 'time',
      period: 'week',
      flexPreference: 'distribute',
      latenessMs: 0,
      maxDays: 365,
      padMs: 1,
      overflow: { type: 'duration', maxMs: 0 },
      rebuildEachCycle: false,
      slots,
    },
  });
  const slotArray = useFieldArray({ control: form.control, name: 'slots' });
  return (
    <TimeSlotFormContext.Provider value={{ ...form, slotArray }}>
      {children}
    </TimeSlotFormContext.Provider>
  );
}

function SlotForm({
  slot,
  onForm,
  children,
}: {
  slot: TimeSlotViewModel;
  onForm: (form: UseFormReturn<CommonSlotViewModel>) => void;
  children: ReactNode;
}) {
  const form = useForm<CommonSlotViewModel>({ defaultValues: slot });
  onForm(form);
  return <FormProvider {...form}>{children}</FormProvider>;
}

async function linkToTuesday(editedSlot: TimeSlotViewModel) {
  let slotForm: UseFormReturn<CommonSlotViewModel> | undefined;
  const allSlots = [tuesdaySlot, editedSlot];
  const { user } = renderWithProviders(
    <TimeSlotFormProvider slots={allSlots}>
      <SlotForm
        slot={editedSlot}
        onForm={(form) => {
          slotForm = form;
        }}
      >
        <SlotLinkingControl allSlots={allSlots} />
      </SlotForm>
    </TimeSlotFormProvider>,
  );

  await user.click(
    screen.getByRole('button', { name: 'Link to existing slot' }),
  );
  await user.click(
    screen.getByRole('combobox', { name: 'Select a slot to link to' }),
  );
  await user.click(await screen.findByRole('option'));

  if (!slotForm) {
    throw new Error('The slot form never rendered');
  }
  return slotForm.getValues();
}

describe('SlotLinkingControl', () => {
  test('gives a flex slot an id when it links to a playlist slot', async () => {
    const linked = await linkToTuesday({
      type: 'flex',
      startTime: 4 * OneDayMs + 8 * OneHourMs,
    });

    expect(linked.type).toBe('custom-show');
    expect('id' in linked ? linked.id : undefined).toMatch(UuidPattern);
    expect('id' in linked ? linked.id : undefined).not.toBe(tuesdaySlot.id);
  });

  test('keeps the id of a slot that already has one', async () => {
    const thursdayId = 'f0e7c7b2-1b3d-4a51-8c9e-7d2a4b6c8e01';
    const linked = await linkToTuesday({
      id: thursdayId,
      type: 'custom-show',
      startTime: 4 * OneDayMs + 8 * OneHourMs,
      customShowId: '0c9d5e2a-7b4f-4f1e-a3d6-9e8b7c6d5f40',
      customShow: null,
      order: 'shuffle',
      direction: 'asc',
      isMissing: false,
    });

    expect('id' in linked ? linked.id : undefined).toBe(thursdayId);
    expect(linked.type === 'custom-show' ? linked.customShowId : '').toBe(
      tuesdaySlot.customShowId,
    );
  });
});
