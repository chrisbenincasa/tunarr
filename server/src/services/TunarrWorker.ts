import { isNonEmptyString } from '@tunarr/shared/util';
import { inject, injectable } from 'inversify';
import PQueue from 'p-queue';
import { parentPort } from 'worker_threads';

import { TypedError, unwrapError } from '../types/errors.ts';
import { Result } from '../types/result.ts';
import type {
  WorkerReply,
  WorkerScheduleSlotsRequest,
  WorkerScheduleTimeSlotsRequest,
  WorkerSuccessReply,
  WorkerTimeSlotScheduleReply,
} from '../types/worker_schemas.ts';
import { WorkerRequest, type WorkerEvent } from '../types/worker_schemas.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import { SlotSchedulerService } from './scheduling/RandomSlotSchedulerService.ts';
import { TimeSlotSchedulerService } from './scheduling/TimeSlotSchedulerService.ts';

export function extractRequestId(message: unknown): string | undefined {
  if (
    typeof message === 'object' &&
    message !== null &&
    'requestId' in message &&
    typeof message.requestId === 'string' &&
    isNonEmptyString(message.requestId)
  ) {
    return message.requestId;
  }
  return;
}

@injectable()
export class TunarrWorker {
  #queue: PQueue;

  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(TimeSlotSchedulerService)
    private timeSlotSchedulerService: TimeSlotSchedulerService,
    @inject(SlotSchedulerService)
    private slotSchedulerService: SlotSchedulerService,
  ) {
    // How many tasks the worker pool can handle simultaneously
    // TODO: Make this configurable
    this.#queue = new PQueue({
      concurrency: 2,
    });
  }

  start() {
    this.logger.info('Tunarr worker started');
    parentPort?.postMessage({
      type: 'event',
      eventType: 'started',
      message: 'Worker successfully started!',
    } satisfies WorkerEvent);

    parentPort?.on('message', (message: unknown) => {
      this.handleMessage(message);
    });
  }

  handleMessage(message: unknown) {
    const parsed = WorkerRequest.safeParse(message);
    if (parsed.error) {
      this.logger.error(parsed.error, 'Error parsing worker request message');
      const requestId = extractRequestId(message);
      if (requestId) {
        this.sendReply({
          type: 'error',
          requestId,
          message: parsed.error.message,
        });
      }
      return;
    }

    this.#queue
      .add(async () => {
        const requestId = parsed.data.requestId;

        switch (parsed.data.type) {
          case 'status':
            this.sendSuccessReply(requestId, {
              type: 'status',
              status: 'healthy',
            });
            break;
          case 'time-slots':
            return this.handleTimeSlots(parsed.data);
          case 'schedule-slots':
            return this.handleSlots(parsed.data);
          case 'restart':
            process.exit(parsed.data.code ?? 1);
        }
      })
      .catch(console.error);
  }

  private async handleTimeSlots(req: WorkerScheduleTimeSlotsRequest) {
    const result = await Result.attemptAsync(() =>
      this.timeSlotSchedulerService.schedule(req.request),
    );

    if (result.isFailure()) {
      this.replyWithError(req.requestId, result.error);
      return;
    }

    this.sendSuccessReply(req.requestId, {
      result: result.get(),
      type: 'time-slots',
    } satisfies WorkerTimeSlotScheduleReply);
  }

  private async handleSlots(req: WorkerScheduleSlotsRequest) {
    const result = await Result.attemptAsync(() =>
      this.slotSchedulerService.schedule(req.request),
    );

    if (result.isFailure()) {
      this.replyWithError(req.requestId, result.error);
      return;
    }

    this.sendSuccessReply(req.requestId, {
      result: result.get(),
      type: 'schedule-slots',
    });
  }

  private sendSuccessReply(
    requestId: string,
    data: WorkerSuccessReply['data'],
  ) {
    this.sendReply({
      type: 'success',
      data,
      requestId,
    });
  }

  private replyWithError(requestId: string, wrapped: Error) {
    const error = unwrapError(wrapped);
    this.logger.error(error);
    this.sendReply({
      type: 'error',
      requestId,
      message: error.message,
      httpCode: error instanceof TypedError ? error.httpCode : undefined,
    });
  }

  private sendReply(reply: WorkerReply) {
    parentPort?.postMessage(reply);
  }
}
