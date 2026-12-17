import type { StreamLineupItem } from '@/db/derived_types/StreamLineup.js';
import type { ChannelOrm } from '@/db/schema/Channel.js';
import type { TranscodeConfigOrm } from '@/db/schema/TranscodeConfig.js';
import { ChannelAssetResolver } from '@/services/ChannelAssetResolver.js';
import type { Maybe } from '@/types/util.js';
import { resolveIconUrl } from '@/util/iconUtil.js';
import { isNonEmptyString } from '@/util/index.js';
import { makeLocalUrl } from '@/util/serverUtil.js';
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
    @inject(ChannelAssetResolver)
    private channelAssetResolver: ChannelAssetResolver,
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
    const defaultLogo = makeLocalUrl('/images/tunarr.png');
    const watermarkUrl = watermark.url;
    let icon: string;

    if (isNonEmptyString(watermarkUrl)) {
      const resolved =
        await this.channelAssetResolver.resolveImageAsset(watermarkUrl);
      icon = isNonEmptyString(resolved) ? resolved : defaultLogo;
    } else {
      const resolvedIcon = resolveIconUrl(channel.icon, defaultLogo);
      if (!resolvedIcon) {
        return;
      }

      const safeIcon =
        await this.channelAssetResolver.resolveImageAsset(resolvedIcon);
      icon = isNonEmptyString(safeIcon) ? safeIcon : defaultLogo;
    }

    return {
      ...watermark,
      enabled: true,
      url: icon,
    };
  }
}
