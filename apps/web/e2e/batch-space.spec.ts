import { type Page, expect } from '@playwright/test';
import { connect, deckPdf, silenceModels, storedKeys, test } from './fixtures.ts';

test.setTimeout(180_000);

// A block of lecture PDFs that the browser has no room for: refused before it is read, or named when storing gives out.
const MB = 1_000_000;
const pdfs = (buffer: Buffer, count: number) => Array.from({ length: count }, (_, i) => ({ name: `lecture-${String(i + 1).padStart(2, '0')}.pdf`, mimeType: 'application/pdf', buffer }));
const STOPPED = 'Stopped. No Job was made from the file being read, and nothing of it was kept.';
const OUT_OF_SPACE = 'This browser is out of space for Knowsis. Delete Jobs in the Library, or free disk space, then try again.';

/** Forces the room this origin's IndexedDB has, as Chrome's DevTools do: a write past it fails with a QuotaExceededError. */
async function forceQuota(page: Page, bytes: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize: bytes });
}

/** The Job ids the Library holds, and the Job id each stored file's key names: a file whose Job is not saved is an orphan. */
async function jobsAndOrphans(page: Page) {
  const jobs = await page.evaluate(async () => (await (await import(/* @vite-ignore */ '/knowsis/src/jobs.ts')).listJobs()).map((j: { id: string; source: { name: string } }) => [j.id, j.source.name]));
  const ids = new Set(jobs.map(([id]: string[]) => id));
  return { names: jobs.map(([, name]: string[]) => name).sort(), orphans: (await storedKeys(page)).filter((key) => !ids.has(key.split(':')[1]!)) };
}

test('a block that will not fit queues nothing and says so; with room it queues', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  // Chrome's estimate() does not follow a forced quota, so what the browser says is left is set here.
  await page.addInitScript(() => {
    const room = { left: 1, asked: 0 };
    Object.assign(window, { room });
    navigator.storage.estimate = async () => ({ quota: 100_000_000 + room.left, usage: 100_000_000 });
    navigator.storage.persist = async () => (room.asked++, false);
  });
  const pdf = await deckPdf(browser);
  await page.goto('#/handout');

  // How big a deck's PDF is depends on the machine's fonts, so the browser has a byte left, and the sentence names about how much the block needs.
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(pdfs(pdf, 12));
  await page.getByRole('button', { name: 'Queue 12 handouts' }).click();
  await expect(page.getByRole('alert')).toHaveText(/^Knowsis needs about \d+ MB to read these files, but this browser has only 0 MB left for it, so nothing was read\. Delete Jobs in the Library, free disk space, or queue fewer PDFs at a time, then try again\.$/);
  expect(await storedKeys(page)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { room: { asked: number } }).room.asked)).toBe(1);
  await page.goto('#/library');
  await expect(page.getByText('No Jobs in this browser yet.')).toBeVisible();

  // The same block with room goes in as it always has.
  await page.evaluate(() => Object.assign((window as unknown as { room: object }).room, { left: 100_000_000 }));
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(pdfs(pdf, 3));
  await page.getByRole('button', { name: 'Queue 3 handouts' }).click();
  await expect(page.getByText('Batch of 3 handouts')).toBeVisible({ timeout: 60_000 });
  expect(await jobsAndOrphans(page)).toEqual({ names: ['lecture-01.pdf', 'lecture-02.pdf', 'lecture-03.pdf'], orphans: [] });
});

test('a second click on Queue while the size check runs queues the block once', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  // A browser that takes its time to say what is left.
  await page.addInitScript(() => {
    navigator.storage.estimate = async () => (await new Promise((later) => setTimeout(later, 300)), { quota: 1_000_000_000, usage: 0 });
  });
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(pdfs(await deckPdf(browser), 3));
  await page.getByRole('button', { name: 'Queue 3 handouts' }).dblclick();
  await expect(page.getByText('Batch of 3 handouts').first()).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => jobsAndOrphans(page)).toEqual({ names: ['lecture-01.pdf', 'lecture-02.pdf', 'lecture-03.pdf'], orphans: [] });
});

test('while the files of a block are slow to open, the screen says so and Stop works from the click, and a Stop leaves nothing', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  // A synced or cold folder: each file's first read takes 1.5 s, so counting the pages of 6 PDFs takes 9 s.
  await page.addInitScript(() => {
    const seen = new WeakSet<Blob>();
    const arrayBuffer = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      if (!seen.has(this)) {
        seen.add(this);
        await new Promise((later) => setTimeout(later, 1500));
      }
      return arrayBuffer.call(this);
    };
  });
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(pdfs(await deckPdf(browser), 6));
  const queue = page.getByRole('button', { name: 'Queue 6 handouts' });
  await queue.click();
  // Not nine seconds of an empty screen: the block's status and Stop are there from the click, and a second click has nothing to press.
  await expect(page.getByRole('status').filter({ hasText: /^Counting the pages of 6 PDFs/ })).toBeVisible({ timeout: 1000 });
  await expect(queue).toBeDisabled();
  await page.getByRole('button', { name: 'Stop reading the lecture' }).click();
  // Stop ends the count at the file in hand, not after the sixth.
  await expect(page.getByRole('status').filter({ hasText: /^Stopped/ })).toHaveText(STOPPED, { timeout: 3000 });
  await expect(queue).toBeEnabled();
  expect(await jobsAndOrphans(page)).toEqual({ names: [], orphans: [] });
  expect(await storedKeys(page)).toEqual([]);
  expect(await page.evaluate(async () => (await navigator.locks.query()).held)).toEqual([]);
  await expect.poll(() => page.workers().length).toBe(0);
});

test('the page count the room check rests on: a deck counts its pages, a file that is not a PDF counts as unknown without stopping the others, and no worker is left', async ({ page }) => {
  await page.goto('#/handout');
  // The sample decks have 11 and 10 pages (samples.spec.ts). The page's own pdf.js counts them, not a stand-in.
  const counts = await page.evaluate(async () => {
    const { countPages } = await import(/* @vite-ignore */ '/knowsis/src/pdf.ts');
    const { SAMPLES, loadSample } = await import(/* @vite-ignore */ '/knowsis/src/samples.ts');
    const [cellular, cardiac] = await Promise.all([loadSample(SAMPLES[0]), loadSample(SAMPLES[1])]);
    return countPages([cellular, new File(['not a PDF'], 'notes.pdf'), cardiac]);
  });
  expect(counts).toEqual([11, undefined, 10]);
  await expect.poll(() => page.workers().length).toBe(0);
});

test('storage that gives out while a block is read names the cause, keeps the PDFs read before, and leaves no file without a Job', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  const pdf = await deckPdf(browser);
  await page.goto('#/handout');
  // A deck of 8 pages stores about half a MB here, so the first fits and the second does not.
  await forceQuota(page, 1 * MB);
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(pdfs(pdf, 5));
  await page.getByRole('button', { name: 'Queue 5 handouts' }).click();

  const alert = page.getByRole('alert');
  await expect(alert).toContainText(OUT_OF_SPACE, { timeout: 90_000 });
  const { names, orphans } = await jobsAndOrphans(page);
  expect(orphans).toEqual([]);
  expect(names.length).toBeGreaterThan(0);
  expect(names.length).toBeLessThan(5);
  const lost = pdfs(pdf, 5).slice(names.length).map((file, i) => `${file.name} (${i ? 'not read' : OUT_OF_SPACE})`);
  await expect(alert).toHaveText(`Not queued, because the PDF could not be read: ${lost.join('; ')}`);
  expect(names).toEqual(pdfs(pdf, names.length).map((file) => file.name));
});

test('a lecture that cannot be stored shows the cause, and keeps nothing', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/handout');
  await forceQuota(page, 0.1 * MB);
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(pdfs(await deckPdf(browser), 1));
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('alert')).toHaveText(OUT_OF_SPACE);
  expect(await jobsAndOrphans(page)).toEqual({ names: [], orphans: [] });
});
