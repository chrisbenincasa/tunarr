import type { StreamSelectionProfile } from '@tunarr/types/schemas';
import dayjs from 'dayjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaSourceId } from '../db/schema/base.ts';
import { QueryError } from '../external/BaseApiClient.ts';
import { CelEvaluationService } from '../services/CelEvaluationService.ts';
import type { ResolvedStreamSelectionProfile } from '../services/StreamSelectionProfileResolver.ts';
import {
  FileStreamSource,
  HttpStreamSource,
  type ProgramStreamResult,
  type SubtitleStreamDetails,
} from '../stream/types.ts';
import { Result } from '../types/result.ts';
import { getSubtitleCacheFilePath } from '../util/subtitles.ts';
import { SubtitleExtractorTask } from './SubtitleExtractorTask.ts';

vi.mock('@/util/logging/LoggerFactory.js', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    trace: vi.fn(),
    warn: vi.fn(),
    setBindings: vi.fn(),
  };
  return {
    LoggerFactory: {
      isInitialized: true,
      root: logger,
      child: () => logger,
    },
  };
});

// The task only needs TVGuideService as an injection token here, and importing
// the real one drags the DI container in through the scheduler, which cannot be
// constructed mid-import.
vi.mock('../services/TvGuideService.ts', () => ({
  TVGuideService: class {},
}));

// Used by PathCalculator (shared-storage lookups) and by the task's own
// check for whether an already-recorded subtitle file is still there.
const mockFileExists = vi.fn<(p: string) => Promise<boolean>>();
vi.mock('../util/fsUtil.ts', () => ({
  fileExists: (p: string) => mockFileExists(p),
}));

const mockGetStdout =
  vi.fn<(cmd: string, args: string[], opts?: unknown) => Promise<string>>();
vi.mock('../util/ChildProcessHelper.ts', () => ({
  ChildProcessHelper: class {
    getStdout(cmd: string, args: string[], opts?: unknown) {
      return mockGetStdout(cmd, args, opts);
    }
  },
}));

vi.mock('../ffmpeg/SubtitleStreamPicker.ts', () => ({
  SubtitleStreamPicker: {
    getSubtitleDetailsWithExtractedPath: vi.fn(() => Promise.resolve()),
  },
}));

const MEDIA_SOURCE_ID = 'media-source-1' as MediaSourceId;
const PROGRAM_ID = 'program-1';
const CHANNEL_ID = 'channel-1';
const CUSTOM_SHOW_ID = 'custom-show-1';
const SOURCE_SUBTITLE_PATH = '/data/media/movie.eng.srt';
const SHARED_SUBTITLE_PATH = '/mnt/media/movie.eng.srt';
const CACHED_SUBTITLE_PATH = '/tmp/test-tunarr/cache/subtitles/ab/cd/abcd.srt';
const SUBTITLE_KEY = '/Videos/jf-item-1/jf-item-1/Subtitles/0/Stream.srt';

type SubtitleRow = {
  uuid: string;
  subtitleType: 'embedded' | 'sidecar';
  codec: string;
  language: string;
  path?: string | null;
  sourcePath?: string | null;
  sourceKey?: string | null;
  streamIndex?: number | null;
  isExtracted?: boolean;
};

function makeSubtitle(row: SubtitleRow) {
  return {
    default: false,
    forced: false,
    isExtracted: false,
    path: null,
    programId: PROGRAM_ID,
    sdh: false,
    sourceKey: null,
    sourcePath: null,
    streamIndex: null,
    ...row,
  };
}

type Harness = ReturnType<typeof makeHarness>;

function makeHarness(opts: {
  subtitles: SubtitleRow[];
  sourceType?: 'jellyfin' | 'emby' | 'plex';
  replacePaths?: { localPath: string; serverPath: string }[];
  anyProfileMayPickSubtitles?: boolean;
  mayPickSubtitles?: boolean | ((ctx: { customShowId?: string }) => boolean);
  lineupCustomShowIds?: (string | undefined)[];
  fillerMayPickSubtitles?: boolean;
  enableSubtitleExtraction?: boolean;
  downloadedPath?: string;
}) {
  const sourceType = opts.sourceType ?? 'jellyfin';

  const mediaSource = {
    uuid: MEDIA_SOURCE_ID,
    name: 'Test Source',
    type: sourceType,
    uri: 'http://localhost:8096',
    accessToken: 'token',
    libraries: [],
    paths: [],
    replacePaths: opts.replacePaths ?? [],
  };

  const dbProgram = {
    uuid: PROGRAM_ID,
    externalKey: 'jf-item-1',
    mediaSourceId: MEDIA_SOURCE_ID,
    sourceType,
    subtitles: opts.subtitles.map(makeSubtitle),
    externalIds: [],
  };

  const setSubtitlePath = vi.fn<(uuid: string, path: string) => Promise<void>>(
    () => Promise.resolve(),
  );
  const getSubtitlesByPath = vi.fn(() => Promise.resolve('subtitle contents'));
  const getSubtitlesByKey = vi.fn(() => Promise.resolve('subtitle contents'));

  // Stands in for the real downloader: runs the fetch callback the task hands
  // it, so the test also covers which client method the task reaches for.
  const downloadSubtitlesIfNecessary = vi.fn(
    async (
      _item: unknown,
      _details: unknown,
      cb: (args: { extension: string }) => Promise<unknown>,
    ) => {
      await cb({ extension: 'srt' });
      return opts.downloadedPath;
    },
  );

  const apiClient = {
    getSubtitlesByPath,
    getSubtitles: getSubtitlesByKey,
  };

  const getChannelGuides = vi.fn((_range: unknown) =>
    Promise.resolve([
      {
        id: CHANNEL_ID,
        programs: [
          {
            type: 'content',
            id: PROGRAM_ID,
            program: {
              title: 'Test Movie',
              externalId: 'jf-item-1',
              mediaSourceId: MEDIA_SOURCE_ID,
              sourceType,
            },
          },
        ],
      },
    ]),
  );

  const mayPickSubtitles = vi.fn((ctx: { customShowId?: string }) =>
    Promise.resolve(
      typeof opts.mayPickSubtitles === 'function'
        ? opts.mayPickSubtitles(ctx)
        : (opts.mayPickSubtitles ?? true),
    ),
  );

  const fillerListMayPickSubtitles = vi.fn(
    (_fillerListId: string, _channelIds: string[]) =>
      Promise.resolve(opts.fillerMayPickSubtitles ?? false),
  );

  const getStream = vi.fn<() => Promise<Result<ProgramStreamResult>>>(() =>
    Promise.reject(new Error('should not be called')),
  );
  const getFillerPrograms = vi.fn((_id: string) =>
    Promise.resolve([dbProgram]),
  );
  const getProgramById = vi.fn((_id: string) => Promise.resolve(dbProgram));
  const resolveChain = vi.fn<
    (ctx: {
      channelId: string;
      programId?: string;
      customShowId?: string;
    }) => Promise<ResolvedStreamSelectionProfile[]>
  >(() => Promise.resolve([]));
  const loadProgramContext = vi.fn(() =>
    Promise.resolve({
      title: 'Test Movie',
      type: 'movie',
      showTitle: '',
      genres: [],
      libraryId: '',
    }),
  );

  const task = new SubtitleExtractorTask(
    {
      get: () => Promise.resolve({}),
      getChannelGuides,
    } as never,
    {
      loadLineup: () =>
        Promise.resolve({
          items: (opts.lineupCustomShowIds ?? [CUSTOM_SHOW_ID]).map(
            (customShowId) => ({
              type: 'content',
              id: PROGRAM_ID,
              durationMs: 1000,
              customShowId,
            }),
          ),
        }),
    } as never,
    {
      getStream,
    } as never,
    { getAll: () => Promise.resolve([mediaSource]) } as never,
    {
      ffmpegSettings: () => ({
        enableSubtitleExtraction: opts.enableSubtitleExtraction ?? false,
        ffmpegExecutablePath: '/usr/bin/ffmpeg',
      }),
    } as never,
    { databaseDirectory: '/tmp/test-tunarr' } as never,
    {
      getProgramById,
      setSubtitlePath,
    } as never,
    { downloadSubtitlesIfNecessary } as never,
    {
      getJellyfinApiClientForMediaSource: () => Promise.resolve(apiClient),
      getEmbyApiClientForMediaSource: () => Promise.resolve(apiClient),
      getPlexApiClientForMediaSource: () => Promise.resolve(apiClient),
    } as never,
    {
      anyProfileMayPickSubtitles: () =>
        Promise.resolve(opts.anyProfileMayPickSubtitles ?? true),
      mayPickSubtitles,
      fillerListMayPickSubtitles,
      resolveChain,
    } as never,
    {
      getAllFillerIds: () => Promise.resolve(['filler-1']),
      getFillerPrograms,
    } as never,
    new CelEvaluationService(),
    { load: loadProgramContext } as never,
  );

  return {
    task,
    getChannelGuides,
    mayPickSubtitles,
    fillerListMayPickSubtitles,
    resolveChain,
    getStream,
    getFillerPrograms,
    getProgramById,
    dbProgram,
    setSubtitlePath,
    downloadSubtitlesIfNecessary,
    getSubtitlesByPath,
    getSubtitlesByKey,
  };
}

async function run(harness: Harness) {
  const result = await harness.task.run({});
  expect(result.isSuccess()).toBe(true);
}

describe('SubtitleExtractorTask external subtitle top-up', () => {
  beforeEach(() => {
    mockFileExists.mockReset();
    mockFileExists.mockResolvedValue(false);
  });

  it('leaves a sidecar alone when its recorded file is still on disk', async () => {
    mockFileExists.mockImplementation((p) =>
      Promise.resolve(p === CACHED_SUBTITLE_PATH),
    );

    const harness = makeHarness({
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          path: CACHED_SUBTITLE_PATH,
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).not.toHaveBeenCalled();
    expect(harness.setSubtitlePath).not.toHaveBeenCalled();
  });

  it('prefers storage shared with the media source over downloading', async () => {
    mockFileExists.mockImplementation((p) =>
      Promise.resolve(p === SHARED_SUBTITLE_PATH),
    );

    const harness = makeHarness({
      replacePaths: [{ localPath: '/mnt/media', serverPath: '/data/media' }],
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          sourcePath: SOURCE_SUBTITLE_PATH,
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).not.toHaveBeenCalled();
    expect(harness.setSubtitlePath).toHaveBeenCalledWith(
      'sub-1',
      SHARED_SUBTITLE_PATH,
    );
  });

  it('downloads a sidecar the scan never managed to fetch', async () => {
    const harness = makeHarness({
      downloadedPath: CACHED_SUBTITLE_PATH,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          sourcePath: SOURCE_SUBTITLE_PATH,
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).toHaveBeenCalledTimes(1);
    expect(harness.setSubtitlePath).toHaveBeenCalledWith(
      'sub-1',
      CACHED_SUBTITLE_PATH,
    );
    // The in-memory row is kept in step with what was persisted.
    expect(harness.dbProgram.subtitles[0].path).toBe(CACHED_SUBTITLE_PATH);
  });

  it('re-downloads a sidecar whose cached copy has been deleted', async () => {
    const harness = makeHarness({
      downloadedPath: CACHED_SUBTITLE_PATH,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          // Recorded during a previous scan, but the file is gone.
          path: CACHED_SUBTITLE_PATH,
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).toHaveBeenCalledTimes(1);
  });

  it('addresses Jellyfin and Emby subtitles by their delivery route', async () => {
    for (const sourceType of ['jellyfin', 'emby'] as const) {
      const harness = makeHarness({
        sourceType,
        downloadedPath: CACHED_SUBTITLE_PATH,
        subtitles: [
          {
            uuid: 'sub-1',
            subtitleType: 'sidecar',
            codec: 'subrip',
            language: 'eng',
            sourceKey: SUBTITLE_KEY,
          },
        ],
      });

      await run(harness);

      expect(harness.getSubtitlesByPath).toHaveBeenCalledWith(SUBTITLE_KEY);
    }
  });

  it('addresses Plex subtitles by their stream key', async () => {
    const harness = makeHarness({
      sourceType: 'plex',
      downloadedPath: CACHED_SUBTITLE_PATH,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          sourceKey: '/library/streams/12345',
        },
      ],
    });

    await run(harness);

    expect(harness.getSubtitlesByKey).toHaveBeenCalledWith(
      '/library/streams/12345',
    );
  });

  it('does not record a path when the download fails', async () => {
    const harness = makeHarness({
      // The downloader returns nothing when it could not write a file.
      downloadedPath: undefined,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.setSubtitlePath).not.toHaveBeenCalled();
  });

  it('ignores embedded subtitles, which are extracted rather than fetched', async () => {
    const harness = makeHarness({
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'embedded',
          codec: 'subrip',
          language: 'eng',
          streamIndex: 2,
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).not.toHaveBeenCalled();
  });

  it('skips a sidecar with no way to reach it', async () => {
    const harness = makeHarness({
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).not.toHaveBeenCalled();
    expect(harness.setSubtitlePath).not.toHaveBeenCalled();
  });

  it('skips the guide entirely when no stored profile selects subtitles', async () => {
    const harness = makeHarness({
      anyProfileMayPickSubtitles: false,
      subtitles: [],
    });

    await run(harness);

    expect(harness.getChannelGuides).not.toHaveBeenCalled();
  });

  it('skips a program whose profile chain never selects subtitles', async () => {
    const harness = makeHarness({
      mayPickSubtitles: false,
      downloadedPath: CACHED_SUBTITLE_PATH,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).not.toHaveBeenCalled();
  });

  it("resolves each program's chain with its custom show from the lineup", async () => {
    const harness = makeHarness({ subtitles: [] });

    await run(harness);

    expect(harness.mayPickSubtitles).toHaveBeenCalledExactlyOnceWith({
      channelId: CHANNEL_ID,
      programId: PROGRAM_ID,
      customShowId: CUSTOM_SHOW_ID,
    });
  });

  it('prepares a program when a later airing in a custom show selects subtitles', async () => {
    const harness = makeHarness({
      lineupCustomShowIds: [undefined, CUSTOM_SHOW_ID],
      mayPickSubtitles: ({ customShowId }) => customShowId === CUSTOM_SHOW_ID,
      downloadedPath: CACHED_SUBTITLE_PATH,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.downloadSubtitlesIfNecessary).toHaveBeenCalledOnce();
  });

  it('leaves filler lists alone when their profiles never select subtitles', async () => {
    const harness = makeHarness({ mayPickSubtitles: false, subtitles: [] });

    await run(harness);

    expect(harness.getFillerPrograms).not.toHaveBeenCalled();
  });

  it('prepares programs in a filler list whose profile selects subtitles', async () => {
    const harness = makeHarness({
      mayPickSubtitles: false,
      fillerMayPickSubtitles: true,
      downloadedPath: CACHED_SUBTITLE_PATH,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'sidecar',
          codec: 'subrip',
          language: 'eng',
          sourceKey: SUBTITLE_KEY,
        },
      ],
    });

    await run(harness);

    expect(harness.fillerListMayPickSubtitles).toHaveBeenCalledWith(
      'filler-1',
      [CHANNEL_ID],
    );
    expect(harness.getFillerPrograms).toHaveBeenCalledWith('filler-1');
    expect(harness.downloadSubtitlesIfNecessary).toHaveBeenCalledOnce();
  });

  it('extracts an uncached embedded subtitle for a filler program', async () => {
    const harness = makeHarness({
      mayPickSubtitles: false,
      fillerMayPickSubtitles: true,
      enableSubtitleExtraction: true,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'embedded',
          codec: 'subrip',
          language: 'eng',
          streamIndex: 3,
        },
      ],
    });

    await run(harness);

    expect(harness.getStream).toHaveBeenCalledOnce();
  });

  it('skips fetching a filler program with no embedded text subtitles', async () => {
    const harness = makeHarness({
      mayPickSubtitles: false,
      fillerMayPickSubtitles: true,
      enableSubtitleExtraction: true,
      subtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'embedded',
          codec: 'hdmv_pgs_subtitle',
          language: 'eng',
          streamIndex: 3,
        },
      ],
    });

    await run(harness);

    expect(harness.getStream).not.toHaveBeenCalled();
  });

  it('fetches stream details for a filler program with no subtitle rows', async () => {
    const harness = makeHarness({
      mayPickSubtitles: false,
      fillerMayPickSubtitles: true,
      enableSubtitleExtraction: true,
      subtitles: [],
    });

    await run(harness);

    expect(harness.getStream).toHaveBeenCalledOnce();
  });

  it('yields to the event loop before each program', async () => {
    const harness = makeHarness({
      fillerMayPickSubtitles: true,
      subtitles: [],
    });
    harness.getFillerPrograms.mockResolvedValue(
      ['filler-a', 'filler-b', 'filler-c'].map((uuid) => ({
        ...harness.dbProgram,
        uuid,
      })),
    );

    let ticks = 0;
    let stopped = false;
    const tick = () => {
      ticks++;
      if (!stopped) {
        setImmediate(tick);
      }
    };
    setImmediate(tick);

    const ticksAtEachProgram: number[] = [];
    harness.getProgramById.mockImplementation(() => {
      ticksAtEachProgram.push(ticks);
      return Promise.resolve(harness.dbProgram);
    });

    try {
      await run(harness);
    } finally {
      stopped = true;
    }

    // One guide program and three filler programs.
    expect(ticksAtEachProgram).toHaveLength(4);
    expect(ticksAtEachProgram[0]).toBeGreaterThan(0);
    // Strictly increasing: a macrotask ran before every program.
    expect(ticksAtEachProgram).toEqual(
      [...new Set(ticksAtEachProgram)].sort((a, b) => a - b),
    );
  });
});

function makeProfile(
  uuid: string,
  rules: StreamSelectionProfile['rules'],
): ResolvedStreamSelectionProfile[] {
  return [
    {
      level: 'channel',
      profile: {
        uuid,
        name: uuid,
        locked: false,
        rules,
      },
    },
  ];
}

describe('SubtitleExtractorTask extraction optimizations', () => {
  let tmpDbDir: string;

  beforeEach(async () => {
    tmpDbDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-sub-test-'));
    mockFileExists.mockReset();
    mockFileExists.mockResolvedValue(false);
    mockGetStdout.mockReset();
    mockGetStdout.mockResolvedValue('');
  });

  afterEach(async () => {
    await fs.rm(tmpDbDir, { recursive: true, force: true });
  });

  function makeExtractionHarness(opts: {
    sourceType?: 'jellyfin' | 'emby' | 'plex' | 'local';
    streamSource?: ProgramStreamResult['streamSource'];
    subtitleDetails?: SubtitleStreamDetails[];
    dbSubtitles?: SubtitleRow[];
    channels?: Array<{
      id: string;
      name?: string;
      number?: number;
      programs: Array<{ id: string; start: number; customShowId?: string }>;
    }>;
    resolveChain?: (ctx: {
      channelId: string;
      programId?: string;
      customShowId?: string;
    }) => Promise<ResolvedStreamSelectionProfile[]>;
    mayPickSubtitles?: (ctx: {
      channelId: string;
      programId?: string;
      customShowId?: string;
    }) => boolean;
    getSubtitlesResult?: (
      itemId: string,
      mediaItemId: string,
      streamIndex: number,
      ext: string,
    ) => Promise<Result<string, QueryError>>;
  }) {
    const sourceType = opts.sourceType ?? 'jellyfin';
    const mediaSource = {
      uuid: MEDIA_SOURCE_ID,
      name: 'Test Source',
      type: sourceType,
      uri: 'http://localhost:8096',
      accessToken: 'token',
      libraries: [],
      paths: [],
      replacePaths: [],
    };

    const channels = opts.channels ?? [
      {
        id: CHANNEL_ID,
        name: 'Channel 1',
        number: 1,
        programs: [{ id: PROGRAM_ID, start: 1_000 }],
      },
    ];

    const programMap = new Map<
      string,
      {
        uuid: string;
        title: string;
        type: 'movie';
        duration: number;
        externalKey: string;
        mediaSourceId: MediaSourceId;
        sourceType: typeof sourceType;
        subtitles: ReturnType<typeof makeSubtitle>[];
        externalIds: Array<{
          sourceType: typeof sourceType;
          externalFilePath: string | null;
        }>;
      }
    >();

    for (const ch of channels) {
      for (const prog of ch.programs) {
        if (!programMap.has(prog.id)) {
          programMap.set(prog.id, {
            uuid: prog.id,
            title: `Program ${prog.id}`,
            type: 'movie',
            duration: 3_600_000,
            externalKey: `ext-${prog.id}`,
            mediaSourceId: MEDIA_SOURCE_ID,
            sourceType,
            subtitles: (opts.dbSubtitles ?? []).map((s) =>
              makeSubtitle({ ...s }),
            ),
            externalIds: [
              {
                sourceType,
                externalFilePath: `ext-${prog.id}`,
              },
            ],
          });
        }
      }
    }

    const getSubtitles = vi.fn(
      (
        itemId: string,
        mediaItemId: string,
        streamIndex: number,
        ext: string,
      ) =>
        opts.getSubtitlesResult
          ? opts.getSubtitlesResult(itemId, mediaItemId, streamIndex, ext)
          : Promise.resolve(
              Result.success('1\n00:00:01,000 --> 00:00:02,000\nHello\n'),
            ),
    );

    const apiClient = {
      getSubtitles,
      getSubtitlesByPath: vi.fn(() => Promise.resolve(Result.success(''))),
    };

    const defaultStreamSource =
      opts.streamSource ??
      (sourceType === 'local'
        ? new FileStreamSource('/media/movie.mkv')
        : new HttpStreamSource(
            'http://localhost:8096/Videos/ext-program-1/stream?static=true',
          ));

    const subtitleDetails = opts.subtitleDetails ?? [
      {
        type: 'embedded',
        index: 2,
        codec: 'subrip',
        languageCodeISO6392: 'eng',
        default: true,
        forced: false,
        sdh: false,
      },
      {
        type: 'embedded',
        index: 3,
        codec: 'subrip',
        languageCodeISO6392: 'spa',
        default: false,
        forced: false,
        sdh: false,
      },
    ];

    const getStream = vi.fn<
      (req: {
        lineupItem: { uuid: string };
      }) => Promise<Result<ProgramStreamResult>>
    >(() =>
      Promise.resolve(
        Result.success({
          streamSource: defaultStreamSource,
          streamDetails: {
            duration: dayjs.duration(1, 'hour'),
            audioDetails: [
              {
                index: 1,
                codec: 'aac',
                languageCodeISO6392: 'eng',
                default: true,
              },
            ],
            subtitleDetails: subtitleDetails.length
              ? (subtitleDetails as [
                  SubtitleStreamDetails,
                  ...SubtitleStreamDetails[],
                ])
              : undefined,
          },
        }),
      ),
    );

    const getProgramById = vi.fn((id: string) =>
      Promise.resolve(programMap.get(id)),
    );

    const resolveChain = vi.fn(
      opts.resolveChain ??
        (() =>
          Promise.resolve(
            makeProfile('eng-subs', [
              {
                condition: 'true',
                audioAction: { type: 'default' },
                subtitleAction: {
                  type: 'by_language',
                  languages: ['eng'],
                  filterType: 'any',
                  allowExternal: true,
                  allowImageBased: true,
                  preferTextBased: false,
                },
              },
            ]),
          )),
    );

    const task = new SubtitleExtractorTask(
      {
        get: () => Promise.resolve({}),
        getChannelGuides: vi.fn(() =>
          Promise.resolve(
            channels.map((ch) => ({
              id: ch.id,
              name: ch.name ?? ch.id,
              number: ch.number ?? 1,
              programs: ch.programs.map((p) => ({
                type: 'content',
                id: p.id,
                start: p.start,
                program: {
                  title: `Program ${p.id}`,
                  externalId: `ext-${p.id}`,
                  mediaSourceId: MEDIA_SOURCE_ID,
                  sourceType,
                },
              })),
            })),
          ),
        ),
      } as never,
      {
        loadLineup: (channelId: string) => {
          const ch = channels.find((c) => c.id === channelId);
          return Promise.resolve({
            items: (ch?.programs ?? []).map((p) => ({
              type: 'content',
              id: p.id,
              durationMs: 1000,
              customShowId: p.customShowId,
            })),
          });
        },
      } as never,
      { getStream } as never,
      { getAll: () => Promise.resolve([mediaSource]) } as never,
      {
        ffmpegSettings: () => ({
          enableSubtitleExtraction: true,
          ffmpegExecutablePath: '/usr/bin/ffmpeg',
        }),
      } as never,
      { databaseDirectory: tmpDbDir } as never,
      {
        getProgramById,
        setSubtitlePath: vi.fn(() => Promise.resolve()),
      } as never,
      { downloadSubtitlesIfNecessary: vi.fn() } as never,
      {
        getJellyfinApiClientForMediaSource: () => Promise.resolve(apiClient),
        getEmbyApiClientForMediaSource: () => Promise.resolve(apiClient),
        getPlexApiClientForMediaSource: () => Promise.resolve(apiClient),
      } as never,
      {
        anyProfileMayPickSubtitles: () => Promise.resolve(true),
        mayPickSubtitles: vi.fn((ctx) =>
          Promise.resolve(
            opts.mayPickSubtitles ? opts.mayPickSubtitles(ctx) : true,
          ),
        ),
        fillerListMayPickSubtitles: () => Promise.resolve(false),
        resolveChain,
      } as never,
      {
        getAllFillerIds: () => Promise.resolve([]),
        getFillerPrograms: () => Promise.resolve([]),
      } as never,
      new CelEvaluationService(),
      {
        load: vi.fn((prog: { title: string; type: string }) =>
          Promise.resolve({
            title: prog.title,
            type: prog.type,
            showTitle: '',
            genres: [],
            libraryId: '',
          }),
        ),
      } as never,
    );

    const cachePathFor = (
      programId: string,
      streamIndex: number,
      codec: string,
    ) => {
      const rel = getSubtitleCacheFilePath(
        {
          id: programId,
          externalKey: `ext-${programId}`,
          externalSourceId: MEDIA_SOURCE_ID,
          externalSourceType: sourceType,
        },
        { streamIndex, codec },
      );
      if (!rel) {
        throw new Error(`No cache path for ${codec}`);
      }
      return path.join(tmpDbDir, 'cache', 'subtitles', rel);
    };

    return {
      task,
      getStream,
      getProgramById,
      getSubtitles,
      resolveChain,
      cachePathFor,
    };
  }

  it('skips extraction when the profile selects a sidecar subtitle', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'local',
      subtitleDetails: [
        {
          type: 'external',
          codec: 'subrip',
          languageCodeISO6392: 'eng',
          path: '/media/movie.eng.srt',
          default: true,
          forced: false,
          sdh: false,
        },
        {
          type: 'embedded',
          index: 2,
          codec: 'subrip',
          languageCodeISO6392: 'eng',
          default: false,
          forced: false,
          sdh: false,
        },
      ],
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(mockGetStdout).not.toHaveBeenCalled();
    expect(harness.getSubtitles).not.toHaveBeenCalled();
  });

  it('skips extraction when the profile selects an image-based subtitle', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'local',
      subtitleDetails: [
        {
          type: 'embedded',
          index: 2,
          codec: 'hdmv_pgs_subtitle',
          languageCodeISO6392: 'eng',
          default: true,
          forced: false,
          sdh: false,
        },
        {
          type: 'embedded',
          index: 3,
          codec: 'subrip',
          languageCodeISO6392: 'spa',
          default: false,
          forced: false,
          sdh: false,
        },
      ],
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(mockGetStdout).not.toHaveBeenCalled();
    expect(harness.getSubtitles).not.toHaveBeenCalled();
  });

  it('skips extraction when the profile disables subtitles or matches no track', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'local',
      resolveChain: () =>
        Promise.resolve(
          makeProfile('disabled', [
            {
              condition: 'true',
              audioAction: { type: 'default' },
              subtitleAction: { type: 'disable' },
            },
          ]),
        ),
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(mockGetStdout).not.toHaveBeenCalled();
    expect(harness.getSubtitles).not.toHaveBeenCalled();
  });

  it('extracts all uncached embedded text tracks in one ffmpeg pass when using ffmpeg', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'local',
      streamSource: new FileStreamSource('/media/movie.mkv'),
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(harness.getSubtitles).not.toHaveBeenCalled();
    expect(mockGetStdout).toHaveBeenCalledTimes(1);

    const [, ffmpegArgs] = mockGetStdout.mock.calls[0];
    expect(ffmpegArgs).toContain('0:2');
    expect(ffmpegArgs).toContain('0:3');
    expect(ffmpegArgs).not.toContain('-reconnect');
  });

  it('evaluates the union of profiles across channels and extracts a shared program only once', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'jellyfin',
      channels: [
        {
          id: 'ch-1',
          programs: [{ id: PROGRAM_ID, start: 2_000 }],
        },
        {
          id: 'ch-2',
          programs: [{ id: PROGRAM_ID, start: 1_000 }],
        },
      ],
      subtitleDetails: [
        {
          type: 'embedded',
          index: 2,
          codec: 'subrip',
          languageCodeISO6392: 'eng',
          default: false,
          forced: false,
          sdh: false,
        },
        {
          type: 'embedded',
          index: 3,
          codec: 'subrip',
          languageCodeISO6392: 'spa',
          default: false,
          forced: false,
          sdh: false,
        },
        {
          type: 'embedded',
          index: 4,
          codec: 'subrip',
          languageCodeISO6392: 'fra',
          default: false,
          forced: false,
          sdh: false,
        },
      ],
      resolveChain: ({ channelId }) => {
        if (channelId === 'ch-1') {
          return Promise.resolve(
            makeProfile('no-subs', [
              {
                condition: 'true',
                audioAction: { type: 'default' },
                subtitleAction: { type: 'disable' },
              },
            ]),
          );
        }
        return Promise.resolve(
          makeProfile('spa-subs', [
            {
              condition: 'true',
              audioAction: { type: 'default' },
              subtitleAction: {
                type: 'by_language',
                languages: ['spa'],
                filterType: 'any',
                allowExternal: true,
                allowImageBased: true,
                preferTextBased: false,
              },
            },
          ]),
        );
      },
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    // Program is fetched and handled only once across both channels.
    expect(harness.getProgramById).toHaveBeenCalledTimes(1);
    expect(harness.getStream).toHaveBeenCalledTimes(1);
    // Only the selected Spanish track (index 3) is fetched via Jellyfin API.
    expect(harness.getSubtitles).toHaveBeenCalledTimes(1);
    expect(harness.getSubtitles).toHaveBeenCalledWith(
      `ext-${PROGRAM_ID}`,
      `ext-${PROGRAM_ID}`,
      3,
      'srt',
    );
    expect(mockGetStdout).not.toHaveBeenCalled();
  });

  it('processes scheduled programs across channels in ascending earliest-start order, serially', async () => {
    const order: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    const harness = makeExtractionHarness({
      sourceType: 'jellyfin',
      channels: [
        {
          id: 'ch-1',
          programs: [
            { id: 'prog-late', start: 50 * 60_000 },
            { id: 'prog-shared', start: 40 * 60_000 },
          ],
        },
        {
          id: 'ch-2',
          programs: [
            { id: 'prog-mid', start: 15 * 60_000 },
            { id: 'prog-shared', start: 3 * 60_000 },
          ],
        },
      ],
    });

    harness.getStream.mockImplementation(async ({ lineupItem }) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(lineupItem.uuid);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return Result.success({
        streamSource: new HttpStreamSource('http://localhost:8096/stream'),
        streamDetails: {
          duration: dayjs.duration(1, 'hour'),
          subtitleDetails: [
            {
              type: 'embedded',
              index: 2,
              codec: 'subrip',
              languageCodeISO6392: 'eng',
              default: true,
              forced: false,
              sdh: false,
            },
          ],
        },
      });
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(order).toEqual(['prog-shared', 'prog-mid', 'prog-late']);
    expect(maxInFlight).toBe(1);
  });

  it('skips fetching stream details for already-cached scheduled programs via skipWhenCached', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'jellyfin',
      dbSubtitles: [
        {
          uuid: 'sub-1',
          subtitleType: 'embedded',
          codec: 'subrip',
          language: 'eng',
          streamIndex: 2,
        },
      ],
    });

    const cachedPath = harness.cachePathFor(PROGRAM_ID, 2, 'subrip');
    mockFileExists.mockImplementation((p) => Promise.resolve(p === cachedPath));

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(harness.getStream).not.toHaveBeenCalled();
    expect(harness.getSubtitles).not.toHaveBeenCalled();
    expect(mockGetStdout).not.toHaveBeenCalled();
  });

  it.each(['jellyfin', 'emby'] as const)(
    'fetches only selected uncached embedded tracks via %s HTTP API, strips NUL bytes, and skips ffmpeg',
    async (sourceType) => {
      const harness = makeExtractionHarness({
        sourceType,
        getSubtitlesResult: () =>
          Promise.resolve(
            Result.success(
              '1\n00:00:01,000 --> 00:00:02,000\nHel\0lo\0 World\n',
            ),
          ),
      });

      const result = await harness.task.run({});
      expect(result.isSuccess()).toBe(true);
      expect(mockGetStdout).not.toHaveBeenCalled();
      // Only English (index 2) was selected; Spanish (index 3) is not requested.
      expect(harness.getSubtitles).toHaveBeenCalledTimes(1);
      expect(harness.getSubtitles).toHaveBeenCalledWith(
        `ext-${PROGRAM_ID}`,
        `ext-${PROGRAM_ID}`,
        2,
        'srt',
      );

      const outPath = harness.cachePathFor(PROGRAM_ID, 2, 'subrip');
      const written = await fs.readFile(outPath, 'utf-8');
      expect(written).toBe('1\n00:00:01,000 --> 00:00:02,000\nHello World\n');
    },
  );

  it.each(['jellyfin', 'emby'] as const)(
    'falls back to ffmpeg when %s getSubtitles API fails',
    async (sourceType) => {
      const harness = makeExtractionHarness({
        sourceType,
        getSubtitlesResult: () =>
          Promise.resolve(
            Result.failure(
              QueryError.create('generic_request_error', 'request timed out'),
            ),
          ),
      });

      const result = await harness.task.run({});
      expect(result.isSuccess()).toBe(true);
      expect(harness.getSubtitles).toHaveBeenCalledTimes(1);
      expect(mockGetStdout).toHaveBeenCalledTimes(1);

      // Fallback extracts all uncached embedded text tracks in one ffmpeg pass.
      const [, ffmpegArgs] = mockGetStdout.mock.calls[0];
      expect(ffmpegArgs).toContain('0:2');
      expect(ffmpegArgs).toContain('0:3');
    },
  );

  it('uses ffmpeg directly for local/NFS file sources on Jellyfin without calling getSubtitles', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'jellyfin',
      streamSource: new FileStreamSource('/mnt/media/movie.mkv'),
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(harness.getSubtitles).not.toHaveBeenCalled();
    expect(mockGetStdout).toHaveBeenCalledTimes(1);
  });

  it('uses ffmpeg directly for Plex HTTP sources without calling getSubtitles', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'plex',
      streamSource: new HttpStreamSource(
        'http://localhost:32400/library/parts/1/file.mkv?X-Plex-Token=abc',
      ),
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(harness.getSubtitles).not.toHaveBeenCalled();
    expect(mockGetStdout).toHaveBeenCalledTimes(1);

    const [, ffmpegArgs] = mockGetStdout.mock.calls[0];
    expect(ffmpegArgs).toContain('-reconnect');
    expect(ffmpegArgs).toContain('0:2');
    expect(ffmpegArgs).toContain('0:3');
  });

  it('skips extraction when all selected embedded tracks are already cached even if unselected tracks are uncached', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'jellyfin',
    });

    const cachedEngPath = harness.cachePathFor(PROGRAM_ID, 2, 'subrip');
    mockFileExists.mockImplementation((p) =>
      Promise.resolve(p === cachedEngPath),
    );

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(harness.getSubtitles).not.toHaveBeenCalled();
    expect(mockGetStdout).not.toHaveBeenCalled();
  });

  it('fetches the union of selected embedded tracks across channels via Jellyfin HTTP API and skips unselected tracks', async () => {
    const harness = makeExtractionHarness({
      sourceType: 'jellyfin',
      channels: [
        {
          id: 'ch-1',
          programs: [{ id: PROGRAM_ID, start: 1_000 }],
        },
        {
          id: 'ch-2',
          programs: [{ id: PROGRAM_ID, start: 2_000 }],
        },
      ],
      subtitleDetails: [
        {
          type: 'embedded',
          index: 2,
          codec: 'subrip',
          languageCodeISO6392: 'eng',
          default: false,
          forced: false,
          sdh: false,
        },
        {
          type: 'embedded',
          index: 3,
          codec: 'subrip',
          languageCodeISO6392: 'spa',
          default: false,
          forced: false,
          sdh: false,
        },
        {
          type: 'embedded',
          index: 4,
          codec: 'subrip',
          languageCodeISO6392: 'fra',
          default: false,
          forced: false,
          sdh: false,
        },
      ],
      resolveChain: ({ channelId }) =>
        Promise.resolve(
          makeProfile(`profile-${channelId}`, [
            {
              condition: 'true',
              audioAction: { type: 'default' },
              subtitleAction: {
                type: 'by_language',
                languages: [channelId === 'ch-1' ? 'eng' : 'spa'],
                filterType: 'any',
                allowExternal: true,
                allowImageBased: true,
                preferTextBased: false,
              },
            },
          ]),
        ),
    });

    const result = await harness.task.run({});
    expect(result.isSuccess()).toBe(true);
    expect(mockGetStdout).not.toHaveBeenCalled();
    expect(harness.getSubtitles).toHaveBeenCalledTimes(2);
    expect(harness.getSubtitles).toHaveBeenCalledWith(
      `ext-${PROGRAM_ID}`,
      `ext-${PROGRAM_ID}`,
      2,
      'srt',
    );
    expect(harness.getSubtitles).toHaveBeenCalledWith(
      `ext-${PROGRAM_ID}`,
      `ext-${PROGRAM_ID}`,
      3,
      'srt',
    );
  });
});
