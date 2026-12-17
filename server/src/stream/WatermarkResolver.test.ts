import { describe, expect, test, vi } from 'vitest';
import type { ChannelOrm } from '../db/schema/Channel.ts';
import { WatermarkResolver } from './WatermarkResolver.ts';

vi.mock('../globals.ts', () => ({ serverOptions: () => ({ port: 8000 }) }));

const watermark: NonNullable<ChannelOrm['watermark']> = {
  enabled: true,
  url: 'https://images.example/logo.png',
  position: 'bottom-right',
  width: 10,
  verticalMargin: 5,
  horizontalMargin: 5,
  duration: 0,
  opacity: 100,
};

const channel: Pick<ChannelOrm, 'watermark' | 'icon' | 'disableFillerOverlay'> =
  {
    watermark,
    icon: {
      path: '/icons/channel.png',
      width: 0,
      duration: 0,
      position: 'top-left',
    },
    disableFillerOverlay: false,
  };

const tunarrLogo = 'http://localhost:8000/images/tunarr.png';

function makeResolver(
  resolved: string | null = '/cache/a',
  overrideImpl?: (raw: string | undefined) => Promise<string | undefined>,
) {
  const channelAssetResolver = {
    resolveImageAsset: vi.fn(
      overrideImpl ?? (() => Promise.resolve(resolved ?? undefined)),
    ),
  };

  return {
    resolver: new WatermarkResolver(channelAssetResolver as never),
    channelAssetResolver,
  };
}

const resolve = (
  resolver: WatermarkResolver,
  overrides: {
    channel?: Partial<typeof channel>;
    disableChannelOverlay?: boolean;
    type?: 'program' | 'commercial';
  } = {},
) =>
  resolver.resolve({
    channel: { ...channel, ...overrides.channel },
    transcodeConfig: {
      disableChannelOverlay: overrides.disableChannelOverlay ?? false,
    },
    lineupItem: { type: overrides.type ?? 'program' },
  });

describe('WatermarkResolver', () => {
  test('serves a remote watermark through ChannelAssetResolver', async () => {
    const { resolver, channelAssetResolver } = makeResolver();

    const result = await resolve(resolver);

    expect(channelAssetResolver.resolveImageAsset).toHaveBeenCalledWith(
      watermark.url,
    );
    expect(result).toMatchObject({ enabled: true, url: '/cache/a', width: 10 });
  });

  test('falls back to the Tunarr logo when ChannelAssetResolver rejects or fails', async () => {
    const { resolver } = makeResolver(null);

    expect((await resolve(resolver))?.url).toBe(tunarrLogo);
  });

  test('resolves a localhost URL through ChannelAssetResolver', async () => {
    const url = 'http://localhost:8000/images/custom.png';
    const { resolver, channelAssetResolver } = makeResolver(url);

    const result = await resolve(resolver, {
      channel: { watermark: { ...watermark, url } },
    });

    expect(result?.url).toBe(url);
    expect(channelAssetResolver.resolveImageAsset).toHaveBeenCalledWith(url);
  });

  test('resolves the channel icon through ChannelAssetResolver when the watermark has no URL', async () => {
    const { resolver, channelAssetResolver } =
      makeResolver('/icons/channel.png');

    const result = await resolve(resolver, {
      channel: { watermark: { ...watermark, url: undefined } },
    });

    expect(channelAssetResolver.resolveImageAsset).toHaveBeenCalledWith(
      '/icons/channel.png',
    );
    expect(result?.url).toBe('/icons/channel.png');
  });

  test('routes a remote channel icon through ChannelAssetResolver', async () => {
    const { resolver, channelAssetResolver } = makeResolver('/cache/a');
    const path = 'http://169.254.169.254/latest/meta-data/';

    const result = await resolve(resolver, {
      channel: {
        watermark: { ...watermark, url: undefined },
        icon: { path, width: 0, duration: 0, position: 'top-left' },
      },
    });

    expect(channelAssetResolver.resolveImageAsset).toHaveBeenCalledWith(path);
    expect(result?.url).toBe('/cache/a');
  });

  test('falls back to the Tunarr logo when ChannelAssetResolver refuses the channel icon', async () => {
    const { resolver } = makeResolver(null);

    const result = await resolve(resolver, {
      channel: {
        watermark: { ...watermark, url: undefined },
        icon: {
          path: 'http://169.254.169.254/latest/meta-data/',
          width: 0,
          duration: 0,
          position: 'top-left',
        },
      },
    });

    expect(result?.url).toBe(tunarrLogo);
  });

  test('falls back to the Tunarr logo when the channel has no icon either', async () => {
    const { resolver } = makeResolver(tunarrLogo);

    const result = await resolve(resolver, {
      channel: {
        watermark: { ...watermark, url: undefined },
        icon: { path: '', width: 0, duration: 0, position: 'top-left' },
      },
    });

    expect(result?.url).toBe(tunarrLogo);
  });

  test('plays no watermark when the transcode config disables overlays', async () => {
    const { resolver } = makeResolver();

    expect(
      await resolve(resolver, { disableChannelOverlay: true }),
    ).toBeUndefined();
  });

  test('plays no watermark over filler when the channel disables it there', async () => {
    const { resolver } = makeResolver();
    const fillerOff = { channel: { disableFillerOverlay: true } };

    expect(
      await resolve(resolver, { ...fillerOff, type: 'commercial' }),
    ).toBeUndefined();
    expect(await resolve(resolver, fillerOff)).toBeDefined();
  });

  test('plays no watermark when the channel has none enabled', async () => {
    const { resolver } = makeResolver();

    expect(
      await resolve(resolver, {
        channel: { watermark: { ...watermark, enabled: false } },
      }),
    ).toBeUndefined();
  });
});
