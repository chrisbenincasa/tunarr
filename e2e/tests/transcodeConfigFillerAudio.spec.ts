import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { SERVER_URL } from '../fixture/env.ts';
import { readFixtureIds } from './routes.ts';

// The transcode config's Filler Audio section must save both filler fields,
// show them again after a reload, and clear them when set back to Default.

test.describe.configure({ mode: 'serial' });

type SavedConfig = {
  audioVolumePercent: number;
  fillerAudioVolumePercent?: number | null;
  fillerAudioLoudnormConfig?: { i: number; lra: number; tp: number } | null;
};

const configId = () => readFixtureIds().transcodeConfigId;

// The filler selects' labels are not tied to their inputs, so the comboboxes
// have no accessible name. Find them through their form control instead.
const selectLabelled = (page: Page, label: string) =>
  page
    .locator('.MuiFormControl-root')
    .filter({ has: page.locator('label', { hasText: label }) })
    .getByRole('combobox');
const levelsSelect = (page: Page) =>
  selectLabelled(page, 'Filler Audio Levels');
const loudnormSelect = (page: Page) =>
  selectLabelled(page, 'Filler Loudness Normalization');
const volumeField = (page: Page) => page.getByLabel('Filler Audio Volume');
const targetField = (page: Page) => page.getByLabel('Filler Loudness Target');
const saveButton = (page: Page) =>
  page.getByRole('button', { name: 'Save', exact: true });

const open = async (page: Page) => {
  await page.goto(`/web/profiles/transcode/${configId()}`);
  await expect(levelsSelect(page)).toBeVisible();
};

const choose = async (
  page: Page,
  select: ReturnType<Page['getByRole']>,
  name: string,
) => {
  await select.click();
  await page.getByRole('option', { name, exact: true }).click();
};

const save = async (page: Page) => {
  const saved = page.waitForResponse(
    (res) =>
      res.request().method() === 'PUT' &&
      res.url().includes(`/api/transcode_configs/${configId()}`),
  );
  await saveButton(page).click();
  expect((await saved).ok()).toBe(true);
};

const savedConfig = async (page: Page) => {
  const res = await page.request.get(
    `${SERVER_URL}/api/transcode_configs/${configId()}`,
  );
  expect(res.ok()).toBe(true);
  return (await res.json()) as SavedConfig;
};

test('starts on Default with no filler fields saved', async ({ page }) => {
  await open(page);

  await expect(levelsSelect(page)).toHaveText('Default');
  await expect(volumeField(page)).toHaveCount(0);
  await expect(loudnormSelect(page)).toHaveCount(0);

  const config = await savedConfig(page);
  expect(config.fillerAudioVolumePercent ?? null).toBeNull();
  expect(config.fillerAudioLoudnormConfig ?? null).toBeNull();
});

test('Custom levels save and survive a reload', async ({ page }) => {
  await open(page);
  const { audioVolumePercent } = await savedConfig(page);

  await choose(page, levelsSelect(page), 'Custom');
  // Custom starts from the main volume.
  await expect(volumeField(page)).toHaveValue(String(audioVolumePercent));
  await volumeField(page).fill('60');

  await choose(page, loudnormSelect(page), 'Custom (loudnorm)');
  await expect(targetField(page)).toBeVisible();
  await targetField(page).fill('-30');

  await save(page);

  const config = await savedConfig(page);
  expect(config.fillerAudioVolumePercent).toBe(60);
  expect(config.fillerAudioLoudnormConfig?.i).toBe(-30);

  await page.reload();
  await expect(levelsSelect(page)).toHaveText('Custom');
  await expect(volumeField(page)).toHaveValue('60');
  await expect(loudnormSelect(page)).toHaveText('Custom (loudnorm)');
  await expect(targetField(page)).toHaveValue('-30');
});

test('Default clears both filler fields', async ({ page }) => {
  await open(page);
  await expect(levelsSelect(page)).toHaveText('Custom');

  await choose(page, levelsSelect(page), 'Default');
  await expect(volumeField(page)).toHaveCount(0);
  await save(page);

  const config = await savedConfig(page);
  expect(config.fillerAudioVolumePercent ?? null).toBeNull();
  expect(config.fillerAudioLoudnormConfig ?? null).toBeNull();

  await page.reload();
  await expect(levelsSelect(page)).toHaveText('Default');
  await expect(volumeField(page)).toHaveCount(0);
});

test('Reset Changes puts the filler selects back', async ({ page }) => {
  await open(page);
  await expect(levelsSelect(page)).toHaveText('Default');

  await choose(page, levelsSelect(page), 'Custom');
  await expect(volumeField(page)).toBeVisible();

  await page.getByRole('button', { name: 'Reset Changes' }).click();

  await expect(saveButton(page)).toBeDisabled();
  await expect(levelsSelect(page)).toHaveText('Default');
  await expect(volumeField(page)).toHaveCount(0);
});
