import type { FillerSourceType } from '@tunarr/types';
import constants from '@tunarr/shared/constants';
import dayjs from 'dayjs';
import { inject, injectable } from 'inversify';
import { groupBy, isEmpty, maxBy, sumBy } from 'lodash-es';
import { ProgramPlayHistoryDB } from '../../db/ProgramPlayHistoryDB.ts';
import type { ChannelOrm } from '../../db/schema/Channel.ts';
import type {
  ChannelFillerShowWithContent,
  ProgramOrmWithExternalIds,
} from '../../db/schema/derivedTypes.ts';
import { OpenDateTimeRange } from '../../types/OpenDateTimeRange.ts';
import type { Maybe, Nullable } from '../../types/util.ts';
import { InjectLogger } from '../../util/inject.ts';
import type { Logger } from '../../util/logging/LoggerFactory.ts';
import { loggingDef } from '../../util/logging/loggingDef.ts';
import { random } from '../../util/random.ts';
import type {
  FillerPickResult,
  IFillerPicker,
} from '../interfaces/IFillerPicker.ts';
import {
  DefaultFillerCooldownMillis,
  EmptyFillerPickResult,
  type FillerPickOptions,
} from '../interfaces/IFillerPicker.ts';

// Floor for the play history lookback. Widened when a cooldown exceeds it.
const MinimumHistoryWindowMillis = 2 * 24 * 60 * 60 * 1000;

// Filler may run past the gap by this much and get cut at the gap's end. The
// tolerance scales with the gap, so a short gap never shows a fragment of a
// much longer clip.
function fillerOverrunToleranceMs(gapMs: number) {
  return Math.min(constants.SLACK, gapMs / 10);
}

// A (near) re-implementation of the original DTV filler picker.
@injectable()
@loggingDef({
  category: 'scheduling',
})
export class FillerPickerV2 implements IFillerPicker {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(ProgramPlayHistoryDB)
    private programPlayHistoryDB: ProgramPlayHistoryDB,
  ) {}

  async pickFiller(
    channel: ChannelOrm,
    fillers: ChannelFillerShowWithContent[],
    maxDuration: number,
    now: number = +dayjs(),
    options?: FillerPickOptions,
  ): Promise<FillerPickResult> {
    if (isEmpty(fillers)) {
      return Promise.resolve(EmptyFillerPickResult);
    }

    const maxFillerDuration =
      maxDuration + fillerOverrunToleranceMs(maxDuration);

    const fillerRepeatCooldownMs =
      options?.fillerRepeatCooldownOverrideMs ??
      channel.fillerRepeatCooldown ??
      DefaultFillerCooldownMillis;

    // The window must span every cooldown in play. A play falling outside it
    // reads as "never played", which would let a program run inside its
    // cooldown.
    const maxListCooldownMs = fillers.reduce((max, filler) => {
      const override =
        options?.fillerListCooldownOverrides?.[filler.fillerShow.uuid];
      const cooldownMs =
        (override !== undefined ? override : filler.cooldown) * 1000;
      return Math.max(max, cooldownMs);
    }, 0);
    const historyWindowMs = Math.max(
      MinimumHistoryWindowMillis,
      fillerRepeatCooldownMs,
      maxListCooldownMs,
    );

    const channelHistoryForFiller =
      await this.programPlayHistoryDB.getFillerHistory(
        channel.uuid,
        OpenDateTimeRange.create(
          dayjs(now).subtract(historyWindowMs, 'milliseconds'),
          undefined,
        ) ?? undefined,
      );

    const fillerSourceKey = (sourceType: FillerSourceType, id: string) =>
      `${sourceType}:${id}`;

    const fillerPlayHistoryByKey = groupBy(
      channelHistoryForFiller,
      (history) => {
        if (history.fillerCustomShowId) {
          return fillerSourceKey('custom-show', history.fillerCustomShowId);
        }
        if (history.fillerListId) {
          return fillerSourceKey('collection', history.fillerListId);
        }
        return '';
      },
    );

    // A program's cooldown is per channel, not per list. The same program can
    // belong to several lists, and a play under any of them counts.
    const lastPlayedAtByProgramId = new Map<string, number>();
    for (const history of channelHistoryForFiller) {
      const playedAt = dayjs(history.playedAt).valueOf();
      const existing = lastPlayedAtByProgramId.get(history.programUuid);
      if (existing === undefined || playedAt > existing) {
        lastPlayedAtByProgramId.set(history.programUuid, playedAt);
      }
    }

    // Both phases must agree on this, or one can admit a program the other
    // considers still on cooldown.
    const timeSinceProgramPlayed = (programUuid: string) => {
      const lastPlayedAt = lastPlayedAtByProgramId.get(programUuid);
      return lastPlayedAt !== undefined
        ? now - lastPlayedAt
        : Number.MAX_SAFE_INTEGER;
    };

    let minimumWait = Number.MAX_SAFE_INTEGER;

    if (this.logger.isLevelEnabled('debug')) {
      const uniqFillers = sumBy(fillers, (f) => f.fillerContent.length);
      this.logger.debug(
        'Considering %d filler lists for channel %s. %d total programs',
        fillers.length,
        channel.uuid,
        uniqFillers,
      );
    }

    // Phase 1: Select a filler list using weighted reservoir sampling.
    // Shuffle first so that lists with equal weights don't always resolve
    // in the same DB-insertion order.
    const shuffledFillers = random.shuffle([...fillers]);
    let listWeight = 0;
    let pickedFiller: Maybe<ChannelFillerShowWithContent>;

    for (const filler of shuffledFillers) {
      const { weight, cooldown, fillerShow } = filler;
      const sourceType = filler.sourceType ?? 'collection';
      const fillerHistory =
        fillerPlayHistoryByKey[fillerSourceKey(sourceType, fillerShow.uuid)];
      const lastPlay = maxBy(fillerHistory, (history) =>
        dayjs(history.playedAt).valueOf(),
      );
      const timeSincePlayedFiller = lastPlay
        ? now - dayjs(lastPlay.playedAt).valueOf()
        : Number.MAX_SAFE_INTEGER;
      const listCooldownOverride =
        options?.fillerListCooldownOverrides?.[fillerShow.uuid];
      const fillerCooldownMs =
        listCooldownOverride !== undefined
          ? listCooldownOverride * 1000
          : cooldown * 1000;

      if (timeSincePlayedFiller >= fillerCooldownMs) {
        // Check whether this list has at least one program that fits
        // maxDuration and is past its repeat cooldown. Only lists with
        // eligible programs participate in reservoir sampling — otherwise
        // we'd risk picking a list and then failing to find a program.
        let hasEligibleProgram = false;
        for (const program of filler.fillerContent) {
          if (program.duration > maxFillerDuration) continue;
          const timeSincePlayed = timeSinceProgramPlayed(program.uuid);
          if (timeSincePlayed >= fillerRepeatCooldownMs) {
            hasEligibleProgram = true;
          } else {
            const timeUntilProgramCanPlay =
              fillerRepeatCooldownMs - timeSincePlayed;
            if (
              program.duration + timeUntilProgramCanPlay <=
              maxFillerDuration
            ) {
              minimumWait = Math.min(minimumWait, timeUntilProgramCanPlay);
              this.logger.trace('New minimumWait: %d', minimumWait);
            }
          }
        }

        if (hasEligibleProgram) {
          listWeight += weight;
          if (this.weightedPick('filler', weight, listWeight)) {
            pickedFiller = filler;
          }
        } else {
          this.logger.trace(
            'Skipping filler list %s (%s) — no eligible programs (all on cooldown or too long)',
            filler.fillerShowUuid,
            filler.fillerShow.name,
          );
        }
        // Continue iterating — reservoir sampling requires seeing all candidates.
      } else {
        this.logger.trace(
          'Cannot pick filler list %s (%s) because cooldown is in effect (%d < %d), last played at %s',
          filler.fillerShowUuid,
          filler.fillerShow.name,
          timeSincePlayedFiller,
          fillerCooldownMs,
          lastPlay?.playedAt ? dayjs(lastPlay.playedAt).format() : 'never',
        );
        // Track minimumWait for the list cooldown.
        const timeUntilListIsCandidate =
          fillerCooldownMs - timeSincePlayedFiller;
        const shortestProgram = filler.fillerContent.reduce(
          (min, p) => Math.min(min, p.duration),
          Number.MAX_SAFE_INTEGER,
        );
        if (shortestProgram + timeUntilListIsCandidate <= maxFillerDuration) {
          minimumWait = Math.min(
            minimumWait,
            shortestProgram + timeUntilListIsCandidate,
          );
          this.logger.trace('New minimumWait: %d', minimumWait);
        }
      }
    }

    if (!pickedFiller) {
      return {
        filler: null,
        fillerListId: null,
        minimumWait: minimumWait < 0 ? 15_000 : minimumWait,
      };
    }

    // Phase 2: Select a program from the picked list. Ranking by staleness
    // needs the whole eligible set in hand, so gather it before weighting.
    // Shuffle first so that programs tied on staleness don't always resolve
    // in the same order.
    const shuffledPrograms = random.shuffle([...pickedFiller.fillerContent]);
    const candidates: {
      program: ProgramOrmWithExternalIds;
      timeSincePlayed: number;
    }[] = [];

    for (const program of shuffledPrograms) {
      if (program.duration > maxFillerDuration) {
        this.logger.trace(
          'Skipping program %s (%s) from filler list %s because it is too long (%d > %d)',
          program.uuid,
          program.title,
          pickedFiller.fillerShow.uuid,
          program.duration,
          maxDuration,
        );
        continue;
      }

      const timeSincePlayed = timeSinceProgramPlayed(program.uuid);

      // Channel level cooldown in effect for this program
      if (timeSincePlayed < fillerRepeatCooldownMs) {
        this.logger.trace(
          'Skipping program %s (%s) from filler list %s because cooldown is in effect (%d < %d)',
          program.uuid,
          program.title,
          pickedFiller.fillerShow.uuid,
          timeSincePlayed,
          fillerRepeatCooldownMs,
        );
        const timeUntilProgramCanPlay =
          fillerRepeatCooldownMs - timeSincePlayed;
        if (program.duration + timeUntilProgramCanPlay <= maxFillerDuration) {
          minimumWait = Math.min(minimumWait, timeUntilProgramCanPlay);
          this.logger.trace('New minimumWait: %d', minimumWait);
        }
        continue;
      }

      candidates.push({ program, timeSincePlayed });
    }

    // Freshest first, so the stalest program earns the highest rank. Ranking
    // by position rather than by elapsed time keeps the spread between fresh
    // and stale identical whatever the cooldown is set to — elapsed time has
    // no fixed scale to measure against, position does. The sort is stable,
    // so the shuffle above still breaks ties, including the large tie among
    // every never-played program.
    candidates.sort((a, b) => a.timeSincePlayed - b.timeSincePlayed);

    let programTotalWeight = 0;
    let pickedProgram: Nullable<ProgramOrmWithExternalIds> = null;

    for (const [index, { program }] of candidates.entries()) {
      // Squared so the stalest programs pull clearly ahead rather than
      // edging out the rest. Multiplied by duration, not summed with it, so
      // neither signal can swamp the other by sheer magnitude.
      const rank = index + 1;
      const programWeight = rank * rank * normalizeDuration(program.duration);
      programTotalWeight += programWeight;
      if (this.weightedPick('program', programWeight, programTotalWeight)) {
        pickedProgram = program;
      }
      // Continue iterating — reservoir sampling requires seeing all candidates.
    }

    if (pickedProgram) {
      return {
        filler: pickedProgram,
        fillerListId: pickedFiller.fillerShowUuid,
        fillerSourceType: pickedFiller.sourceType ?? 'collection',
        minimumWait: 0,
      };
    }

    return {
      filler: null,
      fillerListId: null,
      minimumWait: minimumWait < 0 ? 15_000 : minimumWait,
    };
  }

  // Exposed to we can delineate weighted pick calls in our tests
  // It's ugly... but it works.
  weightedPick(_reason: string, numerator: number, denominator: number) {
    return random.bool(numerator, denominator);
  }
}

// Grows with duration so longer clips stay competitive. Short clips fit more
// of the gaps, so bin-packing alone would over-expose them.
function normalizeDuration(durationMs: number) {
  let durationMins = durationMs / (60 * 1000);
  if (durationMins >= 3.0) {
    durationMins = 3.0 + Math.log(durationMins);
  }
  const y = 10000 * (Math.ceil(durationMins * 1000) + 1);
  return Math.ceil(y / 1000000) + 1;
}
