import { execFileSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { MEDIA_DIR } from '../fixture/env.ts';

// Demo media for docs screenshots. Every title is in the US public domain, and
// each clip runs as long as the real work so lineups and guides look real.

export const DEMO_DIR = path.join(MEDIA_DIR, 'demo');
export const MOVIES_DIR = path.join(DEMO_DIR, 'movies');
export const SHOWS_DIR = path.join(DEMO_DIR, 'shows');
export const SHORTS_DIR = path.join(DEMO_DIR, 'shorts');

type Movie = {
  title: string;
  year: number;
  minutes: number;
  genre: string;
  plot: string;
  color: string;
};

type Show = {
  title: string;
  year: number;
  minutes: number;
  genre: string;
  plot: string;
  color: string;
  episodes: string[];
};

type Short = { title: string; minutes: number; color: string };

export const MOVIES: Movie[] = [
  {
    title: 'His Girl Friday',
    year: 1940,
    minutes: 92,
    genre: 'Comedy',
    plot: 'A newspaper editor schemes to win back his star reporter.',
    color: '0x8a5a44',
  },
  {
    title: 'Night of the Living Dead',
    year: 1968,
    minutes: 96,
    genre: 'Horror',
    plot: 'Strangers barricade themselves in a farmhouse as the dead rise.',
    color: '0x3b3b3b',
  },
  {
    title: 'Charade',
    year: 1963,
    minutes: 113,
    genre: 'Thriller',
    plot: 'A widow in Paris is pursued by men after her late husband’s fortune.',
    color: '0x9c2f45',
  },
  {
    title: 'The General',
    year: 1926,
    minutes: 78,
    genre: 'Comedy',
    plot: 'A train engineer chases the Union spies who stole his locomotive.',
    color: '0x5b6b3a',
  },
  {
    title: 'Nosferatu',
    year: 1922,
    minutes: 94,
    genre: 'Horror',
    plot: 'An estate agent travels to the castle of the mysterious Count Orlok.',
    color: '0x2b3a55',
  },
  {
    title: 'Detour',
    year: 1945,
    minutes: 68,
    genre: 'Crime',
    plot: 'A hitchhiking pianist is drawn into a deadly chain of events.',
    color: '0x4a4a6a',
  },
  {
    title: 'Carnival of Souls',
    year: 1962,
    minutes: 78,
    genre: 'Horror',
    plot: 'After a car accident, a church organist is haunted by a pale figure.',
    color: '0x506070',
  },
  {
    title: 'The Little Shop of Horrors',
    year: 1960,
    minutes: 72,
    genre: 'Comedy',
    plot: 'A florist’s assistant raises a plant with an appetite for people.',
    color: '0x3f7a4a',
  },
  {
    title: 'Plan 9 from Outer Space',
    year: 1957,
    minutes: 79,
    genre: 'Science Fiction',
    plot: 'Aliens raise the dead to stop humanity from building a doomsday weapon.',
    color: '0x5a3f7a',
  },
  {
    title: 'D.O.A.',
    year: 1950,
    minutes: 83,
    genre: 'Crime',
    plot: 'A poisoned man has days to find out who murdered him.',
    color: '0x6a5a3a',
  },
];

export const SHOWS: Show[] = [
  {
    title: 'The Beverly Hillbillies',
    year: 1962,
    minutes: 25,
    genre: 'Comedy',
    plot: 'A backwoods family strikes oil and moves to Beverly Hills.',
    color: '0x8a6a2a',
    episodes: [
      'The Clampetts Strike Oil',
      'Getting Settled',
      'Meanwhile, Back at the Cabin',
      'The Clampetts Meet Mrs. Drysdale',
      'Jed Buys Stock',
      'Trick or Treat',
      'The Servants',
      'Jethro Goes to School',
    ],
  },
  {
    title: 'Superman',
    year: 1941,
    minutes: 9,
    genre: 'Animation',
    plot: 'The Man of Steel battles mad scientists, monsters, and saboteurs.',
    color: '0x2a4a8a',
    episodes: [
      'The Mad Scientist',
      'The Mechanical Monsters',
      'Billion Dollar Limited',
      'The Arctic Giant',
      'The Bulleteers',
      'The Magnetic Telescope',
      'Electric Earthquake',
      'Volcano',
      'Terror on the Midway',
    ],
  },
  {
    title: 'The Lone Ranger',
    year: 1949,
    minutes: 25,
    genre: 'Western',
    plot: 'A masked Texas Ranger and his friend Tonto fight for justice.',
    color: '0x7a3a2a',
    episodes: [
      'Enter the Lone Ranger',
      'The Lone Ranger Fights On',
      'The Lone Ranger’s Triumph',
      'Legion of Old Timers',
      'Rustler’s Hideout',
      'War Horse',
    ],
  },
];

export const SHORTS: Short[] = [
  { title: 'Duck and Cover', minutes: 9, color: '0x6a6a2a' },
  { title: 'A Date with Your Family', minutes: 10, color: '0x2a6a6a' },
  { title: 'Station Identification', minutes: 1, color: '0x444444' },
  { title: 'Coming Up Next', minutes: 1, color: '0x553355' },
  { title: 'Intermission', minutes: 2, color: '0x335533' },
];

// Bump when the catalog changes so cached media is regenerated.
const MEDIA_VERSION = '3';
const MARKER = path.join(DEMO_DIR, '.version');
const CLIP_CACHE = path.join(DEMO_DIR, '.clips');

function ffmpeg(args: string[]) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], {
    stdio: 'inherit',
  });
}

// One frame per second keeps feature-length clips small and quick to encode.
// Clips of equal length share one encoded file through hard links.
function writeClip(out: string, minutes: number) {
  const cached = path.join(CLIP_CACHE, `${minutes}.mkv`);
  if (!existsSync(cached)) {
    mkdirSync(CLIP_CACHE, { recursive: true });
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'smptebars=size=640x360:rate=1',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-t',
      String(minutes * 60),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'stillimage',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '32k',
      cached,
    ]);
  }
  mkdirSync(path.dirname(out), { recursive: true });
  linkSync(cached, out);
}

// Plain gradients, because the UI crops posters into card and guide
// backdrops where baked-in text would be cut off.
function writePoster(out: string, color: string, size = '400x600') {
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    `gradients=s=${size}:c0=${color}:c1=0x111111:x0=0:y0=0:x1=400:y1=600:speed=0`,
    '-frames:v',
    '1',
    out,
  ]);
}

function xml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

export function ensureDemoMedia() {
  if (existsSync(MARKER) && readFileSync(MARKER, 'utf8') === MEDIA_VERSION) {
    return;
  }

  for (const dir of [MOVIES_DIR, SHOWS_DIR, SHORTS_DIR]) {
    rmSync(dir, { recursive: true, force: true });
  }

  for (const movie of MOVIES) {
    const name = `${movie.title} (${movie.year})`;
    const dir = path.join(MOVIES_DIR, name);
    writeClip(path.join(dir, `${name}.mkv`), movie.minutes);
    writePoster(path.join(dir, 'poster.jpg'), movie.color);
    writeFileSync(
      path.join(dir, 'movie.nfo'),
      `<movie>
  <title>${xml(movie.title)}</title>
  <year>${movie.year}</year>
  <plot>${xml(movie.plot)}</plot>
  <genre>${xml(movie.genre)}</genre>
  <runtime>${movie.minutes}</runtime>
</movie>
`,
    );
  }

  for (const show of SHOWS) {
    const dir = path.join(SHOWS_DIR, show.title);
    mkdirSync(dir, { recursive: true });
    writePoster(path.join(dir, 'poster.jpg'), show.color);
    writeFileSync(
      path.join(dir, 'tvshow.nfo'),
      `<tvshow>
  <title>${xml(show.title)}</title>
  <year>${show.year}</year>
  <plot>${xml(show.plot)}</plot>
  <genre>${xml(show.genre)}</genre>
</tvshow>
`,
    );
    show.episodes.forEach((title, i) => {
      const base = `${show.title} (${show.year}) - S01E${pad(i + 1)}`;
      const file = path.join(dir, 'Season 01', `${base}.mkv`);
      writeClip(file, show.minutes);
      writeFileSync(
        file.replace(/\.mkv$/, '.nfo'),
        `<episodedetails>
  <title>${xml(title)}</title>
  <season>1</season>
  <episode>${i + 1}</episode>
</episodedetails>
`,
      );
    });
  }

  for (const short of SHORTS) {
    writeClip(path.join(SHORTS_DIR, `${short.title}.mkv`), short.minutes);
    writePoster(
      path.join(SHORTS_DIR, `${short.title}-thumb.jpg`),
      short.color,
      '640x360',
    );
  }

  writeFileSync(MARKER, MEDIA_VERSION);
}
