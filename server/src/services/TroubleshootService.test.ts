import fs from 'node:fs/promises';
import { Result } from '@/types/result.js';
import type { TroubleshootStreamSelectionTrace } from '@tunarr/types';
import type {
  ChannelStreamMode,
  StreamSelectionProfile,
} from '@tunarr/types/schemas';
import { describe, expect, it, vi } from 'vitest';
import { OutputFormatTypes } from '../ffmpeg/builder/constants.ts';
import type { SubtitleMode } from '../stream/etv/generated/channelConfig.ts';
import type {
  AudioStreamDetails,
  StreamDetails,
  SubtitleStreamDetails,
} from '../stream/types.ts';
import { CelEvaluationService } from './CelEvaluationService.ts';
import type { StreamSelectionProgramRef } from './StreamSelectionProgramContextLoader.ts';
import type { StreamSelectionContext } from './StreamSelectionProfileResolver.ts';
import { TroubleshootService } from './TroubleshootService.ts';

// No subtitle has been extracted, so embedded text subtitles have no file.
vi.mock('../ffmpeg/SubtitleStreamPicker.ts', () => ({
  SubtitleStreamPicker: {
    getSubtitleDetailsWithExtractedPath: vi.fn(() => Promise.resolve()),
  },
}));

const CHANNEL_ID = 'channel-1';
const PROGRAM_ID = 'program-1';
const CUSTOM_SHOW_ID = 'custom-show-1';

const selectGermanSubtitles: StreamSelectionProfile = {
  uuid: 'profile-1',
  name: 'German subtitles',
  locked: false,
  rules: [
    {
      label: 'German',
      condition: 'true',
      audioAction: { type: 'default' },
      subtitleAction: {
        type: 'by_language',
        languages: ['ger'],
        filterType: 'any',
        allowImageBased: true,
        allowExternal: true,
        preferTextBased: false,
      },
    },
  ],
};

function subtitle(
  overrides: Partial<SubtitleStreamDetails>,
): SubtitleStreamDetails {
  return {
    type: 'embedded',
    codec: 'subrip',
    index: 2,
    default: false,
    forced: false,
    sdh: false,
    languageCodeISO6392: 'deu',
    ...overrides,
  };
}

type TraceOptions = {
  audioDetails?: AudioStreamDetails[];
  streamMode?: ChannelStreamMode;
  etvNextSubtitleMode?: SubtitleMode;
};

async function trace(
  subtitleDetails: SubtitleStreamDetails[],
  options: TraceOptions = {},
) {
  const resolveChain = vi.fn((_ctx: StreamSelectionContext) =>
    Promise.resolve([
      {
        level: 'custom_show' as const,
        sourceId: CUSTOM_SHOW_ID,
        profile: selectGermanSubtitles,
      },
    ]),
  );

  const service = new TroubleshootService(
    ...([
      {},
      {},
      { resolveChain },
      new CelEvaluationService(),
      ...Array.from({ length: 8 }, () => ({})),
      {
        load: (program: StreamSelectionProgramRef) =>
          Promise.resolve({
            title: program.title,
            type: program.type,
            showTitle: '',
            genres: [],
            libraryId: '',
          }),
      },
    ] as ConstructorParameters<typeof TroubleshootService>),
  );

  const streamDetails: StreamDetails = {
    audioDetails:
      'audioDetails' in options
        ? options.audioDetails
        : [{ index: 1, codec: 'aac', channels: 2 }],
    subtitleDetails,
  } as StreamDetails;

  const result: { streamSelection?: TroubleshootStreamSelectionTrace } = {};
  const errors: string[] = [];

  await (
    service as unknown as {
      traceStreamSelection(args: unknown): Promise<void>;
    }
  ).traceStreamSelection({
    channel: {
      uuid: CHANNEL_ID,
      name: 'Channel',
      number: 1,
      streamMode: options.streamMode ?? 'hls',
    },
    lineup: {
      items: [
        {
          type: 'content',
          id: PROGRAM_ID,
          durationMs: 1000,
          customShowId: CUSTOM_SHOW_ID,
        },
      ],
    },
    program: {
      uuid: PROGRAM_ID,
      title: 'Movie',
      type: 'movie',
      duration: 1000,
      mediaSourceId: 'media-source-1',
      externalKey: 'key',
      sourceType: 'jellyfin',
    },
    streamDetails: { streamSource: {}, streamDetails },
    result,
    errors,
    etvNextSubtitleMode: options.etvNextSubtitleMode,
  });

  expect(errors).toEqual([]);
  if (!result.streamSelection) {
    throw new Error('Expected streamSelection to be populated');
  }
  return {
    resolveChain,
    selection: result.streamSelection,
  };
}

describe('TroubleshootService stream selection trace', () => {
  it('resolves the chain with the custom show from the channel lineup', async () => {
    const { resolveChain, selection } = await trace([]);

    expect(resolveChain).toHaveBeenCalledExactlyOnceWith({
      channelId: CHANNEL_ID,
      programId: PROGRAM_ID,
      fillerListId: undefined,
      customShowId: CUSTOM_SHOW_ID,
    });
    expect(selection.pipelinePath).toBe('transcode');
  });

  // The transcode session can't use an embedded text subtitle until it is
  // extracted, so the trace must not report one as selected.
  it('does not select an unextracted embedded text subtitle', async () => {
    const { selection } = await trace([subtitle({ type: 'embedded' })]);

    expect(selection.pipelinePath).toBe('transcode');
    expect(selection.selectedSubtitleStream).toBeNull();
    expect(selection.subtitleReason).toBe(
      'No subtitle stream satisfied rule "German"',
    );
  });

  // Regression test for https://github.com/chrisbenincasa/tunarr/issues/1960
  it('matches a bibliographic language against a terminological stream', async () => {
    const { selection } = await trace([
      subtitle({ type: 'external', index: 3, path: '/subs/de.srt' }),
    ]);

    expect(selection.selectedSubtitleStream?.index).toBe(3);
  });

  it('reports no audio streams on a transcode channel without selecting a subtitle', async () => {
    const { selection } = await trace(
      [subtitle({ type: 'external', index: 4, path: '/subs/de.srt' })],
      { audioDetails: [] },
    );

    expect(selection.pipelinePath).toBe('transcode');
    expect(selection.selectedAudioStream).toBeUndefined();
    expect(selection.selectedSubtitleStream).toBeUndefined();
    expect(selection.subtitleReason).toBe('No audio streams available');
    expect(selection.levels).toHaveLength(0);
  });

  it('reports subtitleReason from the matched rule when no audio and no matching subtitle on passthrough', async () => {
    const { selection } = await trace([], {
      audioDetails: undefined,
      streamMode: 'hls_direct_v2',
    });

    expect(selection.pipelinePath).toBe('passthrough');
    expect(selection.selectedAudioStream).toBeUndefined();
    expect(selection.selectedSubtitleStream).toBeNull();
    expect(selection.subtitleReason).toBe(
      'No subtitle stream satisfied rule "German"',
    );
  });

  it('selects an unextracted embedded text subtitle on an HLS Direct v2 passthrough channel', async () => {
    const { selection } = await trace(
      [subtitle({ type: 'embedded', index: 5 })],
      {
        streamMode: 'hls_direct_v2',
      },
    );

    expect(selection.pipelinePath).toBe('passthrough');
    expect(selection.selectedSubtitleStream?.index).toBe(5);
  });

  it('drops image-based subtitles on an HLS Direct v2 passthrough channel', async () => {
    const { selection } = await trace(
      [subtitle({ type: 'embedded', codec: 'hdmv_pgs_subtitle', index: 6 })],
      {
        streamMode: 'hls_direct_v2',
      },
    );

    expect(selection.pipelinePath).toBe('passthrough');
    expect(selection.selectedSubtitleStream).toBeNull();
    expect(selection.subtitleReason).toBe(
      'Image-based subtitle (hdmv_pgs_subtitle) cannot be used in passthrough mode',
    );
  });

  it('selects an unextracted embedded text subtitle with no audio on a passthrough channel', async () => {
    const { selection } = await trace(
      [subtitle({ type: 'embedded', index: 7 })],
      {
        audioDetails: [],
        streamMode: 'hls_direct_v2',
      },
    );

    expect(selection.pipelinePath).toBe('passthrough');
    expect(selection.selectedAudioStream).toBeUndefined();
    expect(selection.selectedSubtitleStream?.index).toBe(7);
    expect(selection.levels).toHaveLength(1);
    expect(selection.levels[0]?.matched).toBe(true);
    expect(selection.levels[0]?.rules[0]?.applied).toBe(true);
  });

  it('omits subtitles for ErsatzTV-next HLS Direct v2 in burn mode', async () => {
    const { selection } = await trace(
      [subtitle({ type: 'embedded', index: 8 })],
      {
        streamMode: 'hls_direct_v2',
        etvNextSubtitleMode: 'burn',
      },
    );

    expect(selection.pipelinePath).toBe('passthrough');
    expect(selection.selectedSubtitleStream).toBeNull();
    expect(selection.subtitleReason).toBe(
      'Subtitles are omitted in HLS Direct v2 burn mode',
    );
  });

  it('filters bitmap subtitles for ErsatzTV-next HLS Direct v2 in convert mode', async () => {
    const { selection } = await trace(
      [
        subtitle({ type: 'embedded', codec: 'dvb_subtitle', index: 9 }),
        subtitle({ type: 'embedded', codec: 'subrip', index: 10 }),
      ],
      {
        streamMode: 'hls_direct_v2',
        etvNextSubtitleMode: 'convert',
      },
    );

    expect(selection.pipelinePath).toBe('passthrough');
    expect(selection.selectedSubtitleStream?.index).toBe(10);
  });

  it('selects subtitles with no audio for ErsatzTV-next HLS in burn mode', async () => {
    const { selection } = await trace(
      [subtitle({ type: 'external', index: 11, path: '/subs/de.srt' })],
      {
        audioDetails: [],
        streamMode: 'hls',
        etvNextSubtitleMode: 'burn',
      },
    );

    expect(selection.pipelinePath).toBe('transcode');
    expect(selection.selectedAudioStream).toBeUndefined();
    expect(selection.selectedSubtitleStream?.index).toBe(11);
  });
});

describe('TroubleshootService.runTroubleshoot call sites', () => {
  async function runWith({
    streamMode,
    audioDetails,
    subtitleDetails,
    useEtvNext = false,
    webvttSidecarEnabled = false,
  }: {
    streamMode: ChannelStreamMode;
    audioDetails?: AudioStreamDetails[];
    subtitleDetails: SubtitleStreamDetails[];
    useEtvNext?: boolean;
    webvttSidecarEnabled?: boolean;
  }) {
    const program = {
      uuid: PROGRAM_ID,
      title: 'Movie',
      type: 'movie' as const,
      duration: 1000,
      mediaSourceId: 'media-source-1',
      externalKey: 'key',
      sourceType: 'jellyfin' as const,
    };
    const channel = {
      uuid: CHANNEL_ID,
      name: 'Channel',
      number: 1,
      streamMode,
      useEtvNext,
      transcodeConfigId: 'tc-1',
      transcodeConfig: { uuid: 'tc-1' },
      fillerShows: [],
      icon: {
        path: '',
        width: 0,
        position: 'bottom-right' as const,
        duration: 0,
      },
      guideMinimumDuration: 0,
      groupTitle: '',
      startTime: 0,
      offline: { mode: 'pic' as const },
      duration: 0,
    };
    const lineup = {
      items: [
        {
          type: 'content' as const,
          id: PROGRAM_ID,
          durationMs: 1000,
          customShowId: CUSTOM_SHOW_ID,
        },
      ],
    };

    const programStreamFactory = vi.fn(() => ({
      setup: vi.fn(() => Promise.resolve(Result.failure(new Error('stop')))),
    }));
    const etvNextRunner = {
      run: vi.fn(() =>
        Promise.resolve({
          outputDirectory: '/tmp/unused-etv-next-test',
          notes: [],
          ffmpegCommand: '',
          exitCode: 0,
          signal: null,
          success: true,
          stderr: '',
          report: '',
        }),
      ),
    };
    const featureFlagService = {
      get: vi.fn((flag: string) =>
        flag === 'webvttSidecarEnabled' ? webvttSidecarEnabled : false,
      ),
    };

    const service = new TroubleshootService(
      ...([
        {
          getVersion: () => Promise.resolve({ versionString: '7.0' }),
          getHwAccels: () => Promise.resolve([]),
        },
        {
          getStream: () =>
            Promise.resolve(
              Result.success({
                streamSource: { type: 'http', path: 'http://example/video' },
                streamDetails: { audioDetails, subtitleDetails },
              }),
            ),
        },
        {
          resolveChain: () =>
            Promise.resolve([
              {
                level: 'custom_show' as const,
                sourceId: CUSTOM_SHOW_ID,
                profile: selectGermanSubtitles,
              },
            ]),
        },
        new CelEvaluationService(),
        { getProgramById: () => Promise.resolve(program) },
        {
          getById: () =>
            Promise.resolve({ uuid: 'media-source-1', type: 'jellyfin' }),
        },
        {
          getChannelOrm: () => Promise.resolve(channel),
          loadLineup: () => Promise.resolve(lineup),
        },
        {},
        programStreamFactory,
        { ffmpegSettings: () => ({}) },
        featureFlagService,
        etvNextRunner,
        {
          load: (ref: StreamSelectionProgramRef) =>
            Promise.resolve({
              title: ref.title,
              type: ref.type,
              showTitle: '',
              genres: [],
              libraryId: '',
            }),
        },
      ] as unknown as ConstructorParameters<typeof TroubleshootService>),
    );

    const createdTempDirs: string[] = [];
    vi.spyOn(
      service as unknown as {
        scheduleSessionCleanup: (sessionId: string, tempDir: string) => void;
      },
      'scheduleSessionCleanup',
    ).mockImplementation((_sessionId, tempDir) => {
      createdTempDirs.push(tempDir);
    });

    try {
      const result = await service.runTroubleshoot({
        programId: PROGRAM_ID,
        channelId: CHANNEL_ID,
        testDurationSeconds: 1,
      });
      return { result, programStreamFactory, etvNextRunner };
    } finally {
      await Promise.all(
        createdTempDirs.map((dir) =>
          fs.rm(dir, { recursive: true, force: true }).catch(() => {}),
        ),
      );
    }
  }

  it('uses HlsDirectOutputFormat and built-in passthrough policy for hls_direct_v2', async () => {
    const { result, programStreamFactory } = await runWith({
      streamMode: 'hls_direct_v2',
      audioDetails: [{ index: 1, codec: 'aac', channels: 2 }],
      subtitleDetails: [subtitle({ type: 'embedded', index: 5 })],
      webvttSidecarEnabled: false,
    });

    expect(result.streamSelection?.pipelinePath).toBe('passthrough');
    expect(result.streamSelection?.selectedSubtitleStream?.index).toBe(5);
    expect(programStreamFactory).toHaveBeenCalledOnce();
    const call = programStreamFactory.mock.calls[0] as unknown as [
      unknown,
      { type: string },
      { outputFormat: { type: string } },
    ];
    expect(call[1].type).toBe(OutputFormatTypes.HlsDirectV2);
    expect(call[2].outputFormat.type).toBe(OutputFormatTypes.HlsDirectV2);
  });

  it('keeps built-in hls transcode free of etv_next subtitle policy when no audio exists', async () => {
    const { result, programStreamFactory } = await runWith({
      streamMode: 'hls',
      audioDetails: [],
      subtitleDetails: [
        subtitle({ type: 'external', index: 4, path: '/subs/de.srt' }),
      ],
      webvttSidecarEnabled: false,
    });

    expect(result.streamSelection?.pipelinePath).toBe('transcode');
    expect(result.streamSelection?.selectedSubtitleStream).toBeUndefined();
    expect(result.streamSelection?.subtitleReason).toBe(
      'No audio streams available',
    );
    expect(programStreamFactory).toHaveBeenCalledOnce();
    const call = programStreamFactory.mock.calls[0] as unknown as [
      unknown,
      { type: string },
    ];
    expect(call[1].type).toBe(OutputFormatTypes.Hls);
  });

  it('applies etv_next burn-mode omission only when routed to ErsatzTV-next', async () => {
    const { result, etvNextRunner, programStreamFactory } = await runWith({
      streamMode: 'hls_direct_v2',
      audioDetails: [{ index: 1, codec: 'aac', channels: 2 }],
      subtitleDetails: [subtitle({ type: 'embedded', index: 8 })],
      useEtvNext: true,
      webvttSidecarEnabled: false,
    });

    expect(programStreamFactory).not.toHaveBeenCalled();
    expect(etvNextRunner.run).toHaveBeenCalledOnce();
    expect(etvNextRunner.run).toHaveBeenCalledWith(
      expect.objectContaining({ subtitleMode: 'burn' }),
    );
    expect(result.streamSelection?.pipelinePath).toBe('passthrough');
    expect(result.streamSelection?.selectedSubtitleStream).toBeNull();
    expect(result.streamSelection?.subtitleReason).toBe(
      'Subtitles are omitted in HLS Direct v2 burn mode',
    );
  });
});
