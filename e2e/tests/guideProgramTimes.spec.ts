import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

const TIME_RANGE_RE = /\d{1,2}:\d{2}\s?[AP]M\s-\s\d{1,2}:\d{2}\s?[AP]M/;
const screenshotDir = process.env['GUIDE_SCREENSHOT_DIR'];

async function maybeScreenshot(page: Page, name: string) {
  if (!screenshotDir) {
    return;
  }
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, name) });
}

// Seeded fixture clips are short (a few minutes), which makes them narrow
// slivers in the default 2-hour guide window. Stretch the first two programs on
// each channel to realistic 45m / 60m blocks while keeping the real program IDs
// so clicking a block still loads ProgramDetailsDialog from the real backend.
async function mockRealisticBlockDurations(page: Page) {
  await page.route('**/api/channels/all/lineups*', async (route) => {
    const url = new URL(route.request().url());
    const fromParam = url.searchParams.get('from');
    const response = await route.fetch();
    const lineups = (await response.json()) as Array<{
      programs: Array<{
        type: string;
        start: number;
        stop: number;
        duration: number;
      }>;
    }>;

    const baseStart = fromParam ? Date.parse(fromParam) : Date.now();
    const fortyFiveMin = 45 * 60_000;
    const sixtyMin = 60 * 60_000;
    const fiveMin = 5 * 60_000;

    const adjusted = lineups.map((lineup) => {
      const contentPrograms = lineup.programs.filter(
        (p) => p.type === 'content',
      );
      if (contentPrograms.length === 0) {
        return lineup;
      }
      const first = contentPrograms[0];
      const second = contentPrograms[1] ?? first;
      const start1 = baseStart + fiveMin;
      const stop1 = start1 + fortyFiveMin;
      const start2 = stop1;
      const stop2 = start2 + sixtyMin;

      return {
        ...lineup,
        programs: [
          { ...first, start: start1, stop: stop1, duration: fortyFiveMin },
          { ...second, start: start2, stop: stop2, duration: sixtyMin },
        ],
      };
    });

    await route.fulfill({ response, json: adjusted });
  });
}

test('mobile guide shows program start/end times on blocks and in details modal', async ({
  page,
}) => {
  await mockRealisticBlockDurations(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/web/guide');

  const firstTimeBlock = page
    .locator('section')
    .getByText(TIME_RANGE_RE)
    .first();
  await expect(firstTimeBlock).toBeVisible();

  await maybeScreenshot(page, 'guide-mobile.png');

  await firstTimeBlock.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(TIME_RANGE_RE)).toBeVisible();

  await maybeScreenshot(page, 'guide-modal-mobile.png');
});

test('desktop guide details modal shows scheduled start/end time', async ({
  page,
}) => {
  await mockRealisticBlockDurations(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/web/guide');

  const firstTimeBlock = page
    .locator('section')
    .getByText(TIME_RANGE_RE)
    .first();
  await expect(firstTimeBlock).toBeVisible();
  await firstTimeBlock.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(TIME_RANGE_RE)).toBeVisible();

  await maybeScreenshot(page, 'guide-modal-desktop.png');
});
