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

const tuesdayFillerId = '7c2d9e10-5b6a-4f3c-8d1e-2a3b4c5d6e7f';

const thursdayFillerSlot = {
  id: '1b7e4c52-3a7c-4c0a-9a53-6f1d2e3c4b5a',
  type: 'filler',
  startTime: 4 * OneDayMs + 8 * OneHourMs,
  fillerListId: 'd5625f3b-bc72-4715-846d-f80de1e6327c',
  fillerList: null,
  order: 'shuffle_prefer_short',
  durationWeighting: 'linear',
  decayFactor: 0.5,
  recoveryFactor: 0.05,
  isMissing: false,
} satisfies TimeSlotViewModel;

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

function renderControl(
  editedSlot: TimeSlotViewModel,
  otherSlots: TimeSlotViewModel[],
) {
  let slotForm: UseFormReturn<CommonSlotViewModel> | undefined;
  const allSlots = [...otherSlots, editedSlot];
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
  return {
    user,
    getSlot: () => {
      if (!slotForm) {
        throw new Error('The slot form never rendered');
      }
      return slotForm.getValues();
    },
  };
}

async function linkToTuesday(editedSlot: TimeSlotViewModel) {
  const { user, getSlot } = renderControl(editedSlot, [tuesdaySlot]);

  await user.click(
    screen.getByRole('button', { name: 'Link to existing slot' }),
  );
  await user.click(
    screen.getByRole('combobox', { name: 'Select a slot to link to' }),
  );
  await user.click(await screen.findByRole('option'));

  return getSlot();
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

  test('keeps the id of a filler slot that links to a playlist slot', async () => {
    const linked = await linkToTuesday(thursdayFillerSlot);

    expect(linked.type).toBe('custom-show');
    expect('id' in linked ? linked.id : undefined).toBe(thursdayFillerSlot.id);
  });

  test('drops the overflow setting of an old filler link when it links again', async () => {
    const linked = await linkToTuesday({
      ...thursdayFillerSlot,
      iterationGroup: 'ee7770ff-6483-4c8c-bb60-f0891c4138af',
      linkMode: 'rerun',
      rerunOverflow: 'continue',
    });

    expect(linked.type).toBe('custom-show');
    expect(linked).toMatchObject({
      linkMode: 'continue',
      rerunOverflow: undefined,
    });
  });

  test('does not offer filler slots as a link source', () => {
    renderControl({ type: 'flex', startTime: 5 * OneDayMs }, [
      thursdayFillerSlot,
    ]);

    expect(
      screen.getByRole('button', { name: 'Link to existing slot' }),
    ).toBeDisabled();
  });

  test('does not show a filler slot saved with a link group as linked', () => {
    const iterationGroup = 'ee7770ff-6483-4c8c-bb60-f0891c4138af';
    renderControl({ ...thursdayFillerSlot, iterationGroup }, [
      { ...thursdayFillerSlot, id: tuesdayFillerId, iterationGroup },
    ]);

    expect(screen.queryByRole('button', { name: 'Unlink' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Link to existing slot' }),
    ).toBeInTheDocument();
  });
});
