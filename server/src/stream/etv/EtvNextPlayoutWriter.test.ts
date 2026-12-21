import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration.js';
import type { Watermark } from '@tunarr/types';
import type { NonEmptyArray } from 'ts-essentials';
import { describe, expect, test, vi } from 'vitest';
import { REMOTE_MEDIA_SOURCE_ID } from '../../db/derived_types/StreamLineup.ts';
import type { StreamLineupItem } from '../../db/derived_types/StreamLineup.ts';
import type { GetCurrentLineupItemRequest } from '../StreamProgramCalculator.ts';
import type { ChannelOrm } from '../../db/schema/Channel.ts';
import type { ChannelOrmWithTranscodeConfig } from '../../db/schema/derivedTypes.ts';
import { Result } from '../../types/result.ts';
import type { StreamSelectionResult } from '../../ffmpeg/StreamSelectionEvaluator.ts';
import type {
  AudioStreamDetails,
  StreamDetails,
  SubtitleStreamDetails,
} from '../types.ts';
import {
  FileStreamSource,
  HttpStreamSource,
  ScriptStreamSource,
} from '../types.ts';
import type { ResolvedRemoteStream } from '../remote/RemoteStreamResolver.ts';
import { StreamTerminationRequestedError } from './EtvNextPlayoutItemMapper.ts';
import {
  EtvNextPlayoutWriter,
  MaxCallbacksPerWindow,
  MaxItemsPerWindow,
  MaxResolveSkips,
  MinResolvedItemMs,
  ResolverErrorItemMs,
} from './EtvNextPlayoutWriter.ts';
import { PlayoutItemSchema } from './generated/playout.ts';

dayjs.extend(duration);

const tenMinutes = dayjs.duration({ minutes: 10 });

const startMs = Date.parse('2026-02-23T20:00:00.000-05:00');

const channel = {
  uuid: 'chan-1',
  offline: { mode: 'pic', picture: '/media/offline.png' },
  transcodeConfig: { resolution: { widthPx: 1920, heightPx: 1080 } },
} as unknown as ChannelOrmWithTranscodeConfig;

const programItem = (streamDuration: number): StreamLineupItem =>
  ({
    type: 'program',
    program: { uuid: 'prog-1', mediaSourceId: 'src-1' },
    infiniteLoop: false,
    programBeginMs: startMs,
    duration: streamDuration,
    streamDuration,
    startOffset: 0,
  }) as unknown as StreamLineupItem;

const offlineItem = (streamDuration: number): StreamLineupItem => ({
  type: 'offline',
  programBeginMs: startMs,
  duration: streamDuration,
  streamDuration,
  startOffset: 0,
});

/** Builds a writer whose five collaborators are fakes. */
function makeWriter({
  items,
  streamFails = false,
  noMediaSource = false,
  streamDetails = { duration: tenMinutes },
  selection,
  selectionFails = false,
  watermark,
  watermarkFails = false,
  channelContext = channel,
  remoteStreamResolver,
  webvttSidecarEnabled = false,
}: {
  items: StreamLineupItem[];
  streamFails?: boolean;
  noMediaSource?: boolean;
  streamDetails?: StreamDetails;
  selection?: StreamSelectionResult;
  selectionFails?: boolean;
  watermark?: Watermark;
  watermarkFails?: boolean;
  channelContext?: ChannelOrm;
  remoteStreamResolver?: {
    resolve: ReturnType<
      typeof vi.fn<() => Promise<ResolvedRemoteStream | undefined>>
    >;
  };
  webvttSidecarEnabled?: boolean;
}) {
  let call = 0;
  const programCalculator = {
    getCurrentLineupItem: vi.fn((_request: GetCurrentLineupItemRequest) => {
      const item = items[Math.min(call++, items.length - 1)];
      return Promise.resolve(
        item
          ? Result.success({ lineupItem: item, channelContext })
          : Result.failure<never>('no lineup'),
      );
    }),
  };

  const streamDetailsFetcher = {
    getStream: vi.fn(() =>
      Promise.resolve(
        streamFails
          ? Result.failure<never>('unreadable')
          : Result.success({
              streamSource: new FileStreamSource('/media/a.mkv'),
              streamDetails,
            }),
      ),
    ),
  };

  const mediaSourceDB = {
    getById: vi.fn(() =>
      Promise.resolve(noMediaSource ? null : { id: 'src-1' }),
    ),
  };

  const onDemandService = {
    getLiveTimestamp: vi.fn((_id: string, t: number) => Promise.resolve(t)),
  };

  const streamSelector = {
    selectAudioAndSubtitleStreams: vi.fn(() =>
      selectionFails
        ? Promise.reject(new Error('profile did not evaluate'))
        : Promise.resolve(
            selection ?? { audioStream: { index: 1 }, subtitleStream: null },
          ),
    ),
    selectSubtitleStream: vi.fn(() =>
      selectionFails
        ? Promise.reject(new Error('profile did not evaluate'))
        : Promise.resolve(selection?.subtitleStream ?? null),
    ),
  };

  const watermarkResolver = {
    resolve: vi.fn((_request: { channel: ChannelOrm }) =>
      watermarkFails
        ? Promise.reject(new Error('image cache unavailable'))
        : Promise.resolve(watermark),
    ),
  };

  const channelAssetResolver = {
    resolveImageAsset: vi.fn((raw: string | undefined) => Promise.resolve(raw)),
    resolveSoundtrackAsset: vi.fn((raw: string | undefined) =>
      Promise.resolve(raw),
    ),
  };

  const featureFlagService = {
    get: vi.fn((flag: string) =>
      flag === 'webvttSidecarEnabled' ? webvttSidecarEnabled : false,
    ),
  };

  const writer = new EtvNextPlayoutWriter(
    programCalculator as never,
    streamDetailsFetcher as never,
    mediaSourceDB as never,
    onDemandService as never,
    streamSelector as never,
    watermarkResolver as never,
    channelAssetResolver as never,
    remoteStreamResolver as never,
    featureFlagService as never,
  );

  // The logger is normally supplied by the DI decorator.
  const logger = {
    warn: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  };
  Object.defineProperty(writer, 'logger', { value: logger });

  return {
    writer,
    programCalculator,
    streamDetailsFetcher,
    mediaSourceDB,
    onDemandService,
    streamSelector,
    watermarkResolver,
    channelAssetResolver,
    logger,
  };
}

describe('materializeWindow', () => {
  test('walks the schedule forward, advancing by each item stream duration', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000), programItem(300_000), programItem(900_000)],
    });

    const window = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 1_800_000,
    });

    expect(window.items).toHaveLength(3);
    expect(window.finishMs).toBe(startMs + 1_800_000);
    expect(Date.parse(window.items[0].start)).toBe(startMs);
    expect(Date.parse(window.items[1].start)).toBe(startMs + 600_000);
    expect(Date.parse(window.items[2].start)).toBe(startMs + 900_000);
  });

  // Play history is stamped with the requested time, and the filler cooldown
  // reads history with an open upper bound, so a read-ahead that recorded
  // plays would put the channel on cooldown for programs it has not aired.
  test('never records a play for a moment that has not aired', async () => {
    const { writer, programCalculator } = makeWriter({
      items: [programItem(600_000), programItem(600_000)],
    });

    await writer.materializeWindow({ channel, startMs, windowMs: 1_200_000 });

    expect(programCalculator.getCurrentLineupItem).toHaveBeenCalled();
    for (const [request] of programCalculator.getCurrentLineupItem.mock.calls) {
      expect(request).toMatchObject({ recordPlayHistory: false });
    }
  });

  test('leaves no gap between one item finishing and the next starting', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000), programItem(600_000)],
    });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 1_200_000,
    });

    expect(Date.parse(items[0].finish)).toBe(Date.parse(items[1].start));
  });

  test('stays gapless and on whole milliseconds with fractional durations', async () => {
    const { writer } = makeWriter({
      items: [programItem(1000.999), programItem(1000.999)],
    });

    const window = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 2_000,
    });

    expect(window.items).toHaveLength(2);
    expect(Date.parse(window.items[0].finish)).toBe(
      Date.parse(window.items[1].start),
    );
    expect(Date.parse(window.items[1].start)).toBe(startMs + 1000);
    expect(window.finishMs).toBe(startMs + 2000);
  });

  test('stops at the window edge rather than overshooting it', async () => {
    const { writer } = makeWriter({ items: [programItem(600_000)] });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 1_000_000,
    });

    expect(items).toHaveLength(2);
    expect(Date.parse(items[1].start)).toBeLessThan(startMs + 1_000_000);
  });

  test('translates wall clock through the on-demand cursor', async () => {
    const { writer, onDemandService } = makeWriter({
      items: [programItem(600_000)],
    });

    await writer.materializeWindow({ channel, startMs, windowMs: 600_000 });

    expect(onDemandService.getLiveTimestamp).toHaveBeenCalledWith(
      'chan-1',
      startMs,
    );
  });

  test('every materialized item strict-parses against the schema', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000), offlineItem(600_000)],
    });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 1_200_000,
    });

    for (const item of items) {
      expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
    }
  });

  test('gives offline slots the channel picture', async () => {
    const { writer } = makeWriter({ items: [offlineItem(600_000)] });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 600_000,
    });

    expect(items[0].tracks?.video?.source).toEqual({
      source_type: 'local',
      path: '/media/offline.png',
    });
  });

  test('does not ask for a stream on an offline slot', async () => {
    const { writer, streamDetailsFetcher } = makeWriter({
      items: [offlineItem(600_000)],
    });

    await writer.materializeWindow({ channel, startMs, windowMs: 600_000 });

    expect(streamDetailsFetcher.getStream).not.toHaveBeenCalled();
  });
});

describe('stream selection', () => {
  const japanese: AudioStreamDetails = {
    index: 1,
    codec: 'aac',
    language: 'jpn',
  };
  const english: AudioStreamDetails = {
    index: 2,
    codec: 'aac',
    language: 'eng',
  };
  const audioDetails: NonEmptyArray<AudioStreamDetails> = [japanese, english];

  const pgs: SubtitleStreamDetails = {
    type: 'embedded',
    codec: 'hdmv_pgs_subtitle',
    index: 4,
    default: false,
    forced: false,
    sdh: false,
  };

  const subtitledChannel = {
    ...channel,
    subtitlesEnabled: true,
  } as ChannelOrmWithTranscodeConfig;

  const resolveOne = (
    writer: EtvNextPlayoutWriter,
    target = subtitledChannel,
  ) => writer.resolveDynamicItem({ channel: target, startMs });

  test('sends the tracks the channel profile chose', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        audioDetails,
        subtitleDetails: [pgs],
      },
      selection: { audioStream: english, subtitleStream: pgs },
    });

    const { item } = await resolveOne(writer);

    expect(streamSelector.selectAudioAndSubtitleStreams).toHaveBeenCalledWith(
      expect.objectContaining({
        audioStreams: audioDetails,
        subtitleStreams: [pgs],
      }),
    );
    expect(item.tracks).toEqual({
      audio: { stream_index: 2 },
      subtitle: { stream_index: 4 },
    });
  });

  // Profiles own subtitles, so the legacy channel toggle no longer gates them.
  test('sends the profile subtitle on a channel with the legacy toggle off', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        audioDetails,
        subtitleDetails: [pgs],
      },
      selection: { audioStream: english, subtitleStream: pgs },
    });

    const { item } = await resolveOne(writer, {
      ...channel,
      subtitlesEnabled: false,
    } as ChannelOrmWithTranscodeConfig);

    expect(item.tracks).toEqual({
      audio: { stream_index: 2 },
      subtitle: { stream_index: 4 },
    });
  });

  test('keeps the item when the profile fails, leaving tracks to the worker', async () => {
    const { writer, logger } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: { duration: tenMinutes, audioDetails },
      selectionFails: true,
    });

    const { item } = await resolveOne(writer);

    expect(item.source).toMatchObject({ path: '/media/a.mkv' });
    expect(item.tracks).toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  // The worker plays silence in place of the missing audio stream.
  test('skips selection for a file with no audio and adds no audio track', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: { duration: tenMinutes },
    });

    const { item } = await resolveOne(writer);

    expect(streamSelector.selectAudioAndSubtitleStreams).not.toHaveBeenCalled();
    expect(streamSelector.selectSubtitleStream).not.toHaveBeenCalled();
    expect(item.tracks?.audio).toBeUndefined();
  });

  test('selects a subtitle for a file with no audio', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: { duration: tenMinutes, subtitleDetails: [pgs] },
      selection: { audioStream: english, subtitleStream: pgs },
    });

    const { item } = await resolveOne(writer);

    expect(streamSelector.selectAudioAndSubtitleStreams).not.toHaveBeenCalled();
    expect(streamSelector.selectSubtitleStream).toHaveBeenCalledWith(
      expect.objectContaining({ subtitleStreams: [pgs] }),
    );
    expect(item.tracks).toEqual({ subtitle: { stream_index: 4 } });
  });

  test('selects a subtitle for a file with no audio on a channel with the legacy toggle off', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: { duration: tenMinutes, subtitleDetails: [pgs] },
      selection: { audioStream: english, subtitleStream: pgs },
    });

    const { item } = await resolveOne(writer, {
      ...channel,
      subtitlesEnabled: false,
    } as ChannelOrmWithTranscodeConfig);

    expect(streamSelector.selectSubtitleStream).toHaveBeenCalled();
    expect(item.tracks).toEqual({ subtitle: { stream_index: 4 } });
  });

  test('selects on the materialized path too', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: { duration: tenMinutes, audioDetails },
      selection: { audioStream: english, subtitleStream: null },
    });

    const window = await writer.materializeWindow({
      channel: subtitledChannel,
      startMs,
      windowMs: 600_000,
    });

    expect(window.items[0]?.tracks).toEqual({ audio: { stream_index: 2 } });
  });
});

describe('watermarks', () => {
  const watermark: Watermark = {
    enabled: true,
    url: '/cache/logo.png',
    position: 'top-right',
    width: 10,
    verticalMargin: 2,
    horizontalMargin: 3,
    duration: 0,
    opacity: 100,
  };

  test('draws the watermark the resolver chose over a program', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000)],
      watermark,
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.watermark).toMatchObject({
      source: { source_type: 'local', path: '/cache/logo.png' },
      location: 'top_right',
    });
  });

  test('takes the watermark from the redirect target, not the tuned channel', async () => {
    const target = { uuid: 'chan-target' } as ChannelOrm;
    const { writer, watermarkResolver } = makeWriter({
      items: [programItem(600_000)],
      watermark,
      channelContext: target,
    });

    await writer.materializeWindow({ channel, startMs, windowMs: 600_000 });

    expect(watermarkResolver.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ channel: target }),
    );
  });

  test('draws none over flex', async () => {
    const { writer, watermarkResolver } = makeWriter({
      items: [offlineItem(600_000)],
      watermark,
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.watermark).toBeUndefined();
    expect(watermarkResolver.resolve).not.toHaveBeenCalled();
  });

  test('draws none over an error screen', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000)],
      watermark,
      streamFails: true,
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(item.watermark).toBeUndefined();
  });

  test('keeps the program when the watermark cannot be resolved', async () => {
    const { writer, logger } = makeWriter({
      items: [programItem(600_000)],
      watermarkFails: true,
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.source).toMatchObject({ path: '/media/a.mkv' });
    expect(item.watermark).toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  test('skips resolving and attaching watermarks on hls_direct_v2 channels', async () => {
    const { writer, watermarkResolver } = makeWriter({
      items: [programItem(600_000)],
      watermark,
    });

    const directV2Channel = {
      ...channel,
      streamMode: 'hls_direct_v2',
    } as unknown as ChannelOrmWithTranscodeConfig;

    const { item } = await writer.resolveDynamicItem({
      channel: directV2Channel,
      startMs,
    });

    expect(item.watermark).toBeUndefined();
    expect(watermarkResolver.resolve).not.toHaveBeenCalled();
  });

  test('skips resolving and attaching watermarks for remote streams on hls_direct_v2 channels', async () => {
    const remoteStreamResolver = {
      resolve: vi.fn(() =>
        Promise.resolve({
          source: new HttpStreamSource('https://cdn.example/live.m3u8'),
          isLive: true,
        }),
      ),
    };
    const { writer, watermarkResolver } = makeWriter({
      items: [
        {
          type: 'program',
          program: { uuid: 'remote-1', mediaSourceId: REMOTE_MEDIA_SOURCE_ID },
          infiniteLoop: false,
          programBeginMs: startMs,
          duration: 600_000,
          streamDuration: 600_000,
          startOffset: 0,
        } as unknown as StreamLineupItem,
      ],
      watermark,
      remoteStreamResolver,
    });

    const directV2Channel = {
      ...channel,
      streamMode: 'hls_direct_v2',
    } as unknown as ChannelOrmWithTranscodeConfig;

    const { item } = await writer.resolveDynamicItem({
      channel: directV2Channel,
      startMs,
    });

    expect(item.watermark).toBeUndefined();
    expect(watermarkResolver.resolve).not.toHaveBeenCalled();
  });
});

describe('hls_direct_v2 subtitle handling', () => {
  const englishAudio: AudioStreamDetails = {
    index: 1,
    codec: 'aac',
    language: 'eng',
  };
  const audioDetails: NonEmptyArray<AudioStreamDetails> = [englishAudio];

  const textSub: SubtitleStreamDetails = {
    type: 'embedded',
    codec: 'subrip',
    index: 3,
    default: true,
    forced: false,
    sdh: false,
  };

  const pgsSub: SubtitleStreamDetails = {
    type: 'embedded',
    codec: 'hdmv_pgs_subtitle',
    index: 4,
    default: false,
    forced: false,
    sdh: false,
  };

  const directV2Channel = {
    ...channel,
    streamMode: 'hls_direct_v2',
  } as unknown as ChannelOrmWithTranscodeConfig;

  test('omits subtitles in burn mode while keeping audio selection', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        audioDetails,
        subtitleDetails: [textSub],
      },
      selection: { audioStream: englishAudio, subtitleStream: textSub },
      webvttSidecarEnabled: false,
    });

    const { item } = await writer.resolveDynamicItem({
      channel: directV2Channel,
      startMs,
    });

    expect(streamSelector.selectAudioAndSubtitleStreams).toHaveBeenCalledWith(
      expect.objectContaining({
        hints: { allowUnextracted: true },
      }),
    );
    expect(item.tracks).toEqual({
      audio: { stream_index: 1 },
    });
  });

  test('skips subtitle selection entirely for video-only items in burn mode', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        subtitleDetails: [textSub],
      },
      selection: { audioStream: englishAudio, subtitleStream: textSub },
      webvttSidecarEnabled: false,
    });

    const { item } = await writer.resolveDynamicItem({
      channel: directV2Channel,
      startMs,
    });

    expect(streamSelector.selectSubtitleStream).not.toHaveBeenCalled();
    expect(item.tracks).toBeUndefined();
  });

  test('prefers and attaches text subtitles when WebVTT sidecar mode is enabled', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        audioDetails,
        subtitleDetails: [pgsSub, textSub],
      },
      selection: { audioStream: englishAudio, subtitleStream: textSub },
      webvttSidecarEnabled: true,
    });

    const { item } = await writer.resolveDynamicItem({
      channel: directV2Channel,
      startMs,
    });

    expect(streamSelector.selectAudioAndSubtitleStreams).toHaveBeenCalledWith(
      expect.objectContaining({
        hints: { preferTextBased: true },
      }),
    );
    expect(item.tracks).toEqual({
      audio: { stream_index: 1 },
      subtitle: { stream_index: 3 },
    });
  });

  test('skips image-based subtitles even when WebVTT sidecar mode is enabled', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        audioDetails,
        subtitleDetails: [pgsSub],
      },
      selection: { audioStream: englishAudio, subtitleStream: pgsSub },
      webvttSidecarEnabled: true,
    });

    const { item } = await writer.resolveDynamicItem({
      channel: directV2Channel,
      startMs,
    });

    expect(streamSelector.selectAudioAndSubtitleStreams).toHaveBeenCalledWith(
      expect.objectContaining({
        hints: { preferTextBased: true },
      }),
    );
    expect(item.tracks).toEqual({
      audio: { stream_index: 1 },
    });
  });

  test('skips image-based subtitles for video-only items in convert mode', async () => {
    const { writer, streamSelector } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        subtitleDetails: [pgsSub],
      },
      selection: { audioStream: englishAudio, subtitleStream: pgsSub },
      webvttSidecarEnabled: true,
    });

    const { item } = await writer.resolveDynamicItem({
      channel: directV2Channel,
      startMs,
    });

    expect(streamSelector.selectSubtitleStream).toHaveBeenCalledWith(
      expect.objectContaining({
        hints: { preferTextBased: true },
      }),
    );
    expect(item.tracks).toBeUndefined();
  });

  // ffprobe names DVB and XSUB tracks `dvb_subtitle` and `xsub`. Left in, a
  // profile could pick one over a text track the worker can convert.
  test.each(['dvb_subtitle', 'xsub'])(
    'keeps %s tracks away from the profile in convert mode',
    async (codec) => {
      const bitmapSub: SubtitleStreamDetails = {
        ...textSub,
        codec,
        index: 5,
      };
      const { writer, streamSelector } = makeWriter({
        items: [programItem(600_000)],
        streamDetails: {
          duration: tenMinutes,
          audioDetails,
          subtitleDetails: [bitmapSub, textSub],
        },
        selection: { audioStream: englishAudio, subtitleStream: textSub },
        webvttSidecarEnabled: true,
      });

      await writer.resolveDynamicItem({ channel: directV2Channel, startMs });

      expect(streamSelector.selectAudioAndSubtitleStreams).toHaveBeenCalledWith(
        expect.objectContaining({ subtitleStreams: [textSub] }),
      );
    },
  );

  test('respects explicit subtitleMode passed to materializeProgram', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000)],
      streamDetails: {
        duration: tenMinutes,
        audioDetails,
        subtitleDetails: [textSub],
      },
      selection: { audioStream: englishAudio, subtitleStream: textSub },
      webvttSidecarEnabled: false,
    });

    const converted = await writer.materializeProgram({
      channel: directV2Channel,
      lineupItem: programItem(600_000),
      startMs,
      subtitleMode: 'convert',
    });
    expect(converted.items[0]?.tracks).toEqual({
      audio: { stream_index: 1 },
      subtitle: { stream_index: 3 },
    });

    const burned = await writer.materializeProgram({
      channel: directV2Channel,
      lineupItem: programItem(600_000),
      startMs,
      subtitleMode: 'burn',
    });
    expect(burned.items[0]?.tracks).toEqual({
      audio: { stream_index: 1 },
    });
  });
});

describe('degradation', () => {
  // One unplayable program must not cost the channel its window, and the slot
  // has to keep its place or everything after it drifts off wall clock.
  test('keeps the slot and plays an error screen when the stream fails', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000), programItem(600_000)],
      streamFails: true,
    });

    const { items, ignored } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 1_200_000,
    });

    expect(items).toHaveLength(2);
    expect(items[0].tracks?.video?.source).toMatchObject({
      source_type: 'lavfi',
    });
    expect(Date.parse(items[1].start)).toBe(startMs + 600_000);
    expect(ignored.join(' ')).toContain('could not be resolved');
  });

  test('degrades the same way when the media source is gone', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000)],
      noMediaSource: true,
    });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 600_000,
    });

    expect(items[0].tracks?.video?.source).toMatchObject({
      source_type: 'lavfi',
    });
  });
});

describe('loop guards', () => {
  // A zero-length item would spin forever, and upstream picks overlapping
  // items by rfind, so it could also mask the item before it.
  test('stops rather than spinning on an item that does not advance', async () => {
    const { writer } = makeWriter({ items: [programItem(0)] });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 600_000,
    });

    expect(items).toEqual([]);
  });

  test('stops on an item shorter than a millisecond', async () => {
    const { writer } = makeWriter({ items: [programItem(0.5)] });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 600_000,
    });

    expect(items).toEqual([]);
  });

  test('stops when the schedule cannot answer', async () => {
    const { writer } = makeWriter({ items: [] });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 600_000,
    });

    expect(items).toEqual([]);
  });

  test('caps a window of very short items', async () => {
    const { writer } = makeWriter({ items: [programItem(1)] });

    const { items } = await writer.materializeWindow({
      channel,
      startMs,
      windowMs: 12 * 60 * 60 * 1000,
    });

    expect(items).toHaveLength(MaxItemsPerWindow);
  });
});

describe('resolveDynamicItem', () => {
  test('answers with the item playing at the position the worker asked about', async () => {
    const { writer } = makeWriter({ items: [programItem(600_000)] });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(Date.parse(item.start)).toBe(startMs);
    expect(Date.parse(item.finish)).toBe(startMs + 600_000);
    expect(item.source).toMatchObject({ source_type: 'local' });
  });

  // Unlike the read-ahead of a materialized window, this moment is about to
  // air, so the play has to be recorded.
  test('lets the calculator record the play', async () => {
    const { writer, programCalculator } = makeWriter({
      items: [programItem(600_000)],
    });

    await writer.resolveDynamicItem({ channel, startMs });

    const request = programCalculator.getCurrentLineupItem.mock.calls[0]?.[0];
    expect(request?.recordPlayHistory).toBeUndefined();
  });

  test('translates the position through the on-demand cursor', async () => {
    const { writer, programCalculator, onDemandService } = makeWriter({
      items: [programItem(600_000)],
    });
    onDemandService.getLiveTimestamp.mockResolvedValue(startMs - 3_600_000);

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(onDemandService.getLiveTimestamp).toHaveBeenCalledWith(
      'chan-1',
      startMs,
    );
    expect(programCalculator.getCurrentLineupItem).toHaveBeenCalledWith(
      expect.objectContaining({ startTime: startMs - 3_600_000 }),
    );

    // The worker forces start to the position it is transcoding, so the answer
    // stays on wall clock even though the schedule was asked about its own.
    expect(Date.parse(item.start)).toBe(startMs);
  });

  test('strict-parses against the playout schema', async () => {
    const { writer } = makeWriter({ items: [programItem(600_000)] });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
  });
});

describe('resolver failure', () => {
  // A failure the worker sees costs the viewer black video with nothing
  // logged, so an unanswerable moment comes back as a playable screen.
  test('answers a schedule failure with a short error screen', async () => {
    const { writer } = makeWriter({ items: [] });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(Date.parse(item.finish) - Date.parse(item.start)).toBe(
      ResolverErrorItemMs,
    );
  });

  // A zero-length answer is re-resolved the instant it starts, which spins the
  // worker against the endpoint.
  test('answers an item of no length with an error screen', async () => {
    const { writer } = makeWriter({ items: [programItem(0)] });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
  });

  test('keeps the error screen inside the placeholder window', async () => {
    const { writer } = makeWriter({ items: [] });

    const { item } = await writer.resolveDynamicItem({
      channel,
      startMs,
      untilMs: startMs + 5_000,
    });

    expect(Date.parse(item.finish) - Date.parse(item.start)).toBe(5_000);
  });

  test('still plays an error screen when the stream cannot be read', async () => {
    const { writer } = makeWriter({
      items: [programItem(600_000)],
      streamFails: true,
    });

    const { item, ignored } = await writer.resolveDynamicItem({
      channel,
      startMs,
    });

    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(ignored.join(' ')).toContain('could not be resolved');
  });
});

describe('the never-fail invariant', () => {
  // An instant Date.parse takes but the playout schema cannot render makes the
  // error screen itself throw. A throw here reaches Fastify as a 500, which
  // the worker plays as silent black, so the last fallback has to hold.
  test('answers an instant the error screen cannot render with a playable item', async () => {
    const { writer } = makeWriter({ items: [] });

    const { item } = await writer.resolveDynamicItem({
      channel,
      startMs: Date.parse('+012026-01-01T00:00:00.000Z'),
    });

    expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });

    // The fallback carries its own clock rather than the instant it was given.
    expect(Date.parse(item.start)).toBeGreaterThan(Date.now() - 10_000);
  });

  test('answers the largest instant Date.parse takes with a playable item', async () => {
    const { writer } = makeWriter({ items: [programItem(600_000)] });

    const { item } = await writer.resolveDynamicItem({
      channel,
      startMs: Date.parse('+275760-09-13T00:00:00.000Z'),
    });

    expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
  });

  // 'kill' asks for the stream to end, which only the caller can do, so it has
  // to survive the fallback rather than degrade to a screen.
  test('still asks for termination when the error screen is kill', async () => {
    const { writer } = makeWriter({ items: [] });
    const killChannel = {
      ...channel,
      transcodeConfig: { ...channel.transcodeConfig, errorScreen: 'kill' },
    } as ChannelOrmWithTranscodeConfig;

    await expect(
      writer.resolveDynamicItem({ channel: killChannel, startMs }),
    ).rejects.toThrow(StreamTerminationRequestedError);
  });
});

describe('items under the floor', () => {
  test('takes an item exactly at the floor', async () => {
    const { writer } = makeWriter({ items: [programItem(MinResolvedItemMs)] });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.source).toMatchObject({ source_type: 'local' });
  });

  // A viewer joining on the tail of a program lands here, and a transcode
  // stood up for the remainder costs more than the transition it covers.
  test('walks past a sub-second remainder and answers with the item after it', async () => {
    const { writer, programCalculator } = makeWriter({
      items: [programItem(400), programItem(600_000)],
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.source).toMatchObject({ source_type: 'local' });
    expect(Date.parse(item.finish) - Date.parse(item.start)).toBe(600_000);
    expect(programCalculator.getCurrentLineupItem.mock.calls.length).toBe(2);
  });

  // The remainder is folded into the transition, so the item after it takes
  // the position the worker asked about. Answering with the skipped-to instant
  // would have upstream seek backwards by the remainder.
  test('answers at the position the worker asked about, not the skipped-to one', async () => {
    const { writer, programCalculator } = makeWriter({
      items: [programItem(400), programItem(600_000)],
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(Date.parse(item.start)).toBe(startMs);
    expect(programCalculator.getCurrentLineupItem.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ startTime: startMs + 400 }),
    );
  });

  test('walks the schedule on its own clock rather than re-reading the cursor', async () => {
    const { writer, onDemandService } = makeWriter({
      items: [programItem(400), programItem(600_000)],
    });

    await writer.resolveDynamicItem({ channel, startMs });

    expect(onDemandService.getLiveTimestamp).toHaveBeenCalledTimes(1);
  });

  test('walks past several short items in a row', async () => {
    const { writer, programCalculator } = makeWriter({
      items: [
        programItem(200),
        programItem(1),
        programItem(300),
        programItem(600_000),
      ],
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.source).toMatchObject({ source_type: 'local' });
    expect(programCalculator.getCurrentLineupItem.mock.calls.length).toBe(4);
  });

  // A schedule that answers every instant with a millisecond of filler cannot
  // be walked to anything playable, so it exhausts the skip count.
  test('gives up on a run of millisecond items and says so loudly', async () => {
    const { writer, programCalculator, logger } = makeWriter({
      items: [programItem(1)],
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(
      Date.parse(item.finish) - Date.parse(item.start),
    ).toBeGreaterThanOrEqual(MinResolvedItemMs);
    expect(programCalculator.getCurrentLineupItem.mock.calls.length).toBe(
      MaxResolveSkips + 1,
    );
    expect(logger.error).toHaveBeenCalled();
  });

  // Items just under the floor would clear the skip count while walking the
  // channel seconds ahead of its schedule, so the time budget catches them.
  test('gives up once the walk would fold too much time into the transition', async () => {
    const { writer, programCalculator, logger } = makeWriter({
      items: [programItem(MinResolvedItemMs - 1)],
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(logger.error).toHaveBeenCalled();

    // Two skips of 999 ms fit under the 2 s budget and a third does not, so
    // the walk stops well short of the skip count.
    expect(programCalculator.getCurrentLineupItem.mock.calls.length).toBe(3);
    expect(
      programCalculator.getCurrentLineupItem.mock.calls.length,
    ).toBeLessThan(MaxResolveSkips + 1);
  });
});

describe('callback rate', () => {
  test('backs a channel off once it blows its callback budget', async () => {
    const { writer, programCalculator } = makeWriter({
      items: [programItem(600_000)],
    });

    for (let i = 0; i < MaxCallbacksPerWindow + 3; i++) {
      const { item } = await writer.resolveDynamicItem({ channel, startMs });
      expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
    }

    expect(programCalculator.getCurrentLineupItem.mock.calls.length).toBe(
      MaxCallbacksPerWindow,
    );
  });

  test("counts each channel's budget on its own", async () => {
    const { writer, programCalculator } = makeWriter({
      items: [programItem(600_000)],
    });
    const other = {
      ...channel,
      uuid: 'chan-2',
    } as ChannelOrmWithTranscodeConfig;

    for (let i = 0; i < MaxCallbacksPerWindow + 3; i++) {
      await writer.resolveDynamicItem({ channel, startMs });
    }
    await writer.resolveDynamicItem({ channel: other, startMs });

    expect(programCalculator.getCurrentLineupItem.mock.calls.length).toBe(
      MaxCallbacksPerWindow + 1,
    );
  });
});

const remoteProgramItem = (streamDuration: number): StreamLineupItem =>
  ({
    type: 'program',
    program: {
      uuid: 'remote-prog-1',
      sourceType: 'remote_stream',
      mediaSourceId: REMOTE_MEDIA_SOURCE_ID,
    },
    infiniteLoop: false,
    programBeginMs: startMs,
    duration: streamDuration,
    streamDuration,
    startOffset: 15_000,
  }) as unknown as StreamLineupItem;

describe('remote stream items', () => {
  test('maps a live script item with is_live and skips mediaSourceDB and details fetcher', async () => {
    const remoteStreamResolver = {
      resolve: vi.fn(() =>
        Promise.resolve<ResolvedRemoteStream>({
          source: new ScriptStreamSource('/usr/bin/streamlink', [
            '--stdout',
            'https://twitch.tv/test',
            'best',
          ]),
          isLive: true,
          probeHint: {
            video: [
              {
                stream_index: 0,
                codec: 'h264',
                width: 1920,
                height: 1080,
                pix_fmt: 'yuv420p',
              },
            ],
            audio: [{ stream_index: 1, codec: 'aac', channels: 2 }],
          },
        }),
      ),
    };

    const { writer, mediaSourceDB, streamDetailsFetcher, watermarkResolver } =
      makeWriter({
        items: [remoteProgramItem(600_000)],
        remoteStreamResolver,
      });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
    expect(item.source).toMatchObject({
      source_type: 'script',
      command: '/usr/bin/streamlink',
      args: ['--stdout', 'https://twitch.tv/test', 'best'],
      is_live: true,
    });
    expect(item.source?.in_point_ms).toBeUndefined();
    expect(item.source?.out_point_ms).toBeUndefined();
    expect(item.source?.probe_hint?.video?.[0]?.codec).toBe('h264');
    expect(mediaSourceDB.getById).not.toHaveBeenCalled();
    expect(streamDetailsFetcher.getStream).not.toHaveBeenCalled();
    expect(watermarkResolver.resolve).toHaveBeenCalledOnce();
  });

  test('maps a split-track finite HTTP item with audioSource and probeHint', async () => {
    const remoteStreamResolver = {
      resolve: vi.fn(() =>
        Promise.resolve<ResolvedRemoteStream>({
          source: new HttpStreamSource('https://cdn.example/video.mp4'),
          audioSource: new HttpStreamSource('https://cdn.example/audio.m4a'),
          isLive: false,
          probeHint: {
            video: [
              {
                stream_index: 0,
                codec: 'h264',
                width: 1280,
                height: 720,
                pix_fmt: 'yuv420p',
              },
            ],
          },
        }),
      ),
    };

    const { writer, mediaSourceDB, streamDetailsFetcher } = makeWriter({
      items: [remoteProgramItem(600_000)],
      remoteStreamResolver,
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
    expect(item.tracks?.video?.source).toMatchObject({
      source_type: 'http',
      uri: 'https://cdn.example/video.mp4',
      in_point_ms: 15_000,
    });
    expect(item.tracks?.audio?.source).toMatchObject({
      source_type: 'http',
      uri: 'https://cdn.example/audio.m4a',
      in_point_ms: 15_000,
    });
    expect(item.tracks?.video?.source?.is_live).toBeUndefined();
    expect(item.tracks?.video?.source?.probe_hint?.video?.[0]?.width).toBe(
      1280,
    );
    expect(mediaSourceDB.getById).not.toHaveBeenCalled();
    expect(streamDetailsFetcher.getStream).not.toHaveBeenCalled();
  });

  test('falls back to an error screen when remoteStreamResolver is not configured', async () => {
    const { writer, mediaSourceDB, streamDetailsFetcher, logger } = makeWriter({
      items: [remoteProgramItem(600_000)],
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(logger.warn).toHaveBeenCalled();
    expect(mediaSourceDB.getById).not.toHaveBeenCalled();
    expect(streamDetailsFetcher.getStream).not.toHaveBeenCalled();
  });

  test('falls back to an error screen when remoteStreamResolver returns undefined', async () => {
    const remoteStreamResolver = {
      resolve: vi.fn(() => Promise.resolve(undefined)),
    };

    const { writer, mediaSourceDB, streamDetailsFetcher } = makeWriter({
      items: [remoteProgramItem(600_000)],
      remoteStreamResolver,
    });

    const { item } = await writer.resolveDynamicItem({ channel, startMs });

    expect(PlayoutItemSchema.safeParse(item).error?.issues).toBeUndefined();
    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(remoteStreamResolver.resolve).toHaveBeenCalledOnce();
    expect(mediaSourceDB.getById).not.toHaveBeenCalled();
    expect(streamDetailsFetcher.getStream).not.toHaveBeenCalled();
  });

  test('resolves offline.picture and offline.soundtrack through ChannelAssetResolver and falls back when rejected', async () => {
    const { writer, channelAssetResolver } = makeWriter({
      items: [offlineItem(600_000)],
    });
    channelAssetResolver.resolveImageAsset.mockResolvedValue(undefined);
    channelAssetResolver.resolveSoundtrackAsset.mockResolvedValue(undefined);

    const offlineChannel = {
      ...channel,
      offline: {
        mode: 'pic',
        picture: 'file:///etc/passwd',
        soundtrack: 'file:///etc/shadow',
      },
    } as unknown as ChannelOrmWithTranscodeConfig;

    const { item } = await writer.resolveDynamicItem({
      channel: offlineChannel,
      startMs,
    });

    expect(channelAssetResolver.resolveImageAsset).toHaveBeenCalledWith(
      'file:///etc/passwd',
    );
    expect(channelAssetResolver.resolveSoundtrackAsset).toHaveBeenCalledWith(
      'file:///etc/shadow',
    );
    expect(item.tracks?.video?.source).toMatchObject({ source_type: 'lavfi' });
    expect(item.tracks?.audio?.source).toEqual({
      source_type: 'lavfi',
      params: 'anullsrc',
    });
  });

  test('does not resolve offline assets when mapping a normal program item', async () => {
    const { writer, channelAssetResolver } = makeWriter({
      items: [programItem(600_000)],
    });

    await writer.resolveDynamicItem({
      channel: {
        ...channel,
        offline: {
          mode: 'pic',
          picture: 'https://slow.example/offline.png',
          soundtrack: 'https://slow.example/loop.mp3',
        },
      } as unknown as ChannelOrmWithTranscodeConfig,
      startMs,
    });

    expect(channelAssetResolver.resolveImageAsset).not.toHaveBeenCalled();
    expect(channelAssetResolver.resolveSoundtrackAsset).not.toHaveBeenCalled();
  });
});
