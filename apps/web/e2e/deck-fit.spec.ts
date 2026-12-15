import { expect } from '@playwright/test';
import { test } from './fixtures.ts';

test.setTimeout(120_000);

// WebKit (Safari, and the window of the Knowsis App on a Mac) never draws text below 9 px, so CSS `zoom` stops shrinking
// a card at about 0.8 and the page overflows. The Tutor PDF of the long deck needs 0.645 on one card. This runs in
// Chromium and in WebKit; only a WebKit that enforces the floor can fail on the overflow, so the zoom check holds the
// cause for every engine.
test('the long Tutor deck fits every page without CSS zoom, though one card must shrink below 0.8', async ({ page }) => {
  await page.goto('e2e/deck/fixture.html?view=tutor-pdf&deck=long');
  await expect(page.locator('html')).toHaveAttribute('data-fitted', '1', { timeout: 60_000 });

  const zooms = (await page.locator('[data-zoom]').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-zoom'))))).sort();
  expect(zooms[0]).toBeLessThan(0.8);
  await expect(page.locator('[data-overflow]')).toHaveCount(0);
  await expect(page.locator('html[data-unsettled]')).toHaveCount(0);
  await expect(page.locator('.pg [style*="zoom"]')).toHaveCount(0);
});
