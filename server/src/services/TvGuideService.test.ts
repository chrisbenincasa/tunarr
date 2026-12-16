import { zip } from 'lodash-es';
import { describe, expect, it, vi } from 'vitest';
import { v4 } from 'uuid';
import type { TerminalProgram } from '@tunarr/types';
import type { ChannelOrm } from '../db/schema/Channel.ts';
import type * as ServerUtil from '../util/serverUtil.ts';
import type { Lineup, LineupItem } from '../db/derived_types/Lineup.ts';
import type { MaterializedChannelPrograms } from './XmlTvWriter.ts';
import type { ChannelPrograms } from './TvGuideService.ts';
import dayjsBase from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime.js';
import dayjs from '../util/dayjs.ts';

// humanize() requires the relativeTime plugin
dayjsBase.extend(relativeTime);

// Break the OnDemandChannelService -> Scheduler -> container circular chain
vi.mock('./Scheduler.ts', () => ({ GlobalScheduler: {} }));
vi.mock('../util/serverUtil.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ServerUtil>()),
  makeLocalUrl: (path: string) => `http://localhost:8000${path}`,
}));

import { TVGuideService } from './TvGuideService.ts';
import { ProgramConverter } from '../db/converters/ProgramConverter.ts';

function makeChannelOrm(overrides?: Partial<ChannelOrm>): ChannelOrm {
  return {
    uuid: v4(),
    number: 1,
    name: 'Test Channel',
    duration: 0,
    startTime: dayjs().subtract(1, 'hour').valueOf(),
    createdAt: null,
    updatedAt: null,
    disableFillerOverlay: false,
    fillerRepeatCooldown: null,
    groupTitle: null,
    guideFlexTitle: null,
    guideMinimumDuration: 0,
    icon: { path: '', width: 0, duration: 0, position: 'bottom-right' },
    offline: { mode: 'pic' },
    stealth: false,
    streamMode: 'hls',
    transcoding: null,
    transcodeConfigId: v4(),
    watermark: null,
    subtitlesEnabled: false,
    ...overrides,
  };
}

function makeLineup(items: LineupItem[]): Lineup {
  const startTimeOffsets = [0];
  for (const item of items) {
    startTimeOffsets.push(startTimeOffsets.at(-1)! + item.durationMs);
  }
  return { version: 6, lastUpdated: Date.now(), items, startTimeOffsets };
}

function makeEmptyLineup(): Lineup {
  return {
    version: 4,
    lastUpdated: Date.now(),
    items: [],
    startTimeOffsets: [],
  };
}

function makeChannelWithLineup(overrides?: Partial<ChannelOrm>) {
  const channel = makeChannelOrm(overrides);
  return { channel, lineup: makeEmptyLineup() };
}

describe('TVGuideService', () => {
  describe('buildAllChannels', () => {
    it('removes a deleted channel from XMLTV output on the next guide build', async () => {
      const channelA = makeChannelWithLineup({ number: 1, name: 'Channel A' });
      const channelB = makeChannelWithLineup({ number: 2, name: 'Channel B' });

      const mockLoadAllLineups = vi
        .fn()
        // First build: both channels are present
        .mockResolvedValueOnce({
          [channelA.channel.uuid]: channelA,
          [channelB.channel.uuid]: channelB,
        })
        // Second build: channel B has been deleted
        .mockResolvedValueOnce({
          [channelA.channel.uuid]: channelA,
        });

      const mockGetProgramsByIds = vi.fn().mockResolvedValue([]);
      const mockWrite = vi.fn().mockResolvedValue(undefined);

      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { loadAllLineups: mockLoadAllLineups } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: mockGetProgramsByIds } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any, // ProgramConverter (not used in this path)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any, // ISettingsDB (not used in this path)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any, // Kysely<DB> (not used in this path)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any, // OnDemandChannelService (not used in this path)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any, // MaterializeProgramsCommand (not used in this path)
      );

      const guideDuration = dayjs.duration({ hours: 4 });

      // First build: cachedGuide is populated with both channels
      await service.buildAllChannels(guideDuration, true);

      expect(mockWrite).toHaveBeenCalledTimes(1);
      const firstWriteChannelIds = (
        mockWrite.mock.calls[0][0] as MaterializedChannelPrograms[]
      ).map((entry) => entry.channel.uuid);
      expect(firstWriteChannelIds).toContain(channelA.channel.uuid);
      expect(firstWriteChannelIds).toContain(channelB.channel.uuid);

      // Second build: channel B has been deleted from the DB
      await service.buildAllChannels(guideDuration, true);

      expect(mockWrite).toHaveBeenCalledTimes(2);
      const secondWriteChannelIds = (
        mockWrite.mock.calls[1][0] as MaterializedChannelPrograms[]
      ).map((entry) => entry.channel.uuid);
      expect(secondWriteChannelIds).toContain(channelA.channel.uuid);
      expect(secondWriteChannelIds).not.toContain(channelB.channel.uuid);
    });
  });

  describe('concurrent guide builds', () => {
    /**
     * withGuideContext keeps its per-build context — channelsById and
     * accumulateTable — on the instance and clears it in a finally. Two builds
     * that overlap share one slot, so whichever finished first wiped the
     * context out from under the other, which then found no entry for the
     * channel it was building and threw. buildChannelGuideWithRetries logs and
     * swallows that, so the only symptom was a guide quietly missing channels.
     *
     * This asserts the invariant that prevents it — that two builds never hold
     * the context at once — rather than the corruption itself. Reproducing the
     * corruption needs a second build to finish inside a specific window of the
     * first, which depends on how many yields the lineups happen to produce and
     * is not something to pin a regression test to.
     */
    it('serializes builds so one cannot clear another’s context', async () => {
      const channelA = makeChannelWithLineup({ number: 1, name: 'Channel A' });
      const lineups = { [channelA.channel.uuid]: channelA };

      // Park the first build inside its context, at the last await before the
      // finally that clears it.
      let releaseFirstWrite: () => void = () => {};
      let writeCalls = 0;
      let inFirstWrite: (() => void) | undefined;
      const firstWriteEntered = new Promise<void>((r) => (inFirstWrite = r));
      const heldWrite = new Promise<void>((r) => (releaseFirstWrite = r));
      const mockWrite = vi.fn().mockImplementation(async () => {
        if (++writeCalls === 1) {
          inFirstWrite?.();
          await heldWrite;
        }
      });

      const mockLoadAllLineups = vi.fn().mockResolvedValue(lineups);
      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { loadAllLineups: mockLoadAllLineups } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );

      const guideDuration = dayjs.duration({ hours: 4 });
      const first = service.buildAllChannels(guideDuration, true);
      await firstWriteEntered;

      const second = service.buildAllChannels(guideDuration, true);
      // Give the second build every chance to start. Unserialized it would
      // load its own context here and clear it on the way out, while the first
      // build is still holding one.
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));

      expect(mockLoadAllLineups).toHaveBeenCalledTimes(1);

      releaseFirstWrite();
      await Promise.all([first, second]);

      expect(mockLoadAllLineups).toHaveBeenCalledTimes(2);
    });
  });

  describe('getChannelLineup', () => {
    // Helper: build an offline GuideItem at a given start with a given duration
    function makeGuideItem(startTimeMs: number, durationMs: number) {
      return {
        lineupItem: { type: 'offline' as const, durationMs },
        startTimeMs,
      };
    }

    function makeService() {
      return new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: vi.fn().mockResolvedValue(undefined) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { loadAllLineups: vi.fn().mockResolvedValue({}) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );
    }

    /**
     * Seed the service's private cache directly so we can test
     * getChannelLineup without going through guide generation.
     */
    function seedCache(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      service: any,
      channel: ChannelOrm,
      programs: ReturnType<typeof makeGuideItem>[],
      cacheEndMs: number,
    ) {
      const entry: ChannelPrograms = {
        channel,
        programs: programs as ChannelPrograms['programs'],
      };
      service['cachedGuide'] = { [channel.uuid]: entry };
      service['lastEndTime'] = { [channel.uuid]: cacheEndMs };
    }

    // Base timestamp: midnight UTC 2024-01-01
    const BASE = new Date('2024-01-01T00:00:00Z').getTime();
    const MIN = 60_000;
    const HOUR = 60 * MIN;

    // The query range under test: [BASE + 60min, BASE + 120min)
    const rangeStart = new Date(BASE + 60 * MIN);
    const rangeEnd = new Date(BASE + 120 * MIN);

    // Guide cache extends well beyond the query range
    const cacheEnd = BASE + 8 * HOUR;

    it('includes a program that starts before and ends within the range (ends in range)', async () => {
      const channel = makeChannelOrm();
      // Starts 30 min before range, ends 30 min into range
      const program = makeGuideItem(BASE + 30 * MIN, 60 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(1);
      expect(result![0]).toBe(program);
    });

    it('includes a program that starts within the range and ends after (begins in range)', async () => {
      const channel = makeChannelOrm();
      // Starts 90 min into session (30 min into range), ends 30 min past range
      const program = makeGuideItem(BASE + 90 * MIN, 60 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(1);
      expect(result![0]).toBe(program);
    });

    it('includes a program entirely within the range', async () => {
      const channel = makeChannelOrm();
      // Starts 70 min, ends 80 min — entirely within [60, 120)
      const program = makeGuideItem(BASE + 70 * MIN, 10 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(1);
      expect(result![0]).toBe(program);
    });

    it('includes a program that starts exactly at the range start', async () => {
      const channel = makeChannelOrm();
      const program = makeGuideItem(BASE + 60 * MIN, 30 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(1);
    });

    it('includes a program that ends exactly at the range end', async () => {
      const channel = makeChannelOrm();
      // Starts 30 min before range end, ends exactly at range end
      const program = makeGuideItem(BASE + 30 * MIN, 90 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(1);
    });

    it('excludes a program entirely before the range', async () => {
      const channel = makeChannelOrm();
      // Starts 0, ends 30 min — before [60, 120)
      const program = makeGuideItem(BASE, 30 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(0);
    });

    it('excludes a program that ends exactly at the range start', async () => {
      const channel = makeChannelOrm();
      // Ends exactly at rangeStart (BASE + 60 MIN)
      const program = makeGuideItem(BASE, 60 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(0);
    });

    it('includes a program that spans the entire range (neither begins nor ends in range)', async () => {
      const channel = makeChannelOrm();
      // Starts 30 min before range, ends 30 min after range — spans [60, 120)
      const program = makeGuideItem(BASE + 30 * MIN, 120 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(1);
      expect(result![0]).toBe(program);
    });

    it('excludes a program entirely after the range', async () => {
      const channel = makeChannelOrm();
      // Starts at range end or beyond
      const program = makeGuideItem(BASE + 120 * MIN, 30 * MIN);
      const service = makeService();
      seedCache(service, channel, [program], cacheEnd);

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(0);
    });

    it('returns only the programs that overlap the range from a mixed list', async () => {
      const channel = makeChannelOrm();
      // wholly before range
      const beforeRange = makeGuideItem(BASE, 30 * MIN);
      // ends in range
      const endsInRange = makeGuideItem(BASE + 30 * MIN, 60 * MIN);
      // starts in range, ends after
      const startsInRange = makeGuideItem(BASE + 90 * MIN, 60 * MIN);
      // spans range — included (it overlaps the entire range)
      const spansRange = makeGuideItem(BASE + 30 * MIN, 120 * MIN);
      // wholly after range
      const afterRange = makeGuideItem(BASE + 150 * MIN, 30 * MIN);

      const service = makeService();
      seedCache(
        service,
        channel,
        [beforeRange, endsInRange, startsInRange, spansRange, afterRange],
        cacheEnd,
      );

      const result = await service.getChannelLineup(
        channel.uuid,
        rangeStart,
        rangeEnd,
      );
      expect(result).toHaveLength(3);
      expect(result).toContain(endsInRange);
      expect(result).toContain(startsInRange);
      expect(result).toContain(spansRange);
    });

    it('returns undefined for an unknown channel', async () => {
      const service = makeService();
      // Seed a different channel so cachedGuide is non-empty
      const channel = makeChannelOrm();
      seedCache(service, channel, [], cacheEnd);

      const result = await service.getChannelLineup(
        'nonexistent-id',
        rangeStart,
        rangeEnd,
      );
      expect(result).toBeUndefined();
    });
  });

  describe('removeCachedChannel', () => {
    it('immediately removes the channel from XMLTV output', async () => {
      const channelA = makeChannelWithLineup({ number: 1, name: 'Channel A' });
      const channelB = makeChannelWithLineup({ number: 2, name: 'Channel B' });

      const mockLoadAllLineups = vi.fn().mockResolvedValue({
        [channelA.channel.uuid]: channelA,
        [channelB.channel.uuid]: channelB,
      });

      const mockGetProgramsByIds = vi.fn().mockResolvedValue([]);
      const mockWrite = vi.fn().mockResolvedValue(undefined);

      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { loadAllLineups: mockLoadAllLineups } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: mockGetProgramsByIds } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );

      const guideDuration = dayjs.duration({ hours: 4 });

      // Populate the cache with both channels
      await service.buildAllChannels(guideDuration, true);
      expect(mockWrite).toHaveBeenCalledTimes(1);

      // Simulate the delete endpoint: channel B is gone from DB, remove from cache
      await service.removeCachedChannel(channelB.channel.uuid);

      expect(mockWrite).toHaveBeenCalledTimes(2);
      const writeChannelIds = (
        mockWrite.mock.calls[1][0] as MaterializedChannelPrograms[]
      ).map((entry) => entry.channel.uuid);
      expect(writeChannelIds).toContain(channelA.channel.uuid);
      expect(writeChannelIds).not.toContain(channelB.channel.uuid);
    });

    it('coalesces XMLTV writes requested while one is running', async () => {
      const channelA = makeChannelWithLineup({ number: 1, name: 'Channel A' });
      const channelB = makeChannelWithLineup({ number: 2, name: 'Channel B' });

      const mockLoadAllLineups = vi.fn().mockResolvedValue({
        [channelA.channel.uuid]: channelA,
        [channelB.channel.uuid]: channelB,
      });

      const mockGetProgramsByIds = vi.fn().mockResolvedValue([]);
      const mockWrite = vi.fn().mockResolvedValue(undefined);

      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { loadAllLineups: mockLoadAllLineups } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: mockGetProgramsByIds } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );

      await service.buildAllChannels(dayjs.duration({ hours: 4 }), true);
      expect(mockWrite).toHaveBeenCalledTimes(1);
      mockGetProgramsByIds.mockClear();

      // Hold the first write's program load while more writes are requested.
      let releaseFirst: (programs: never[]) => void = () => {};
      mockGetProgramsByIds.mockReturnValueOnce(
        new Promise((resolve) => (releaseFirst = resolve)),
      );
      const first = service.removeCachedChannel(channelB.channel.uuid);
      const second = service.removeCachedChannel(channelA.channel.uuid);
      const third = service.removeCachedChannel('nonexistent-id');

      expect(mockGetProgramsByIds).toHaveBeenCalledTimes(1);

      releaseFirst([]);
      await Promise.all([first, second, third]);

      // The second and third calls share one follow-up write, which sees both
      // channels removed.
      expect(mockGetProgramsByIds).toHaveBeenCalledTimes(2);
      expect(mockWrite).toHaveBeenCalledTimes(3);
      expect(mockWrite.mock.lastCall?.[0]).toEqual([]);
    });

    it('queues a new XMLTV write for a call made after the follow-up starts', async () => {
      const channelA = makeChannelWithLineup({ number: 1, name: 'Channel A' });
      const channelB = makeChannelWithLineup({ number: 2, name: 'Channel B' });

      const mockGetProgramsByIds = vi.fn().mockResolvedValue([]);
      const mockWrite = vi.fn().mockResolvedValue(undefined);

      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi.fn().mockResolvedValue({
            [channelA.channel.uuid]: channelA,
            [channelB.channel.uuid]: channelB,
          }),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: mockGetProgramsByIds } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );

      await service.buildAllChannels(dayjs.duration({ hours: 4 }), true);
      mockGetProgramsByIds.mockClear();
      mockWrite.mockClear();

      let releaseFirst: (programs: never[]) => void = () => {};
      let releaseFollowUp: (programs: never[]) => void = () => {};
      mockGetProgramsByIds
        .mockReturnValueOnce(new Promise((resolve) => (releaseFirst = resolve)))
        .mockReturnValueOnce(
          new Promise((resolve) => (releaseFollowUp = resolve)),
        );

      const first = service.removeCachedChannel(channelB.channel.uuid);
      const second = service.removeCachedChannel('nonexistent-id');

      // Let the follow-up write start and read the cache.
      releaseFirst([]);
      await vi.waitFor(() =>
        expect(mockGetProgramsByIds).toHaveBeenCalledTimes(2),
      );

      // This change lands after the follow-up read the cache, so it needs a
      // write of its own.
      const third = service.removeCachedChannel(channelA.channel.uuid);
      releaseFollowUp([]);
      await Promise.all([first, second, third]);

      expect(mockGetProgramsByIds).toHaveBeenCalledTimes(3);
      expect(mockWrite).toHaveBeenCalledTimes(3);
      expect(
        (mockWrite.mock.calls[1][0] as MaterializedChannelPrograms[]).map(
          (entry) => entry.channel.uuid,
        ),
      ).toEqual([channelA.channel.uuid]);
      expect(mockWrite.mock.lastCall?.[0]).toEqual([]);
    });

    it('still runs a queued XMLTV write when the running one fails', async () => {
      const channelA = makeChannelWithLineup({ number: 1, name: 'Channel A' });

      const mockGetProgramsByIds = vi.fn().mockResolvedValue([]);
      const mockWrite = vi.fn().mockResolvedValue(undefined);

      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi
            .fn()
            .mockResolvedValue({ [channelA.channel.uuid]: channelA }),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: mockGetProgramsByIds } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );

      await service.buildAllChannels(dayjs.duration({ hours: 4 }), true);
      mockWrite.mockClear();

      mockWrite.mockRejectedValueOnce(new Error('disk full'));
      const first = service.removeCachedChannel('nonexistent-id');
      const second = service.removeCachedChannel(channelA.channel.uuid);

      await expect(first).rejects.toThrow('disk full');
      await second;

      expect(mockWrite).toHaveBeenCalledTimes(2);
      expect(mockWrite.mock.lastCall?.[0]).toEqual([]);
    });
  });

  describe('buildChannelGuideWithRetries', () => {
    // Production backs off for up to 30s before giving up, which is not
    // something to sit through in a unit test.
    class FastRetryGuideService extends TVGuideService {
      protected readonly guideBuildRetryOptions = {
        retries: 3,
        factor: 1,
        minTimeout: 1,
        maxTimeout: 2,
        maxRetryTime: 500,
      };
    }

    // A channel that throws part-way through the build: it has lineup items but
    // zero total duration, so the binary search finds no anchor and
    // getChannelPrograms raises "General algorithm error" -- the failure a real
    // guide build hits when a lineup is inconsistent.
    function makeUnbuildableChannel() {
      const channel = makeChannelOrm({
        number: 2,
        name: 'Broken',
        duration: 0,
      });
      return {
        channel,
        lineup: {
          version: 4,
          lastUpdated: Date.now(),
          items: [{ type: 'offline' as const, durationMs: 0 }],
          startTimeOffsets: [0, 0],
        } as unknown as Lineup,
      };
    }

    function makeService(channels: Record<string, unknown>) {
      const mockWrite = vi.fn().mockResolvedValue(undefined);
      // Called once per build attempt on the failing path, so it counts attempts.
      const syncChannelDuration = vi.fn().mockResolvedValue(false);
      const service = new FastRetryGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi.fn().mockResolvedValue(channels),
          syncChannelDuration,
          loadChannelWithProgamsAndLineup: vi.fn().mockResolvedValue(undefined),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );
      return { service, mockWrite, syncChannelDuration };
    }

    const guideDuration = dayjs.duration({ hours: 4 });

    it('retries a channel whose guide build fails', async () => {
      const healthy = makeChannelWithLineup({ number: 1, name: 'Healthy' });
      const { service, mockWrite } = makeService({
        [healthy.channel.uuid]: healthy,
      });
      // refreshGuide writes XMLTV inside the per-channel build, so a failing
      // write fails that build. One call per attempt makes it an attempt count.
      mockWrite.mockRejectedValue(new Error('xmltv write failed'));

      await service.refreshGuide(
        guideDuration,
        healthy.channel.uuid,
        true,
        true,
      );

      expect(mockWrite.mock.calls.length).toBeGreaterThan(1);
    });

    it('does not record a channel as built when its build failed', async () => {
      const broken = makeUnbuildableChannel();
      const healthy = makeChannelWithLineup({ number: 1, name: 'Healthy' });
      const { service } = makeService({
        [healthy.channel.uuid]: healthy,
        [broken.channel.uuid]: broken,
      });

      await service.buildAllChannels(guideDuration, true);

      // lastUpdateTime is what getChannelLineup consults to decide whether the
      // cached guide covers a requested range. Advancing it for a build that
      // produced nothing is what makes the failure invisible downstream.
      const status = await service.getStatus();
      expect(Object.keys(status.lastUpdate)).toContain(healthy.channel.uuid);
      expect(Object.keys(status.lastUpdate)).not.toContain(broken.channel.uuid);
    });

    it('still builds and writes the other channels', async () => {
      const broken = makeUnbuildableChannel();
      const healthy = makeChannelWithLineup({ number: 1, name: 'Healthy' });
      const { service, mockWrite } = makeService({
        [healthy.channel.uuid]: healthy,
        [broken.channel.uuid]: broken,
      });

      await service.buildAllChannels(guideDuration, true);

      expect(mockWrite).toHaveBeenCalled();
      const written = (
        mockWrite.mock.calls.at(-1)![0] as MaterializedChannelPrograms[]
      ).map((entry) => entry.channel.uuid);
      expect(written).toContain(healthy.channel.uuid);
      expect(written).not.toContain(broken.channel.uuid);
    });
  });

  describe('redirect slots', () => {
    const T0 = new Date('2024-01-01T00:00:00Z').getTime();
    const MIN = 60_000;
    const HOUR = 60 * MIN;

    type ServiceDeps = ConstructorParameters<typeof TVGuideService>;

    function makeChannel(items: LineupItem[]) {
      let total = 0;
      const offsets = [total];
      for (const item of items) {
        total += item.durationMs;
        offsets.push(total);
      }
      const channel = makeChannelOrm({ startTime: T0, duration: total });
      const lineup: Lineup = {
        version: 4,
        lastUpdated: T0,
        items,
        startTimeOffsets: offsets,
      };
      return { channel, lineup };
    }

    const content = (id: string, durationMs: number): LineupItem => ({
      type: 'content',
      id,
      durationMs,
    });

    const redirect = (channel: string, durationMs: number): LineupItem => ({
      type: 'redirect',
      channel,
      durationMs,
    });

    /**
     * Builds a 12 hour guide from T0 for both channels and returns the source
     * channel's guide as (start offset from T0, duration, program id) tuples.
     * Fails if the guide has gaps or overlaps.
     */
    async function buildGuide(
      source: ReturnType<typeof makeChannel>,
      target: ReturnType<typeof makeChannel>,
    ) {
      const channels = {
        [source.channel.uuid]: source,
        [target.channel.uuid]: target,
      };
      const service = new TVGuideService(
        {
          write: vi.fn().mockResolvedValue(undefined),
        } as unknown as ServiceDeps[0],
        { push: vi.fn() } as unknown as ServiceDeps[1],
        {
          loadAllLineups: vi.fn().mockResolvedValue(channels),
        } as unknown as ServiceDeps[2],
        {
          getGuideProgramsByIds: vi.fn().mockResolvedValue([]),
        } as unknown as ServiceDeps[3],
        {} as ServiceDeps[4],
        {
          featureFlags: () => ({ xmltvCreditImagesEnabled: false }),
        } as ServiceDeps[5],
        {} as ServiceDeps[6],
        {} as ServiceDeps[7],
        {} as ServiceDeps[8],
      );
      // The logger is shared across instances, so drop calls from other tests
      const errorSpy = vi.spyOn(service['logger'], 'error');
      errorSpy.mockClear();

      await service.buildAllChannels(dayjs.duration({ hours: 12 }), true, T0);

      const guide = service['cachedGuide'][source.channel.uuid];
      if (!guide) {
        throw new Error('Guide was not built for the source channel');
      }
      // Each program must start exactly where the previous one ended
      for (const [prev, next] of zip(guide.programs, guide.programs.slice(1))) {
        if (prev && next) {
          expect(next.startTimeMs).toBe(
            prev.startTimeMs + prev.lineupItem.durationMs,
          );
        }
      }

      // Epoch timestamps only hold fractional milliseconds to about 1e-4, so
      // compare offsets at microsecond precision.
      const toMicros = (ms: number) => Math.round(ms * 1000) / 1000;
      const programs = guide.programs.map((p) => [
        toMicros(p.startTimeMs - T0),
        toMicros(p.lineupItem.durationMs),
        p.lineupItem.type === 'content' ? p.lineupItem.id : p.lineupItem.type,
      ]);
      return { programs, errorSpy };
    }

    // Rounding the capped duration to a whole millisecond ended the item just
    // short of the slot, so the next lookup found the same slot again and
    // trimmed it to a zero-length program.
    it('ends a fractional redirect slot exactly where the slot ends', async () => {
      const target = makeChannel([content('target', 8 * HOUR)]);
      const source = makeChannel([
        redirect(target.channel.uuid, HOUR + 0.4),
        content('after', 11 * HOUR),
      ]);

      const { programs, errorSpy } = await buildGuide(source, target);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(programs.slice(0, 2)).toEqual([
        [0, HOUR + 0.4, 'target'],
        [HOUR + 0.4, 11 * HOUR, 'after'],
      ]);
    });

    it('ends a redirected program with a fractional duration exactly where it ends', async () => {
      const target = makeChannel([
        content('first', 30 * MIN + 0.3),
        content('second', 12 * HOUR),
      ]);
      const source = makeChannel([
        redirect(target.channel.uuid, 3 * HOUR),
        content('after', 10 * HOUR),
      ]);

      const { programs, errorSpy } = await buildGuide(source, target);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(programs.slice(0, 3)).toEqual([
        [0, 30 * MIN + 0.3, 'first'],
        [30 * MIN + 0.3, 3 * HOUR - (30 * MIN + 0.3), 'second'],
        [3 * HOUR, 10 * HOUR, 'after'],
      ]);
    });

    it('ends a redirected program that began before the slot when the program ends', async () => {
      const target = makeChannel([
        content('first', 45 * MIN),
        content('second', 12 * HOUR),
      ]);
      const source = makeChannel([
        content('before', 30 * MIN),
        redirect(target.channel.uuid, HOUR),
        content('after', 11 * HOUR),
      ]);

      const { programs, errorSpy } = await buildGuide(source, target);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(programs.slice(0, 4)).toEqual([
        [0, 30 * MIN, 'before'],
        [30 * MIN, 15 * MIN, 'first'],
        [45 * MIN, 45 * MIN, 'second'],
        [90 * MIN, 11 * HOUR, 'after'],
      ]);
    });
  });

  describe('channel redirects', () => {
    const MIN = 60_000;
    // Fixed so the lineup grids line up the same way on every run.
    const BASE = new Date('2024-01-01T00:00:00Z').getTime();

    function makeService(channels: Record<string, unknown>) {
      const mockWrite = vi.fn().mockResolvedValue(undefined);
      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi.fn().mockResolvedValue(channels),
          syncChannelDuration: vi.fn().mockResolvedValue(false),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );
      return { service, mockWrite };
    }

    /**
     * A time-slot schedule with padded starts: each 22 minute episode is
     * followed by an 8 minute pad onto the next half hour.
     */
    function makePaddedSlotChannel(name: string, number: number) {
      const items: LineupItem[] = [];
      for (let i = 0; i < 400; i++) {
        items.push({
          type: 'content',
          id: `${name}-${i}`,
          durationMs: 22 * MIN,
        });
        items.push({ type: 'offline', durationMs: 8 * MIN });
      }
      return {
        channel: makeChannelOrm({ number, name, startTime: BASE }),
        lineup: makeLineup(items),
      };
    }

    /**
     * Flex melding folds a short offline block into the entry before it. It
     * used to pick that entry by the item's position in the *channel lineup*,
     * which is a different index space from the guide output being built. On a
     * redirecting channel every entry inside one redirect block carries the
     * same lineup index, so each pad inside the block was folded into one
     * arbitrary early entry: that entry ran long and the pad's time vanished
     * from the guide, leaving holes that grew with the EPG window. See #1798.
     */
    it('produces a gap-free guide for a channel that redirects', async () => {
      const target = makePaddedSlotChannel('Target', 2);

      // Redirect slots deliberately offset from the target's half hour grid,
      // so slot boundaries land in the middle of the target's programs.
      const mainItems: LineupItem[] = [];
      for (let i = 0; i < 100; i++) {
        mainItems.push({ type: 'offline', durationMs: 10 * MIN });
        mainItems.push({
          type: 'redirect',
          channel: target.channel.uuid,
          durationMs: 110 * MIN,
        });
      }
      const main = {
        channel: makeChannelOrm({ number: 1, name: 'Main', startTime: BASE }),
        lineup: makeLineup(mainItems),
      };

      const { service, mockWrite } = makeService({
        [main.channel.uuid]: main,
        [target.channel.uuid]: target,
      });

      // The reporter's EPG setting. A longer window folds in more pads, so
      // the shorter default hides how bad the drift gets.
      await service.buildAllChannels(
        dayjs.duration({ hours: 192 }),
        true,
        BASE,
      );

      const written = mockWrite.mock.calls.at(
        -1,
      )![0] as MaterializedChannelPrograms[];
      const programs = written.find(
        (entry) => entry.channel.uuid === main.channel.uuid,
      )!.programs;

      expect(programs.length).toBeGreaterThan(0);

      const discontinuities = programs
        .slice(1)
        .map((program, i) => ({ previous: programs[i]!, program }))
        .filter(({ previous, program }) => previous.stop !== program.start)
        .map(
          ({ previous, program }) =>
            `entry ends ${new Date(previous.stop).toISOString()} but the next starts ${new Date(program.start).toISOString()}`,
        );

      expect(discontinuities).toEqual([]);
    });
  });

  describe('redirect to a deleted channel', () => {
    it('lists the slot as flex in XMLTV', async () => {
      const channel = makeChannelOrm({
        name: 'Main',
        guideFlexTitle: 'Off Air',
      });
      const lineups = {
        [channel.uuid]: {
          channel,
          lineup: makeLineup([
            {
              type: 'redirect',
              channel: v4(),
              durationMs: 24 * 60 * 60 * 1000,
            },
          ]),
        },
      };

      const mockWrite = vi.fn().mockResolvedValue(undefined);
      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi.fn().mockResolvedValue(lineups),
          syncChannelDuration: vi.fn().mockResolvedValue(false),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );

      await service.buildAllChannels(dayjs.duration({ hours: 4 }), true);

      const written = mockWrite.mock.calls.at(
        -1,
      )?.[0] as MaterializedChannelPrograms[];
      const programs = written.flatMap((entry) => entry.programs);

      expect(programs.length).toBeGreaterThan(0);
      for (const program of programs) {
        expect(program.programming.type).toBe('flex');
        expect(program.title).toBe('Off Air');
      }
    });
  });

  describe('getChannelGuides', () => {
    const HALF_HOUR = 30 * 60_000;
    const BASE = new Date('2024-01-01T00:00:00Z').getTime();

    async function guideFor(guideFlexTitle: string | null) {
      const channel = makeChannelOrm({
        number: 1,
        name: 'Main',
        guideFlexTitle,
        startTime: BASE,
      });
      const lineups = {
        [channel.uuid]: {
          channel,
          lineup: makeLineup([
            { type: 'content', id: 'program-1', durationMs: HALF_HOUR },
            { type: 'offline', durationMs: HALF_HOUR },
            { type: 'redirect', channel: v4(), durationMs: HALF_HOUR },
            { type: 'content', id: 'missing', durationMs: HALF_HOUR },
            { type: 'offline', durationMs: 20 * HALF_HOUR },
          ]),
        },
      };
      const program = {
        uuid: 'program-1',
        type: 'movie',
        title: 'Program One',
        duration: HALF_HOUR,
      } as unknown as TerminalProgram;

      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: vi.fn().mockResolvedValue(undefined) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi.fn().mockResolvedValue(lineups),
          syncChannelDuration: vi.fn().mockResolvedValue(false),
          getAllChannels: vi.fn().mockResolvedValue([channel]),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        {
          getGuideProgramsByIds: vi.fn().mockResolvedValue([]),
          getLineupProgramsByIds: vi.fn().mockResolvedValue([]),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        new ProgramConverter(
          {} as ConstructorParameters<typeof ProgramConverter>[0],
        ),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { execute: vi.fn().mockResolvedValue([program]) } as any,
      );

      await service.buildAllChannels(dayjs.duration({ hours: 12 }), true, BASE);
      const guides = await service.getChannelGuides(
        { from: dayjs(BASE), to: dayjs(BASE + 5 * HALF_HOUR) },
        [channel.uuid],
      );
      return guides[0]?.programs.map((p) => ({
        type: p.type,
        start: p.start - BASE,
        title: p.type === 'content' ? p.program.title : p.title,
        id: p.type === 'content' ? p.id : undefined,
      }));
    }

    it('converts each lineup item type to a guide program', async () => {
      const programs = await guideFor('Off Air');

      // The short offline block after the content melds into it.
      expect(programs?.slice(0, 4)).toEqual([
        {
          type: 'content',
          start: 0,
          title: 'Program One',
          id: 'program-1',
        },
        // A redirect to a deleted channel and a program missing from the
        // database both list as flex.
        { type: 'flex', start: 2 * HALF_HOUR, title: 'Off Air', id: undefined },
        { type: 'flex', start: 3 * HALF_HOUR, title: 'Off Air', id: undefined },
        { type: 'flex', start: 4 * HALF_HOUR, title: 'Off Air', id: undefined },
      ]);
    });

    it('titles flex with the channel name when no guide flex title is set', async () => {
      const programs = await guideFor(null);

      expect(programs?.[3]).toEqual(
        expect.objectContaining({ type: 'flex', title: 'Main' }),
      );
    });
  });

  describe('updateCachedChannel', () => {
    /**
     * A guide item stays a redirect when the redirect can't be followed, for
     * example in a loop. XMLTV writes that happen after a guide build must
     * still resolve the redirect target's channel.
     */
    it('rewrites XMLTV for a guide that holds an unresolved redirect', async () => {
      const HOUR = 60 * 60 * 1000;
      const a = makeChannelOrm({ number: 1, name: 'Channel A' });
      const b = makeChannelOrm({ number: 2, name: 'Channel B' });
      const channels = {
        [a.uuid]: {
          channel: a,
          lineup: makeLineup([
            { type: 'redirect', channel: b.uuid, durationMs: 24 * HOUR },
          ]),
        },
        [b.uuid]: {
          channel: b,
          lineup: makeLineup([
            { type: 'redirect', channel: a.uuid, durationMs: 24 * HOUR },
          ]),
        },
      };

      const mockWrite = vi.fn().mockResolvedValue(undefined);
      const service = new TVGuideService(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { write: mockWrite } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi.fn().mockResolvedValue(channels),
          getChannelOrm: vi.fn().mockResolvedValue(a),
          syncChannelDuration: vi.fn().mockResolvedValue(false),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        {
          featureFlags: () => ({ xmltvCreditImagesEnabled: false }),
          xmlTvSettings: () => ({ programmingHours: 4 }),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {} as any,
      );

      await service.buildAllChannels(dayjs.duration({ hours: 4 }), true);

      // A start time change regenerates the lineup and recalculates the guide
      await service.updateCachedChannel(a.uuid, true);

      const written = mockWrite.mock.calls.at(
        -1,
      )?.[0] as MaterializedChannelPrograms[];
      const redirects = written
        .flatMap((entry) => entry.programs)
        .map((program) => program.programming)
        .filter((programming) => programming.type === 'redirect');

      expect(redirects.length).toBeGreaterThan(0);
      for (const redirect of redirects) {
        expect([a.uuid, b.uuid]).toContain(redirect.channelId);
      }
    });

    it('preserves lastEndTime across repeated recalculations as wall-clock time advances', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const HOUR = 60 * 60 * 1000;
        const T0 = Date.UTC(2026, 11, 15, 16, 0, 0);
        vi.setSystemTime(T0);

        const progId = v4();
        const channel = makeChannelOrm({
          number: 1,
          name: 'Slot Channel',
          startTime: T0 - HOUR,
          duration: 2 * HOUR,
        });
        const lineup = makeLineup([
          { type: 'content', id: progId, durationMs: HOUR },
          { type: 'content', id: progId, durationMs: HOUR },
        ]);
        const channels = { [channel.uuid]: { channel, lineup } };

        const service = new TVGuideService(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { write: vi.fn().mockResolvedValue(undefined) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { push: vi.fn() } as any,
          {
            loadAllLineups: vi.fn().mockResolvedValue(channels),
            getChannelOrm: vi.fn().mockResolvedValue(channel),
            syncChannelDuration: vi.fn().mockResolvedValue(false),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          {
            featureFlags: () => ({ xmltvCreditImagesEnabled: false }),
            xmlTvSettings: () => ({ programmingHours: 36 }),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
        );

        await service.buildAllChannels(dayjs.duration({ hours: 36 }), true, T0);
        const expectedEnd = dayjs(T0 + 36 * HOUR).format();

        // Advance 3 hours and recalculate multiple times (simulating cycle passes)
        vi.setSystemTime(T0 + 3 * HOUR);
        await service.updateCachedChannel(channel.uuid, true);

        vi.setSystemTime(T0 + 3 * HOUR + 30 * 60 * 1000);
        await service.updateCachedChannel(channel.uuid, true);

        vi.setSystemTime(T0 + 4 * HOUR);
        await service.updateCachedChannel(channel.uuid, true);

        const status = await service.getStatus();
        expect(status.guideTimes[channel.uuid]?.end).toBe(expectedEnd);
      } finally {
        vi.useRealTimers();
      }
    });

    it('starts at channel.startTime with no leading flex when cycles trim channel.startTime past lastUpdateTime', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const HOUR = 60 * 60 * 1000;
        const T0 = Date.UTC(2026, 11, 15, 16, 0, 0);
        vi.setSystemTime(T0);

        const progId = v4();
        const channel = makeChannelOrm({
          number: 1,
          name: 'Slot Channel',
          startTime: T0,
          duration: 2 * HOUR,
        });
        const lineup = makeLineup([
          { type: 'content', id: progId, durationMs: HOUR },
          { type: 'content', id: progId, durationMs: HOUR },
        ]);
        const channels = { [channel.uuid]: { channel, lineup } };

        const service = new TVGuideService(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { write: vi.fn().mockResolvedValue(undefined) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { push: vi.fn() } as any,
          {
            loadAllLineups: vi.fn().mockResolvedValue(channels),
            getChannelOrm: vi
              .fn()
              .mockImplementation(() => Promise.resolve(channel)),
            syncChannelDuration: vi.fn().mockResolvedValue(false),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          {
            featureFlags: () => ({ xmltvCreditImagesEnabled: false }),
            xmlTvSettings: () => ({ programmingHours: 36 }),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
        );

        await service.buildAllChannels(dayjs.duration({ hours: 36 }), true, T0);
        const expectedEnd = dayjs(T0 + 36 * HOUR).format();

        // Simulate trimAiredCycles advancing channel.startTime to T0 + 3h at now = T0 + 3h30m
        const trimmedStart = T0 + 3 * HOUR;
        channel.startTime = trimmedStart;
        vi.setSystemTime(T0 + 3 * HOUR + 30 * 60 * 1000);

        await service.updateCachedChannel(channel.uuid, true);

        const status = await service.getStatus();
        expect(status.guideTimes[channel.uuid]?.end).toBe(expectedEnd);
        expect(status.guideTimes[channel.uuid]?.start).toBe(
          dayjs(trimmedStart).format(),
        );

        const guideItems = await service.getChannelLineup(
          channel.uuid,
          new Date(T0),
          new Date(T0 + 5 * HOUR),
        );
        expect(guideItems?.[0]?.lineupItem.type).toBe('content');
        expect(guideItems?.[0]?.startTimeMs).toBe(trimmedStart);
      } finally {
        vi.useRealTimers();
      }
    });

    it('preserves leading flex for a channel scheduled to start in the future', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const HOUR = 60 * 60 * 1000;
        const T0 = Date.UTC(2026, 11, 15, 16, 0, 0);
        vi.setSystemTime(T0);

        const progId = v4();
        const futureStart = T0 + 4 * HOUR;
        const channel = makeChannelOrm({
          number: 1,
          name: 'Future Channel',
          startTime: futureStart,
          duration: 2 * HOUR,
        });
        const lineup = makeLineup([
          { type: 'content', id: progId, durationMs: HOUR },
          { type: 'content', id: progId, durationMs: HOUR },
        ]);
        const channels = { [channel.uuid]: { channel, lineup } };

        const service = new TVGuideService(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { write: vi.fn().mockResolvedValue(undefined) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { push: vi.fn() } as any,
          {
            loadAllLineups: vi.fn().mockResolvedValue(channels),
            getChannelOrm: vi.fn().mockResolvedValue(channel),
            syncChannelDuration: vi.fn().mockResolvedValue(false),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          {
            featureFlags: () => ({ xmltvCreditImagesEnabled: false }),
            xmlTvSettings: () => ({ programmingHours: 12 }),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
        );

        await service.buildAllChannels(dayjs.duration({ hours: 12 }), true, T0);
        const expectedEnd = dayjs(T0 + 12 * HOUR).format();

        // Advance 1 hour (still 3 hours before channel.startTime)
        vi.setSystemTime(T0 + HOUR);
        await service.updateCachedChannel(channel.uuid, true);

        const status = await service.getStatus();
        expect(status.guideTimes[channel.uuid]?.end).toBe(expectedEnd);

        const guideItems = await service.getChannelLineup(
          channel.uuid,
          new Date(T0),
          new Date(futureStart + HOUR),
        );
        expect(guideItems?.[0]?.lineupItem.type).toBe('offline');
        expect(
          guideItems![0]!.startTimeMs + guideItems![0]!.lineupItem.durationMs,
        ).toBe(futureStart);
      } finally {
        vi.useRealTimers();
      }
    });

    it('falls back to programmingHours when lastEndTime is at or before start', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const HOUR = 60 * 60 * 1000;
        const T0 = Date.UTC(2026, 11, 15, 16, 0, 0);
        vi.setSystemTime(T0);

        const progId = v4();
        const channel = makeChannelOrm({
          number: 1,
          name: 'Expired Guide Channel',
          startTime: T0,
          duration: 2 * HOUR,
        });
        const lineup = makeLineup([
          { type: 'content', id: progId, durationMs: HOUR },
          { type: 'content', id: progId, durationMs: HOUR },
        ]);
        const channels = { [channel.uuid]: { channel, lineup } };

        const service = new TVGuideService(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { write: vi.fn().mockResolvedValue(undefined) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { push: vi.fn() } as any,
          {
            loadAllLineups: vi.fn().mockResolvedValue(channels),
            getChannelOrm: vi
              .fn()
              .mockImplementation(() => Promise.resolve(channel)),
            syncChannelDuration: vi.fn().mockResolvedValue(false),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          {
            featureFlags: () => ({ xmltvCreditImagesEnabled: false }),
            xmlTvSettings: () => ({ programmingHours: 12 }),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {} as any,
        );

        // Initial 4-hour guide ends at T0 + 4h
        await service.buildAllChannels(dayjs.duration({ hours: 4 }), true, T0);

        // Jump past the old guide end and advance channel.startTime past it too
        const laterStart = T0 + 6 * HOUR;
        channel.startTime = laterStart;
        vi.setSystemTime(laterStart + HOUR);

        await service.updateCachedChannel(channel.uuid, true);

        const status = await service.getStatus();
        expect(status.guideTimes[channel.uuid]?.start).toBe(
          dayjs(laterStart).format(),
        );
        expect(status.guideTimes[channel.uuid]?.end).toBe(
          dayjs(laterStart + 12 * HOUR).format(),
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('now playing', () => {
    const MIN = 60_000;
    const BASE = new Date('2024-01-01T00:00:00Z').getTime();

    function makeService(channels: Record<string, unknown>) {
      return new TVGuideService(
        { write: vi.fn().mockResolvedValue(undefined) } as any,
        { push: vi.fn() } as any,
        {
          loadAllLineups: vi.fn().mockResolvedValue(channels),
          syncChannelDuration: vi.fn().mockResolvedValue(false),
        } as any,
        { getGuideProgramsByIds: vi.fn().mockResolvedValue([]) } as any,
        {} as any,
        { featureFlags: () => ({ xmltvCreditImagesEnabled: false }) } as any,
        {} as any,
        {} as any,
        {} as any,
      );
    }

    // The now_playing route reads a 1 ms window of the cached guide, so
    // during short flex it reports the program the guide melded it into.
    it('reports the program that short flex is melded into', async () => {
      const items: LineupItem[] = [];
      for (let i = 0; i < 10; i++) {
        items.push({ type: 'content', id: `ep-${i}`, durationMs: 28 * MIN });
        items.push({ type: 'offline', durationMs: 2 * MIN });
      }
      const channel = makeChannelOrm({ startTime: BASE });
      const service = makeService({
        [channel.uuid]: { channel, lineup: makeLineup(items) },
      });

      await service.buildAllChannels(dayjs.duration({ hours: 4 }), true, BASE);

      // One minute into the flex that follows the second episode.
      const now = BASE + 59 * MIN;
      const playing = await service.getChannelLineup(
        channel.uuid,
        new Date(now),
        new Date(now + 1),
      );

      expect(playing).toHaveLength(1);
      const [first] = playing ?? [];
      expect(first?.lineupItem).toMatchObject({
        type: 'content',
        id: 'ep-1',
        durationMs: 30 * MIN,
      });
      expect(first?.startTimeMs).toBe(BASE + 30 * MIN);
    });
  });
});
