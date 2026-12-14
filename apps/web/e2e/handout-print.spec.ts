import { expect } from '@playwright/test';
import { DECK, anthropicRouter, connect, deckPdf, geminiRouter, test } from './fixtures.ts';

test.setTimeout(90_000);

test('prints the handout at A4 size whatever the screen width, once the high-severity flag is decided, with or without a preview first', async ({ page, browser }) => {
  // Every frame's print() records what it would have printed instead of opening the dialog.
  await page.addInitScript(() => {
    window.print = () => {
      const doc = document.documentElement;
      (window.top as unknown as { printed: unknown[] }).printed ??= [];
      (window.top as unknown as { printed: unknown[] }).printed.push({
        zoom: doc.style.zoom,
        pages: doc.querySelectorAll('section.page').length,
        fitted: doc.querySelectorAll('section.page[data-fit]').length,
      });
    };
  });
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).' }));

  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  const print = page.getByRole('button', { name: 'Print to PDF' });
  // The built handout offers its PDF beside Preview pages, before anyone has previewed it.
  await expect(page.getByRole('button', { name: 'Preview pages' })).toBeVisible({ timeout: 60_000 });
  await expect(print).toBeDisabled();
  await expect(print).toHaveAttribute('title', 'Review the high-severity flags first');

  await page.getByRole('link', { name: 'Review 1 flag' }).click();
  await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await expect(page.locator('.flag').first()).toContainText('Approved');
  await page.goBack();

  // The cover, three topic pages and the Summary page.
  const pages = 5;
  const printed = () => page.evaluate(() => (window as unknown as { printed?: unknown[] }).printed);
  await expect(print).toBeEnabled();
  await print.click();
  await expect.poll(printed).toEqual([{ zoom: '', pages, fitted: pages }]);

  await page.getByRole('button', { name: 'Preview pages' }).click();
  await expect(page.frameLocator('iframe.preview').locator('section.page')).toHaveCount(pages);
  await print.click();
  await expect.poll(printed).toEqual([{ zoom: '', pages, fitted: pages }, { zoom: '', pages, fitted: pages }]);
});
