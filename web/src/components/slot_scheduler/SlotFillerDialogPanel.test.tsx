import { renderWithProviders, screen } from '@/test/utils';
import type { BaseSlot } from '@tunarr/types/api';
import type { UseFormReturn } from 'react-hook-form';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, test, vi } from 'vitest';
import { SlotFillerDialogPanel } from './SlotFillerDialogPanel.tsx';

vi.mock('../../hooks/useFillerLists.ts', () => ({
  useFillerLists: () => ({
    data: [
      { id: 'collection-1', name: 'Trailers', contentCount: 3 },
      { id: 'collection-2', name: 'Bumpers', contentCount: 2 },
    ],
  }),
}));

describe('SlotFillerDialogPanel', () => {
  test('resets fillerSourceType to collection when picking a collection over a playlist filler', async () => {
    let slotForm: UseFormReturn<BaseSlot> | undefined;
    const defaultSlot: BaseSlot = {
      id: 'slot-1',
      type: 'show',
      showId: 'show-1',
      order: 'next',
      direction: 'asc',
      seasonFilter: [],
      seasonExcludeFilter: [],
      filler: [
        {
          types: ['pre'],
          fillerListId: 'playlist-1',
          fillerSourceType: 'custom-show',
          fillerOrder: 'shuffle_prefer_short',
        },
      ],
    };

    const Harness = () => {
      const form = useForm<BaseSlot>({ defaultValues: defaultSlot });
      slotForm = form;
      return (
        <FormProvider {...form}>
          <SlotFillerDialogPanel />
        </FormProvider>
      );
    };

    const { user } = renderWithProviders(<Harness />);

    await user.click(screen.getByRole('combobox', { name: 'Filler List' }));
    await user.click(await screen.findByRole('option', { name: 'Trailers' }));

    const saved = slotForm?.getValues();
    expect(saved && 'filler' in saved ? saved.filler : undefined).toEqual([
      {
        types: ['pre'],
        fillerListId: 'collection-1',
        fillerSourceType: 'collection',
        fillerOrder: 'shuffle_prefer_short',
      },
    ]);
  });
});
