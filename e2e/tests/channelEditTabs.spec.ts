import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { readFixtureIds } from './routes.ts';

// Channel edit keeps tab state local so switching tabs never changes the URL
// or triggers the unsaved-changes prompt.

const channelId = (index: number) => {
  const id = readFixtureIds().channelIds[index];
  if (id === undefined) {
    throw new Error(`Fixture needs at least ${index + 1} channels`);
  }
  return id;
};

const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true });

test('switching tabs with unsaved changes does not ask to discard them', async ({
  page,
}) => {
  await page.goto(`/web/channels/${channelId(0)}/edit`);
  await page.getByLabel('Channel Name').fill('Renamed');

  await tab(page, 'Guide').click();

  await expect(page.getByText('You have unsaved changes!')).toBeHidden();
  await expect(page.getByRole('status')).toHaveText('1 unsaved change');
});

test('an error on a hidden tab marks that tab and blocks Save', async ({
  page,
}) => {
  await page.goto(`/web/channels/${channelId(0)}/edit`);
  const name = page.getByLabel('Channel Name');
  await name.fill('');
  await expect(page.getByText('Channel name is required')).toBeVisible();

  await tab(page, 'Guide').click();
  await expect(name).toBeHidden();

  await expect(
    tab(page, 'General has an error').getByRole('img', {
      name: 'has an error',
    }),
  ).toBeVisible();
  await expect(page.getByText('Fix 1 error to save.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
});
