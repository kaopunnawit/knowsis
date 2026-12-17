import { expect } from '@playwright/test';
import { DECK, anthropicRouter, connect, deckPdf, geminiRouter, test } from './fixtures.ts';

test.setTimeout(90_000);

// In the Knowsis App's window on a Mac, which prints no page in a frame, the App makes the PDF (POST /pdf). Where it
// makes none (the Windows window, a browser at the App's address), /pdf answers 404 and the print dialog opens.
test('in the App a PDF the App makes downloads under the page name, and where it makes none the print dialog opens', async ({ page, browser }) => {
  await page.addInitScript(() => {
    window.print = () => {
      (window.top as unknown as { printed: number }).printed = ((window.top as unknown as { printed?: number }).printed ?? 0) + 1;
    };
  });
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter());
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  const print = page.getByRole('button', { name: 'Print to PDF' });
  await expect(print).toBeEnabled({ timeout: 60_000 });
  const printed = () => page.evaluate(() => (window as unknown as { printed?: number }).printed ?? 0);

  // No maker: the App's 404.
  await page.route('**/pdf', (route) => route.fulfill({ status: 404, json: { detail: 'This Knowsis App makes no PDF: the browser\'s print dialog does.' } }));
  await print.click();
  await expect.poll(printed).toBe(1);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // The Mac window's maker: the page goes to the App without its scripts, and its PDF downloads.
  const sent: string[] = [];
  await page.unroute('**/pdf');
  await page.route('**/pdf', (route) => {
    sent.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.7 made by the App' });
  });
  const [download] = await Promise.all([page.waitForEvent('download'), print.click()]);
  expect(download.suggestedFilename()).toMatch(/^Heme metabolism.*\.pdf$/);
  expect(await (await download.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString())).toBe('%PDF-1.7 made by the App');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatch(/^<!doctype html><html/);
  expect(sent[0]).not.toContain('<script');
  expect(await printed()).toBe(1);
});
