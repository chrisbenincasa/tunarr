import { inject, injectable } from 'inversify';
import type { NonEmptyArray } from 'ts-essentials';
import type { ContentBackedStreamLineupItem } from '../db/derived_types/StreamLineup.ts';
import {
  isCommercialLineupItem,
  isProgramLineupItem,
} from '../db/derived_types/StreamLineup.ts';
import type { ChannelOrm } from '../db/schema/Channel.ts';
import { CelEvaluationService } from '../services/CelEvaluationService.ts';
import { StreamSelectionProfileResolver } from '../services/StreamSelectionProfileResolver.ts';
import { StreamSelectionProgramContextLoader } from '../services/StreamSelectionProgramContextLoader.ts';
import type {
  AudioStreamDetails,
  SubtitleStreamDetails,
} from '../stream/types.ts';
import {
  buildCelContext,
  evaluateStreamSelectionChain,
  evaluateSubtitleSelectionChain,
} from './StreamSelectionEvaluator.ts';
import type { StreamSelectionHints } from './StreamSelectionEvaluator.ts';

type StreamSelectRequest = {
  channel: ChannelOrm;
  lineupItem: ContentBackedStreamLineupItem;
  audioStreams: NonEmptyArray<AudioStreamDetails>;
  subtitleStreams: SubtitleStreamDetails[];
  hints?: StreamSelectionHints;
};

type SubtitleSelectRequest = Omit<StreamSelectRequest, 'audioStreams'> & {
  audioStreams?: AudioStreamDetails[];
};

@injectable()
export class StreamSelector {
  constructor(
    @inject(StreamSelectionProfileResolver)
    private streamSelectionResolver: StreamSelectionProfileResolver,
    @inject(CelEvaluationService) private celService: CelEvaluationService,
    @inject(StreamSelectionProgramContextLoader)
    private programContextLoader: StreamSelectionProgramContextLoader,
  ) {}

  async selectAudioAndSubtitleStreams({
    channel,
    lineupItem,
    audioStreams,
    subtitleStreams,
    hints,
  }: StreamSelectRequest) {
    const chain = await this.streamSelectionResolver.resolveChain(
      this.buildSelectionContext(channel, lineupItem),
    );

    return await evaluateStreamSelectionChain(
      chain,
      audioStreams,
      subtitleStreams,
      this.celService,
      await this.buildCelContextFor(
        channel,
        lineupItem,
        audioStreams,
        subtitleStreams,
      ),
      lineupItem,
      hints,
    );
  }

  /**
   * Select a subtitle stream without selecting audio. Passthrough output keeps
   * the source audio untouched, so it has no audio stream to pick and content
   * with no audio at all must still get subtitles.
   */
  async selectSubtitleStream({
    channel,
    lineupItem,
    audioStreams = [],
    subtitleStreams,
    hints,
  }: SubtitleSelectRequest) {
    const chain = await this.streamSelectionResolver.resolveChain(
      this.buildSelectionContext(channel, lineupItem),
    );

    return await evaluateSubtitleSelectionChain(
      chain,
      subtitleStreams,
      this.celService,
      await this.buildCelContextFor(
        channel,
        lineupItem,
        audioStreams,
        subtitleStreams,
      ),
      lineupItem,
      hints,
    );
  }

  private buildSelectionContext(
    channel: ChannelOrm,
    lineupItem: ContentBackedStreamLineupItem,
  ) {
    if (isCommercialLineupItem(lineupItem)) {
      const isCustomShowFiller = lineupItem.fillerSourceType === 'custom-show';
      return {
        channelId: channel.uuid,
        programId: lineupItem.program.uuid,
        fillerListId: isCustomShowFiller ? undefined : lineupItem.fillerListId,
        customShowId: isCustomShowFiller ? lineupItem.fillerListId : undefined,
      };
    }

    return {
      channelId: channel.uuid,
      programId: lineupItem.program.uuid,
      fillerListId: undefined,
      customShowId: isProgramLineupItem(lineupItem)
        ? lineupItem.customShowId
        : undefined,
    };
  }

  private async buildCelContextFor(
    channel: ChannelOrm,
    lineupItem: ContentBackedStreamLineupItem,
    audioStreams: readonly AudioStreamDetails[],
    subtitleStreams: SubtitleStreamDetails[],
  ) {
    return buildCelContext(
      audioStreams,
      subtitleStreams,
      { name: channel.name, number: channel.number },
      await this.programContextLoader.load(lineupItem.program),
    );
  }
}
