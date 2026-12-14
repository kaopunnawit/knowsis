import { type Browser, type Page, expect } from '@playwright/test';
import { connect, longDeckPdf, openMenu, silenceModels, spotKeyPdf, storedFiles, test } from './fixtures.ts';

test.setTimeout(120_000);

// Stop while PDFs are read into a new Job (#421). The Job is saved only after every PDF is read, so a stopped read makes
// no Job; the pages it already stored go with it. The long deck takes a few seconds to draw: time enough to press Stop.
const STOPPED = 'Stopped. No Job was made from the file being read, and nothing of it was kept.';
const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/pdf', buffer });

/** A small PDF that is read in a moment. */
async function smallPdf(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent('<style>body{font:20pt Arial}section{height:100vh;break-after:page}</style><section><h1>Heme</h1></section><section><h1>Anemia</h1></section>');
  const bytes = await page.pdf({ format: 'A4' });
  await page.close();
  return bytes;
}

/** Every Job of every kind the Library lists. */
async function noJobs(page: Page) {
  await page.goto('#/library');
  await expect(page.getByText('No Jobs in this browser yet.')).toBeVisible();
}

/** Presses Stop once the first PDF's pages are stored, so the second is the one that is stopped; nothing is left after it. */
async function stopSecondRead(page: Page) {
  await expect.poll(() => storedFiles(page), { timeout: 60_000 }).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Stop reading the files' }).click();
  const said = page.getByRole('status').filter({ hasText: /^Stopped/ });
  await expect(said).toHaveText(STOPPED);
  await expect(said).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => storedFiles(page)).toBe(0);
  await noJobs(page);
}

test('Stop while the files of a new deck are read makes no deck and keeps none of its pages', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('GI I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles([pdf('Small.pdf', await smallPdf(browser)), pdf('Long.pdf', await longDeckPdf(browser))]);
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.getByRole('button', { name: 'Pause reading the files' })).toHaveCount(0);
  await stopSecondRead(page);
});

test('Stop while the files of a new case are read makes no case and keeps none of its pages', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/case');
  await page.getByLabel('Course or activity').fill('GI I');
  await page.getByLabel('Case text (verbatim)').fill('A man with a cold leg.');
  await page.getByLabel('Course files (PDF)').setInputFiles([pdf('Small.pdf', await smallPdf(browser)), pdf('Long.pdf', await longDeckPdf(browser))]);
  await page.getByRole('button', { name: 'Build the case' }).click();
  await stopSecondRead(page);
});

test('Stop while the handouts of a new spot test are read makes no spot test and keeps none of its pages', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/spot');
  await page.getByLabel('Answer key (PDF, one station a page)').setInputFiles(pdf('Key.pdf', await spotKeyPdf(browser)));
  await page.getByLabel('Title').fill('Mock spot');
  await page.getByLabel('Course').fill('NS I');
  await page.getByLabel('Lecture handouts (PDF)').setInputFiles([pdf('Small.pdf', await smallPdf(browser)), pdf('Long.pdf', await longDeckPdf(browser))]);
  await page.getByLabel('Chapters, one a line').fill('Heme\nGI');
  await page.getByRole('button', { name: 'Build the test' }).click();
  await stopSecondRead(page);
});

test('Stop while a lecture is read makes no handout, and the person can start it again', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(pdf('13 GI Secretion.pdf', await longDeckPdf(browser)));
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Rendering page/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Stop reading the lecture' }).click();
  const said = page.getByRole('status').filter({ hasText: /^Stopped/ });
  await expect(said).toHaveText(STOPPED);
  await expect(said).toBeFocused();
  await expect(page.getByRole('button', { name: 'Start the handout' })).toBeEnabled();
  await expect.poll(() => storedFiles(page)).toBe(0);
  await noJobs(page);
  await openMenu(page);
  await expect(page.getByRole('navigation', { name: 'Recent' })).toHaveCount(0);
});

test('Stop while a block of lectures is queued keeps the handouts already read, runs nothing, and reads no further PDF', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/handout');
  const files = [pdf('01 Small.pdf', await smallPdf(browser)), pdf('02 Long.pdf', await longDeckPdf(browser)), pdf('03 Small.pdf', await smallPdf(browser))];
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(files);
  await page.getByRole('button', { name: 'Queue 3 handouts' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^2 of 3: Rendering page/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Stop reading the lecture' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Stopped/ })).toHaveText(STOPPED);

  // The first lecture is a whole Job, queued; the long one and the third were never made.
  await page.goto('#/library');
  await expect(page.locator('.row').filter({ hasText: '01 Small' })).toContainText('Queued');
  await expect(page.locator('.row').filter({ hasText: '02 Long' })).toHaveCount(0);
  await expect(page.locator('.row').filter({ hasText: '03 Small' })).toHaveCount(0);
});
