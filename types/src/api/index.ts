import { z } from 'zod/v4';
import { FeatureFlagsSchema } from '../FeatureFlags.js';
import {
  LogCategoriesSchema,
  LoggingSettingsSchema,
  LogLevelsSchema,
  LogRollConfigSchema,
  ServerSettingsSchema,
  SystemSettingsSchema,
} from '../SystemSettings.js';
import { JellyfinItemFields, JellyfinItemKind } from '../jellyfin/index.js';
import { CustomShowSyncMediaSourceTypeSchema } from '../schemas/customShowsSchema.js';
import { TruthyQueryParam } from '../schemas/utilSchemas.js';
import {
  SearchFilterQuerySchema,
  SearchRequestSchema,
} from '../schemas/SearchRequest.js';
import {
  FillerSourceTypeSchema,
  SessionConcatStreamModes,
  SessionStreamModes,
} from '../schemas/channelSchema.js';
import {
  CondensedChannelProgramSchema,
  CondensedContentProgramSchema,
  CondensedCustomProgramSchema,
  CondensedFillerProgramSchema,
  ContentProgramSchema,
  CustomProgramSchema,
  FlexProgramSchema,
  RedirectProgramSchema,
} from '../schemas/lineups.js';
import {
  Episode,
  ItemOrFolder,
  MusicAlbum,
  MusicTrack,
  Season,
} from '../schemas/programmingSchema.js';
import {
  BackupSettingsSchema,
  EmbyServerSettingsSchema,
  JellyfinServerSettingsSchema,
  LocalMediaSourceSchema,
  PlexServerSettingsSchema,
} from '../schemas/settingsSchemas.js';
import { MaterializedSlot, RandomSlotScheduleSchema } from './RandomSlots.js';
import { MaterializedTimeSlot, TimeSlotScheduleSchema } from './TimeSlots.js';

export * from './AutoChannel.js';
export * from './CommonSlots.js';
export * from './RandomSlots.js';
export * from './Scheduling.js';
export * from './TimeSlots.js';
export * from './plexSearch.js';
export * from './search.js';

export const IdPathParamSchema = z.object({
  id: z.string(),
});

export function PagedResult<T extends z.ZodType>(schema: T) {
  return z.object({
    total: z.number(),
    result: schema,
    size: z.number(),
    offset: z.number().optional(),
  });
}

export type PagedResult<T> = {
  total: number;
  result: T;
  size: number;
  offset?: number;
};

export const ChannelNumberParamSchema = z.object({
  number: z.coerce.number(),
});

export const ChannelLineupQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  includePrograms: TruthyQueryParam.default(false),
});

export const LookupExternalProgrammingSchema = z.object({
  externalId: z
    .string()
    .transform((s) => s.split('|', 3) as [string, string, string]),
});

export const BatchLookupExternalProgrammingSchema = z.object({
  externalIds: z.array(z.string()),
});

export const CreateCustomShowRequestSchema = z.object({
  name: z.string(),
  programs: z.array(CondensedContentProgramSchema).default([]),
  syncMediaSourceId: z.string().nullable(),
  syncMediaSourceType: CustomShowSyncMediaSourceTypeSchema.nullable(),
  syncExternalPlaylistId: z.string().nullable(),
  // Omitted leaves the assignment unchanged; null clears it.
  streamSelectionProfileId: z.uuid().nullish(),
});

export type CreateCustomShowRequest = z.infer<
  typeof CreateCustomShowRequestSchema
>;

// `programs` has no default here. Omitting it leaves membership alone, while
// an explicit list, including an empty one, replaces it.
export const UpdateCustomShowRequestSchema =
  CreateCustomShowRequestSchema.partial().extend({
    programs: z.array(CondensedContentProgramSchema).optional(),
    enableSync: z.boolean(),
  });

export type UpdateCustomShowRequest = z.infer<
  typeof UpdateCustomShowRequestSchema
>;

export const CreateFillerListRequestSchema = z.object({
  name: z.string(),
  // A filler list with no programs can't contribute anything to a channel or
  // a slot schedule, so don't let one be persisted.
  programs: z
    .array(
      z.discriminatedUnion('type', [ContentProgramSchema, CustomProgramSchema]),
    )
    .min(1, 'A filler list must have at least one program.'),
  // Omitted leaves the assignment unchanged; null clears it.
  streamSelectionProfileId: z.uuid().nullish(),
});

export type CreateFillerListRequest = z.infer<
  typeof CreateFillerListRequestSchema
>;

export const UpdateFillerListRequestSchema =
  CreateFillerListRequestSchema.partial();

export type UpdateFillerListRequest = z.infer<
  typeof UpdateFillerListRequestSchema
>;

const CollectionProgramItemSchema = z.discriminatedUnion('type', [
  ContentProgramSchema,
  CustomProgramSchema,
]);

export const CreateManualCollectionRequestSchema = z.object({
  kind: z.literal('manual'),
  name: z.string().min(1),
  programs: z
    .array(CollectionProgramItemSchema)
    .min(1, 'A manual collection must have at least one program.'),
  streamSelectionProfileId: z.uuid().nullish(),
});

export const CreateSmartCollectionRequestSchema = z.object({
  kind: z.literal('smart'),
  name: z.string().min(1),
  filter: SearchFilterQuerySchema.optional(),
  keywords: z.string().optional().default(''),
  programs: z
    .array(CollectionProgramItemSchema)
    .max(0, 'Smart collections cannot have manual programs.')
    .optional(),
  streamSelectionProfileId: z.uuid().nullish(),
});

export const CreateCollectionRequestSchema = z.discriminatedUnion('kind', [
  CreateManualCollectionRequestSchema,
  CreateSmartCollectionRequestSchema,
]);

export type CreateCollectionRequest = z.infer<
  typeof CreateCollectionRequestSchema
>;

export const UpdateCollectionRequestSchema = z.object({
  name: z.string().min(1).optional(),
  programs: z.array(CollectionProgramItemSchema).optional(),
  filter: SearchFilterQuerySchema.nullable().optional(),
  keywords: z.string().optional(),
  streamSelectionProfileId: z.uuid().nullish(),
});

export type UpdateCollectionRequest = z.infer<
  typeof UpdateCollectionRequestSchema
>;

export const BasicIdParamSchema = z.object({
  id: z.string(),
});

export const BasicPagingSchema = z.object({
  offset: z.coerce.number().optional(),
  limit: z.coerce.number().optional(),
});

// A zero-length item can never play, so a saved lineup needs a positive
// duration on every item, content included.
const ManualLineupProgramSchema = z.discriminatedUnion('type', [
  CondensedContentProgramSchema.extend({ duration: z.number().positive() }),
  CondensedCustomProgramSchema,
  CondensedFillerProgramSchema,
  RedirectProgramSchema,
  FlexProgramSchema,
]);

export const ManualProgramLineupSchema = z.object({
  type: z.literal('manual'),
  lineup: ManualLineupProgramSchema.array(),
  append: z.boolean().default(false),
});

export const TimeBasedProgramLineupSchema = z.object({
  type: z.literal('time'),
  // This must be the list of programs BEFORE any scheduling
  // We do this so that we can potentially create longer schedules
  // on the server-side. However, we can filter this list down to only
  // programs included in at least one time slot...
  programs: z.array(z.string()),
  schedule: TimeSlotScheduleSchema,
  seed: z.number().array().optional(),
  discardCount: z.number().optional(),
  // Rebuild the schedule at every cycle boundary instead of looping the saved
  // items. Omitted keeps the channel's current setting.
  rebuildEachCycle: z.boolean().optional(),
});

export const RandomSlotProgramLineupSchema = z.object({
  type: z.literal('random'),
  programs: z.array(z.string()),
  schedule: RandomSlotScheduleSchema,
  seed: z.number().array().optional(),
  discardCount: z.number().optional(),
  // Rebuild the schedule at every cycle boundary instead of looping the saved
  // items. Omitted keeps the channel's current setting.
  rebuildEachCycle: z.boolean().optional(),
});

export const UpdateChannelProgrammingRequestSchema = z.discriminatedUnion(
  'type',
  [
    ManualProgramLineupSchema,
    TimeBasedProgramLineupSchema,
    RandomSlotProgramLineupSchema,
  ],
);

export type UpdateChannelProgrammingRequest = z.infer<
  typeof UpdateChannelProgrammingRequestSchema
>;

export const UpdateMediaSourceRequestSchema = z.discriminatedUnion('type', [
  PlexServerSettingsSchema.partial({
    sendGuideUpdates: true,
    sendPlayStatusUpdates: true,
    clientIdentifier: true,
  }).omit({ libraries: true }),
  JellyfinServerSettingsSchema.partial({
    sendPlayStatusUpdates: true,
  }).omit({
    libraries: true,
  }),
  EmbyServerSettingsSchema.omit({ libraries: true }),
  LocalMediaSourceSchema.omit({ libraries: true }),
]);

export type UpdateMediaSourceRequest = z.infer<
  typeof UpdateMediaSourceRequestSchema
>;

export const UpdatePlexServerRequestSchema = PlexServerSettingsSchema.partial({
  sendGuideUpdates: true,
  clientIdentifier: true,
  id: true,
});

export type UpdatePlexServerRequest = z.infer<
  typeof UpdatePlexServerRequestSchema
>;

export const InsertMediaSourceRequestSchema = z.discriminatedUnion('type', [
  PlexServerSettingsSchema.partial({
    sendGuideUpdates: true,
    index: true,
    clientIdentifier: true,
  })
    .omit({ id: true, libraries: true })
    .required({ accessToken: true }),
  JellyfinServerSettingsSchema.omit({ id: true, libraries: true }).required({
    accessToken: true,
  }),
  EmbyServerSettingsSchema.omit({ id: true, libraries: true }).required({
    accessToken: true,
  }),
  LocalMediaSourceSchema.omit({ id: true, libraries: true }),
]);

export type InsertMediaSourceRequest = z.infer<
  typeof InsertMediaSourceRequestSchema
>;

export const FfmpegErrorReasonSchema = z.enum(['not_found', 'failed_to_run']);

export type FfmpegErrorReason = z.infer<typeof FfmpegErrorReasonSchema>;

export const VersionApiResponseSchema = z.object({
  tunarr: z.string(),
  ffmpeg: z.string(),
  // Set when the server could not run the configured ffmpeg.
  ffmpegError: z
    .object({ reason: FfmpegErrorReasonSchema, message: z.string() })
    .optional(),
  etvNext: z.string().optional(),
  // IANA zone the server schedules tasks in, such as "America/New_York".
  timeZone: z.string(),
});

export type VersionApiResponse = z.infer<typeof VersionApiResponseSchema>;

export const BaseErrorSchema = z.object({
  message: z.string(),
});

const FfmpegCoderDetails = z.object({
  name: z.string(),
  ffmpegName: z.string(),
});

export const FfmpegInfoResponse = z.object({
  audioEncoders: z.array(FfmpegCoderDetails),
  videoEncoders: z.array(FfmpegCoderDetails),
  hardwareAccelerationTypes: z.array(z.string()),
});

export const SystemSettingsResponseSchema = SystemSettingsSchema.extend({
  dataDirectory: z.string(),
  logging: LoggingSettingsSchema.extend({
    environmentLogLevel: LogLevelsSchema.optional(),
  }),
  searchServerAddress: z.url(),
});

export type SystemSettingsResponse = z.infer<
  typeof SystemSettingsResponseSchema
>;

/**
 * Declared field by field rather than as `LoggingSettingsSchema.pick(...)
 * .partial()`. `.partial()` wraps a field's `.default()` instead of removing
 * it, so a key the client omitted still arrived populated with its default —
 * `useEnvVarLevel` came through as `true` on every request, and
 * `logRollConfig` as the default object. The handler could not distinguish
 * "omitted" from "sent" and reset settings the request never mentioned.
 *
 * `categoryLogLevel` values are nullish: an explicit null clears one category,
 * while a category that is absent is left alone.
 */
export const UpdateSystemSettingsRequestSchema = z.object({
  logging: z
    .object({
      logLevel: LogLevelsSchema.optional(),
      useEnvVarLevel: z.boolean().optional(),
      logRollConfig: LogRollConfigSchema.optional(),
      categoryLogLevel: z
        .partialRecord(LogCategoriesSchema, LogLevelsSchema.nullish())
        .optional(),
    })
    .optional(),
  backup: BackupSettingsSchema.optional(),
  server: ServerSettingsSchema.optional(),
});

export type UpdateSystemSettingsRequest = z.infer<
  typeof UpdateSystemSettingsRequestSchema
>;

export const UpdateBackupSettingsRequestSchema = BackupSettingsSchema;

export const JellyfinLoginRequest = z.object({
  url: z.string().url(),
  username: z.string().min(1),
  password: z.string().min(1),
});

export const EmbyLoginRequest = z.object({
  url: z.string().url(),
  username: z.string().min(1),
  password: z.string().min(1),
});

export const StreamConnectionDetailsSchema = z.object({
  ip: z.ipv4().or(z.ipv6()),
  userAgent: z.string().optional(),
  lastHeartbeat: z.number().nonnegative().optional(),
});

export type StreamConnectionDetails = z.infer<
  typeof StreamConnectionDetailsSchema
>;

export const ChannelSessionsResponseSchema = z.object({
  // TODO: Share types with session
  type: z.enum([...SessionStreamModes, ...SessionConcatStreamModes]),
  state: z.string(),
  numConnections: z.number().nonnegative(),
  connections: z.array(StreamConnectionDetailsSchema),
});

export type ChannelSessionsResponse = z.infer<
  typeof ChannelSessionsResponseSchema
>;

export const JellyfinGetLibraryItemsQuerySchema = z.object({
  offset: z.coerce.number().nonnegative().optional(),
  limit: z.coerce.number().positive().optional(),
  itemTypes: z
    .string()
    .optional()
    .transform((s) => s?.split(','))
    .pipe(JellyfinItemKind.array().optional()),
  extraFields: z
    .string()
    .optional()
    .transform((s) => s?.split(','))
    .pipe(JellyfinItemFields.array().optional()),
  // pipe delimited
  genres: z
    .string()
    .optional()
    .transform((s) => s?.split('|').filter((s) => s.trim().length > 0)),
  nameStartsWithOrGreater: z.string().min(1).optional(),
  nameStartsWith: z.string().min(1).optional(),
  nameLessThan: z.string().min(1).optional(),
});

export const MediaSourceHealthyStatusSchema = z.object({
  healthy: z.literal(true),
});

export const MediaSourceUnhealthyStatusSchema = z.object({
  healthy: z.literal(false),
  status: z.enum(['unreachable', 'auth', 'timeout', 'bad_response', 'unknown']),
});

export type MediaSourceUnhealthyStatus = z.infer<
  typeof MediaSourceUnhealthyStatusSchema
>;

export const MediaSourceStatusSchema = MediaSourceHealthyStatusSchema.or(
  MediaSourceUnhealthyStatusSchema,
);

export type MediaSourceStatus = z.infer<typeof MediaSourceStatusSchema>;

export const TimeSlotScheduleResult = z.object({
  startTime: z.number().positive(),
  lineup: CondensedChannelProgramSchema.array(),
  // programs: z.record(z.string(), ContentProgramSchema),
  seed: z.number().array(),
  discardCount: z.number(),
});

export type TimeSlotScheduleResult = z.infer<typeof TimeSlotScheduleResult>;

export const TimeSlotScheduleWithPrograms = z.object({
  ...TimeSlotScheduleResult.shape,
  programs: z.record(z.string(), ContentProgramSchema),
});

export type TimeSlotScheduleWithPrograms = z.infer<
  typeof TimeSlotScheduleWithPrograms
>;

export const SlotScheduleResult = z.object({
  startTime: z.number().positive(),
  lineup: CondensedChannelProgramSchema.array(),
  seed: z.number().array(),
  discardCount: z.number(),
});

export type SlotScheduleResult = z.infer<typeof SlotScheduleResult>;

export const SlotScheduleWithPrograms = z.object({
  ...SlotScheduleResult.shape,
  programs: z.record(z.string(), ContentProgramSchema),
});

export type SlotScheduleWithPrograms = z.infer<typeof SlotScheduleWithPrograms>;

export const ProgramChildrenResult = PagedResult(
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('season'),
      programs: Season.array(),
    }),
    z.object({
      type: z.literal('album'),
      programs: MusicAlbum.array(),
    }),
    z.object({
      type: z.literal('episode'),
      programs: Episode.array(),
    }),
    z.object({
      type: z.literal('track'),
      programs: MusicTrack.array(),
    }),
  ]),
);

export type ProgramChildrenResult = z.infer<typeof ProgramChildrenResult>;

export const UpdateMediaSourceLibraryRequest = z.object({
  enabled: z.boolean(),
});

export const ProgramSearchRequest = z.object({
  query: SearchRequestSchema,
  mediaSourceId: z.string().optional(),
  libraryId: z.string().optional(), // Limit search to a specific library
  page: z.number().optional(),
  limit: z.number().optional(),
  expandParents: z.boolean().optional(),
});

export const ProgramSearchResponse = z.object({
  results: z.array(ItemOrFolder),
  page: z.number(),
  totalPages: z.number(),
  totalHits: z.number(),
  facetDistribution: z
    .record(z.string(), z.record(z.string(), z.number()))
    .optional(),
});

export type ProgramSearchResponse = z.infer<typeof ProgramSearchResponse>;

const NotScanningSchema = z.object({
  state: z.literal('not_scanning'),
});

const InProgressScanSchema = z.object({
  state: z.literal('in_progress'),
  startedAt: z.number(), // timestamp
  percentComplete: z.number().min(0).max(100),
});

const QueuedProgressScanSchema = z.object({
  state: z.literal('queued'),
});

export const ScanProgressSchema = z.discriminatedUnion('state', [
  InProgressScanSchema,
  NotScanningSchema,
  QueuedProgressScanSchema,
]);

export type ScanProgress = z.infer<typeof ScanProgressSchema>;

export const EmptyTrashJobStateSchema = z.enum([
  'idle',
  'running',
  'cancelling',
  'failed',
]);

export type EmptyTrashJobState = z.infer<typeof EmptyTrashJobStateSchema>;

/**
 * Progress of the background "empty trash" drain. Flat rather than a
 * discriminated union so the UI can render `deleted`/`total` as a lingering
 * summary of the last run regardless of state.
 */
export const EmptyTrashStatusSchema = z.object({
  state: EmptyTrashJobStateSchema,
  total: z.number().int().nonnegative(),
  deleted: z.number().int().nonnegative(),
  /** Epoch millis. */
  startedAt: z.number().nullable(),
  /** Epoch millis. */
  finishedAt: z.number().nullable(),
  error: z.string().nullable(),
});

export type EmptyTrashStatus = z.infer<typeof EmptyTrashStatusSchema>;

export const MaterializedTimeSlotSchedule = z.object({
  ...TimeSlotScheduleSchema.shape,
  slots: MaterializedTimeSlot.array(),
});

export type MaterializedTimeSlotSchedule = z.infer<
  typeof MaterializedTimeSlotSchedule
>;

export const MaterializedSlotSchedule = z.object({
  ...RandomSlotScheduleSchema.shape,
  slots: MaterializedSlot.array(),
});

export type MaterializedSlotSchedule = z.infer<typeof MaterializedSlotSchedule>;

export const MaterializedSchedule = z.discriminatedUnion('type', [
  MaterializedTimeSlotSchedule,
  MaterializedSlotSchedule,
]);

export type MaterializedSchedule = z.infer<typeof MaterializedSchedule>;

export const FeatureFlagResponseMetaSchema = z.object({
  key: z.string(),
  displayName: z.string(),
  description: z.string(),
  category: z.enum(['experimental', 'escape-hatch']),
  envOverride: z.boolean(),
});

export type FeatureFlagResponseMeta = z.infer<
  typeof FeatureFlagResponseMetaSchema
>;

export const GetFeatureFlagsResponseSchema = z.object({
  flags: FeatureFlagsSchema,
  metadata: z.array(FeatureFlagResponseMetaSchema),
});

export type GetFeatureFlagsResponse = z.infer<
  typeof GetFeatureFlagsResponseSchema
>;

/**
 * Declared field by field rather than as `FeatureFlagsSchema.partial()`. Every
 * flag carries `.default(false)`, and `.partial()` wraps a default rather than
 * removing it, so all six arrived populated whatever the client sent. The
 * handler's `Object.assign(file.featureFlags, req.body)` then wrote all six,
 * which meant turning one flag on turned every other flag off.
 *
 * Zod omits an absent optional key from its output entirely, so `Object.assign`
 * is the correct handler for this shape once the schema is genuinely partial.
 *
 * A flag added to FeatureFlagsSchema must be added here too, or it will not be
 * updatable. `featureFlagsRequest.test.ts` fails if the two drift apart.
 */
export const UpdateFeatureFlagsRequestSchema = z.object({
  proxyArtwork: z.boolean().optional(),
  tonemapEnabled: z.boolean().optional(),
  webvttSidecarEnabled: z.boolean().optional(),
  disableSearchSnapshotInBackup: z.boolean().optional(),
  disableVulkan: z.boolean().optional(),
  disableVaapiPad: z.boolean().optional(),
  xmltvCreditImagesEnabled: z.boolean().optional(),
  ersatzTvNextEnabled: z.boolean().optional(),
});

export type UpdateFeatureFlagsRequest = z.infer<
  typeof UpdateFeatureFlagsRequestSchema
>;

export const BulkAssignFillersMaxChannels = 1_000;

export const BulkAssignFillersRequestSchema = z
  .object({
    channelIds: z
      .array(z.string().uuid())
      .min(1)
      .max(BulkAssignFillersMaxChannels),
    fillers: z
      .array(
        z.object({
          fillerShowId: z.string().uuid(),
          sourceType: FillerSourceTypeSchema.optional().default('collection'),
          weight: z.number().int().positive(),
          cooldownSeconds: z.number().int().nonnegative(),
        }),
      )
      .min(1)
      .max(100),
    mode: z.enum(['add', 'replace']),
  })
  .superRefine((req, ctx) => {
    // Each (channel, filler) pair is a unique key, so repeats would fail the insert.

    if (new Set(req.channelIds).size !== req.channelIds.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['channelIds'],
        message: 'channelIds must not contain duplicates',
      });
    }
    const fillerKeys = req.fillers.map(
      (f) => `${f.sourceType}:${f.fillerShowId}`,
    );
    if (new Set(fillerKeys).size !== fillerKeys.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['fillers'],
        message: 'fillers must not repeat a fillerShowId',
      });
    }
  });

export type BulkAssignFillersRequest = z.infer<
  typeof BulkAssignFillersRequestSchema
>;

export const BulkAssignFillersResponseSchema = z.object({
  added: z.number(),
  updated: z.number(),
});

export type BulkAssignFillersResponse = z.infer<
  typeof BulkAssignFillersResponseSchema
>;

export const RemoteStreamToolStatusSchema = z.object({
  available: z.boolean(),
  version: z.string().optional(),
  executablePath: z.string().optional(),
  configuredPath: z.string().optional(),
  envOverride: z.boolean().optional(),
});

export type RemoteStreamToolStatus = z.infer<
  typeof RemoteStreamToolStatusSchema
>;

export const RemoteStreamToolsStatusResponseSchema = z.object({
  streamlink: RemoteStreamToolStatusSchema,
  ytDlp: RemoteStreamToolStatusSchema,
});

export type RemoteStreamToolsStatusResponse = z.infer<
  typeof RemoteStreamToolsStatusResponseSchema
>;

export const UpdateRemoteStreamToolsRequestSchema = z.object({
  streamlinkExecutablePath: z.string().nullish(),
  ytDlpExecutablePath: z.string().nullish(),
});

export type UpdateRemoteStreamToolsRequest = z.infer<
  typeof UpdateRemoteStreamToolsRequestSchema
>;
