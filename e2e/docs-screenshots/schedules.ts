import { randomUUID } from 'node:crypto';
import type { PostApiChannelsByIdProgrammingData } from '../../web/src/generated/types.gen.ts';
import type { DemoIds } from './seed.ts';

// Slot schedules for the scheduling pages. Times are local, so the run pins
// TZ for the seed, the server, and the browser alike.

export type Programming = NonNullable<
  PostApiChannelsByIdProgrammingData['body']
>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function programIds(ids: DemoIds) {
  return [
    ...ids.shows.hillbillies.programIds,
    ...ids.shows.loneRanger.programIds,
  ];
}

export function timeSlots(ids: DemoIds, withFlex: boolean): Programming {
  const show = (showId: string, startTime: number) => ({
    id: randomUUID(),
    type: 'show' as const,
    showId,
    order: 'next' as const,
    direction: 'asc' as const,
    startTime,
  });
  return {
    type: 'time',
    programs: programIds(ids),
    schedule: {
      type: 'time',
      flexPreference: 'distribute',
      latenessMs: 5 * MINUTE,
      maxDays: 3,
      overflow: { type: 'duration', maxMs: 0 },
      padMs: 30 * MINUTE,
      period: 'day',
      timeZoneOffset: new Date().getTimezoneOffset(),
      slots: [
        show(ids.shows.hillbillies.showId, 10 * HOUR),
        show(ids.shows.loneRanger.showId, 10.5 * HOUR),
        ...(withFlex ? [{ type: 'flex' as const, startTime: 11 * HOUR }] : []),
      ],
    },
  };
}

export function randomSlots(ids: DemoIds, weighted: boolean): Programming {
  const show = (showId: string, weight: number) => ({
    id: randomUUID(),
    type: 'show' as const,
    showId,
    order: 'next' as const,
    direction: 'asc' as const,
    cooldownMs: 0,
    durationSpec: { type: 'fixed' as const, durationMs: 30 * MINUTE },
    weight,
  });
  return {
    type: 'random',
    programs: programIds(ids),
    schedule: {
      type: 'random',
      flexPreference: 'distribute',
      maxDays: 3,
      padMs: 30 * MINUTE,
      padStyle: 'slot',
      randomDistribution: weighted ? 'weighted' : 'uniform',
      lockWeights: false,
      slots: [
        show(ids.shows.hillbillies.showId, weighted ? 70 : 50),
        show(ids.shows.loneRanger.showId, weighted ? 30 : 50),
      ],
    },
  };
}
