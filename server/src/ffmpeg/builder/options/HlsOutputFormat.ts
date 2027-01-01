import type { FrameState } from '@/ffmpeg/builder/state/FrameState.js';
import { OutputOption } from './OutputOption.ts';

export class HlsOutputFormat extends OutputOption {
  public static SegmentSeconds = 4;

  constructor(
    private desiredState: FrameState,
    private mediaFrameRate: number,
    private playlistPath: string,
    private segmentTemplate: string,
    private baseStreamUrl: string,
    private isFirstTranscode: boolean,
    private oneSecondGop: boolean,
    private emitEndList: boolean = false,
  ) {
    super();
  }

  options(): string[] {
    const frameRate = this.desiredState.frameRate ?? this.mediaFrameRate;
    // FFmpeg expects frame counts here, even for fractional input rates.
    const segmentFrames = Math.max(
      1,
      Math.round(frameRate * HlsOutputFormat.SegmentSeconds),
    );
    const gop = this.oneSecondGop
      ? Math.max(1, Math.round(frameRate))
      : segmentFrames;
    const opts = [
      '-g',
      `${gop}`,
      '-keyint_min',
      `${segmentFrames}`,
      '-force_key_frames',
      `expr:gte(t,n_forced*${HlsOutputFormat.SegmentSeconds})`,
      '-f',
      'hls',
      '-hls_time',
      `${HlsOutputFormat.SegmentSeconds}`,
      '-hls_list_size',
      '0',
      '-segment_list_flags',
      '+live',
      '-hls_segment_type',
      'mpegts',
      '-hls_segment_filename',
      this.segmentTemplate,
      '-hls_base_url',
      this.baseStreamUrl,
      '-master_pl_name',
      'playlist.m3u8',
    ];

    const flags = ['program_date_time', 'append_list', 'independent_segments'];
    if (!this.emitEndList) flags.push('omit_endlist');
    if (!this.isFirstTranscode) flags.push('discont_start');

    opts.push('-hls_flags', flags.join('+'));

    if (!this.isFirstTranscode) {
      // HLS owns the MPEG-TS muxer; outer muxer options do not reach it.
      opts.push('-hls_segment_options', 'mpegts_flags=+initial_discontinuity');
    }

    opts.push(this.playlistPath);

    return opts;
  }
}
