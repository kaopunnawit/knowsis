import { readFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { CORS, DECK, anthropicRouter, claudeJson, connect, deckPdf, geminiRouter, lookAround, paperPdf, silenceModels, spotKeyPdf, storedKeys, test } from './fixtures.ts';

test.setTimeout(240_000);

// The past papers picked for a block of lectures are drawn and stored once. The first Job of the block holds them and the
// other Jobs name it, so deleting, exporting and importing a Job each keep every Job whole.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const AIP = { stem: 'Which enzyme is deficient in acute intermittent porphyria?', options: ['ALA synthase', 'ALA dehydratase', 'Porphobilinogen deaminase', 'Uroporphyrinogen decarboxylase', 'Ferrochelatase'] };
const NAMES = Array.from({ length: 12 }, (_, i) => `lecture-${String(i + 1).padStart(2, '0')}`);
const decks = (buffer: Buffer, names = NAMES) => names.map((name) => ({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer }));
const row = (page: Page, name: string) => page.locator('.row').filter({ has: page.getByText(name, { exact: true }) });

/** The papers of a course folder: two typed papers, a spot-test key with stations, a photo of a key, and a file no page can be drawn from. */
async function papers(browser: Parameters<typeof deckPdf>[0]) {
  return [
    { name: 'AC72 Heme MCQs.pdf', mimeType: 'application/pdf', buffer: await paperPdf(browser, 'AC Heme MCQs MDCU72', [{ n: 7, ...AIP }]) },
    { name: 'AC70 Heme MCQs.pdf', mimeType: 'application/pdf', buffer: await paperPdf(browser, 'AC Heme MCQs MDCU70', [{ n: 15, ...AIP }]) },
    { name: 'AC79 spot test key.pdf', mimeType: 'application/pdf', buffer: await spotKeyPdf(browser) },
    { name: 'AC72 key.png', mimeType: 'image/png', buffer: PNG },
    { name: 'Hematology recall.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('PK') },
  ];
}

/** Every saved handout, oldest first, with the id its papers are stored under and the files it names. */
const handouts = (page: Page) =>
  page.evaluate(async () => {
    const { listJobs } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const { fileKeys } = await import(/* @vite-ignore */ '/knowsis/src/job-zip.ts');
    const jobs = (await listJobs()).sort((a: { createdAt: string }, b: { createdAt: string }) => a.createdAt.localeCompare(b.createdAt));
    return jobs.map((j: { id: string; title: string; papersAt?: string }) => ({ id: j.id, title: j.title, papersAt: j.papersAt, keys: fileKeys(j) as string[] }));
  });
const paperKeys = (keys: string[]) => keys.filter((key) => /^(paper|spot):/.test(key)).sort();

async function exportZip(page: Page, name: string) {
  await page.goto('#/library');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: `Export ZIP of ${name}` }).click();
  const path = test.info().outputPath(`${name}-${Date.now()}.knowsis.zip`);
  await (await saved).saveAs(path);
  return { path, entries: unzipSync(readFileSync(path)) };
}

test('12 lectures and a paper folder store each paper page once, and deleting, exporting and importing a Job keep every Job whole', async ({ page, browser, context }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(decks(await deckPdf(browser)));
  await page.getByLabel('Choose files', { exact: true }).setInputFiles(await papers(browser));
  await page.getByRole('button', { name: 'Queue 12 handouts' }).click();
  await expect(page.getByText('Batch of 12 handouts')).toBeVisible({ timeout: 150_000 });

  // The first Job holds the papers. The other eleven name it, and no paper page is stored twice.
  const all = await handouts(page);
  const [holder, ...rest] = all;
  expect(all.map((j) => j.title)).toEqual(NAMES);
  expect(holder!.papersAt).toBeUndefined();
  expect(rest.map((j) => j.papersAt)).toEqual(rest.map(() => holder!.id));
  const held = paperKeys(holder!.keys);
  expect(held.length).toBeGreaterThan(5);
  expect(held.every((key) => key.split(':')[1] === holder!.id)).toBe(true);
  for (const job of rest) expect(paperKeys(job.keys)).toEqual(held);
  const stored = await storedKeys(page);
  expect(paperKeys(stored)).toEqual(held);
  expect([...stored].sort()).toEqual([...new Set(all.flatMap((j) => j.keys))].sort());

  // Deleting a Job that is not the holder takes its own pages and leaves the papers.
  const gone = rest[3]!;
  await page.goto('#/library');
  await page.getByRole('button', { name: `Delete ${gone.title}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(row(page, gone.title)).toHaveCount(0);
  const after = await storedKeys(page);
  expect(after.filter((key) => key.includes(`:${gone.id}`) || key === `pdf:${gone.id}`)).toEqual([]);
  expect(paperKeys(after)).toEqual(held);

  // Export ZIP of a Job that is not the holder holds its papers under its own id, so it opens anywhere.
  const sent = rest[4]!;
  const { path, entries } = await exportZip(page, sent.title);
  const names = Object.keys(entries);
  expect(names.filter((name) => name.startsWith('files/paper/') || name.startsWith('files/spot/')).sort()).toEqual(held.map((key) => `files/${key.replace(`:${holder!.id}:`, `:${sent.id}:`).replaceAll(':', '/')}`).sort());
  expect(names.some((name) => name.includes(holder!.id))).toBe(false);
  expect(JSON.parse(strFromU8(entries['job.json']!)).job).not.toHaveProperty('papersAt');

  // A fresh browser imports it as a Job that holds its own papers.
  const other = await (await browser.newContext({ baseURL: test.info().project.use.baseURL!, viewport: test.info().project.use.viewport ?? null })).newPage();
  await lookAround(other.context());
  await other.goto('#/library');
  await other.getByLabel('Import ZIP').setInputFiles(path);
  await expect(other.getByRole('status')).toHaveText(`Imported the handout "${sent.title}".`);
  const [imported] = await handouts(other);
  expect(imported!.papersAt).toBeUndefined();
  expect(paperKeys(imported!.keys)).toEqual(held.map((key) => key.replace(`:${holder!.id}:`, `:${sent.id}:`)).sort());
  expect([...(await storedKeys(other))].sort()).toEqual([...imported!.keys].sort());
  await other.context().close();

  // Deleting the holder keeps the papers for the Jobs left, and the last Job to go takes them. The silenced model holds the
  // first Job in its run, and a Job in a run is not deleted, so the tab starts over.
  await page.reload();
  await page.getByRole('button', { name: `Delete ${holder!.title}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(row(page, holder!.title)).toHaveCount(0);
  const kept = await storedKeys(page);
  expect(kept.filter((key) => key === `pdf:${holder!.id}` || key.startsWith(`full:${holder!.id}:`))).toEqual([]);
  expect(paperKeys(kept)).toEqual(held);
  const last = await page.evaluate(async () => {
    const { listAllJobs, deleteJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const jobs = await listAllJobs();
    for (const job of jobs.slice(0, -1)) await deleteJob(job);
    return (await listAllJobs()).length;
  });
  expect(last).toBe(1);
  expect(paperKeys(await storedKeys(page))).toEqual(held);
  await page.evaluate(async () => {
    const { listAllJobs, deleteJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    for (const job of await listAllJobs()) await deleteJob(job);
  });
  expect(await storedKeys(page)).toEqual([]);
  void context;
});

/** Queues `count` lectures with a photo of a key as their only paper, and waits until each Job waits for its topic plan. */
async function queueKeyBlock(page: Page, browser: Parameters<typeof deckPdf>[0], count: number, whileRead?: () => Promise<void>) {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).' }));
  // The photo of a key has no text, so the Past-paper pool Stage asks for its stored page picture.
  await page.route('https://api.anthropic.com/**', (route) =>
    route.request().postData()?.includes('You read one past-paper (AC) file') ? route.fulfill({ json: claudeJson({ items: [] }), headers: CORS }) : route.fallback());
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(decks(await deckPdf(browser), NAMES.slice(0, count)));
  await page.getByLabel('Choose files', { exact: true }).setInputFiles({ name: 'AC72 key.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: `Queue ${count} handouts` }).click();
  await whileRead?.();
  await expect(page.getByText('Waiting for you to approve the topic plan')).toHaveCount(count, { timeout: 120_000 });
}

/** The Job asks for its topic plan to be approved, and its Past-paper pool Stage then reads the stored picture of the key. */
async function approveAndRead(page: Page, name: string) {
  await page.getByRole('button', { name: `Approve the topic plan of ${name}` }).click();
  await expect(row(page, name)).toContainText('Waiting for you to review 1 flag', { timeout: 120_000 });
}

test('a Job that names the first Job of its block for its papers reads them, and so does the first Job', async ({ page, browser }) => {
  await queueKeyBlock(page, browser, 3);
  expect((await handouts(page)).map((j) => j.papersAt === undefined)).toEqual([true, false, false]);

  // lecture-02 does not hold the picture of its key; lecture-01 does.
  for (const name of ['lecture-02', 'lecture-01']) await approveAndRead(page, name);
});

test('the first Job of a block is not deleted while the block is still being read, so every Job reads its papers', async ({ page, browser }) => {
  const count = 4;
  await queueKeyBlock(page, browser, count, async () => {
    // The moment the first Job is saved, as quickly as the Library's Delete could reach it.
    const refused = await page.evaluate(async () => {
      const { listAllJobs, deleteJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
      for (;;) {
        const saved = (await listAllJobs()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (saved.length) {
          const result = await deleteJob(saved[0]!);
          return { saved: saved.length, result: typeof result === 'function' ? 'deleted' : result };
        }
        await new Promise((later) => setTimeout(later, 5));
      }
    });
    // Later PDFs were still unread, and the Library answers as it does for a Job that is running.
    expect(refused.result).toBe('running');
    expect(refused.saved).toBeLessThan(count);
  });
  const [holder, ...rest] = await handouts(page);
  expect(rest.map((j) => j.papersAt)).toEqual(rest.map(() => holder!.id));
  expect(paperKeys(holder!.keys).length).toBeGreaterThan(0);
  expect(paperKeys(await storedKeys(page))).toEqual(paperKeys(holder!.keys));

  // Every Job of the block, the holder and each later one, reads the picture of its key.
  for (const name of NAMES.slice(0, count)) await approveAndRead(page, name);
});

/** Each page takes `ms` to encode, so a block is still being read for seconds after its first Job is saved. */
const slowPages = (page: Page, ms: number) =>
  page.addInitScript((delay) => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      setTimeout(() => toBlob.apply(this, args), delay);
    };
  }, ms);

/** The id of the Job saved under `title`, once it is saved. */
const savedAs = (page: Page, title: string) =>
  page.evaluate(async (name) => {
    const { listAllJobs } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    for (;;) {
      const saved = (await listAllJobs()).find((j) => j.kind === 'handout' && j.title === name);
      if (saved) return saved.id;
      await new Promise((later) => setTimeout(later, 5));
    }
  }, title);

const STILL_READ = 'is in a block that is still being read, in this tab or another.';

test('the first Job of a block says its block is still being read, in the Library’s Delete answer and on its own screen', async ({ page, browser }) => {
  await slowPages(page, 150);
  const status = page.locator('.inset[role=status]');
  await queueKeyBlock(page, browser, 3, async () => {
    const holder = await savedAs(page, 'lecture-01');
    await page.goto('#/library');
    await page.getByRole('button', { name: 'Delete lecture-01' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(status).toHaveText(`The handout “lecture-01” ${STILL_READ} Delete it when the block is read.`);
    await page.goto(`#/handout?job=${holder}`);
    await page.getByRole('button', { name: /^Continue:/ }).click();
    await expect(status).toHaveText(`This handout ${STILL_READ} Wait until the block is read, then try again.`);
  });
});

test('a Job another tab runs while its block is still being read is told it is running, not that its block is being read', async ({ page, browser, context }) => {
  await slowPages(page, 400);
  const status = page.locator('.inset[role=status]');
  await queueKeyBlock(page, browser, 4, async () => {
    // A second tab resumes the batch: it cannot run lecture-01, which the read holds, so it runs lecture-02 and no model answers.
    const other = await context.newPage();
    await connect(other);
    await silenceModels(other);
    await other.goto('#/handout');
    const second = await savedAs(other, 'lecture-02');
    await other.goto('#/library');
    await other.getByRole('button', { name: 'Resume the batch' }).click();
    await expect(row(other, 'lecture-02')).toContainText('Running');

    // The tab that reads the block is not the one that runs lecture-02.
    await page.goto('#/library');
    await page.getByRole('button', { name: 'Delete lecture-02' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(status).toHaveText('The handout “lecture-02” is running. Delete it when the run ends.');
    await page.goto(`#/handout?job=${second}`);
    await page.getByRole('button', { name: /^Continue:/ }).click();
    await expect(status).toHaveText('This handout is already running in another tab of Knowsis.');
    await other.close();
  });
});

test('two Jobs of a block deleted at the same instant leave no paper file behind', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(decks(await deckPdf(browser), NAMES.slice(0, 2)));
  await page.getByLabel('Choose files', { exact: true }).setInputFiles({ name: 'AC72 key.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Queue 2 handouts' }).click();
  await expect(page.getByText('Batch of 2 handouts')).toBeVisible({ timeout: 120_000 });
  // The silenced model holds the first Job in its run, and a Job in a run is not deleted, so the tab starts over.
  await page.reload();
  expect(paperKeys(await storedKeys(page)).length).toBeGreaterThan(0);

  const results = await page.evaluate(async () => {
    const { listAllJobs, deleteJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    return Promise.all((await listAllJobs()).map(async (job) => (typeof (await deleteJob(job)) === 'function' ? 'deleted' : 'kept')));
  });
  expect(results).toEqual(['deleted', 'deleted']);
  expect(await storedKeys(page)).toEqual([]);
});
