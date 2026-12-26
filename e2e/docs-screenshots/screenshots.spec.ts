import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { api } from '../fixture/api.ts';
import {
  go,
  isSeeded,
  loadDemo,
  preparePage,
  shot,
  setRemoteSourceMocks,
  shotRegion,
  withChannel,
} from './capture.ts';
import { randomSlots, timeSlots } from './schedules.ts';
import type { DemoIds } from './seed.ts';

// One test per docs image. Names match files in docs/assets. Retake a
// single shot with `pnpm docs:screenshots --grep <name>`.

test.describe.configure({ mode: 'serial' });

let ids: DemoIds;
let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await preparePage(page);
});

// Every shot but the first needs the demo data. Loading it here, not in a
// test, keeps --grep runs working.
test.beforeEach(async () => {
  if (test.info().title !== 'welcome-checklist') {
    ids ??= await loadDemo();
  }
});

test.afterAll(async () => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.close();
});

test('welcome-checklist', async () => {
  test.skip(
    await isSeeded(),
    'Needs an empty database. Stop the server and run again.',
  );
  await go(page, '/welcome');
  await shot(page.locator('main'), 'welcome-checklist');
});

test('welcome-checklist-done', async () => {
  await api('PUT', '/system/onboarding', { complete: false });
  try {
    await go(page, '/welcome');
    await shot(page.locator('main'), 'welcome-checklist-done');
  } finally {
    await api('PUT', '/system/onboarding', { complete: true });
  }
});

test('channels-new', async () => {
  await go(page, '/channels');
  await shot(page, 'channels-new', { height: 600 });
});

test('channel-properties', async () => {
  await go(page, `/channels/${ids.channelIds.cinema}/edit`);
  await shot(page.locator('main'), 'channel-properties');
});

test('flex-filler-content', async () => {
  await go(page, `/channels/${ids.channelIds.cinema}/edit?tab=filler`);
  const panel = page.getByRole('tabpanel');
  await shotRegion(page, 'flex-filler-content', {
    container: panel,
    top: panel.getByRole('heading', { name: 'Channel Fallback' }),
    bottom: panel.getByText('It loops for as long as the fallback plays'),
  });
});

test('channels-flex-filler', async () => {
  await go(page, `/channels/${ids.channelIds.cinema}/edit?tab=filler`);

  // An open menu sets aria-hidden on the page behind it.
  const panel = page.locator('[role="tabpanel"]:not([hidden])');
  await panel
    .getByRole('combobox')
    .filter({ hasText: 'Add a Filler List' })
    .click();
  const menu = page.getByRole('listbox');
  await menu.waitFor();
  await shotRegion(page, 'channels-flex-filler', {
    container: panel,
    top: panel.getByRole('heading', {
      name: 'Filler Content',
      includeHidden: true,
    }),
    bottom: page.getByText('Hide watermark during filler'),
  });
});

test('watermark_form', async () => {
  await go(page, `/channels/${ids.channelIds.cinema}/edit?tab=streaming`);
  const panel = page.getByRole('tabpanel');
  await panel.getByLabel('Enable Watermark').check();
  await panel.getByLabel('Fade Period (mins)').fill('5');
  const timeLimit = panel.getByLabel('Hide Watermark After (minutes)');
  await timeLimit.fill('45');
  await timeLimit.blur();
  await shotRegion(page, 'watermark_form', {
    container: panel,
    top: panel.getByRole('heading', { name: 'Watermark' }),
    bottom: panel.getByText('Set to 0 for no limit'),
  });
});

test('programming-flow', async () => {
  await withChannel('Cartoons', async (channelId) => {
    await go(page, `/channels/${channelId}/programming`);
    const main = page.locator('main');

    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const addMenu = page.getByRole('menu');
    await shotRegion(page, 'programming-addmedia', {
      container: main,
      top: page.getByRole('heading', { name: 'Cartoons', includeHidden: true }),
      bottom: addMenu,
    });

    await addMenu.getByRole('menuitem').filter({ hasText: 'Media...' }).click();
    await page.waitForLoadState('networkidle');
    await page
      .getByRole('combobox')
      .filter({ hasText: 'Local: Movies' })
      .click();
    const sources = page.getByRole('listbox');
    await shotRegion(page, 'programming-addmedia-library', {
      container: main,
      top: page.getByText('Media Source', { exact: true }).first(),
      bottom: sources,
    });

    await sources.getByRole('option').filter({ hasText: 'TV Shows' }).click();
    await page.waitForLoadState('networkidle');
    await page
      .getByRole('button', { name: 'star The Beverly Hillbillies' })
      .click();
    await page.getByText('Superman', { exact: true }).first().click();
    await page.getByText('9 episodes').waitFor();
    await shotRegion(page, 'programming-addshow', {
      container: main,
      top: page.getByRole('button', { name: 'Select All' }),
      bottom: page.getByText('9 episodes'),
    });

    await page.getByRole('button', { name: 'star Superman' }).click();
    const selectAll = page.getByRole('button', { name: 'Select All' });
    await shotRegion(page, 'programming-additem', {
      container: main,
      top: selectAll,
      bottom: selectAll,
      padding: 12,
    });

    await page.getByRole('button', { name: 'Review Selections' }).click();
    const drawer = page.locator('.MuiDrawer-paper');
    await shotRegion(page, 'programming-expandmenu', {
      container: drawer,
      top: drawer.getByText('Selected Items (2):'),
      bottom: drawer.getByText(/total episodes/).last(),
    });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Add Selected Media' }).click();
    await expect(
      page.getByRole('button', { name: 'Save', exact: true }),
    ).toBeEnabled();
    await shot(page, 'programming-mediaadded', { height: 760 });
  });
});

test('library-filler-flow', async () => {
  await go(page, '/library/fillers');
  await shot(page, 'library-filler', { height: 460 });

  await page.getByRole('link', { name: 'New' }).click();
  await page.waitForLoadState('networkidle');
  const main = page.locator('main');
  await page.getByLabel('Name').fill('Vintage Ads');
  await page.getByLabel('Name').blur();
  await shot(page, 'library-filler-new', { height: 700 });

  await page.getByRole('button').filter({ hasText: 'Add Media' }).click();
  await page.waitForLoadState('networkidle');
  await page.getByRole('combobox').filter({ hasText: 'Local: Movies' }).click();
  await page.getByRole('option').filter({ hasText: 'Shorts' }).click();
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'star Duck and Cover' }).click();
  await page
    .getByRole('button', { name: 'star A Date with Your Family' })
    .click();
  await shotRegion(page, 'library-filler-new-addmedia', {
    container: main,
    top: page.getByText('Media Source', { exact: true }).first(),
    bottom: page.getByRole('heading', { name: 'The End.' }),
  });

  await page.getByRole('button', { name: 'Add Selected Media' }).click();
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeEnabled();
  await shot(page, 'library-filler-save', { height: 760 });
});

test.describe('media sources', () => {
  test.beforeEach(() => setRemoteSourceMocks(true));
  test.afterEach(() => setRemoteSourceMocks(false));

  test('media_sources_add_dropdown', async () => {
    await go(page, '/settings/sources');
    await page.getByRole('button', { name: 'Add' }).click();
    await page.getByRole('menu').waitFor();
    await shot(page, 'media_sources_add_dropdown', { height: 520 });
  });

  test('add_jellyfin_media_source_dialog', async () => {
    await go(page, '/settings/sources');
    await page.getByRole('button', { name: 'Add' }).click();
    await page.getByRole('menuitem', { name: 'Jellyfin' }).click();
    await shot(page.getByRole('dialog'), 'add_jellyfin_media_source_dialog');
    await page.keyboard.press('Escape');
  });

  test('media_sources_edit_libraries', async () => {
    await go(page, '/settings/sources');
    const card = page.getByRole('article', { name: 'Living Room Plex' });
    await card
      .getByRole('button', { name: 'Edit libraries of Living Room Plex' })
      .hover();
    await page.getByRole('tooltip').waitFor();
    await shot(card, 'media_sources_edit_libraries', { padding: 8 });
  });

  test('media_sources_enable_libraries', async () => {
    await go(page, '/settings/sources');
    const card = page.getByRole('article', { name: 'Living Room Plex' });
    await card
      .getByRole('button', { name: 'Edit libraries of Living Room Plex' })
      .click();
    await shot(page.getByRole('dialog'), 'media_sources_enable_libraries');
    await page.keyboard.press('Escape');
  });

  test('media_source_path_replace', async () => {
    await go(page, '/settings/sources');
    const card = page.getByRole('article', { name: 'Living Room Plex' });
    await card.getByRole('button', { name: 'Edit Living Room Plex' }).click();
    const dialog = page.getByRole('dialog');
    await shotRegion(page, 'media_source_path_replace', {
      container: dialog,
      top: dialog.getByText('Path Replacements', { exact: true }),
      bottom: dialog.getByRole('textbox', { name: 'Local Path' }),
    });
    await page.keyboard.press('Escape');
  });
});

test('transcode_configs', async () => {
  await go(page, `/profiles/transcode/${ids.transcodeConfigId}`);
  const main = page.locator('main');
  const heading = (name: string) => main.getByRole('heading', { name });
  await shotRegion(page, 'transcode_configs_video', {
    container: main,
    top: heading('Video Options'),
    until: heading('Audio Options'),
  });
  await shotRegion(page, 'transcode_configs_audio', {
    container: main,
    top: heading('Audio Options'),
    until: heading('Error Options'),
  });
  await shotRegion(page, 'transcode_configs_error', {
    container: main,
    top: heading('Error Options'),
    bottom: main.getByText('retrying loading the video'),
  });
});

async function toolsMenu(name: string, item: string) {
  await go(page, `/channels/${ids.channelIds.tv}/programming`);
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  const menu = page.getByRole('menu');
  await menu.getByRole('menuitem').filter({ hasText: item }).hover();
  await page.getByRole('tooltip').waitFor();
  await shotRegion(page, name, {
    container: page.locator('main'),
    top: page.getByRole('heading', {
      name: 'Golden Age TV',
      includeHidden: true,
    }),
    bottom: menu,
  });
  await page.keyboard.press('Escape');
}

async function slotEditorShots(
  route: string,
  example: string,
  preview: string,
) {
  await go(page, route);
  const main = page.locator('main');
  await shotRegion(page, example, {
    container: main,
    top: main
      .getByText('Time Slots', { exact: true })
      .or(main.getByText('Slots', { exact: true }))
      .first(),
    until: main.getByText('Programming Preview', { exact: true }),
  });
  await shotRegion(page, preview, {
    container: main,
    top: main.getByText('Programming Preview', { exact: true }),
    until: page.getByText('Back to Programming'),
    maxHeight: 640,
  });
}

test('scheduling-tools-time_slots', async () => {
  await toolsMenu('scheduling-tools-time_slots', 'Time Slots...');
});

test('scheduling-tools-time_slots_example', async () => {
  await withChannel(
    'Golden Age TV',
    (channelId) =>
      slotEditorShots(
        `/channels/${channelId}/programming/time-slot-editor`,
        'scheduling-tools-time_slots_example',
        'scheduling-tools-time_slots_preview',
      ),
    timeSlots(ids, false),
  );
});

test('scheduling-tools-time_slots_exampleflex', async () => {
  await withChannel(
    'Golden Age TV',
    (channelId) =>
      slotEditorShots(
        `/channels/${channelId}/programming/time-slot-editor`,
        'scheduling-tools-time_slots_exampleflex',
        'scheduling-tools-time_slots_previewflex',
      ),
    timeSlots(ids, true),
  );
});

test('scheduling-tools-random_slots', async () => {
  await toolsMenu('scheduling-tools-random_slots', 'Slots Editor...');
});

test('scheduling-tools-random_slots_example', async () => {
  await withChannel(
    'Golden Age TV',
    (channelId) =>
      slotEditorShots(
        `/channels/${channelId}/programming/slot-editor`,
        'scheduling-tools-random_slots_example',
        'scheduling-tools-random_slots_preview',
      ),
    randomSlots(ids, false),
  );
});

test('slot-editor-dialog', async () => {
  await withChannel(
    'Golden Age TV',
    async (channelId) => {
      await go(page, `/channels/${channelId}/programming/slot-editor`);
      await page
        .getByRole('row')
        .filter({ hasText: 'The Beverly Hillbillies' })
        .getByRole('button')
        .first()
        .click();
      await shot(page.getByRole('dialog'), 'slot-editor-dialog');
      await page.keyboard.press('Escape');
    },
    randomSlots(ids, false),
  );
});

test('scheduling-tools-random_slots_example_weighted', async () => {
  await withChannel(
    'Golden Age TV',
    (channelId) =>
      slotEditorShots(
        `/channels/${channelId}/programming/slot-editor`,
        'scheduling-tools-random_slots_example_weighted',
        'scheduling-tools-random_slots_preview_weighted',
      ),
    randomSlots(ids, true),
  );
});

test('programming-shuffle', async () => {
  await go(page, `/channels/${ids.channelIds.tv}/programming`);
  await page
    .getByRole('button')
    .filter({ hasText: /^Sort$/ })
    .click();
  const menu = page.getByRole('menu');
  await menu
    .getByRole('menuitem')
    .filter({ hasText: 'Cyclic Shuffle' })
    .hover();
  await page.getByRole('tooltip').waitFor();
  await shotRegion(page, 'programming-shuffle', {
    container: page.locator('main'),
    top: page.getByRole('heading', {
      name: 'Golden Age TV',
      includeHidden: true,
    }),
    bottom: menu,
  });
  await page.keyboard.press('Escape');
});

test('programming-blockshuffle', async () => {
  await go(page, `/channels/${ids.channelIds.tv}/programming`);
  await page
    .getByRole('button')
    .filter({ hasText: /^Sort$/ })
    .click();
  await page.getByRole('menuitem').filter({ hasText: 'Block Shuffle' }).click();
  await page.mouse.move(0, 0);
  await shot(page.getByRole('dialog'), 'programming-blockshuffle');
  await page.keyboard.press('Escape');
});

test('design/tunarr-guide', async () => {
  await go(page, '/guide');
  await shot(page, 'design/tunarr-guide', { height: 640 });
});

test('design/tunarr-channels', async () => {
  await go(page, '/channels');
  await shot(page, 'design/tunarr-channels', { height: 600 });
});

test('docs/blog/posts/next/remote-streams', async () => {
  const existing = await api<{ result: { id: string }[] }>(
    'GET',
    '/remote-programs',
  );
  if (existing.result.length === 0) {
    await api('POST', '/remote-programs', {
      title: 'NASA TV Public Live',
      description: 'Live spaceflight and Earth views stream',
      streamUrl:
        'https://ntv1.akamaized.net/hls/live/2014075/NASA-NTV1-HLS/master.m3u8',
      provider: 'raw',
      durationBehavior: 'live',
      durationMs: 3_600_000,
    });
    await api('POST', '/remote-programs', {
      title: 'Classic Cartoon Reel Vol. 1',
      description: 'Public domain animated shorts compilation',
      streamUrl: 'https://streams.example.org/cartoons/reel-01.mp4',
      provider: 'raw',
      durationBehavior: 'finite',
      durationMs: 1_800_000,
    });
    await api('POST', '/remote-programs', {
      title: '24/7 Ambient Radio Stream',
      streamUrl: 'https://streams.example.org/ambient/live.m3u8',
      provider: 'raw',
      durationBehavior: 'live',
      durationMs: 7_200_000,
    });
  }
  await go(page, '/library/remote-sources');
  await shot(page.locator('main'), 'docs/blog/posts/next/remote-streams', {
    height: 520,
  });
});

test('docs/blog/posts/next/search-filters', async () => {
  await go(page, '/search');
  const filterInput = page.getByRole('textbox', { name: 'Filter' });
  await filterInput.fill(
    '(type = "movie" AND genre in ["Sci-Fi", "Drama"]) AND (release_year >= 1950 AND title != "Metropolis")',
  );
  await page.getByRole('button', { name: 'Format filter' }).click();
  await page.getByRole('button', { name: 'Restrict search fields' }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await shotRegion(page, 'docs/blog/posts/next/search-filters', {
    container: page.locator('main'),
    top: page.getByLabel('Keywords', { exact: true }),
    bottom: menu,
    padding: 16,
  });
  await page.keyboard.press('Escape');
});

test('docs/blog/posts/next/settings-general', async () => {
  await go(page, '/settings/general');
  await shot(page.locator('main'), 'docs/blog/posts/next/settings-general', {
    height: 620,
  });
});
