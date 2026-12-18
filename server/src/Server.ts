import { container } from '@/container.js';
import { KEYS } from '@/types/inject.js';
import type { ServerType } from '@/types/serverType.js';
import { allowNullInEnums } from '@/util/openapiUtil.js';
import { getTunarrVersion } from '@/util/version.js';
import cors from '@fastify/cors';
import fastifyMultipart from '@fastify/multipart';
import fpStatic from '@fastify/static';
import fastifySwagger from '@fastify/swagger';
import glob from 'fast-glob';
import type { FastifySchema } from 'fastify';
import fastify from 'fastify';
import fastifyGracefulShutdown from 'fastify-graceful-shutdown';
import fp from 'fastify-plugin';
import fastifyPrintRoutes from 'fastify-print-routes';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import type { RouteOptions } from 'fastify/types/route.js';
import { inject, injectable } from 'inversify';
import {
  isArray,
  isBoolean,
  isNumber,
  isString,
  isUndefined,
  round,
  values,
} from 'lodash-es';
import schedule from 'node-schedule';
import fs from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path, { dirname } from 'node:path';
import 'reflect-metadata';
import { match, P } from 'ts-pattern';
import { z } from 'zod/v4';
import { HdhrApiRouter } from './api/hdhrApi.js';
import { apiRouter } from './api/index.js';
import { streamApi } from './api/streamApi.js';
import { videoApiRouter } from './api/videoApi.js';
import {
  basicAuthConfigFromEnv,
  createTunarrBasicAuthHook,
} from './util/basicAuth.js';
import { defaultHlsOptions } from './ffmpeg/builder/constants.ts';
import { type ServerOptions, serverOptions } from './globals.js';
import type { IWorkerPool } from './interfaces/IWorkerPool.ts';
import { ServerContext, ServerRequestContext } from './ServerContext.js';
import { Result } from './types/result.ts';
import { getEnvVar, getNumericEnvVar, TUNARR_ENV_VARS } from './util/env.ts';
import {
  eventLoopStallThresholdMs,
  startEventLoopStallLog,
} from './util/eventLoopStallMonitor.ts';
import { filename, isDev, run, timeoutPromise } from './util/index.js';
import { InjectLogger } from './util/inject.js';
import { type Logger } from './util/logging/LoggerFactory.js';
import { toFastifyTrustProxy } from './util/trustProxy.ts';

const currentDirectory = dirname(filename(import.meta.url));

/**
 * Resolves the allowed CORS origin(s).
 *
 * The API is unauthenticated, so a wildcard origin lets any page the user
 * happens to visit drive it from their browser. Default to same-origin (no CORS
 * headers at all) and make the permissive case opt-in.
 *
 * Dev is exempt: there is no vite proxy, so the web app on :5173 talks to the
 * API on :8000 cross-origin and would otherwise break.
 */
function resolveCorsOrigin(): string[] | boolean {
  const configured = getEnvVar(TUNARR_ENV_VARS.CORS_ORIGINS_ENV_VAR);
  if (configured) {
    const origins = configured
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);
    if (origins.length > 0) {
      return origins;
    }
  }

  return isDev;
}

@injectable()
export class Server {
  @InjectLogger() declare private readonly logger: Logger;

  private app!: ServerType;
  private stopEventLoopStallLog?: () => void;

  constructor(
    @inject(KEYS.ServerOptions) private serverOptions: ServerOptions,
    @inject(ServerContext) private serverContext: ServerContext,
  ) {}

  async configureServer() {
    if (typeof this.serverOptions.trustProxy === 'number') {
      this.logger.warn(
        'Trust proxy is set to a hop count (%d), which is no longer supported. No proxy will be trusted. Set it to the IP or CIDR of your reverse proxy instead.',
        this.serverOptions.trustProxy,
      );
    }

    const trustProxy = toFastifyTrustProxy(this.serverOptions.trustProxy);
    if (trustProxy) {
      const trustProxyString = match(trustProxy)
        .with(P.string, (str) => str.replaceAll(',', ', '))
        .with(P.array(P.string), (arr) => arr.join(', '))
        .with(true, () => `all proxies`)
        .exhaustive();
      this.logger.info(
        'Initializing Tunarr with trust proxy setting: %s',
        trustProxyString,
      );
    }

    this.app = fastify({
      logger: false,
      bodyLimit: 50 * 1024 * 1024,
      trustProxy,
    })
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();

    const basicAuth = basicAuthConfigFromEnv();
    if (basicAuth) {
      this.app.addHook('onRequest', createTunarrBasicAuthHook(basicAuth));
    }

    if (serverOptions().printRoutes) {
      await this.app.register(
        fp((f, opts, done) =>
          fastifyPrintRoutes(
            f,
            {
              ...opts,
              querystring: false,
              filter(route: RouteOptions) {
                return (
                  route.method !== 'HEAD' &&
                  route.method !== 'OPTIONS' &&
                  !route.url.startsWith('/docs') &&
                  !route.schema?.hide
                );
              },
              compact: true,
            },
            done,
          ),
        ),
      );
    }

    await this.app
      .decorateRequest('disableRequestLogging', false)
      .decorateRequest('logRequestAtLevel', 'http')
      .register(fastifySwagger, {
        openapi: {
          info: {
            title: 'Tunarr',
            description: 'Tunarr API',
            version: getTunarrVersion(),
          },
          servers: [],
          tags: [
            {
              name: 'Channels',
            },
            {
              name: 'Custom Shows',
            },
            {
              name: 'Filler Lists',
            },
            {
              name: 'Guide',
            },
            {
              name: 'Media Source',
            },
            {
              name: 'Programs',
            },
            {
              name: 'Sessions',
            },
            {
              name: 'Streaming',
            },
            {
              name: 'HDHR',
            },
            {
              name: 'Settings',
            },
            {
              name: 'System',
            },
            {
              name: 'Tasks',
            },
            {
              name: 'Debug',
            },
          ],
        },
        transform: (input) => {
          const { schema, url } = jsonSchemaTransform(input);
          // ensure that request bodies with "anyOf" are marked as required.
          if (schema && schema.body && schema.body['anyOf']) {
            schema.body['required'] = ['true'];
          }
          return { schema: allowNullInEnums(schema), url };
        },
        transformObject: (input) =>
          allowNullInEnums(jsonSchemaTransformObject(input)),
      })
      // .register(fastifySwaggerUi, {
      //   routePrefix: '/docs',
      //   baseDir:
      //     isProduction && process.argv.length > 1
      //       ? join(dirname(process.argv[1]), 'static')
      //       : undefined,
      // })
      // Hitting api docs on local instances of Tunarr is blocked on
      // https://github.com/scalar/scalar/pull/4528
      // .register(fastifyApiReference, {
      //   routePrefix: '/docs',
      //   configuration: {
      //     spec: {
      //       content: () => this.app.swagger(),
      //     },
      //   },
      // })
      .register(cors, {
        origin: resolveCorsOrigin(),
      })
      .register(fastifyMultipart)
      .addHook('onRequest', (_req, _res, done) => {
        ServerRequestContext.create(
          container.get(ServerContext),
          done as (...args: unknown[]) => unknown,
        );
      })
      .register(
        fp((f, _, done) => {
          f.decorateRequest('serverCtx');
          f.addHook('onRequest', (req, _res, done) => {
            req.serverCtx = ServerRequestContext.currentServerContext()!;
            done();
          });
          done();
        }),
      );

    this.app.get(
      '/openapi.json',
      {
        schema: {
          hide: true,
        },
      },
      async (_, res) => {
        const doc = this.app.swagger();
        return res.send(doc);
      },
    );

    this.app.get(
      '/openapi.yaml',
      {
        schema: {
          hide: true,
        },
      },
      async (_, res) => {
        return res.send(this.app.swagger({ yaml: true }));
      },
    );

    this.app.addHook('onResponse', (req, rep, done) => {
      if (
        isBoolean(req.routeOptions.config.disableRequestLogging) &&
        req.routeOptions.config.disableRequestLogging
      ) {
        return;
      }

      const onlyErrors =
        req.routeOptions.config.disableRequestLogging === 'only-errors';
      if (onlyErrors && rep.raw.statusCode < 400) {
        return;
      }

      const length = rep.getHeader('content-length');
      const lengthStr = run(() => {
        if (isString(length) || isNumber(length)) {
          return ` (${length} bytes) `;
        } else if (isArray(length) && length.length > 0) {
          return ` (${length[0]} bytes) `;
        } else {
          return ' ';
        }
      });

      const roundedTime = round(rep.elapsedTime, 4);

      this.logger[req.routeOptions.config.logAtLevel ?? 'http'](
        {
          req: {
            method: req.method,
            url: req.url,
            status: rep.statusCode,
            elapsedTime: roundedTime,
          },
        },
        `${req.method} ${req.url} ${rep.statusCode} -${lengthStr}${roundedTime}ms`,
      );
      done();
    });

    this.serverContext.eventService.setup(this.app);

    // API Routers
    await this.app
      .register((f, _, done) => {
        f.addHook('onRoute', (route) => {
          if (!route.config) {
            route.config = {};
          }
          route.config.authRequired = false;
          route.config.swaggerTransform = ({ schema, url }) => {
            const transformedSchema: FastifySchema = isUndefined(schema)
              ? {}
              : { ...schema };
            transformedSchema.hide = true;
            return { schema: transformedSchema, url };
          };
        });

        f.register(fpStatic, {
          root: path.join(
            serverOptions().databaseDirectory,
            'images',
            'uploads',
          ),
          prefix: '/images/uploads',
        })
          .register(fpStatic, {
            root: path.join(currentDirectory, 'resources', 'images'),
            prefix: '/images',
            decorateReply: false,
          })
          .get('/favicon.svg', async (_, res) => {
            return res.sendFile(
              'favicon.svg',
              path.join(currentDirectory, 'resources', 'images'),
            );
          })
          .get('/favicon.ico', async (_, res) => {
            return res.sendFile(
              'favicon.ico',
              path.join(currentDirectory, 'resources', 'images'),
            );
          });
        done();
      })

      .register(async (f: ServerType) => {
        await f.register(fpStatic, {
          root: path.join(
            this.serverOptions.databaseDirectory,
            'cache',
            'images',
          ),
          decorateReply: false,
          serve: false, // Use the interceptor
        });
        f.get(
          '/cache/images/:hash',
          {
            schema: {
              hide: true,
              params: z.object({ hash: z.string() }),
            },
            config: {
              authRequired: false,
            },
            // Workaround for https://github.com/fastify/fastify/issues/4859
            // eslint-disable-next-line @typescript-eslint/no-misused-promises
            onRequest: (req, res) => {
              return req.serverCtx.cacheImageService.routerInterceptor(
                req.params.hash,
                res,
              );
            },
          },
          async (req, res) => {
            return res.sendFile(req.params.hash);
          },
        );

        f.delete(
          '/api/cache/images',
          {
            schema: {
              // TODO: Expose and add button to UI
              hide: true,
            },
          },
          async (req, res) => {
            try {
              await req.serverCtx.cacheImageService.clearCache();
              return res.status(200).send({ msg: 'Cache Image are Cleared' });
            } catch (error) {
              this.logger.error(error, 'Error deleting cached images');
              return res.status(500).send('error');
            }
          },
        );
      })
      .register(async (f) => {
        f.addHook('onError', (req, _, error, done) => {
          this.logger.error(error, req.routeOptions.config.url);
          done();
        });
        await f
          .get('/', { schema: { hide: true } }, async (_, res) =>
            res.redirect('/web', 302),
          )
          .register(new HdhrApiRouter().router)
          .register(apiRouter, { prefix: '/api' });
      })
      .register(videoApiRouter)
      .register(streamApi)
      // Serve the webapp
      .register(
        async (f) => {
          // For assets that exist...
          await f.register(fpStatic, {
            root: path.join(currentDirectory, 'web'),
            schemaHide: true,
          });
          // Make it work with just '/web' and not '/web/;
          f.get(
            '/',
            { schema: { hide: true }, config: { disableRequestLogging: true } },
            async (_, res) => {
              return res.sendFile(
                'index.html',
                path.join(currentDirectory, 'web'),
              );
            },
          );
          // client side routing 'hack'. This makes navigating to other client-side
          // routes work as expected.
          f.setNotFoundHandler(async (_, res) => {
            return res.sendFile(
              'index.html',
              path.join(currentDirectory, 'web'),
            );
          });
        },
        { prefix: '/web' },
      )
      .register(fastifyGracefulShutdown);

    this.app.after(() => {
      this.app.gracefulShutdown(async (signal) => {
        this.logger.info(
          'Received exit signal %s, attempting graceful shutdown',
          signal,
        );

        await this.gracefulShutdown();
      });
    });
  }

  async runServer() {
    const start = performance.now();
    await this.configureServer();

    const host = process.env[TUNARR_ENV_VARS.BIND_ADDR_ENV_VAR] ?? '0.0.0.0';

    await this.app.listen({
      host,
      port: this.serverOptions.port,
    });

    this.logEventLoopStalls();

    this.logger.debug(
      'Took %d ms for the server to start',
      round(performance.now() - start, 2),
    );

    this.logger.info(
      `HTTP server listening on host:port: http://${
        host === '0.0.0.0' ? '*' : host
      }:${this.serverOptions.port}`,
    );

    if (host === '0.0.0.0') {
      const interfaces = networkInterfaces();
      const ipv4Interfaces = Object.values(interfaces)
        .flatMap((interfaceList) => {
          if (!interfaceList) return [];
          return interfaceList.filter((iface) => iface.family === 'IPv4');
        })
        .map((iface) => {
          return `➜  ${iface.internal ? 'Local' : 'Network'}:\thttp://${iface.address}:${this.serverOptions.port}/web`;
        });

      this.logger.info(
        'Tunarr is ready! Access in your web browser at:\n%s',
        ipv4Interfaces.join('\n'),
      );
    } else {
      this.logger.info(
        'Tunarr is ready! Access in your web browser at:\n%s',
        `http://${host}:${this.serverOptions.port}/web`,
      );
    }

    const hdhrSettings = this.serverContext.settings.hdhrSettings();
    if (hdhrSettings.autoDiscoveryEnabled) {
      try {
        await this.serverContext.hdhrService.ssdp.start();
      } catch (e) {
        this.logger.warn(
          e,
          'Failed to start the SSDP server on UDP port 1900. ' +
            'HDHR auto-discovery is unavailable; everything else still works.',
        );
      }
    }

    this.serverContext.eventService.push({
      type: 'lifecycle',
      message: `Server Started`,
      detail: {
        time: new Date().getTime(),
      },
      level: 'success',
    });

    if (isDev) {
      const openapi = this.getOpenApiDocument();
      const outputDir = path.resolve(process.cwd(), '..');
      await fs.writeFile(
        path.join(outputDir, 'tunarr-openapi.json'),
        JSON.stringify(openapi),
      );
    }

    return this.app;
  }

  private logEventLoopStalls() {
    const thresholdMs = eventLoopStallThresholdMs(
      getNumericEnvVar(TUNARR_ENV_VARS.EVENT_LOOP_STALL_THRESHOLD_MS),
    );
    if (!thresholdMs) {
      return;
    }
    this.stopEventLoopStallLog = startEventLoopStallLog(this.logger, {
      thresholdMs,
    });
  }

  private async gracefulShutdown() {
    const t = new Date().getTime();

    this.stopEventLoopStallLog?.();

    try {
      this.serverContext.eventService.push({
        type: 'lifecycle',
        message: `Initiated Server Shutdown`,
        detail: {
          time: t,
        },
        level: 'warning',
      });
    } catch (e) {
      this.logger.warn(e, 'Error sending shutdown signal to frontend');
    }

    this.logger.info('Canceling all active scans');
    this.serverContext.mediaSourceScanCoordinator.cancelAll();

    try {
      await timeoutPromise(
        this.serverContext.mediaSourceScanCoordinator.awaitAllFinished(),
        1_000,
      );
    } catch {
      this.logger.warn('Was unable to gracefully shutdown scans.');
    }

    this.serverContext.searchService.stop();

    try {
      this.logger.info('Pausing all on-demand channels');
      await this.serverContext.onDemandChannelService.pauseAllChannels();
    } catch (e) {
      this.logger.error(e, 'Error pausing on-demand channels');
    }

    // Skip waiting for ffmpeg to exit: SIGKILL only lands 15s after SIGTERM,
    // which would outlast the graceful-shutdown timeout. The startup sweep
    // removes any directory a still-running ffmpeg leaves behind.
    this.logger.info('Shutting down all sessions');
    await Promise.all(
      values(this.serverContext.sessionManager.allSessions()).map((session) =>
        session.stop({ waitForExit: false }).catch((e) => {
          this.logger.error(
            e,
            'Error shutting down session (id=%s, type%s)',
            session.id,
            session.sessionType,
          );
        }),
      ),
    );

    // TODO: This is a bug because in theory
    // sessions can override this. But for the most part,
    // it works
    const baseStreamsDir = path.join(
      serverOptions().databaseDirectory,
      defaultHlsOptions.segmentBaseDirectory,
    );
    const transcodeDirs = await glob(path.join(`${baseStreamsDir}/*`));
    await Promise.all(
      transcodeDirs.map((dir) =>
        Result.attemptAsync(() =>
          fs.rm(dir, { recursive: true, force: true, maxRetries: 2 }),
        ),
      ),
    );

    this.logger.info('Shutting down all workers');
    try {
      await container.get<IWorkerPool>(KEYS.WorkerPool).shutdown(5_000);
    } catch (e) {
      this.logger.error(e, 'Error shutting down workers');
    }

    this.serverContext.eventService.close();

    try {
      this.logger.info('Waiting for pending jobs to complete!');
      await Promise.race([
        schedule.gracefulShutdown(),
        new Promise<boolean>((resolve) => {
          setTimeout(() => {
            resolve(false);
          }, 1000);
        }).then(() => {
          throw new Error('Scheduled job graceful shutdown timeout reached.');
        }),
      ]);
    } catch (e) {
      this.logger.error(e, 'Scheduled job graceful shutdown failed.');
    }

    this.logger.debug('All done, shutting down!');
  }

  getOpenApiDocument() {
    return this.app.swagger();
  }

  close() {
    if (this.app) {
      return this.app.close();
    }
    return Promise.resolve();
  }
}
