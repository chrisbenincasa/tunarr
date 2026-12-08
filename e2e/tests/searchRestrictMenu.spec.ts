import { expect, test } from '@playwright/test';

test('search field restrict menu opens cleanly and toggles defaults', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto('/web/search');

  const keywordsInput = page.getByLabel('Keywords');
  await keywordsInput.fill('matrix');
  await keywordsInput.press('Enter');

  await page.getByRole('button', { name: 'Restrict search fields' }).click();

  await expect(page.getByRole('checkbox', { name: 'Title' })).toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: 'Show / Artist' }),
  ).toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: 'Season / Album' }),
  ).toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: 'Cast & Crew' }),
  ).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Tagline' })).toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: 'Summary' }),
  ).not.toBeChecked();

  await page.getByRole('checkbox', { name: 'Summary' }).check();
  await expect(page.getByRole('checkbox', { name: 'Summary' })).toBeChecked();
  await expect(keywordsInput).toHaveValue('matrix');

  await page.getByRole('menuitem', { name: 'Reset' }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Summary' }),
  ).not.toBeChecked();
  await expect(keywordsInput).toHaveValue('matrix');

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
