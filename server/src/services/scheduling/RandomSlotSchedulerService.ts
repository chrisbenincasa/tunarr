import { RandomSlotScheduleSchema } from '@tunarr/types/api';
import dayjs from 'dayjs';
import { inject, injectable } from 'inversify';
import { z } from 'zod/v4';
import {
  type RandomSlotCycleResult,
  RandomSlotScheduler,
} from './RandomSlotsService.ts';
import { SlotSchedulerHelper } from './SlotSchedulerHelper.ts';
import { SlotIteratorStateSchema } from './slotIteratorState.ts';

export const ChannelSlotScheduleRequest = z.object({
  type: z.literal('channel'),
  channelId: z.number().or(z.string()),
  schedule: RandomSlotScheduleSchema,
  seed: z.number().array().optional(),
  discardCount: z.number().optional(),
  startTime: z.number().optional(),
  // Set on save and preview. Rejects slots that reference missing content or
  // cannot play. Regeneration leaves it off so stored schedules keep playing.
  strictValidation: z.boolean().optional(),
  // Set when building one cycle of a rebuilding channel. See SlotCycleOptions.
  iteratorState: SlotIteratorStateSchema.optional(),
  // Epoch milliseconds.
  endTime: z.number().int().optional(),
  // Return restart points inside the build. See SlotCycleOptions.
  checkpoints: z.boolean().optional(),
  // Shuffle slots keep their own seed. See SlotCycleOptions.
  stableShuffle: z.boolean().optional(),
});

export type ChannelSlotScheduleRequest = z.infer<
  typeof ChannelSlotScheduleRequest
>;

export const ProgramsSlotScheduleRequest = z.object({
  type: z.literal('programs'),
  programIds: z.uuid().array(),
  schedule: RandomSlotScheduleSchema,
  seed: z.number().array().optional(),
  discardCount: z.number().optional(),
  startTime: z.number().optional(),
  // Set on save and preview. Rejects slots that reference missing content or
  // cannot play. Regeneration leaves it off so stored schedules keep playing.
  strictValidation: z.boolean().optional(),
  // Set when building one cycle of a rebuilding channel. See SlotCycleOptions.
  iteratorState: SlotIteratorStateSchema.optional(),
  // Epoch milliseconds.
  endTime: z.number().int().optional(),
  // Return restart points inside the build. See SlotCycleOptions.
  checkpoints: z.boolean().optional(),
  // Shuffle slots keep their own seed. See SlotCycleOptions.
  stableShuffle: z.boolean().optional(),
});

export type ProgramsSlotScheduleRequest = z.infer<
  typeof ProgramsSlotScheduleRequest
>;

export const SlotScheduleServiceRequest = z.discriminatedUnion('type', [
  ChannelSlotScheduleRequest,
  ProgramsSlotScheduleRequest,
]);

export type SlotScheduleServiceRequest = z.infer<
  typeof SlotScheduleServiceRequest
>;

@injectable()
export class SlotSchedulerService {
  constructor(
    @inject(SlotSchedulerHelper)
    private slotSchedulerHelper: SlotSchedulerHelper,
  ) {}

  async schedule(
    request: SlotScheduleServiceRequest,
  ): Promise<RandomSlotCycleResult> {
    const slotPrograms =
      await this.slotSchedulerHelper.collectSlotProgramming(request);

    const chaptersByProgramId =
      await this.slotSchedulerHelper.loadMidRollChapters(
        request.schedule.slots,
        slotPrograms,
      );

    // Strict saves reject a redirect to a missing channel. Lenient
    // regeneration plays flex in its place.
    let missingRedirectChannelIds: Set<string> | undefined;
    if (request.strictValidation) {
      await this.slotSchedulerHelper.assertSlotReferences(
        request.schedule.slots,
        slotPrograms,
      );
    } else {
      missingRedirectChannelIds =
        await this.slotSchedulerHelper.findMissingRedirectChannelIds(
          request.schedule.slots,
        );
    }

    return new RandomSlotScheduler(request.schedule, {
      strictValidation: request.strictValidation ?? false,
    }).generateSchedule(
      slotPrograms,
      request.seed,
      request.discardCount,
      request.startTime ? dayjs(request.startTime) : undefined,
      {
        iteratorState: request.iteratorState,
        endTime:
          request.endTime !== undefined ? dayjs(request.endTime) : undefined,
        checkpoints: request.checkpoints,
        stableShuffle: request.stableShuffle,
        missingRedirectChannelIds,
        chaptersByProgramId,
      },
    );
  }
}
