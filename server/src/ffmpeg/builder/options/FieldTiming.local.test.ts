import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { discoverFfmpegBinaries } from '../../../testing/ffmpeg/FfmpegIntegrationHelper.ts';
import { FillH264FieldPtsOutputOption } from './OutputOption.ts';

const binaries = discoverFfmpegBinaries();

test.skipIf(!binaries)(
  'restore a missing presentation time even when FFmpeg already knows the decode time',
  () => {
    if (!binaries) throw new Error('FFmpeg required');
    const input = fileURLToPath(
      new URL(
        '../../../testing/ffmpeg/fixtures/1080p_h264.ts',
        import.meta.url,
      ),
    );
    const [flag, filter] = FillH264FieldPtsOutputOption().options();
    if (!flag || !filter) throw new Error('Missing output option');

    // A controlled sequence of packets. Withhold only the third PTS, leaving its DTS intact.
    const mux = (missing: boolean, repair: boolean) => {
      const pts = missing ? 'if(eq(N,2),NOPTS,(N+2)*3600)' : '(N+2)*3600';
      const timing = "setts=pts='" + pts + "':dts=N*3600:duration=3600";
      return execFileSync(binaries.ffmpeg, [
        '-v',
        'error',
        '-nostdin',
        '-i',
        input,
        '-map',
        '0:v:0',
        '-c:v',
        'copy',
        flag,
        repair ? [timing, filter].join(',') : timing,
        '-copyts',
        '-muxdelay',
        '0',
        '-f',
        'mpegts',
        'pipe:1',
      ]);
    };
    const reference = mux(false, false);
    expect(reference.length).toBeGreaterThan(0);
    expect(mux(true, false).equals(reference)).toBe(false);
    expect(mux(true, true).equals(reference)).toBe(true);
    expect(mux(false, true).equals(reference)).toBe(true);
  },
);
