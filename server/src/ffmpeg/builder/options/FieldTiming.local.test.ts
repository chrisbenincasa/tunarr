import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { discoverFfmpegBinaries } from '../../../testing/ffmpeg/FfmpegIntegrationHelper.ts';
import { FillH264FieldPtsOutputOption } from './OutputOption.ts';

const binaries = discoverFfmpegBinaries();
const input = fileURLToPath(
  new URL('../../../testing/ffmpeg/fixtures/1080p_h264.ts', import.meta.url),
);

function fieldTimingOptions() {
  if (!binaries) throw new Error('FFmpeg required');
  const [flag, filter] = FillH264FieldPtsOutputOption().options();
  if (!flag || !filter) throw new Error('Missing output option');
  return { ffmpeg: binaries.ffmpeg, flag, filter };
}

test.skipIf(!binaries)(
  'restore a missing presentation time even when FFmpeg already knows the decode time',
  () => {
    const { ffmpeg, flag, filter } = fieldTimingOptions();

    // A controlled sequence of packets. Withhold only the third PTS, leaving its DTS intact.
    const mux = (missing: boolean, repair: boolean) => {
      const pts = missing ? 'if(eq(N,2),NOPTS,(N+2)*3600)' : '(N+2)*3600';
      const timing = "setts=pts='" + pts + "':dts=N*3600:duration=3600";
      return execFileSync(ffmpeg, [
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

test.skipIf(!binaries).each([
  ['no previous field', 'eq(N,0)', '3600', [90000, 10800, 14400, 18000]],
  [
    'unequal durations',
    'eq(N,2)',
    'if(eq(N,1),1800,3600)',
    [7200, 10800, 97200, 18000],
  ],
  [
    'zero durations',
    'eq(N,2)',
    'if(between(N,1,2),0,3600)',
    [7200, 10800, 97200, 18000],
  ],
  ['consecutive gaps', 'between(N,2,3)', '3600', [7200, 10800, 14400, 100800]],
] as const)(
  'leaves unpaired fields untimed with %s',
  (_, missing, duration, expected) => {
    const { ffmpeg, flag, filter } = fieldTimingOptions();
    const timing = `setts=pts='if(${missing},NOPTS,(N+2)*3600)':dts=N*3600:duration='${duration}'`;
    // Mark remaining gaps one second after DTS before the muxer can fill them.
    const markMissing = "setts=pts='if(eq(PTS,NOPTS),DTS+90000,PTS)':dts=DTS";
    const output = execFileSync(
      ffmpeg,
      [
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
        [timing, filter, markMissing].join(','),
        '-copyts',
        '-frames:v',
        '4',
        '-f',
        'framecrc',
        'pipe:1',
      ],
      { encoding: 'utf8' },
    );
    const pts = output
      .split('\n')
      .filter((line) => /^\s*0,/.test(line))
      .map((line) => Number(line.split(',')[2]));
    expect(pts).toEqual(expected);
  },
);
