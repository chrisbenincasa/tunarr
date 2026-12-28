import { z } from 'zod/v4';
import { SlotFillerTypes, SlotProgrammingFillerOrder } from './CommonSlots.js';

export const InfiniteFillerPlaybackMode = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('relaxed') }),
    z.object({
      type: z.literal('count'),
      count: z.number().int().positive(),
    }),
    z.object({
      type: z.literal('duration'),
      durationMs: z.number().int().positive(),
    }),
    z.object({
      type: z.literal('random_count'),
      min: z.number().int().min(1).optional(),
      max: z.number().int().positive().optional(),
    }),
  ])
  .refine(
    (mode) => {
      if (mode.type !== 'random_count') {
        return true;
      }
      if (mode.min !== undefined && mode.max !== undefined) {
        return mode.max >= mode.min;
      }
      return true;
    },
    {
      message: 'max must be greater than or equal to min',
      path: ['max'],
    },
  );

export type InfiniteFillerPlaybackMode = z.infer<
  typeof InfiniteFillerPlaybackMode
>;

export const InfiniteSlotFiller = z.object({
  type: SlotFillerTypes,
  fillerListId: z.uuid(),
  fillerOrder: SlotProgrammingFillerOrder.optional().default(
    'shuffle_prefer_short',
  ),
  playbackMode: InfiniteFillerPlaybackMode.optional().default({
    type: 'relaxed',
  }),
  durationWeighting: z.enum(['linear', 'log']).optional(),
  decayFactor: z.number().gte(0).lt(1).optional(),
  recoveryFactor: z.number().gte(0).lt(1).optional(),
});

export type InfiniteSlotFiller = z.infer<typeof InfiniteSlotFiller>;
export type InfiniteSlotFillerInput = z.input<typeof InfiniteSlotFiller>;
