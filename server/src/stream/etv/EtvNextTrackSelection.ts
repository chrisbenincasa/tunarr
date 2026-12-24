import type { ChannelStreamMode } from '@tunarr/types';
import type { StreamSelectionHints } from '../../ffmpeg/StreamSelectionEvaluator.ts';
import { isImageBasedSubtitle } from '../util.ts';
import type { SubtitleMode } from './generated/channelConfig.ts';

/**
 * Whether a subtitle track is a bitmap, which the worker cannot convert to
 * WebVTT.
 *
 * ffprobe reports DVB and XSUB tracks as `dvb_subtitle` and `xsub`, which
 * `isImageBasedSubtitle` misses. They are not added there because the
 * built-in pipeline would then pick them for burn-in, and its builder sends
 * them to the text subtitle filter, which cannot render them.
 */
export function isBitmapSubtitle(codec: string): boolean {
  return (
    isImageBasedSubtitle(codec) ||
    ['dvb_subtitle', 'xsub'].includes(codec.toLowerCase())
  );
}

/**
 * Derives the ErsatzTV-next worker's subtitle selection policy from the
 * channel's stream mode and subtitle mode so playout and troubleshooting share
 * one definition.
 */
export function getEtvNextTrackSelectionOptions(
  streamMode: ChannelStreamMode,
  subtitleMode: SubtitleMode,
): {
  copyMode: boolean;
  omitSubtitles: boolean;
  sidecarTextOnly: boolean;
  hints: StreamSelectionHints | undefined;
} {
  const copyMode = streamMode === 'hls_direct_v2';
  const omitSubtitles = copyMode && subtitleMode === 'burn';
  const sidecarTextOnly = copyMode && subtitleMode === 'convert';
  const hints = sidecarTextOnly
    ? { preferTextBased: true }
    : omitSubtitles
      ? { allowUnextracted: true }
      : undefined;
  return { copyMode, omitSubtitles, sidecarTextOnly, hints };
}
