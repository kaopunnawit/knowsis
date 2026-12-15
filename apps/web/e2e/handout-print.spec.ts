import { type Browser, type Page, expect } from '@playwright/test';
import { DECK, anthropicRouter, connect, deckPdf, geminiRouter, test } from './fixtures.ts';
import { openWebPage, picturesLoaded } from './web-page.ts';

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

/** Opens the handout screen with the models answering and every frame's print() recording the lecture file named on the cover of what it would have printed. */
async function openHandouts(page: Page) {
  await page.addInitScript(() => {
    window.print = () => {
      (window.top as unknown as { printed: string[] }).printed ??= [];
      (window.top as unknown as { printed: string[] }).printed.push(/Source: (.*?) \(/.exec(document.body.textContent ?? '')?.[1] ?? '');
    };
  });
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter());
  await page.goto('#/handout');
  return () => page.evaluate(() => (window as unknown as { printed?: string[] }).printed ?? []);
}

/** Makes a handout from the lecture PDF `name` and waits until it is built and nothing holds its printing back. */
async function makeHandout(page: Page, browser: Browser, name: string) {
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeEnabled({ timeout: 60_000 });
}

test('a second handout shows its own pages and prints its own pages, not the previewed one', async ({ page, browser }) => {
  const printed = await openHandouts(page);
  await makeHandout(page, browser, 'Heme alpha');
  await page.getByRole('button', { name: 'Preview pages' }).click();
  await expect(page.locator('iframe.preview')).toHaveAttribute('srcdoc', /Heme alpha/);

  await page.getByRole('button', { name: 'New handout' }).click();
  await makeHandout(page, browser, 'Heme beta');
  await expect(page.getByRole('button', { name: 'Preview pages' })).toBeVisible();
  await expect(page.locator('iframe.preview')).toHaveCount(0);

  await page.getByRole('button', { name: 'Print to PDF' }).click();
  await expect.poll(printed).toEqual(['Heme beta.pdf']);
});

test('a second click on Print while the first is preparing prints once', async ({ page, browser }) => {
  const printed = await openHandouts(page);
  await makeHandout(page, browser, 'Heme alpha');
  await page.getByRole('button', { name: 'Print to PDF' }).dblclick();
  await expect.poll(printed).toHaveLength(1);
  // A second print would come within moments of the first, as both frames lay out together.
  await page.waitForTimeout(1000);
  expect(await printed()).toHaveLength(1);
  // Once the first is handed to the browser, Print is there again.
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeEnabled();
});

test('downloads the handout as one web page file beside Print to PDF, locked and unlocked with it', async ({ page, browser }) => {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).' }));
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  const web = page.getByRole('button', { name: 'Download web page' });
  await expect(page.getByRole('button', { name: 'Preview pages' })).toBeVisible({ timeout: 60_000 });
  await expect(web).toBeDisabled();
  await expect(web).toHaveAttribute('title', 'Review the high-severity flags first');
  await expect(page.getByText('holds the lecturers’ slides')).toBeVisible();

  await page.getByRole('link', { name: 'Review 1 flag' }).click();
  await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await expect(page.locator('.flag').first()).toContainText('Approved');
  await page.goBack();
  await expect(web).toBeEnabled();

  const [download] = await Promise.all([page.waitForEvent('download'), web.click()]);
  expect(download.suggestedFilename()).toBe('heme-metabolism-handout.html');
  const { page: opened } = await openWebPage(download, browser);
  // The cover, three topic pages and the Summary, with the slides drawn inside the file.
  await expect(opened.locator('section.page')).toHaveCount(5);
  await expect(opened.locator('body')).toContainText('Heme metabolism');
  // It is the study page of the published site: tape targets hidden until tapped.
  await expect(opened.locator('.cz').first()).toBeAttached();
  expect(await picturesLoaded(opened)).toBe(true);
  await opened.close();
});

test('says which slide is missing from this browser and saves no web page rather than one with empty slide boxes', async ({ page, browser }) => {
  await openHandouts(page);
  await makeHandout(page, browser, 'Heme alpha');
  const saved: string[] = [];
  page.on('download', (download) => saved.push(download.suggestedFilename()));
  await page.evaluate(async () => {
    const jobs = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await jobs.discardFiles((await jobs.listJobs())[0]!.id);
  });
  const web = page.getByRole('button', { name: 'Download web page' });
  await web.click();
  await expect(page.getByRole('alert')).toHaveText('Page 2 of Heme alpha.pdf is missing from this browser, so no web page was saved. Start the handout again.');
  await expect(web).toBeEnabled();
  expect(saved).toEqual([]);
});
