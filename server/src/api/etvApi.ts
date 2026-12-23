import archiver from 'archiver';
import { inject, injectable } from 'inversify';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod/v4';
import type { IChannelDB } from '../db/interfaces/IChannelDB.ts';
import {
  dossierDirectory,
  listDossierFiles,
  listDossiers,
  redactDossierFile,
} from '../stream/etv/EtvNextDossiers.ts';
import { EtvNextDynamicTokenRegistry } from '../stream/etv/EtvNextDynamicTokenRegistry.ts';
import { parseBearerToken } from '../stream/etv/EtvNextDynamicTokenRegistry.ts';
import {
  findHardwareSelection,
  findIgnoredSettings,
  findUnsupportedSettings,
} from '../stream/etv/EtvNextChannelConfigMapper.ts';
import { StreamTerminationRequestedError } from '../stream/etv/EtvNextPlayoutItemMapper.ts';
import { findHardwareWarnings } from '../stream/etv/EtvNextHardwareCheck.ts';
import { EtvNextHardwareProbe } from '../stream/etv/EtvNextHardwareProbe.ts';
import { EtvNextPlayoutWriter } from '../stream/etv/EtvNextPlayoutWriter.ts';
import { PlayoutItemSchema } from '../stream/etv/generated/playout.ts';
import { KEYS } from '../types/inject.ts';
import type { RouterPluginAsyncCallback } from '../types/serverType.js';
import type { Maybe } from '../types/util.ts';
import { isNonEmptyString } from '../util/index.ts';
import { InjectLogger } from '../util/inject.ts';
import type { Logger } from '../util/logging/LoggerFactory.ts';
import type { ApiController } from './ApiController.ts';

/** Reads one header value, ignoring a duplicate the worker never sends. */
function singleHeader(value: string | string[] | undefined): Maybe<string> {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

/**
 * RFC3339, which is the whole of what the worker sends and far less than
 * `Date.parse` takes. `Date.parse('5')` yields a valid instant two decades off,
 * and an expanded year renders back as a timestamp the playout schema rejects.
 */
const Rfc3339Pattern =
  /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

/**
 * How far from wall clock a header instant may sit.
 *
 * The transcode position leads by seconds and `x-etv-until` by the dynamic
 * window's depth, so anything past a couple of days is a bad header rather
 * than a schedule.
 */
const MaxInstantSkewMs = 2 * 24 * 60 * 60 * 1000;

/** Parses an RFC3339 instant the worker sent, or nothing when it is unusable. */
function parseInstant(value: Maybe<string>, nowMs: number): Maybe<number> {
  if (!isNonEmptyString(value) || !Rfc3339Pattern.test(value)) {
    return;
  }

  const parsed = Date.parse(value);
  if (Number.isNaN(parsed) || Math.abs(parsed - nowMs) > MaxInstantSkewMs) {
    return;
  }

  return parsed;
}

/**
 * What the worker left behind for a channel, newest first.
 *
 * Only the index. The bundles themselves come down as one zip, since a dossier
 * is a directory of five files and nobody wants them one at a time.
 */
const EtvNextDiagnosticsSchema = z.object({
  dossiers: z.array(
    z.object({
      name: z.string(),
      capturedAt: z.iso.datetime(),
      sizeBytes: z.number(),
    }),
  ),
});

/**
 * What a transcode config costs under the ErsatzTV next backend.
 *
 * `unsupported` refuses the config outright, because the backend cannot encode
 * what it names. `ignored` still streams, minus those settings.
 */
const TranscodeConfigCompatibilitySchema = z.object({
  supported: z.boolean(),
  unsupported: z.array(
    z.object({
      field: z.string(),
      value: z.string(),
      reason: z.string(),
    }),
  ),
  ignored: z.array(
    z.object({
      field: z.string(),
      reason: z.string(),
    }),
  ),
});

/**
 * What this machine's hardware does to a transcode config under the ErsatzTV
 * next backend. Empty when the config encodes in software, when the hardware
 * can encode it, or when the probe could not run.
 */
const TranscodeConfigHardwareSchema = z.object({
  warnings: z.array(
    z.object({
      field: z.string(),
      reason: z.string(),
    }),
  ),
});

/**
 * The callback an `ersatztv-channel` worker resolves its dynamic placeholder
 * against.
 *
 * One request, one item. The worker asks each time it reaches the end of what
 * it is transcoding, so this is where Tunarr keeps its scheduler — filler
 * picking, on-demand cursors, redirects and error degradation all stay on this
 * side and none of it has to be predicted hours ahead.
 */
@injectable()
export class EtvNextApiController implements ApiController {
  @InjectLogger() declare private readonly logger: Logger;

  constructor(
    @inject(EtvNextDynamicTokenRegistry)
    private tokenRegistry: EtvNextDynamicTokenRegistry,
    @inject(KEYS.ChannelDB) private channelDB: IChannelDB,
    @inject(EtvNextPlayoutWriter) private playoutWriter: EtvNextPlayoutWriter,
    @inject(EtvNextHardwareProbe) private hardwareProbe: EtvNextHardwareProbe,
  ) {}

  // eslint-disable-next-line @typescript-eslint/require-await
  mount: RouterPluginAsyncCallback = async (fastify) => {
    fastify.get(
      '/etv/playout-item',
      {
        schema: {
          tags: ['Streaming'],
          description:
            'Resolves the next item for an ErsatzTV next worker. Authenticated with the per-session bearer token the worker is spawned with.',
          response: {
            200: PlayoutItemSchema,
            401: z.void(),
            404: z.void(),
            503: z.void(),
          },
        },
        config: {
          // Tunarr's own basic auth would reject the worker, which speaks the
          // per-session bearer token below and nothing else.
          authRequired: false,
        },
      },
      async (req, res) => {
        const grant = this.tokenRegistry.resolve(
          parseBearerToken(singleHeader(req.headers.authorization)),
        );

        if (!grant) {
          this.logger.warn(
            'Rejected an ErsatzTV next playout callback from %s with no valid session token',
            req.ip,
          );
          return res.status(401).send();
        }

        // The channel comes from the token, never from the header. A worker
        // that names someone else's channel gets its own.
        const requestedNumber = Number.parseInt(
          singleHeader(req.headers['x-etv-channel']) ?? '',
          10,
        );
        if (
          !Number.isNaN(requestedNumber) &&
          requestedNumber !== grant.channelNumber
        ) {
          this.logger.warn(
            'An ErsatzTV next worker holding channel %d asked about channel %d. Answering for the channel its token grants.',
            grant.channelNumber,
            requestedNumber,
          );
        }

        const channel = await this.channelDB.getChannelOrm(grant.channelUuid);
        if (!channel) {
          this.logger.error(
            'An ErsatzTV next worker is streaming channel %s, which no longer exists',
            grant.channelUuid,
          );
          return res.status(404).send();
        }

        const wallClockMs = Date.now();

        // The transcode position runs up to 44s ahead of wall clock. Losing it
        // to a malformed header costs a seam, so wall clock stands in.
        const nowMs = parseInstant(
          singleHeader(req.headers['x-etv-now']),
          wallClockMs,
        );
        if (nowMs === undefined) {
          this.logger.warn(
            'An ErsatzTV next worker on channel %s sent no usable transcode position (%s). Falling back to wall clock.',
            grant.channelUuid,
            singleHeader(req.headers['x-etv-now']) ?? 'no header',
          );
        }

        const untilHeader = singleHeader(req.headers['x-etv-until']);
        const untilMs = parseInstant(untilHeader, wallClockMs);
        if (isNonEmptyString(untilHeader) && untilMs === undefined) {
          this.logger.warn(
            'An ErsatzTV next worker on channel %s sent an unusable window end (%s). Ignoring it.',
            grant.channelUuid,
            untilHeader,
          );
        }

        try {
          // The worker's config was written with the session's modes, so the
          // item has to use them too, even if the channel changed since.
          const { item, ignored } = await this.playoutWriter.resolveDynamicItem(
            {
              channel: { ...channel, streamMode: grant.streamMode },
              startMs: nowMs ?? wallClockMs,
              untilMs,
              subtitleMode: grant.subtitleMode,
            },
          );

          if (ignored.length > 0) {
            this.logger.debug(
              'Resolved a playout item for channel %s with caveats: %s',
              grant.channelUuid,
              ignored.join('; '),
            );
          }

          // Feeds the session's silence watchdog. The worker asks again once
          // it has transcoded this item, so the item's end is when the next
          // request is owed.
          req.serverCtx.sessionManager
            .getEtvNextSession(grant.channelUuid)
            ?.recordResolvedItem(Date.parse(item.finish));

          return res.send(item);
        } catch (e) {
          if (!(e instanceof StreamTerminationRequestedError)) {
            throw e;
          }

          // The channel's error screen is 'kill', so it wants the stream over
          // rather than a picture on it.
          this.logger.error(
            'Channel %s asked for its stream to end (%s). Stopping the worker.',
            grant.channelUuid,
            e.reason,
          );

          req.serverCtx.sessionManager
            .getEtvNextSession(grant.channelUuid)
            ?.stop()
            .catch((stopError: unknown) => {
              this.logger.error(
                stopError,
                'Could not stop the session after the channel asked for termination',
              );
            });

          return res.status(503).send();
        }
      },
    );

    fastify.get(
      '/etv/channels/:id/diagnostics',
      {
        schema: {
          tags: ['Streaming', 'Channels'],
          description:
            'Lists the diagnostic dossiers the ErsatzTV next worker left for a channel.',
          params: z.object({
            id: z.uuid(),
          }),
          response: {
            200: EtvNextDiagnosticsSchema,
          },
        },
      },
      async (req, res) => {
        const dossiers = await listDossiers(dossierDirectory(req.params.id));

        return res.send({
          dossiers: dossiers.map((dossier) => ({
            name: dossier.name,
            capturedAt: dossier.capturedAt.toISOString(),
            sizeBytes: dossier.sizeBytes,
          })),
        });
      },
    );

    fastify.get(
      '/etv/channels/:id/diagnostics.zip',
      {
        schema: {
          // A binary download, so it has no place in the generated client.
          hide: true,
          params: z.object({
            id: z.uuid(),
          }),
        },
      },
      async (req, res) => {
        const directory = dossierDirectory(req.params.id);
        const dossiers = await listDossiers(directory);

        if (dossiers.length === 0) {
          return res.status(404).send();
        }

        const archive = archiver('zip');
        archive.on('warning', (warning) => {
          this.logger.warn(
            warning,
            'The diagnostics archive for channel %s is missing an entry',
            req.params.id,
          );
        });
        archive.on('error', (e) => {
          this.logger.error(
            e,
            'Could not build the diagnostics archive for channel %s',
            req.params.id,
          );
          archive.destroy();
        });

        for (const dossier of dossiers) {
          const dossierPath = path.join(directory, dossier.name);
          for (const file of await listDossierFiles(dossierPath)) {
            const content = await fs.readFile(path.join(dossierPath, file));
            archive.append(redactDossierFile(content), {
              name: path.join(dossier.name, file),
            });
          }
        }

        // Finalize is not awaited. Fastify consumes the archive as the response
        // body, so awaiting it here would deadlock on a backpressured stream.
        void archive.finalize();

        return res
          .type('application/zip')
          .header(
            'Content-Disposition',
            `attachment; filename="tunarr-etv-diagnostics-${req.params.id}.zip"`,
          )
          .send(archive);
      },
    );

    fastify.get(
      '/etv/transcode_configs/:id/compatibility',
      {
        schema: {
          tags: ['Streaming', 'Transcode Configs'],
          description:
            "Reports which of a transcode config's settings the ErsatzTV next backend refuses and which it drops.",
          params: z.object({
            id: z.string().uuid(),
          }),
          response: {
            200: TranscodeConfigCompatibilitySchema,
            404: z.void(),
          },
        },
      },
      async (req, res) => {
        const transcodeConfig = await req.serverCtx.transcodeConfigDB.getById(
          req.params.id,
        );

        if (!transcodeConfig) {
          return res.status(404).send();
        }

        const unsupported = findUnsupportedSettings(transcodeConfig);

        return res.send({
          supported: unsupported.length === 0,
          unsupported,
          ignored: findIgnoredSettings(transcodeConfig),
        });
      },
    );

    fastify.get(
      '/etv/transcode_configs/:id/hardware',
      {
        schema: {
          tags: ['Streaming', 'Transcode Configs'],
          description:
            "Probes whether this machine can encode a transcode config's hardware acceleration settings on the ErsatzTV next backend. The first call for a config can take several seconds.",
          params: z.object({
            id: z.string().uuid(),
          }),
          response: {
            200: TranscodeConfigHardwareSchema,
            404: z.void(),
          },
        },
      },
      async (req, res) => {
        const transcodeConfig = await req.serverCtx.transcodeConfigDB.getById(
          req.params.id,
        );

        if (!transcodeConfig) {
          return res.status(404).send();
        }

        const selection = findHardwareSelection(transcodeConfig);
        if (!selection) {
          return res.send({ warnings: [] });
        }

        const runtime = await this.hardwareProbe.probe(
          selection,
          req.serverCtx.settings.ffmpegSettings().ffmpegExecutablePath,
        );

        return res.send({
          warnings: runtime ? findHardwareWarnings(runtime, selection) : [],
        });
      },
    );
  };
}
