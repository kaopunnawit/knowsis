import { expect } from '@playwright/test';
import { test } from './fixtures.ts';

// The Knowsis App's window opens no tabs, so a deck or a case to try opens over the Studio, with a Close button
// (files.ts openPage; the website's new tab is case-studio.spec.ts's). The Studio module is loaded as the dev server
// serves it.
test('in the App a page to try covers the Studio until Close, and opens no tab', async ({ page }) => {
  await page.goto('/');
  const popups: string[] = [];
  page.on('popup', (popup) => popups.push(popup.url()));
  await page.evaluate(() => import(/* @vite-ignore */ '/src/files.ts').then((files: { openPage(url: string): void }) => files.openPage('/lecture-kit.html')));
  const over = page.locator('dialog.page-over[open]');
  await expect(over.locator('iframe')).toHaveAttribute('src', '/lecture-kit.html');
  await expect(page.frameLocator('dialog.page-over iframe').locator('body')).not.toBeEmpty();
  const box = await over.boundingBox();
  expect(box && [box.width, box.height]).toEqual([1280, 860]);
  await over.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog.page-over')).toHaveCount(0);
  expect(popups).toEqual([]);
});
