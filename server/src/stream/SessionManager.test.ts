import type { IChannelDB } from '@/db/interfaces/IChannelDB.js';
import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import type { ChannelOrmWithTranscodeConfig } from '@/db/schema/derivedTypes.js';
import type { HlsOptions } from '@/ffmpeg/builder/constants.js';
import type { EventService } from '@/services/EventService.js';
import type { OnDemandChannelService } from '@/services/OnDemandChannelService.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import type { DeepRequired } from 'ts-essentials';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionConcatStreamMode } from '@tunarr/types/schemas';
import { SessionConcatStreamModes } from '@tunarr/types/schemas';
import type { HlsSessionOptions } from './hls/HlsSession.ts';

// Mock modules that create circular dependency chains through Inversify
vi.mock('@/services/EventService.js', () => ({
  EventService: vi.fn(),
}));

vi.mock('@/services/OnDemandChannelService.js', () => ({
  OnDemandChannelService: vi.fn(),
}));

// Must be imported after the mocks are set up
const { SessionManager } = await import('./SessionManager.ts');
const { BaseHlsSession } = await import('./hls/BaseHlsSession.ts');

// ---------------------------------------------------------------------------
// Stub session: a minimal HlsSession-like object that lets us control
// start/stop behaviour and manually emit events.
// ---------------------------------------------------------------------------

class StubHlsSession extends BaseHlsSession<HlsSessionOptions> {
  public readonly sessionType: 'hls' | 'hls_direct_v2';

  constructor(
    channel: ChannelOrmWithTranscodeConfig,
    options: HlsSessionOptions,
  ) {
    super(channel, options);
    this.sessionType = options.streamMode;
  }

  protected getHlsOptions(): DeepRequired<HlsOptions> {
    return {
      hlsDeleteThreshold: 3,
      streamNameFormat: 'stream.m3u8',
      subtitleStreamNameFormat: 'subs.m3u8',
      segmentNameFormat: 'data%06d.ts',
      segmentBaseDirectory: '/tmp/test-sessions',
      streamBasePath: 'test',
      streamBaseUrl: '/test/',
      hlsTime: 4,
      hlsListSize: 0,
      deleteThreshold: null,
      appendSegments: true,
    };
  }

  // Skip all real startup work — just mark as started
  protected override async startInternal() {
    this.state = 'started';
  }

  protected override async stopInternal() {
    this.state = 'stopped';
  }

  protected override isTranscodeRunning() {
    return true;
  }

  // Skip waiting for stream files
  protected override async waitForStreamReady() {
    const { Result } = await import('@/types/result.js');
    return Result.success(void 0);
  }

  // Use the real Session.isStale() implementation so staleness
  // tests exercise the actual threshold logic.
}

/** A session whose stream never becomes ready. */
class NeverReadySession extends StubHlsSession {
  protected override async waitForStreamReady() {
    const { Result } = await import('@/types/result.js');
    const { GenericError } = await import('@/types/errors.js');
    return Result.failure<void>(new GenericError('stream never became ready'));
  }
}

/** A session that throws out of startInternal. */
class FailingStartSession extends StubHlsSession {
  protected override async startInternal() {
    throw new Error('ffmpeg could not be spawned');
  }
}

// ---------------------------------------------------------------------------
// Mock logger
// ---------------------------------------------------------------------------

const noopLogger = {
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  trace: vi.fn(),
  warn: vi.fn(),
  setBindings: vi.fn(),
  child: () => noopLogger,
  bindings: () => ({}),
} as unknown as Logger;

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const channelUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function makeChannel(): ChannelOrmWithTranscodeConfig {
  return {
    uuid: channelUuid,
    number: 1,
    transcodeConfig: {},
  } as unknown as ChannelOrmWithTranscodeConfig;
}

function makeSessionManager(
  hlsFactory: (
    channel: ChannelOrmWithTranscodeConfig,
    options: HlsSessionOptions,
  ) => StubHlsSession,
) {
  const channelDB: Partial<IChannelDB> = {
    getChannelOrm: vi.fn().mockResolvedValue(makeChannel()),
  };

  const onDemandService: Partial<OnDemandChannelService> = {
    resumeChannel: vi.fn().mockResolvedValue(undefined),
    pauseChannel: vi.fn().mockResolvedValue(undefined),
  };

  const eventService: Partial<EventService> = {
    push: vi.fn(),
  };

  const settingsDB: Partial<ISettingsDB> = {
    ffmpegSettings: vi.fn().mockReturnValue({
      transcodeDirectory: '/tmp/test-sessions',
    }),
  };

  // Construct SessionManager directly, bypassing Inversify
  const manager = new (SessionManager as any)(
    channelDB,
    onDemandService,
    hlsFactory,
    vi.fn(), // hlsSlowerSessionFactory — not used in these tests
    vi.fn(), // concatSessionFactory
    vi.fn(), // etvNextSessionFactory
    eventService,
    settingsDB,
  ) as SessionManager;

  // Override the @InjectLogger() property with a noop mock so
  // tests don't require an initialized LoggerFactory.
  (manager as any).logger = noopLogger;

  return manager;
}

const connection = { ip: '127.0.0.1' };

describe('SessionManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // A session that never became ready must not be handed to a client. Both
  // failure paths have to leave the session in 'error', because that is what
  // getOrCreateSession reads to decide whether to serve it.
  describe('readiness and startup failures', () => {
    it('does not report a session started when the stream never becomes ready', async () => {
      const manager = makeSessionManager(
        (channel, options) => new NeverReadySession(channel, options),
      );

      const result = await manager.getOrCreateHlsSession(
        channelUuid,
        'token-a',
        connection,
        { streamMode: 'hls' },
      );

      expect(result.isFailure()).toBe(true);
      expect(result.error.message).toContain('stream never became ready');
    });

    it('surfaces the error a session threw while starting', async () => {
      const manager = makeSessionManager(
        (channel, options) => new FailingStartSession(channel, options),
      );

      const result = await manager.getOrCreateHlsSession(
        channelUuid,
        'token-a',
        connection,
        { streamMode: 'hls' },
      );

      expect(result.isFailure()).toBe(true);
      expect(result.error.message).toContain('ffmpeg could not be spawned');
    });

    // HLS sessions never emit 'stop', so the failed session stays in the map.
    // The next request must replace it rather than reuse it.
    it('replaces a session that failed to start on the next request', async () => {
      const created: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const session =
          created.length === 0
            ? new FailingStartSession(channel, options)
            : new StubHlsSession(channel, options);
        created.push(session);
        return session;
      });

      const first = await manager.getOrCreateHlsSession(
        channelUuid,
        'token-a',
        connection,
        { streamMode: 'hls' },
      );
      expect(first.isFailure()).toBe(true);

      await vi.advanceTimersByTimeAsync(0);

      const second = await manager.getOrCreateHlsSession(
        channelUuid,
        'token-b',
        connection,
        { streamMode: 'hls' },
      );

      expect(second.isSuccess()).toBe(true);
      expect(created).toHaveLength(2);
    });
  });

  describe('session replacement race condition', () => {
    it('replaces a stopping session with one that has its own directory', async () => {
      class SlowStopHlsSession extends StubHlsSession {
        readonly stopGate = Promise.withResolvers<void>();

        protected override async stopInternal() {
          await this.stopGate.promise;
        }
      }

      const sessions: SlowStopHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new SlowStopHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, 'token-a', connection, {
        streamMode: 'hls',
      });
      const sessionA = sessions[0];
      expect(sessionA).toBeDefined();
      if (!sessionA) return;

      // Simulates an ffmpeg that has not exited yet.
      const stopA = sessionA.stop();
      await vi.waitFor(() => expect(sessionA.state).toBe('stopping'));

      await manager.getOrCreateHlsSession(channelUuid, 'token-b', connection, {
        streamMode: 'hls',
      });
      const sessionB = sessions[1];
      expect(sessionB).toBeDefined();
      if (!sessionB) return;

      expect(manager.getHlsSession(channelUuid)).toBe(sessionB);
      expect(sessionB.workingDirectory).not.toBe(sessionA.workingDirectory);

      sessionA.stopGate.resolve();
      await stopA;
      expect(sessionA.state).toBe('stopped');
      sessionA.emit('cleanup');
      expect(manager.getHlsSession(channelUuid)).toBe(sessionB);
    });

    it('endSession does not block a tune-in while the old session stops', async () => {
      class SlowStopHlsSession extends StubHlsSession {
        readonly stopGate = Promise.withResolvers<void>();

        protected override async stopInternal() {
          await this.stopGate.promise;
        }
      }

      const sessions: SlowStopHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new SlowStopHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, 'token-a', connection, {
        streamMode: 'hls',
      });
      const sessionA = sessions[0];
      expect(sessionA).toBeDefined();
      if (!sessionA) return;

      const endA = manager.endSession(channelUuid, 'hls');
      await vi.waitFor(() => expect(sessionA.state).toBe('stopping'));
      expect(manager.getHlsSession(channelUuid)).toBeUndefined();

      // Must resolve while Session A's stop is still pending.
      const resultB = await manager.getOrCreateHlsSession(
        channelUuid,
        'token-b',
        connection,
        { streamMode: 'hls' },
      );
      expect(resultB.isSuccess()).toBe(true);
      expect(manager.getHlsSession(channelUuid)).toBe(sessions[1]);

      sessionA.stopGate.resolve();
      await endA;
      expect(sessionA.state).toBe('stopped');
      expect(manager.getHlsSession(channelUuid)).toBe(sessions[1]);
    });

    it('endSessionInBackground resolves before the session finishes stopping', async () => {
      class SlowStopHlsSession extends StubHlsSession {
        readonly stopGate = Promise.withResolvers<void>();

        protected override async stopInternal() {
          await this.stopGate.promise;
        }
      }

      const sessions: SlowStopHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new SlowStopHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, 'token-a', connection, {
        streamMode: 'hls',
      });
      const sessionA = sessions[0];
      expect(sessionA).toBeDefined();
      if (!sessionA) return;

      // Would hang if this awaited the stop, which is gated below.
      await manager.endSessionInBackground(sessionA);

      expect(manager.getHlsSession(channelUuid)).toBeUndefined();
      await vi.waitFor(() => expect(sessionA.state).toBe('stopping'));

      sessionA.stopGate.resolve();
      await vi.waitFor(() => expect(sessionA.state).toBe('stopped'));
    });

    it('stop event from Session A does not delete Session B at the same key', async () => {
      // Track which sessions the factory creates so we can reference them
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      // Create Session A
      const resultA = await manager.getOrCreateHlsSession(
        channelUuid,
        'token-a',
        connection,
        { streamMode: 'hls' },
      );
      expect(resultA.isSuccess()).toBe(true);
      const sessionA = sessions[0]!;
      expect(manager.getHlsSession(channelUuid)).toBe(sessionA);

      // End Session A through the manager (simulates user stopping stream)
      await manager.endSession(channelUuid, 'hls');
      expect(manager.getHlsSession(channelUuid)).toBeUndefined();

      // Create Session B at the same key (user starts stream again)
      const resultB = await manager.getOrCreateHlsSession(
        channelUuid,
        'token-b',
        connection,
        { streamMode: 'hls' },
      );
      expect(resultB.isSuccess()).toBe(true);
      const sessionB = sessions[1]!;
      expect(sessionB).not.toBe(sessionA);
      expect(manager.getHlsSession(channelUuid)).toBe(sessionB);

      // Session A's delayed 'stop' event fires (stale event from the old session)
      sessionA.emit('stop');

      // Session B must still be in the map — the identity guard prevents deletion
      expect(manager.getHlsSession(channelUuid)).toBe(sessionB);
    });

    it('cleanup event from Session A does not delete Session B at the same key', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      // Create Session A
      await manager.getOrCreateHlsSession(channelUuid, 'token-a', connection, {
        streamMode: 'hls',
      });
      const sessionA = sessions[0]!;

      // End Session A
      await manager.endSession(channelUuid, 'hls');

      // Create Session B
      await manager.getOrCreateHlsSession(channelUuid, 'token-b', connection, {
        streamMode: 'hls',
      });
      const sessionB = sessions[1]!;
      expect(manager.getHlsSession(channelUuid)).toBe(sessionB);

      // Session A's delayed 'cleanup' event fires
      sessionA.emit('cleanup');

      // Session B must still be in the map
      expect(manager.getHlsSession(channelUuid)).toBe(sessionB);
    });

    it('stop event from the current session DOES remove it from the map', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, 'token-a', connection, {
        streamMode: 'hls',
      });
      const sessionA = sessions[0]!;
      expect(manager.getHlsSession(channelUuid)).toBe(sessionA);

      // The session's own stop event should still clean up normally
      sessionA.emit('stop');

      expect(manager.getHlsSession(channelUuid)).toBeUndefined();
    });

    it('cleanup event from the current session DOES remove it from the map', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, 'token-a', connection, {
        streamMode: 'hls',
      });
      const sessionA = sessions[0]!;
      expect(manager.getHlsSession(channelUuid)).toBe(sessionA);

      sessionA.emit('cleanup');

      expect(manager.getHlsSession(channelUuid)).toBeUndefined();
    });
  });

  describe('connection staleness and recovery', () => {
    it('session is not stale when heartbeat is within threshold', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, '10.0.0.1', connection, {
        streamMode: 'hls',
      });
      const session = sessions[0]!;

      // Heartbeat was just recorded by getOrCreateHlsSession → addConnection
      expect(session.isStale()).toBe(false);

      // Advance to just inside the 60s default threshold
      vi.advanceTimersByTime(59_000);
      expect(session.isStale()).toBe(false);
    });

    it('session becomes stale when heartbeat exceeds threshold', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, '10.0.0.1', connection, {
        streamMode: 'hls',
      });
      const session = sessions[0]!;

      // Advance past the 60s default threshold
      vi.advanceTimersByTime(61_000);
      expect(session.isStale()).toBe(true);
    });

    it('ghost heartbeat: recordHeartbeat after staleness removal does not prevent cleanup', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, '10.0.0.1', connection, {
        streamMode: 'hls',
      });
      const session = sessions[0]!;

      // Advance past staleness threshold
      vi.advanceTimersByTime(61_000);

      // removeStaleConnections drops the connection
      expect(session.isStale()).toBe(true);
      // Connection is now gone from #connections
      expect(session.isKnownConnection('10.0.0.1')).toBe(false);

      // Client sends a segment request → recordHeartbeat is called
      // but this is a "ghost heartbeat" — it updates #heartbeats only
      session.recordHeartbeat('10.0.0.1');

      // Session is STILL stale because #connections is empty
      expect(session.isStale()).toBe(true);
    });

    it('addConnection after staleness removal restores the session', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, '10.0.0.1', connection, {
        streamMode: 'hls',
      });
      const session = sessions[0]!;

      // Advance past staleness threshold
      vi.advanceTimersByTime(61_000);

      // Connection removed by staleness check
      expect(session.isStale()).toBe(true);
      expect(session.isKnownConnection('10.0.0.1')).toBe(false);

      // The fix: fragment route checks isKnownConnection and re-adds
      session.addConnection('10.0.0.1', { ip: '10.0.0.1' });
      session.recordHeartbeat('10.0.0.1');

      // Session is no longer stale
      expect(session.isStale()).toBe(false);
      expect(session.isKnownConnection('10.0.0.1')).toBe(true);
    });

    it('cleanupStaleSessions does not kill session with re-added connection', async () => {
      const sessions: StubHlsSession[] = [];
      const manager = makeSessionManager((channel, options) => {
        const s = new StubHlsSession(channel, options);
        sessions.push(s);
        return s;
      });

      await manager.getOrCreateHlsSession(channelUuid, '10.0.0.1', connection, {
        streamMode: 'hls',
      });
      const session = sessions[0]!;

      // Advance past staleness threshold
      vi.advanceTimersByTime(61_000);

      // First cleanup pass: marks as stale, removes connection
      manager.cleanupStaleSessions();

      // Simulate the fix: client requests a segment, connection is re-added
      session.addConnection('10.0.0.1', { ip: '10.0.0.1' });
      session.recordHeartbeat('10.0.0.1');

      // Grace period elapses (15s default)
      vi.advanceTimersByTime(16_000);

      // Session should still be in the manager — cleanup was aborted
      // because #connections is non-empty when the timer fires
      expect(manager.getHlsSession(channelUuid)).toBe(session);
    });
  });
  // The route behind GET /channels/:id/sessions reads this. Concat sessions are
  // keyed `${mode}_concat`, so a list that named three of them by hand reported
  // neither MPEG-TS nor the two newest modes.
  describe('getAllConcatSessions', () => {
    const putSession = (
      manager: SessionManager,
      sessionType: SessionConcatStreamMode,
    ) => {
      const session = { sessionType };
      (
        manager as unknown as {
          addSession: (id: string, t: string, s: unknown) => void;
        }
      ).addSession(channelUuid, sessionType, session);
      return session;
    };

    it('reports a concat session for every concat mode', () => {
      const manager = makeSessionManager(
        (channel, options) => new StubHlsSession(channel, options),
      );

      const sessions = SessionConcatStreamModes.map((mode) =>
        putSession(manager, mode),
      );

      expect(manager.getAllConcatSessions(channelUuid)).toEqual(
        expect.arrayContaining(sessions),
      );
      expect(manager.getAllConcatSessions(channelUuid)).toHaveLength(
        SessionConcatStreamModes.length,
      );
    });

    it('reports an etv_next_concat session', () => {
      const manager = makeSessionManager(
        (channel, options) => new StubHlsSession(channel, options),
      );

      const session = putSession(manager, 'etv_next_concat');

      expect(manager.getAllConcatSessions(channelUuid)).toEqual([session]);
    });

    it('ignores a non-concat session on the same channel', () => {
      const manager = makeSessionManager(
        (channel, options) => new StubHlsSession(channel, options),
      );

      (
        manager as unknown as {
          addSession: (id: string, t: string, s: unknown) => void;
        }
      ).addSession(channelUuid, 'etv_next', { sessionType: 'etv_next' });

      expect(manager.getAllConcatSessions(channelUuid)).toEqual([]);
    });
  });

  describe('structured error logging', () => {
    it('logs session errors with Pino err key instead of error key', async () => {
      const errorSpy = noopLogger.error as unknown as ReturnType<typeof vi.fn>;
      errorSpy.mockClear();

      let createdSession: StubHlsSession | undefined;
      const manager = makeSessionManager((channel, options) => {
        createdSession = new StubHlsSession(channel, options);
        return createdSession;
      });

      const res = await manager.getOrCreateHlsSession(channelUuid, 'tok-1', {
        ip: '127.0.0.1',
      });
      expect(res.isSuccess()).toBe(true);
      expect(createdSession).toBeDefined();

      const boom = new Error('transcode crashed');
      createdSession!.emit('error', boom);

      expect(errorSpy).toHaveBeenCalledWith(
        { err: boom, sessionId: createdSession!.id },
        'Received error from session. Shutting down',
      );
      const firstArg = errorSpy.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(firstArg).not.toHaveProperty('error');
    });
  });
});
