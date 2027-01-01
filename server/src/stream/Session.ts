import type { ChannelOrmWithTranscodeConfig } from '@/db/schema/derivedTypes.js';
import { TypedError } from '@/types/errors.js';
import { Result } from '@/types/result.js';
import type { Maybe } from '@/types/util.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import type { ChannelStreamMode } from '@tunarr/types';
import type { StreamConnectionDetails } from '@tunarr/types/api';
import type {
  SessionConcatStreamMode,
  SessionStreamMode,
} from '@tunarr/types/schemas';
import { Mutex } from 'async-mutex';
import dayjs from 'dayjs';
import { forEach, isEmpty, isNull, keys, partition } from 'lodash-es';
import events from 'node:events';
import type { StrictExtract } from 'ts-essentials';
import { v4 } from 'uuid';
import { getNumericEnvVar, TUNARR_ENV_VARS } from '../util/env.ts';
import { ConnectionTracker } from './ConnectionTracker.ts';

const ConcatSessionSuffix = '_concat';

type SessionState =
  | 'starting'
  | 'started'
  | 'error'
  | 'stopping'
  | 'stopped'
  | 'init';

/**
 * How long a viewer can go without a playlist or segment request before its
 * connection is dropped. Active HLS clients poll every few seconds.
 */
export const DefaultSessionStalenessMs = 60_000;

export type SessionOptions = {
  cleanupDelayMs?: number;
  stalenessMs?: number;
};

export type StopOptions = {
  /**
   * Wait for the session's ffmpeg to exit before removing its files. Server
   * shutdown skips the wait, because ffmpeg can take 15s to die and the
   * startup sweep removes whatever it leaves behind.
   */
  waitForExit?: boolean;
};

export type HlsSessionType = StrictExtract<
  ChannelStreamMode,
  'hls' | 'hls_slower' | 'hls_direct'
>;

export type HlsConcatSessionType =
  `${HlsSessionType}${typeof ConcatSessionSuffix}`;

export type SessionType = SessionStreamMode | SessionConcatStreamMode;

// TODO: sort these all out.... and write docs
type StreamSessionEvents = {
  state: [newState: SessionState, oldState: SessionState];
  start: [];
  stop: [];
  cleanup: [];
  cleanupScheduled: [delayMs: number];
  error: [e: unknown];
  addConnection: [token: string, connection: StreamConnectionDetails];
  removeConnection: [token: string, connection: StreamConnectionDetails];
  end: [];
};

export abstract class Session<
  TOpts extends SessionOptions = SessionOptions,
> extends events.EventEmitter<StreamSessionEvents> {
  public abstract readonly sessionType: SessionType;
  protected lock = new Mutex();
  protected logger: Logger;
  protected sessionOptions: TOpts;
  protected channel: ChannelOrmWithTranscodeConfig;
  protected connectionTracker: ConnectionTracker<StreamConnectionDetails>;

  #state: SessionState = 'init';
  #uniqueId: string;

  error: Maybe<Error>;

  constructor(channel: ChannelOrmWithTranscodeConfig, opts: TOpts) {
    super();
    this.#uniqueId = v4();
    this.logger = LoggerFactory.child({
      caller: import.meta,
      sessionId: this.#uniqueId,
      channel: channel.uuid,
      channelNumber: channel.number,
      channelName: channel.name,
      className: this.constructor.name,
    });
    this.sessionOptions = opts;
    this.channel = channel;
    this.connectionTracker = new ConnectionTracker(
      this.channel.uuid,
      `channel_${this.channel.uuid}_${this.constructor.name}`,
    );
    this.connectionTracker.on('cleanup', () => {
      this.stop()
        .catch((e) => {
          this.logger.error(
            { err: e, state: this.state, sessionType: this.sessionType },
            'Error while stopping session during cleanup',
          );
        })
        .finally(() => this.emit('cleanup'));
    });
  }

  /** Unique to this session instance, unlike `id`, which is shared by every session for a channel and type. */
  get instanceId() {
    return this.#uniqueId;
  }

  get key() {
    return `${this.channel.uuid}_${this.sessionType}`;
  }

  get keyObj() {
    return {
      id: this.channel.uuid,
      sessionType: this.sessionType,
    };
  }

  get state() {
    return this.#state;
  }

  protected set state(next: SessionState) {
    if (this.#state === next) {
      return;
    }

    this.emit('state', next, this.#state);
    this.#state = next;
  }

  /**
   * Initialize this shared stream session if it hasn't been already.
   */
  async start() {
    await this.lock.runExclusive(async () => {
      if (!this.logger.bindings()['sessionType']) {
        this.logger.setBindings({ sessionType: this.sessionType });
      }

      if (this.state === 'started') {
        this.logger.warn('Tried to start session that has already begun!');
        return;
      }

      if (this.state === 'error') {
        this.logger.error(
          { err: this.error, state: this.state },
          'Session experienced an error. Please retry later',
        );
        return;
      }

      try {
        this.state = 'starting';
        this.emit('start');
        await this.startInternal();

        // waitForStreamReadyInternal sets the terminal state itself. Setting
        // 'started' here as well would mask a readiness failure, and callers
        // read that state to decide whether the session is servable.
        await this.waitForStreamReadyInternal();
      } catch (e) {
        this.logger.error(
          {
            err: e,
            sessionType: this.sessionType,
            state: this.state,
          },
          'Failed to start stream session',
        );
        this.state = 'error';
        this.error = TypedError.fromAny(e);
        this.emit('error', e);
      }
    });
  }

  protected abstract startInternal(): Promise<void>;

  /**
   * End this shared session. This will stop the stream for all
   * participants.
   */
  async stop(options: StopOptions = {}) {
    // Cancel any pending delayed cleanup so it cannot fire after this
    // session has been replaced by a new one at the same key.
    this.connectionTracker.cancelCleanup();

    await this.lock.runExclusive(async () => {
      switch (this.state) {
        case 'starting':
        case 'started':
          this.logger.debug('Stopping stream session: %s', this.channel.uuid);
          await this.stopAndMarkStopped(options);
          return;
        case 'error':
          this.logger.debug('Session already in error state. Cleaning it up.');
          await this.stopAndMarkStopped(options);
          return;
        default:
          this.logger.debug(
            'Wanted to shutdown session but state was %s',
            this.state,
          );
          return;
      }
    });
  }

  // SessionManager replaces a stopping session instead of handing it to new
  // viewers, so the state must flip before teardown starts.
  private async stopAndMarkStopped(options: StopOptions) {
    this.state = 'stopping';
    try {
      await this.stopInternal(options);
    } finally {
      this.state = 'stopped';
    }
  }

  protected abstract stopInternal(options: StopOptions): Promise<void>;

  // Override if there are conditions to wait for until the stream is ready to return
  protected waitForStreamReady(): Promise<Result<void>> {
    return Promise.resolve(Result.success(void 0));
  }

  private async waitForStreamReadyInternal() {
    const waitResult = await this.waitForStreamReady();

    if (waitResult.isFailure()) {
      this.state = 'error';
      this.error = waitResult.error;
      this.emit('error', this.error);
    } else {
      this.state = 'started';
      this.emit('start');
    }
  }

  get id() {
    return this.key;
  }

  get started() {
    return this.state === 'started';
  }

  get stopped() {
    return this.state === 'stopped';
  }

  get stoppingOrStopped() {
    return this.state === 'stopping' || this.state === 'stopped';
  }

  get hasError() {
    return this.state === 'error';
  }

  isConcatSession(): this is Omit<Session, 'sessionType'> & {
    sessionType: SessionConcatStreamMode;
  } {
    return this.sessionType.endsWith(ConcatSessionSuffix);
  }

  addConnection(token: string, connection: StreamConnectionDetails) {
    this.connectionTracker.addConnection(token, connection);
    this.emit('addConnection', token, connection);
  }

  removeConnection(token: string) {
    const deletedConn = this.connectionTracker.removeConnection(token);
    if (deletedConn) {
      this.emit('removeConnection', token, deletedConn);
    }
  }

  connections() {
    return this.connectionTracker.connections();
  }

  isKnownConnection(token: string) {
    return this.connectionTracker.isKnownConnection(token);
  }

  numConnections() {
    return this.connectionTracker.numConnections();
  }

  recordHeartbeat(token: string) {
    this.connectionTracker.recordHeartbeat(token);
  }

  lastHeartbeat(token: string) {
    return this.connectionTracker.lastHeartbeat(token);
  }

  scheduleCleanup(delay?: number) {
    if (!delay) {
      const configuredDelay = getNumericEnvVar(
        TUNARR_ENV_VARS.SESSION_CLEANUP_DELAY_SECONDS,
      );
      if (!isNull(configuredDelay)) {
        delay = Math.max(0, configuredDelay) * 1000;
      }
    }
    delay ??= this.sessionOptions.cleanupDelayMs ?? 15_000; // Ensure we always end up with a value

    // Trigger cleanup immediately if we're in an error state
    if (this.state === 'error') {
      this.stop().catch((e) => {
        this.logger.error(
          { err: e, sessionType: this.sessionType, state: this.state },
          'Error while stopping errored session during cleanup',
        );
      });
      return true;
    } else {
      const cleanupScheduled = this.connectionTracker.scheduleCleanup(delay);
      if (cleanupScheduled) {
        this.logger.debug(
          'Session in state "%s" got cleanup command.',
          this.state,
        );
        this.emit('cleanupScheduled', delay);
      }
      return cleanupScheduled;
    }
  }

  /**
   * @returns the remaining active sessions
   */
  removeStaleConnections() {
    const now = dayjs().valueOf();
    const [aliveConnections, staleConnections] = partition(
      keys(this.connections()),
      (token) =>
        now - this.lastHeartbeat(token)! <
        (this.sessionOptions.stalenessMs ?? DefaultSessionStalenessMs),
    );

    // Cleanup stale connections
    forEach(staleConnections, (conn) => this.removeConnection(conn));

    return aliveConnections;
  }

  isStale(): boolean {
    return this.state !== 'starting' && isEmpty(this.removeStaleConnections());
  }
}
