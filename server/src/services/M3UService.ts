import { type IChannelDB } from '@/db/interfaces/IChannelDB.js';
import type { ChannelOrm } from '@/db/schema/Channel.js';
import { KEYS } from '@/types/inject.js';
import { formatChannelNumber, getChannelId } from '@/util/channels.js';
import { devAssert } from '@/util/debug.js';
import { attempt, isDefined } from '@/util/index.js';
import { resolveIconUrl } from '@/util/iconUtil.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { Mutex } from 'async-mutex';
import { inject, injectable } from 'inversify';
import { isError, sortBy } from 'lodash-es';
import { FileCacheService } from './FileCacheService.ts';

/**
 * Manager and Generate M3U content
 *
 * @class M3uService
 */
@injectable()
export class M3uService {
  private fileCacheService!: FileCacheService;
  private static cacheKey: string = 'channels.m3u';
  private static lock = new Mutex();

  #logger = LoggerFactory.child({ className: this.constructor.name });

  // TODO figure out a better way to manage interdependencies of 'services'
  constructor(@inject(KEYS.ChannelDB) private channelDB: IChannelDB) {
    this.fileCacheService = new FileCacheService();
  }

  async getChannelsM3U(host: string): Promise<string> {
    return await M3uService.lock.runExclusive(async () =>
      this.replaceHostOnM3u(host, await this.getChannelsM3UInternal()),
    );
  }

  /**
   * Builds the playlist for the given channel numbers only. Skips the cache,
   * because each subset is a one-off export. Stealth channels are kept only
   * with `includeStealth`, because the route is public.
   */
  async getChannelsM3UFor(
    host: string,
    refs: ChannelNumberRef[],
    includeStealth: boolean,
  ): Promise<string> {
    const wanted = new Set(
      refs.map((ref) => `${ref.number}.${ref.subNumber ?? ''}`),
    );
    const channels = (await this.channelDB.getAllChannels()).filter((c) =>
      wanted.has(`${c.number}.${c.subNumber ?? ''}`),
    );
    return this.replaceHostOnM3u(
      host,
      buildChannelsM3U(channels, {
        placeholderWhenEmpty: false,
        includeStealth,
      }),
    );
  }

  /**
   * Get the channel list in HLS or M3U
   */
  private async getChannelsM3UInternal(): Promise<string> {
    devAssert(M3uService.lock.isLocked());

    const cachedM3U = await attempt(() =>
      this.fileCacheService.getCache(M3uService.cacheKey),
    );

    if (!isError(cachedM3U) && isDefined(cachedM3U)) {
      return cachedM3U;
    }

    const data = buildChannelsM3U(await this.channelDB.getAllChannels(), {
      placeholderWhenEmpty: true,
      includeStealth: false,
    });

    try {
      await this.fileCacheService.setCache(M3uService.cacheKey, data);
    } catch (err) {
      this.#logger.error(err, 'Unable to set file cache for channels.m3u');
    }

    return data;
  }

  /**
   * Replace {{host}} string with a URL on file contents.
   */
  private replaceHostOnM3u(host: string, data: string) {
    return data.replace(/\{\{host\}\}/g, host);
  }

  /**
   * Clear channels.m3u file from cache folder.
   */
  async clearCache() {
    await M3uService.lock.runExclusive(() => {
      return this.fileCacheService.deleteCache(M3uService.cacheKey);
    });
  }

  /**
   * Clears the cache and regenerated the cached template
   */
  async regenerateCache() {
    await M3uService.lock.runExclusive(async () => {
      await this.fileCacheService.deleteCache(M3uService.cacheKey);
      await this.getChannelsM3UInternal();
    });
  }
}

/**
 * Matches the `channels` query param of `/api/channels.m3u`, such as `1,4,7`.
 */
export const ChannelNumbersParamPattern =
  /^\d+(\.[1-9]\d*)?(,\d+(\.[1-9]\d*)?)*$/;

export type ChannelNumberRef = { number: number; subNumber: number | null };

export function parseChannelNumbersParam(param: string): ChannelNumberRef[] {
  return param.split(',').map((value) => {
    const [number, subNumber] = value.split('.');
    return {
      number: Number(number),
      subNumber: subNumber === undefined ? null : Number(subNumber),
    };
  });
}

type M3UChannel = Pick<
  ChannelOrm,
  'uuid' | 'number' | 'name' | 'icon' | 'groupTitle' | 'stealth' | 'streamMode'
>;

/**
 * Builds the playlist text with `{{host}}` placeholders. Stealth channels are
 * left out unless `includeStealth` is set. With `placeholderWhenEmpty`, an
 * empty channel list yields one entry that points at the setup page.
 */
export function buildChannelsM3U(
  channels: readonly M3UChannel[],
  {
    placeholderWhenEmpty,
    includeStealth,
  }: { placeholderWhenEmpty: boolean; includeStealth: boolean },
): string {
  const tvg = `{{host}}/api/xmltv.xml`;

  let data = `#EXTM3U url-tvg="${tvg}" x-tvg-url="${tvg}"\n`;

  for (const channel of sortBy(channels, 'number')) {
    if (channel.stealth && !includeStealth) {
      continue;
    }
    const channelId = getChannelId(channel.number, channel.subNumber);
    const logoUrl = resolveIconUrl(channel.icon, '{{host}}/images/tunarr.png');
    const logoAttr = logoUrl != null ? ` tvg-logo="${logoUrl}"` : '';
    data += `#EXTINF:-1 tvg-id="${channelId}" channel-id="${channelId}" CUID="${channelId}" tvg-chno="${formatChannelNumber(channel)}" tvg-name="${channel.name}"${logoAttr} group-title="${channel.groupTitle}",${channel.name}\n`;

    data += `{{host}}/stream/channels/${channel.uuid}?streamMode=${channel.streamMode}\n`;
  }

  if (placeholderWhenEmpty && channels.length === 0) {
    data += `#EXTINF:0 tvg-id="1" tvg-chno="1" tvg-name="tunarr" tvg-logo="{{host}}/images/tunarr.png" group-title="tunarr",tunarr\n`;
    data += `{{host}}/setup\n`;
  }

  return data;
}
