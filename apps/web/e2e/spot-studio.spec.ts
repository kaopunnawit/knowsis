import { readFileSync } from 'node:fs';
import { type Browser, type Page, type TestInfo, expect } from '@playwright/test';
import { CORS, claudeJson, connect, everShown, geminiRouter, holdDatabase, lookAround, silenceModels, spotKeyPdf, test } from './fixtures.ts';
import { openWebPage } from './web-page.ts';

test.setTimeout(120_000);
// Building reads the key and draws every handout page before the first reply: about 3 s on an idle PC, far longer on a busy one.
const BUILT = { timeout: 60_000 };

// A made-up key (stations on pages 2, 5 and 6; pages 3 and 4 cannot be read), two made-up handouts and recorded replies.
// The key's station numbers are its places in the key: 1, 4 and 5, with 2 and 3 left out.
const HANDOUTS = {
  'Neck vessels.pdf': ['Neck vessels', 'The second placeholder and the third placeholder branch from one trunk', 'References'],
  'Cranial nerves.pdf': ['Cranial nerves', 'Placeholder nerves run beside the vessels', 'References'],
};

async function handoutPdf(browser: Browser, pages: string[]): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent(`<style>body{font:20pt Arial;margin:0}section{height:100vh;padding:30mm;box-sizing:border-box;break-after:page}</style>${pages.map((t) => `<section><h1>${t}</h1></section>`).join('')}`);
  const pdf = await page.pdf({ format: 'A4' });
  await page.close();
  return pdf;
}

const written = (explanation: string, doubt: boolean, shows = 'The second placeholder') => ({
  1: {
    chapter: 'Neck vessels',
    answers: [{ explanation, doubt: null }, { explanation: 'A marks the third branch, which runs on from the trunk.', doubt: null }],
    board: { kind: 'table', title: 'The branches at a glance', columns: ['Part', 'Look'], rows: [['Second', 'leaves first'], ['Third', 'runs on']] },
    lecture: [{ source: 'f1', page: 2, shows }],
  },
  4: {
    chapter: 'Cranial nerves',
    answers: [{ explanation: 'A marks placeholder 5, a nerve that runs beside the vessels.', doubt: doubt ? { answer: 'B', reason: 'The label could also be read as the other nerve.' } : null }],
    board: { kind: 'map', title: 'Nerve five and its vessel', nodes: [{ name: 'Nerve five', kind: 'nerve' }, { name: 'Vessel', kind: 'artery' }], links: [{ from: 0, to: 1, type: 'beside' }] },
    lecture: [{ source: 'f2', page: 2, shows: 'Nerves beside the vessels' }],
  },
  5: {
    chapter: 'Cranial nerves',
    answers: [{ explanation: 'A marks placeholder 6, the last nerve in the row.', doubt: null }],
    board: null,
    lecture: [{ source: 'f2', page: 2, shows: 'Nerves beside the vessels' }],
  },
});

/** Records what the writer is asked; `held` keeps station 4 waiting, and `checksFail` makes the verifier refuse. */
async function replies(page: Page, options: { explanation?: string; doubt?: boolean; shows?: string; hold?: Promise<void>; checksFail?: { on: boolean } } = {}) {
  const writes: number[] = [];
  const verifier = geminiRouter([]);
  await page.route('https://fonts.g*/**', (route) => route.abort());
  await page.route('https://cdnjs.cloudflare.com/**', (route) => route.abort());
  await page.route('https://api.anthropic.com/**', async (route) => {
    const station = Number(/Station (\d+)\./.exec(route.request().postData() ?? '')![1]);
    writes.push(station);
    if (station === 4) await options.hold;
    const all = written(options.explanation ?? 'B marks the second branch, which leaves the trunk beside the first.', options.doubt ?? false, options.shows);
    await route.fulfill({ json: claudeJson(all[station as 1 | 4 | 5]), headers: CORS });
  });
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    options.checksFail?.on ? route.fulfill({ status: 400, json: { error: { code: 400, message: 'The verifier is down.', status: 'INVALID_ARGUMENT' } }, headers: CORS }) : verifier(route),
  );
  return writes;
}

async function fillForm(page: Page, browser: Browser) {
  await connect(page);
  await page.goto('#/spot');
  await page.getByLabel('Answer key (PDF, one station a page)').setInputFiles({ name: 'Mock spot 82.pdf', mimeType: 'application/pdf', buffer: await spotKeyPdf(browser) });
  await expect(page.getByLabel('Title')).toHaveValue('Mock spot 82');
  await page.getByLabel('Course').fill('Head and neck');
  await page.getByLabel('Lecture handouts (PDF)').setInputFiles(
    await Promise.all(Object.entries(HANDOUTS).map(async ([name, pages]) => ({ name, mimeType: 'application/pdf', buffer: await handoutPdf(browser, pages) }))),
  );
  await expect(page.getByLabel('Chapters, one a line')).toHaveValue('Neck vessels\nCranial nerves');
}

type Printed = Array<{ name: string }>;
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: Printed; document: Document };
      (top.__printed ??= []).push({ name: top.document.title });
    };
  });
const prints = (page: Page) => page.evaluate(() => (window as unknown as { __printed?: Printed }).__printed ?? []);
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('builds a spot test from a key and handouts, prints its question and answer pages, and prints again after a reload', async ({ page, browser }, info) => {
  await recordPrints(page);
  let release!: () => void;
  const writes = await replies(page, { hold: new Promise<void>((done) => (release = done)) });
  await fillForm(page, browser);
  await shot(page, info, 'form');
  await page.getByRole('button', { name: 'Build the test' }).click();

  // Station 4 is the second of the three stations that can be printed.
  await expect(page.locator('.now h2')).toHaveText('Writing station 4, 2 of 3', BUILT);
  // A third of the writing, the first of the spot test's two Stages.
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '17');
  await expect(page.getByRole('status').first()).toHaveText('Read 3 stations of the key. Could not read pages 3, 4; they are left out and listed for you to decide.');
  await shot(page, info, 'progress');
  release();
  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);

  await expect(page.locator('h1')).toHaveText('Mock spot 82');
  expect(writes).toEqual([1, 4, 5]);
  await expect(page.locator('.issues li')).toHaveText([
    'Station 2: Page 3 of the key could not be read for certain, so this station is left out.',
    'Station 3: Page 4 of the key could not be read for certain, so this station is left out.',
  ]);
  await noSideScroll(page);
  await shot(page, info, 'done');

  const printed = async () => {
    await page.getByRole('button', { name: 'Print the PDF' }).click();
    await expect.poll(async () => (await prints(page)).length).toBe(1);
    const frame = page.frameLocator('iframe[aria-hidden="true"]');
    await expect(frame.locator('.page')).toHaveCount(8);
    return frame;
  };
  let frame = await printed();
  // The key's order and numbering, one question page and one answer page each, with the key's own answer.
  await expect(frame.locator('.page .nth')).toHaveText(['Station 1 / 5', 'Station 1 / 5', 'Station 4 / 5', 'Station 4 / 5', 'Station 5 / 5', 'Station 5 / 5']);
  await expect(frame.locator('.page.key').first()).toContainText('✓ B · Second placeholder');
  await expect(frame.locator('.page.key').first()).toContainText('B marks the second branch');
  // The handout page each answer cites, and every picture drawn: the key's three stations twice each, and three handout pages.
  await expect(frame.locator('.page.key').first().locator('figcaption')).toHaveText('Neck vessels · p.2 — The second placeholder');
  await expect(frame.locator('.page.key').nth(1)).toContainText('Cranial nerves · p.2');
  expect(await frame.locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).map((img) => img.naturalWidth > 0))).toEqual(Array(9).fill(true));
  await page.evaluate(() => {
    document.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]')!.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:1200px;border:0;background:#fff;z-index:99';
  });
  await frame.locator('.page').nth(2).screenshot({ path: info.outputPath('printed-question.png') });
  await frame.locator('.page').nth(3).screenshot({ path: info.outputPath('printed-answer.png') });

  // A reload resumes from the stored Job and its pictures: nothing is asked of a model, and the PDF prints again.
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Mock spot 82');
  await expect(page.getByRole('button', { name: /^Continue/ })).toHaveCount(0);
  frame = await printed();
  await expect(frame.locator('img').first()).toBeAttached();
  expect(writes).toEqual([1, 4, 5]);
});

test('resumes a run the fact-check stopped, and keeps printing locked while a doubt about the key has no Review', async ({ page, browser }, info) => {
  const checksFail = { on: true };
  const writes = await replies(page, { doubt: true, checksFail });
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();

  await expect(page.getByRole('alert')).toHaveText('Google Gemini returned an error (400).', BUILT);
  await expect(page.locator('.step.done')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Print the PDF' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print the PDF' })).toHaveAttribute('title', 'Printing waits for the fact-check.');
  await expect(page.getByRole('button', { name: 'Download web page' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download web page' })).toHaveAttribute('title', 'Printing waits for the fact-check.');

  await page.reload();
  checksFail.on = false;
  await page.getByRole('button', { name: 'Continue: Fact-check' }).click();
  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);
  expect(writes).toEqual([1, 4, 5]);

  // Station 4's doubt is a high flag, and the two pages left out are medium ones.
  await expect(page.getByRole('status')).toHaveText('Printing stays locked until the high-severity flag is approved, edited or rejected.');
  await expect(page.getByRole('button', { name: 'Print the PDF' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download web page' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download web page' })).toHaveAttribute('title', 'Printing stays locked until the high-severity flag is approved, edited or rejected.');
  await expect(page.locator('.step.done .d').last()).toHaveText('3 flags, 1 high');
  await shot(page, info, 'locked');
});

test('downloads the spot test as one web page file, with the key’s pictures and the handout pages inside it', async ({ page, browser }) => {
  await replies(page);
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();
  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);
  await expect(page.getByText('A downloaded web page holds the lecturers’ slides and the answer key’s photos. Share it only where that is permitted.')).toBeVisible();
  await noSideScroll(page);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download web page' }).click()]);
  expect(download.suggestedFilename()).toBe('mock-spot-82-spot-test.html');
  const { page: opened } = await openWebPage(download, browser);
  // The same pages as the PDF: a question page and an answer page for each station, and the nine pictures drawn from inside the file.
  await expect(opened.locator('html')).toHaveAttribute('data-fitted', '');
  await expect(opened.locator('.page .nth')).toHaveText(['Station 1 / 5', 'Station 1 / 5', 'Station 4 / 5', 'Station 4 / 5', 'Station 5 / 5', 'Station 5 / 5']);
  await expect(opened.locator('.page.key').first()).toContainText('B marks the second branch');
  expect(await opened.locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).map((img) => img.src.startsWith('data:') && img.naturalWidth > 0))).toEqual(Array(9).fill(true));
  await opened.close();
});

test('names the page A4 cannot hold and prints nothing', async ({ page, browser }) => {
  await recordPrints(page);
  await replies(page, { explanation: `${Array(900).fill('lengthy').join(' ')}.` });
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();
  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);

  await page.getByRole('button', { name: 'Print the PDF' }).click();
  await expect(page.getByRole('alert')).toHaveText('A4 cannot hold page 4 (Station 1), so nothing was printed.');
  expect(await prints(page)).toEqual([]);
  await expect(page.getByRole('button', { name: 'Print the PDF' })).toBeEnabled();
});

test('reviews each flag against its picture or handout page, prints the decisions, and carries the Job in a ZIP to a fresh browser', async ({ page, browser, baseURL }, info) => {
  await recordPrints(page);
  // The verifier contradicts the explanation of Q1 (the stand-in replies do so for any claim that says "contradict"), and the writer doubts station 4's key.
  const said = 'B marks the second branch, though the contradict check disagrees.';
  await replies(page, { explanation: said, doubt: true });
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();
  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);
  await expect(page.getByRole('button', { name: 'Print the PDF' })).toBeDisabled();

  await page.getByRole('link', { name: 'Review 4 flags' }).click();
  await expect(page.locator('.flag')).toHaveCount(4);
  // The doubt about the key comes first and shows the station's picture, which no handout page cites.
  await expect(page.locator('.evidence figcaption')).toHaveText("Cited source · Station 4, the key's picture");
  await expect.poll(() => page.locator('.page-img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('.claim')).toContainText('Station 4, Q5: the key marks A (Placeholder 5); the writer would answer B (Another).');
  await shot(page, info, 'review');
  await page.getByRole('button', { name: 'Approve as is' }).click();

  // Then the contradicted explanation, with the handout page it cites and without the context its Claim carries.
  await expect(page.locator('.evidence figcaption')).toHaveText('Cited source · Neck vessels.pdf, p. 2');
  await expect(page.locator('.claim').first()).toHaveText(said);
  await expect(page.getByRole('status')).toHaveText('Printing stays locked until the high-severity flag is approved, edited or rejected.');
  await page.getByRole('button', { name: 'Approve fix' }).click();
  await expect(page.getByText('Every high-severity flag has a decision, so the PDF can be printed.')).toBeVisible();
  await noSideScroll(page);

  await page.locator('.crumbs').getByRole('link', { name: 'Spot test' }).click();
  await expect(page.getByRole('button', { name: 'Print the PDF' })).toBeEnabled();
  await page.getByRole('button', { name: 'Print the PDF' }).click();
  await expect.poll(async () => (await prints(page)).length).toBe(1);
  const printedKey = page.frameLocator('iframe[aria-hidden="true"]').locator('.page.key');
  await expect(printedKey.first()).toContainText('The corrected wording from the page.');
  await expect(printedKey.first()).not.toContainText('contradict');
  await expect(printedKey.nth(1)).toContainText('Key note: B (Another) may also be right: The label could also be read as the other nerve.');

  await page.goto('#/library');
  await expect(page.locator('.row', { hasText: 'Mock spot 82' })).toContainText('Spot test · 2 of 2 Stages done · 2 of 4 flags reviewed');
  const download = page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.knowsis.zip'));
  await page.getByRole('button', { name: 'Export ZIP of Mock spot 82' }).click();
  const zip = readFileSync((await (await download).path())!);

  // A new browser holds nothing, so the pictures and handout pages it prints come out of the ZIP.
  const fresh = await browser.newContext({ baseURL });
  // Its tab, too, has chosen to look around without an AI, so the Library opens with no question over it (#411).
  await lookAround(fresh);
  const other = await fresh.newPage();
  await recordPrints(other);
  await other.goto('#/library');
  await other.locator('input[type="file"][accept*=".zip"]').setInputFiles({ name: 'spot.knowsis.zip', mimeType: 'application/zip', buffer: zip });
  await expect(other.getByRole('status')).toContainText('Imported the spot test "Mock spot 82"');
  await other.locator('.row', { hasText: 'Mock spot 82' }).getByRole('link', { name: 'Open' }).click();
  await expect(other.getByRole('button', { name: 'Print the PDF' })).toBeEnabled();
  await other.getByRole('button', { name: 'Print the PDF' }).click();
  await expect.poll(async () => (await prints(other)).length).toBe(1);
  expect(await other.frameLocator('iframe[aria-hidden="true"]').locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).map((img) => img.naturalWidth > 0))).toEqual(Array(9).fill(true));
  await fresh.close();
});

test('shows the wording the verifier suggests for a caption, which takes no fix', async ({ page, browser }) => {
  await replies(page, { shows: 'Vessels that contradict the page' });
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();
  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);
  await page.getByRole('link', { name: /^Review/ }).filter({ hasText: 'flags' }).click();
  await expect(page.locator('.claim').first()).toContainText('Vessels that contradict the page');
  await expect(page.getByText('Suggested wording: The corrected wording from the page.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve as is' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('The PDF prints this line as the writer made it.');
});

test('refuses a key with nothing to print before it renders any handout', async ({ page, browser }) => {
  await fillForm(page, browser);
  // The same key with no answer marked in colour.
  const printer = await browser.newPage();
  await printer.setContent(`<style>@page { size: 960px 540px; margin: 0 } body { margin: 0; font: 22px Arial } p { position: absolute; margin: 0 }</style>
<p style="left:40px;top:30px">Station 1</p><p style="left:60px;top:90px">1. Identify structure A</p><p style="left:90px;top:130px">a. First</p><p style="left:90px;top:170px">b. Second</p>
<svg width="300" height="300" style="position:absolute;left:500px;top:60px"><rect width="200" height="200" fill="#4a90d9"/></svg>`);
  const unmarked = await printer.pdf({ preferCSSPageSize: true, printBackground: true });
  await printer.close();
  await page.getByLabel('Answer key (PDF, one station a page)').setInputFiles({ name: 'Mock spot 82.pdf', mimeType: 'application/pdf', buffer: unmarked });
  await page.getByRole('button', { name: 'Build the test' }).click();
  await expect(page.getByRole('alert')).toContainText('No station of this key can be printed', BUILT);
  // No handout page was rendered and stored on the way to that answer.
  const stored = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        const open = indexedDB.open('synapse-files');
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('files')) return done(0);
          const count = db.transaction('files').objectStore('files').count();
          count.onsuccess = () => done(count.result);
        };
      }),
  );
  expect(stored).toBe(0);
});

test('a spot test started before the saved spot tests have loaded stays open when they load', async ({ page, browser }) => {
  await silenceModels(page);
  const loadSavedSpots = await holdDatabase(page, 'knowsis-spots', 'spots');
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mock spot 82', BUILT);

  await loadSavedSpots();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mock spot 82');
});

test('a spot test still being read when the saved spot tests load keeps its form on screen, then opens', async ({ page, browser }) => {
  await silenceModels(page);
  const loadSavedSpots = await holdDatabase(page, 'knowsis-spots', 'spots', { [olderSpot.id]: olderSpot });
  const storePages = await holdDatabase(page, 'synapse-files', 'files');
  await fillForm(page, browser);
  const build = page.getByRole('button', { name: 'Build the test' });
  await build.click();
  await expect(build).toBeDisabled();

  await loadSavedSpots();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Spot test');
  await expect(build).toBeDisabled();
  await storePages();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mock spot 82', BUILT);
});

const olderSpot = {
  id: 's-older', kind: 'spot', createdAt: '2026-01-01T00:00:00.000Z', title: 'An older spot test', course: 'Heme', chapters: ['Heme'], written: [null], done: [],
  sources: [{ id: 'f1', name: 'Heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] }],
  stations: [{ page: 1, number: 1, items: [{ number: '1', stem: 'Name it.', options: ['Iron', 'Zinc'], answer: 'A' }] }],
};

test('a spot test form filled before the saved spot tests have loaded stays when they load', async ({ page, browser }) => {
  const olderShown = await everShown(page, 'An older spot test');
  const loadSavedSpots = await holdDatabase(page, 'knowsis-spots', 'spots', { [olderSpot.id]: olderSpot });
  await fillForm(page, browser);

  await loadSavedSpots();
  await expect(page.getByLabel('Title')).toHaveValue('Mock spot 82');
  await expect(page.getByRole('button', { name: 'Build the test' })).toBeEnabled();
  expect(await olderShown()).toBe(false);
});

test('an answer key picked before the saved spot tests have loaded stays when they load', async ({ page, browser }) => {
  await connect(page);
  const olderShown = await everShown(page, 'An older spot test');
  const loadSavedSpots = await holdDatabase(page, 'knowsis-spots', 'spots', { [olderSpot.id]: olderSpot });
  await page.goto('#/spot');
  const key = page.getByLabel('Answer key (PDF, one station a page)');
  await key.setInputFiles({ name: 'Mock spot 82.pdf', mimeType: 'application/pdf', buffer: await spotKeyPdf(browser) });

  await loadSavedSpots();
  await expect(key).toHaveValue(/Mock spot 82\.pdf$/);
  expect(await olderShown()).toBe(false);
});
