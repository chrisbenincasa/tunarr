import type { Locator, Page } from '@playwright/test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { api } from '../fixture/api.ts';
import { DATA_DIR, REPO_ROOT } from '../fixture/env.ts';
import { newChannel } from '../fixture/seed.ts';
import { DEMO_DIR, ensureDemoMedia } from './media.ts';
import { REMOTE_SOURCES } from './remoteSources.ts';
import type { Programming } from './schedules.ts';
import type { DemoIds } from './seed.ts';
import { seedDemo } from './seed.ts';

export const ASSETS_DIR = path.join(REPO_ROOT, 'docs', 'assets');
const IDS_FILE = path.join(DATA_DIR, 'demo.json');

// Dev builds float the TanStack devtools toggles over the page.
const HIDE_DEVTOOLS = `
  .tsqd-parent-container,
  .TanStackRouterDevtools,
  button[aria-label="Open TanStack Router Devtools"],
  button[aria-label="Open Tanstack query devtools"] {
    display: none !important;
  }
`;

let mockRemoteSources = false;

// Adds the fake Plex and Jellyfin servers from remoteSources.ts to the media
// source API, so their dialogs can be captured without a real server.
export function setRemoteSourceMocks(enabled: boolean) {
  mockRemoteSources = enabled;
}

function json(body: unknown) {
  return { contentType: 'application/json', body: JSON.stringify(body) };
}

export async function preparePage(page: Page) {
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const isGet = request.method() === 'GET';

      // Event streams never finish, so they can't be buffered and rewritten.
      if (request.headers()['accept']?.includes('text/event-stream')) {
        return route.continue();
      }
      if (mockRemoteSources && isGet) {
        const remote = REMOTE_SOURCES.find((source) =>
          url.pathname.startsWith(`/api/media-sources/${source.id}`),
        );
        if (remote) {
          if (url.pathname.endsWith('/status')) {
            return route.fulfill(json({ healthy: true }));
          }
          if (url.pathname.endsWith('/libraries')) {
            return route.fulfill(json(remote.libraries));
          }
          return route.fulfill(json(remote));
        }
      }

      const response = await route.fetch();
      const contentType = response.headers()['content-type'] ?? '';
      if (!contentType.includes('json')) {
        return route.fulfill({ response });
      }

      // Show demo media under a short, realistic path.
      let body = (await response.text()).replaceAll(DEMO_DIR, '/media');
      if (mockRemoteSources && isGet && url.pathname === '/api/media-sources') {
        const sources = JSON.parse(body) as unknown[];
        body = JSON.stringify([...REMOTE_SOURCES, ...sources]);
      }
      return route.fulfill({ response, body });
    },
  );

  await page.addInitScript((css) => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    });
  }, HIDE_DEVTOOLS);
}

export async function isSeeded() {
  const channels = await api<unknown[]>('GET', '/channels');
  return channels.length > 0;
}

// A reused server keeps its database, so seed only once per database.
export async function loadDemo(): Promise<DemoIds> {
  if (await isSeeded()) {
    if (!existsSync(IDS_FILE)) {
      throw new Error(
        `Server has channels but ${IDS_FILE} is missing. Stop the server so the run starts from an empty database.`,
      );
    }
    return JSON.parse(readFileSync(IDS_FILE, 'utf8')) as DemoIds;
  }
  ensureDemoMedia();
  const ids = await seedDemo();
  writeFileSync(IDS_FILE, JSON.stringify(ids, null, 2));
  return ids;
}

export async function go(page: Page, route: string) {
  await page.goto(`/web${route}`);
  await page.waitForLoadState('networkidle');
}

const VIEWPORT_HEIGHT = 900;
const MAX_HEIGHT = 4000;

type Box = { x: number; y: number; width: number; height: number };

// Grows the viewport to the page's full height so every element sits inside
// it. Bounding boxes and screenshot clips then share one coordinate space,
// and sticky headers stay at the top.
async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  const height = await page.evaluate(
    () => document.documentElement.scrollHeight,
  );
  const viewport = page.viewportSize();
  if (viewport) {
    await page.setViewportSize({
      width: viewport.width,
      height: Math.min(Math.max(height, VIEWPORT_HEIGHT), MAX_HEIGHT),
    });
  }
  await page.evaluate(() => window.scrollTo(0, 0));

  // Let transitions, ripples, and image loads settle.
  await page.waitForTimeout(400);
}

// A name with a slash is a path from the repo root, such as
// `design/tunarr-guide` for the README images.
function outputPath(name: string) {
  return name.includes('/')
    ? path.join(REPO_ROOT, `${name}.png`)
    : path.join(ASSETS_DIR, `${name}.png`);
}

async function capture(page: Page, name: string, clip: Box) {
  await page.screenshot({
    path: outputPath(name),
    clip: {
      x: Math.max(0, clip.x),
      y: Math.max(0, clip.y),
      width: clip.width,
      height: clip.height,
    },
  });
  const viewport = page.viewportSize();
  if (viewport) {
    await page.setViewportSize({
      width: viewport.width,
      height: VIEWPORT_HEIGHT,
    });
  }
}

async function boxOf(locator: Locator, name: string) {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error(`Shot ${name}: ${locator.toString()} is not visible`);
  }
  return box;
}

type ShotOptions = {
  // Extra space around the target, in CSS pixels.
  padding?: number;

  // Crop a page shot to this height, for pages with empty space below.
  height?: number;
};

export async function shot(
  target: Page | Locator,
  name: string,
  { padding = 0, height = VIEWPORT_HEIGHT }: ShotOptions = {},
) {
  const page = 'page' in target ? target.page() : target;
  await settle(page);

  if ('page' in target) {
    const box = await boxOf(target, name);
    await capture(page, name, {
      x: box.x - padding,
      y: box.y - padding,
      width: box.width + padding * 2,
      height: box.height + padding * 2,
    });
  } else {
    const width = page.viewportSize()?.width ?? 1440;
    await capture(page, name, { x: 0, y: 0, width, height });
  }
}

type Region = {
  // Sets the left and right edges.
  container: Locator;
  top: Locator;
  padding?: number;

  // Caps the height, for long lists where the first rows make the point.
  maxHeight?: number;
} & (
  | { bottom: Locator }

  // Ends just above this element, such as the next section's heading.
  | { until: Locator }
);

// Crops from the top of one element to the bottom of another, across the
// width of a container. Use it for one section of a long form.
export async function shotRegion(page: Page, name: string, region: Region) {
  const { container, top, padding = 16 } = region;
  await settle(page);
  const c = await boxOf(container, name);
  const t = await boxOf(top, name);
  const y = t.y - padding;
  let end: number;
  if ('until' in region) {
    end = (await boxOf(region.until, name)).y - padding;
  } else {
    const b = await boxOf(region.bottom, name);
    end = b.y + b.height + padding;
  }
  const height = Math.min(end - y, region.maxHeight ?? Infinity);
  await capture(page, name, { x: c.x, y, width: c.width, height });
}

// Runs shots against a temporary channel, then deletes it. The channel
// starts empty unless `programming` is given.
export async function withChannel(
  name: string,
  run: (channelId: string) => Promise<void>,
  programming?: Programming,
) {
  const [transcodeConfig] = await api<{ id: string }[]>(
    'GET',
    '/transcode_configs',
  );
  if (!transcodeConfig) {
    throw new Error('Server has no transcode config');
  }
  const created = await api<{ id: string }>('POST', '/channels', {
    type: 'new',
    channel: newChannel(99, name, transcodeConfig.id),
  });
  try {
    if (programming) {
      await api('POST', `/channels/${created.id}/programming`, programming);
    }
    await run(created.id);
  } finally {
    await api('DELETE', `/channels/${created.id}`);
  }
}
