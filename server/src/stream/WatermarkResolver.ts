import type { StreamLineupItem } from '@/db/derived_types/StreamLineup.js';
import type { ChannelOrm } from '@/db/schema/Channel.js';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import { CacheImageService } from '@/services/cacheImageService.js';
import type { Maybe } from '@/types/util.js';
import { resolveIconUrl } from '@/util/iconUtil.js';
import { attempt, isNonEmptyString, isSuccess } from '@/util/index.js';
import { isLocalServerUrl, makeLocalUrl } from '@/util/serverUtil.js';
import type { Watermark } from '@tunarr/types';
import { inject, injectable } from 'inversify';

/**
 * Decides which watermark, if any, a lineup item plays with.
 *
 * Both streaming backends use this, so the overlay switches, the image cache
 * and the channel-icon fallback behave the same on either.
 */
@injectable()
export class WatermarkResolver {
  constructor(
    @inject(CacheImageService) private cacheImageService: CacheImageService,
  ) {}

  /**
   * @param channel The channel whose schedule is playing. For a redirect this
   *   is the redirect target, not the tuned channel.
   * @returns The watermark with `url` resolved to a cached file path or a URL,
   *   or undefined when the item plays without one.
   */
  async resolve({
    channel,
    transcodeConfig,
    lineupItem,
  }: {
    channel: Pick<ChannelOrm, 'watermark' | 'icon' | 'disableFillerOverlay'>;
    transcodeConfig: Pick<TranscodeConfigOrm, 'disableChannelOverlay'>;
    lineupItem: Pick<StreamLineupItem, 'type'>;
  }): Promise<Maybe<Watermark>> {
    if (transcodeConfig.disableChannelOverlay) {
      return;
    }

    if (lineupItem.type === 'commercial' && channel.disableFillerOverlay) {
      return;
    }

    if (!channel.watermark?.enabled) {
      return;
    }

    const watermark = { ...channel.watermark };
    const watermarkUrl = watermark.url;
    let icon: string;

    if (isNonEmptyString(watermarkUrl) && URL.canParse(watermarkUrl)) {
      icon = await this.guardedImageUrl(watermarkUrl);
    } else {
      const defaultIcon = makeLocalUrl('/images/tunarr.png');
      const resolvedIcon = resolveIconUrl(channel.icon, defaultIcon);
      if (!resolvedIcon) {
        return;
      }
      icon =
        resolvedIcon === defaultIcon
          ? defaultIcon
          : await this.guardedImageUrl(resolvedIcon);
    }

    return {
      ...watermark,
      enabled: true,
      url: icon,
    };
  }

  /**
   * ffmpeg fetches the returned URL with no outbound guard. Any URL other than
   * this server's own `localhost` address goes through the image cache, which
   * has one. Strings that are not URLs are local paths and pass through.
   */
  private async guardedImageUrl(url: string): Promise<string> {
    if (!URL.canParse(url) || isLocalServerUrl(new URL(url))) {
      return url;
    }

    const cached = await attempt(() =>
      this.cacheImageService.getOrDownloadImageUrl(url),
    );

    return isSuccess(cached) && isNonEmptyString(cached?.path)
      ? cached.path
      : makeLocalUrl('/images/tunarr.png');
  }
}
