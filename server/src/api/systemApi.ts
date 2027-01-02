import { VainfoProcessHelper } from '@/ffmpeg/builder/capabilities/VainfoProcessHelper.js';
import { serverOptions } from '@/globals.js';
import { scheduleBackupJobs } from '@/services/Scheduler.js';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import { getDefaultLogLevel } from '@/util/defaults.js';
import { ifDefined, isNonEmptyString, mapToObj } from '@/util/index.js';
import { sanitizeForExec } from '@/util/strings.js';
import {
  getEnvironmentLogLevel,
  getPrettyStreamOpts,
  LoggerFactory,
} from '@/util/logging/LoggerFactory.js';
import TailFile from '@logdna/tail-file';
import { seq } from '@tunarr/shared/util';
import type { LoggingSettings, SystemSettings } from '@tunarr/types';
import { FeatureFlagMetadata } from '@tunarr/types';
import type { SystemSettingsResponse } from '@tunarr/types/api';
import {
  BaseErrorSchema,
  GetFeatureFlagsResponseSchema,
  RemoteStreamToolsStatusResponseSchema,
  SystemSettingsResponseSchema,
  UpdateBackupSettingsRequestSchema,
  UpdateFeatureFlagsRequestSchema,
  UpdateRemoteStreamToolsRequestSchema,
  UpdateSystemSettingsRequestSchema,
} from '@tunarr/types/api';
import type { BackupSettings } from '@tunarr/types/schemas';
import { BackupSettingsSchema, HealthCheckSchema } from '@tunarr/types/schemas';
import { identity, isError, isNil, isUndefined, map } from 'lodash-es';
import fs from 'node:fs/promises';
import { Readable, pipeline } from 'node:stream';
import { join } from 'path/posix';
import type { PrettyOptions } from 'pino-pretty';
import pretty from 'pino-pretty';
import split2 from 'split2';
import { PassThrough } from 'stream';
import type { DeepReadonly, Writable } from 'ts-essentials';
import { z } from 'zod/v4';
import { container } from '../container.ts';
import { MigrationStateSchema } from '../db/SettingsDB.ts';
import { NvidiaGpuDetectionHelper } from '../ffmpeg/builder/capabilities/NvidiaHardwareCapabilitiesFactory.ts';
import { MeilisearchService } from '../services/MeilisearchService.ts';
import { RemoteStreamToolService } from '../services/RemoteStreamToolService.ts';
import { containsEtvTemplate } from '../stream/remote/RemoteStreamResolver.ts';
import { SystemDevicesService } from '../services/SystemDevicesService.ts';
import { Result } from '../types/result.ts';
import { TruthyQueryParam } from '../types/schemas.ts';
import { ChildProcessHelper } from '../util/ChildProcessHelper.ts';
import {
  isDocker,
  isPodman,
  isRunningInContainer,
} from '../util/containerUtil.ts';
import { getEnvVar, TUNARR_ENV_VARS } from '../util/env.ts';
import type { FeatureFlagService } from '../services/FeatureFlagService.ts';
import { streamFileBackwards } from '../util/fsUtil.ts';
import { take } from '../util/streams.ts';

function buildFeatureFlagsResponse(featureFlagService: FeatureFlagService) {
  const flags = featureFlagService.getAll();
  const overrides = featureFlagService.getEnvOverrides();
  return {
    flags,
    metadata: FeatureFlagMetadata.map((m) => ({
      key: m.key,
      displayName: m.displayName,
      description: m.description,
      category: m.category,
      envOverride: overrides[m.key] ?? false,
    })),
  };
}

export const systemApiRouter: RouterPluginAsyncCallback = async (
  fastify,
  // eslint-disable-next-line @typescript-eslint/require-await
) => {
  const logger = LoggerFactory.child({ className: 'SystemApiRouter' });

  fastify.get(
    '/system/health',
    {
      schema: {
        tags: ['System'],
        response: {
          200: z.record(z.string(), HealthCheckSchema),
        },
      },
    },
    async (req, res) => {
      const results = await req.serverCtx.healthCheckService.runAll();
      return res.send(results);
    },
  );

  fastify.get(
    '/system/remote-stream-tools',
    {
      schema: {
        tags: ['System'],
        response: {
          200: RemoteStreamToolsStatusResponseSchema,
        },
      },
    },
    async (_req, res) => {
      const toolService = container.get(RemoteStreamToolService);
      return res.send(toolService.getStatus());
    },
  );

  fastify.put(
    '/system/remote-stream-tools',
    {
      schema: {
        tags: ['System', 'Settings'],
        body: UpdateRemoteStreamToolsRequestSchema,
        response: {
          200: RemoteStreamToolsStatusResponseSchema,
          400: BaseErrorSchema,
        },
      },
    },
    async (req, res) => {
      const sanitizedStreamlink =
        'streamlinkExecutablePath' in req.body
          ? isNonEmptyString(req.body.streamlinkExecutablePath)
            ? sanitizeForExec(req.body.streamlinkExecutablePath)
            : ''
          : undefined;
      if (
        isNonEmptyString(sanitizedStreamlink) &&
        containsEtvTemplate(sanitizedStreamlink)
      ) {
        return res.status(400).send({
          message:
            'Streamlink executable path cannot contain "{{" template sequences',
        });
      }

      const sanitizedYtDlp =
        'ytDlpExecutablePath' in req.body
          ? isNonEmptyString(req.body.ytDlpExecutablePath)
            ? sanitizeForExec(req.body.ytDlpExecutablePath)
            : ''
          : undefined;

      await req.serverCtx.settings.directUpdate((file) => {
        const next = { ...(file.system.remoteStreamTools ?? {}) };
        if (sanitizedStreamlink !== undefined) {
          if (isNonEmptyString(sanitizedStreamlink)) {
            next.streamlinkExecutablePath = sanitizedStreamlink;
          } else {
            delete next.streamlinkExecutablePath;
          }
        }
        if (sanitizedYtDlp !== undefined) {
          if (isNonEmptyString(sanitizedYtDlp)) {
            next.ytDlpExecutablePath = sanitizedYtDlp;
          } else {
            delete next.ytDlpExecutablePath;
          }
        }
        file.system.remoteStreamTools = next;
        return file;
      });

      const toolService = container.get(RemoteStreamToolService);
      await toolService.detectTools();
      return res.send(toolService.getStatus());
    },
  );

  fastify.get(
    '/system/settings',
    {
      schema: {
        tags: ['System', 'Settings'],
        response: {
          200: SystemSettingsResponseSchema,
        },
      },
    },
    async (req, res) => {
      const settings = req.serverCtx.settings.systemSettings();
      return res.send(getSystemSettingsResponse(settings));
    },
  );

  fastify.get(
    '/system/state',
    {
      schema: {
        tags: ['System'],
        response: {
          200: z.object({
            isDocker: z.boolean(),
            isPodman: z.boolean(),
            isInContainer: z.boolean(),
          }),
        },
      },
    },
    async (_, res) => {
      return res.send({
        isDocker: isDocker(),
        isPodman: isPodman(),
        isInContainer: isRunningInContainer(),
      });
    },
  );

  fastify.get(
    '/system/migration-state',
    {
      schema: {
        tags: ['System'],
        response: {
          200: MigrationStateSchema,
        },
      },
    },
    async (req, res) => {
      return res.send(req.serverCtx.settings.migrationState);
    },
  );

  fastify.put(
    '/system/onboarding',
    {
      schema: {
        tags: ['System'],
        body: z.object({
          complete: z.boolean(),
        }),
        response: {
          200: MigrationStateSchema,
        },
      },
    },
    async (req, res) => {
      await req.serverCtx.settings.updateBaseSettings('migration', {
        onboardingComplete: req.body.complete,
      });
      return res.send(req.serverCtx.settings.migrationState);
    },
  );

  fastify.post(
    '/system/fixers/:fixerId/run',
    {
      schema: {
        tags: ['System'],
        params: z.object({
          fixerId: z.string(),
        }),
      },
    },
    async (req, res) => {
      const fixer = req.serverCtx.fixerRunner.getFixerByName(
        req.params.fixerId,
      );
      if (!fixer) {
        return res
          .status(400)
          .send(`Unknown fixer ${req.params.fixerId} specified`);
      }

      // Someday!
      // await runWorker(
      //   new URL('../tasks/fixers/backfillProgramGroupings', import.meta.url),
      // );

      await fixer.run();

      return res.send();
    },
  );

  fastify.put(
    '/system/settings',
    {
      schema: {
        tags: ['System', 'Settings'],
        body: UpdateSystemSettingsRequestSchema,
        response: {
          200: SystemSettingsResponseSchema,
        },
      },
    },
    async (req, res) => {
      await req.serverCtx.settings.directUpdate((file) => {
        const { system } = file;

        // Guarded the same way as the backup/cache/server blocks below.
        // Previously this ran unconditionally, so a request that never
        // mentioned logging forced useEnvVarLevel back to true, recomputed
        // logLevel, and deleted both category levels.
        ifDefined(req.body.logging, (logging) => {
          if (!isUndefined(logging.useEnvVarLevel)) {
            system.logging.useEnvVarLevel = logging.useEnvVarLevel;
          }

          if (system.logging.useEnvVarLevel) {
            system.logging.logLevel = getDefaultLogLevel(false);
          } else if (!isUndefined(logging.logLevel)) {
            system.logging.logLevel = logging.logLevel;
          }

          // categoryLogLevel is declared `LogLevelsSchema.nullish()`, so an
          // explicit null is the wire signal for "clear this category". A
          // category the request does not mention is left alone — the previous
          // `if (!level) delete` conflated the two.
          ifDefined(logging.categoryLogLevel, (categories) => {
            for (const category of ['scheduling', 'streaming'] as const) {
              if (!(category in categories)) {
                continue;
              }

              const level = categories[category];
              if (isNil(level)) {
                delete system.logging.categoryLogLevel?.[category];
              } else {
                system.logging.categoryLogLevel ??= {};
                system.logging.categoryLogLevel[category] = level;
              }
            }
          });
        });

        if (!isUndefined(req.body.backup)) {
          system.backup = req.body.backup;
          scheduleBackupJobs(req.body.backup);
        }

        ifDefined(req.body.server, (server) => {
          system.server = server;
        });

        ifDefined(req.body.logging?.logRollConfig, (logging) => {
          system.logging.logRollConfig = logging;
        });

        return file;
      });

      const refreshedSettings = req.serverCtx.settings.systemSettings();

      return res.send(getSystemSettingsResponse(refreshedSettings));
    },
  );

  fastify.put(
    '/system/settings/backup',
    {
      schema: {
        tags: ['System', 'Settings'],
        body: UpdateBackupSettingsRequestSchema,
        response: {
          200: BackupSettingsSchema,
        },
      },
    },
    async (req, res) => {
      await req.serverCtx.settings.directUpdate((settings) => {
        settings.system.backup = req.body;
        return settings;
      });

      return res.send(
        req.serverCtx.settings.backup as Writable<BackupSettings>,
      );
    },
  );

  fastify.get(
    '/system/feature-flags',
    {
      schema: {
        tags: ['System', 'Settings'],
        response: {
          200: GetFeatureFlagsResponseSchema,
        },
      },
    },
    async (req, res) => {
      return res.send(
        buildFeatureFlagsResponse(req.serverCtx.featureFlagService),
      );
    },
  );

  fastify.put(
    '/system/feature-flags',
    {
      schema: {
        tags: ['System', 'Settings'],
        body: UpdateFeatureFlagsRequestSchema,
        response: {
          200: GetFeatureFlagsResponseSchema,
        },
      },
    },
    async (req, res) => {
      await req.serverCtx.settings.directUpdate((file) => {
        Object.assign(file.featureFlags, req.body);
      });
      return res.send(
        buildFeatureFlagsResponse(req.serverCtx.featureFlagService),
      );
    },
  );

  fastify.get(
    '/system/debug/nvidia',
    {
      schema: {
        tags: ['System'],
        response: {
          200: z.string(),
        },
      },
    },
    async (req, res) => {
      const smiResult = Result.attemptAsync(() =>
        new ChildProcessHelper().getStdout('nvidia-smi', [], {
          swallowError: true,
          isPath: false,
        }),
      );
      const result = await Promise.all([
        new NvidiaGpuDetectionHelper()
          .getGpuFromFfmpeg(
            req.serverCtx.settings.ffmpegSettings().ffmpegExecutablePath,
          )
          .then((res) =>
            res.either(
              ({ model, architecture, stdout }) =>
                `${JSON.stringify({ model, architecture }, undefined, 4)}\n${stdout}`,
              (err) => err.message,
            ),
          ),
        smiResult.then((_) => _.either(identity, (err) => err.message)),
      ]);

      return res.send(result.join('\n\n'));
    },
  );

  fastify.get(
    '/system/debug/vaapi',
    {
      schema: {
        tags: ['System'],
        response: {
          200: z.string(),
        },
      },
    },
    async (_, res) => {
      const devicesService = container.get(SystemDevicesService);

      const vainfoHelper = new VainfoProcessHelper();
      const results: string[] = [];

      await Promise.all(
        map(devicesService.getDevices() ?? [], async (device) => {
          const result = await vainfoHelper.getVainfoOutput(
            'drm',
            device,
            null,
            false,
          );

          results.push(`Device [${device}]`);
          if (isError(result)) {
            results.push(result.message);
          } else {
            results.push(result);
          }
        }),
      );

      return res.type('text').send(results.join('\n'));
    },
  );

  fastify.get(
    '/system/debug/logs/stream',
    {
      schema: {
        querystring: z.object({
          pretty: z.stringbool().optional().default(false),
        }),
      },
    },
    async (req, res) => {
      const logFilePath = join(
        req.serverCtx.settings.systemSettings().logging.logsDirectory,
        'tunarr.log',
      );

      const tail = new TailFile(logFilePath, {
        objectMode: req.query.pretty,
      });

      await tail
        .on('tail_error', (err) => {
          logger.error(
            { err, logFilePath, url: req.routeOptions.url ?? req.url },
            'Error tailing server log file',
          );
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw err;
        })
        .start();

      let outStream: NodeJS.ReadableStream;
      if (req.query.pretty) {
        const out = new PassThrough();
        const prettyStream: PrettyOptions = {
          ...getPrettyStreamOpts(),
          colorize: false,
          destination: out,
        };

        const pstream = pretty.build(prettyStream);
        tail.pipe(pstream);
        outStream = out;
      } else {
        outStream = tail;
      }

      outStream.on('close', () => {
        tail.quit().catch(console.error);
      });

      return res
        .headers({
          'content-type': req.query.pretty
            ? 'text/plain'
            : 'application/x-ndjson',
          'transfer-encoding': 'chunked',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        })
        .send(outStream);
    },
  );

  fastify.get(
    '/system/debug/logs',
    {
      schema: {
        tags: ['System', 'Logs'],
        querystring: z.object({
          download: TruthyQueryParam.optional(),
          lineLimit: z.coerce.number().positive().optional(),
          pretty: z.stringbool().optional().default(false),
        }),
      },
    },
    async (req, res) => {
      const logFilePath = join(
        req.serverCtx.settings.systemSettings().logging.logsDirectory,
        'tunarr.log',
      );

      if (req.query.download) {
        const gen = req.query.lineLimit
          ? take(streamFileBackwards(logFilePath), req.query.lineLimit)
          : streamFileBackwards(logFilePath);
        // pipeline() forwards a read failure (e.g. the log file is missing)
        // to the response stream. .pipe() does not, which leaves the
        // download hanging and the error uncaught.
        const lines = new PassThrough({
          transform(chunk: Buffer, _, callback) {
            this.push(chunk.toString('utf-8') + '\n');
            callback();
          },
        });
        // With pretty=true the response is a separate stream fed by
        // pino-pretty. A read error must destroy it directly: pino-pretty only
        // closes after its destination closes, so waiting for the second
        // pipeline to tear it down would deadlock and the request would hang.
        const prettyOut = req.query.pretty ? new PassThrough() : undefined;
        pipeline(Readable.from(gen), lines, (err) => {
          if (err) {
            // a client that disconnects mid-download is not an error
            if (!('code' in err) || err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
              logger.error(err, 'Error streaming log file download');
            }
            prettyOut?.destroy(err);
          }
        });

        let stream: PassThrough = lines;
        if (prettyOut) {
          const prettyStream: PrettyOptions = {
            ...getPrettyStreamOpts(),
            colorize: false,
            destination: prettyOut,
          };
          pipeline(lines, pretty.build(prettyStream), (err) => {
            if (err) {
              prettyOut.destroy(err);
            }
          });
          stream = prettyOut;
        }
        return res
          .header('content-type', 'text/plain')
          .header('content-disposition', 'attachment; filename="tunarr.log"')
          .send(stream);
      }

      const stat = await fs.stat(logFilePath);

      const out = new PassThrough({
        transform(chunk: Buffer, _, callback) {
          const str = chunk.toString('utf-8');
          this.push(
            [`event: message`, `data: ${str}`, 'retry: 5000\n\n'].join('\n'),
          );
          callback();
        },
      });

      const onemb = 1024 * 1024;
      const tail = new TailFile(logFilePath, {
        startPos: stat.size > onemb ? stat.size - onemb : 0,
      });

      await tail
        .on('tail_error', (err) => {
          out.end();
          logger.error(
            { err, logFilePath, url: req.routeOptions.url ?? req.url },
            'Error tailing server log file for SSE stream',
          );
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw err;
        })
        .start();

      out.on('close', () => {
        tail.quit().catch(console.error);
      });

      return res
        .headers({
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        })
        .send(tail.pipe(split2()).pipe(out));
    },
  );

  fastify.get(
    '/system/debug/env',
    {
      schema: {
        tags: ['System'],
        response: {
          200: z.record(z.string(), z.string()),
        },
      },
    },
    async (_, res) => {
      const matches = seq.collect(Object.values(TUNARR_ENV_VARS), (key) => {
        const value = getEnvVar(key);
        if (!value) return;
        return [key, value] as const;
      });
      const obj = Object.fromEntries(matches);
      if (process.env.NODE_ENV) {
        obj['NODE_ENV'] = process.env.NODE_ENV;
      }
      if (process.env.LOG_LEVEL) {
        obj['LOG_LEVEL'] = process.env.LOG_LEVEL;
      }

      return res.send(obj);
    },
  );

  fastify.get('/system/debug/loggers', (_, res) => {
    return res.send(
      mapToObj([...LoggerFactory.traverseHierarchy()], ([k, v]) => ({
        [k]: v,
      })),
    );
  });

  function getSystemSettingsResponse(
    settings: DeepReadonly<SystemSettings>,
  ): SystemSettingsResponse {
    const envLogLevel = getEnvironmentLogLevel();
    return {
      ...(settings as Writable<SystemSettings>),
      dataDirectory: serverOptions().databaseDirectory,
      logging: {
        ...(settings.logging as Writable<LoggingSettings>),
        environmentLogLevel: envLogLevel,
      },
      searchServerAddress: `http://localhost:${container.get<MeilisearchService>(MeilisearchService).getPort()}`,
    };
  }
};
