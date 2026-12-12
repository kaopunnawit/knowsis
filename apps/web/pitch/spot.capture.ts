import { readFileSync } from 'node:fs';
import { type Browser, type Locator, type Page, expect } from '@playwright/test';
import { CORS, claudeJson, geminiRouter, lookAround, spotKeyPdf } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// Spot test (/spot, /spot/review) as the live site serves it. Every model reply is recorded by this file: the key, the
// two handouts and the replies are apps/web/e2e/spot-studio.spec.ts's own (a made-up key with placeholder stations, two
// made-up handouts, the writer's recorded answers and the verifier's recorded Verdicts).
test.setTimeout(240_000);
// Building reads the key and draws every handout page before the first reply.
const BUILT = { timeout: 60_000 };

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

const written = (explanation: string, doubt: boolean) => ({
  1: {
    chapter: 'Neck vessels',
    answers: [{ explanation, doubt: null }, { explanation: 'A marks the third branch, which runs on from the trunk.', doubt: null }],
    board: { kind: 'table', title: 'The branches at a glance', columns: ['Part', 'Look'], rows: [['Second', 'leaves first'], ['Third', 'runs on']] },
    lecture: [{ source: 'f1', page: 2, shows: 'The second placeholder' }],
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

interface Held { kind: string; go: () => void }
/**
 * Answers the writer and the verifier with their recorded replies. A request of a kind in `hold` ("write-4", "factcheck")
 * waits until the capture calls `go`, so a picture can show the Stage in flight. The Studio gives a halted call up, so a
 * held request may have no one left to answer.
 */
async function models(page: Page, options: { explanation?: string; doubt?: boolean } = {}) {
  const hold = new Set<string>();
  const arrived: Held[] = [];
  const asked: string[] = [];
  const verifier = geminiRouter([]);
  const replies = written(options.explanation ?? 'B marks the second branch, which leaves the trunk beside the first.', options.doubt ?? false);
  const wait = async (kind: string) => {
    asked.push(kind);
    if (hold.has(kind)) await new Promise<void>((go) => arrived.push({ kind, go }));
  };
  await page.route('https://api.anthropic.com/**', async (route) => {
    const station = Number(/Station (\d+)\./.exec(route.request().postData() ?? '')![1]);
    await wait(`write-${station}`);
    await route.fulfill({ json: claudeJson(replies[station as 1 | 4 | 5]), headers: CORS }).catch(() => undefined);
  });
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    await wait('factcheck');
    await verifier(route).catch(() => undefined);
  });
  return {
    hold,
    asked,
    async next(kind: string): Promise<Held> {
      await expect.poll(() => arrived.some((h) => h.kind === kind), { timeout: 60_000 }).toBe(true);
      return arrived.splice(arrived.findIndex((h) => h.kind === kind), 1)[0]!;
    },
    /** Answers a held request, and every later request of its kind goes through unheld. */
    let(held: Held) {
      hold.delete(held.kind);
      held.go();
      for (const h of arrived.filter((a) => a.kind === held.kind)) h.go();
    },
    open() {
      hold.clear();
      for (const h of arrived.splice(0)) h.go();
    },
  };
}

/** Anthropic and Google keys with the Best quality Preset, as fixtures.ts's `connect` sets, but not in a sandboxed frame, which has no storage to read. */
const connectHere = (page: Page) =>
  page.addInitScript(() => {
    if (window !== window.top) return;
    if (!localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'best' }));
    if (!localStorage.getItem('synapse.connections')) {
      localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } }));
    }
  });

type Printed = Array<{ name: string }>;
/** No print dialog opens: each call to print() is recorded with the name the saved file would get. */
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: Printed; document: Document };
      (top.__printed ??= []).push({ name: top.document.title });
    };
  });
const prints = (page: Page) => page.evaluate(() => (window as unknown as { __printed?: Printed }).__printed ?? []);

const top = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));
const centre = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
const settle = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/pdf', buffer });
const KEY = 'Mock spot 82.pdf';

async function chooseKey(page: Page, browser: Browser) {
  await page.getByLabel('Answer key (PDF, one station a page)').setInputFiles(pdf(KEY, await spotKeyPdf(browser)));
  await expect(page.getByLabel('Title')).toHaveValue('Mock spot 82');
}
async function chooseHandouts(page: Page, browser: Browser) {
  await page.getByLabel('Course').fill('Head and neck');
  await page.getByLabel('Lecture handouts (PDF)').setInputFiles(
    await Promise.all(Object.entries(HANDOUTS).map(async ([name, pages]) => pdf(name, await handoutPdf(browser, pages)))),
  );
  await expect(page.getByLabel('Chapters, one a line')).toHaveValue('Neck vessels\nCranial nerves');
}
async function fillForm(page: Page, browser: Browser) {
  await page.goto('#/spot');
  await expect(page.getByRole('heading', { name: 'Spot test', level: 1 })).toBeVisible();
  await chooseKey(page, browser);
  await chooseHandouts(page, browser);
}

/** The whole spot test, built at once from the recorded replies. */
async function build(page: Page, browser: Browser, options: Parameters<typeof models>[1] = {}) {
  await connectHere(page);
  const m = await models(page, options);
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();
  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);
  await expect(page.getByRole('button', { name: 'Pause Mock spot 82' })).toHaveCount(0);
  return m;
}

/** What a person sees at a held Stage: the step's name in the panel, the Stage lit in the list, and Pause and Stop. */
async function atStage(page: Page, name: string, step: RegExp) {
  await expect(page.locator('.step.now .t')).toHaveText(name, BUILT);
  await expect(page.locator('.now h2')).toHaveText(step);
  console.log(`${name}: ${await page.locator('.now h2').innerText()} | bar ${await page.getByRole('progressbar').getAttribute('aria-valuenow')}`);
  await expect(page.getByRole('button', { name: 'Pause Mock spot 82' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop Mock spot 82' })).toBeVisible();
}

test('The empty screen, the key chosen with its title filled in, and the whole form', async ({ page, browser }) => {
  await connectHere(page);
  await models(page);
  await page.goto('#/spot');
  await expect(page.getByRole('heading', { name: 'Start from the key and the handouts' })).toBeVisible();
  await settle(page);
  await shot(page, 'spot-test/01-empty-screen');
  await shot(page, 'spot-test/02-empty-screen-whole-page', { fullPage: true });

  await chooseKey(page, browser);
  await expect(page.getByLabel('Answer key (PDF, one station a page)')).toHaveValue(/Mock spot 82\.pdf$/);
  await shot(page, 'spot-test/03-key-chosen-title-filled-in');

  await chooseHandouts(page, browser);
  await expect(page.getByRole('button', { name: 'Build the test' })).toBeEnabled();
  await top(page);
  await shot(page, 'spot-test/04-form-filled-in');
  await shot(page, 'spot-test/05-form-filled-in-whole-page', { fullPage: true });
});

test('Stop on reading the files, new today: the read is held, Stop says Stopping, and nothing is kept', async ({ page, browser }) => {
  await connectHere(page);
  await models(page);
  await fillForm(page, browser);
  // The files are read only once the capture lets them go, so the picture shows the read, with its Stop.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    const held = new Promise<void>((done) => ((window as unknown as { releaseRead: () => void }).releaseRead = done));
    File.prototype.arrayBuffer = async function (this: File) {
      await held;
      return read.call(this);
    };
  });
  await page.getByRole('button', { name: 'Build the test' }).click();
  const stop = page.getByRole('button', { name: 'Stop reading the files' });
  await expect(stop).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause reading the files' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Build the test' })).toBeDisabled();
  await top(page);
  await shot(page, 'spot-test/06-reading-the-files-top');
  await centre(stop);
  await shot(page, 'spot-test/07-reading-the-files-with-stop');
  await shot(page, 'spot-test/08-reading-the-files-whole-page', { fullPage: true });

  await stop.click();
  const stopping = page.getByRole('button', { name: 'Stopping reading the files' });
  await expect(stopping).toBeVisible();
  await centre(stopping);
  await shot(page, 'spot-test/09-reading-the-files-stopping');
  await page.evaluate(() => (window as unknown as { releaseRead: () => void }).releaseRead());
  const said = page.getByRole('status').filter({ hasText: /^Stopped/ });
  await expect(said).toHaveText('Stopped. No Job was made from the file being read, and nothing of it was kept.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await centre(said);
  await shot(page, 'spot-test/10-reading-the-files-stopped');
});

test('Mock processing of a spot test: each Stage held in flight, Pause, Continue, Stop, Start again and the finished test', async ({ page, browser }) => {
  await connectHere(page);
  const m = await models(page);
  for (const kind of ['write-1', 'write-4', 'write-5', 'factcheck']) m.hold.add(kind);
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the test' }).click();

  // The key was read before the first station is written: the note says which stations were read and which pages were not.
  const first = await m.next('write-1');
  await atStage(page, 'Answer pages', /Writing station 1, 1 of 3/);
  await expect(page.getByRole('status').first()).toHaveText('Read 3 stations of the key. Could not read pages 3, 4; they are left out and listed for you to decide.');
  await expect(page.locator('.issues li')).toHaveCount(2);
  await top(page);
  await shot(page, 'spot-test/11-stage-1-answer-pages-running-key-read');
  await shot(page, 'spot-test/12-stage-1-whole-page', { fullPage: true });

  // Pause gives up the call in flight; Continue takes the Stage up again.
  await page.getByRole('button', { name: 'Pause Mock spot 82' }).click();
  const said = page.getByRole('status').filter({ hasText: /^(Paused|Stopped)/ });
  await expect(said).toHaveText('Paused. Continue takes it up at the Stage it was in.');
  const resume = page.getByRole('button', { name: /^Continue/ });
  await expect(resume).toBeFocused();
  await top(page);
  await shot(page, 'spot-test/13-paused-with-continue');
  first.go();

  await resume.click();
  const again = await m.next('write-1');
  await atStage(page, 'Answer pages', /Writing station 1, 1 of 3/);
  await page.getByRole('button', { name: 'Stop Mock spot 82' }).click();
  await expect(said).toHaveText('Stopped. Nothing continues it until you start it again.');
  await expect(page.getByText('Stopped by you', { exact: true })).toBeVisible();
  const restart = page.getByRole('button', { name: /^Start again/ });
  await expect(restart).toBeFocused();
  await top(page);
  await shot(page, 'spot-test/14-stopped-with-start-again');
  again.go();

  await restart.click();
  m.hold.delete('write-1');
  const four = await m.next('write-4');
  await atStage(page, 'Answer pages', /Writing station 4, 2 of 3/);
  // A third of the writing, the first of the spot test's two Stages.
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '17');
  await top(page);
  await shot(page, 'spot-test/15-stage-1-writing-station-4');
  m.let(four);

  const five = await m.next('write-5');
  await atStage(page, 'Answer pages', /Writing station 5, 3 of 3/);
  await top(page);
  await shot(page, 'spot-test/16-stage-1-writing-station-5');
  m.let(five);

  const check = await m.next('factcheck');
  await atStage(page, 'Fact-check', /./);
  await expect(page.locator('.step.done')).toHaveCount(1);
  await top(page);
  await shot(page, 'spot-test/17-stage-2-fact-check-running');
  m.let(check);

  await expect(page.locator('.step.done')).toHaveCount(2, BUILT);
  await expect(page.getByRole('button', { name: 'Pause Mock spot 82' })).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText('Mock spot 82');
  await expect(page.locator('.issues li')).toHaveText([
    'Station 2: Page 3 of the key could not be read for certain, so this station is left out.',
    'Station 3: Page 4 of the key could not be read for certain, so this station is left out.',
  ]);
  await settle(page);
  await top(page);
  await shot(page, 'spot-test/18-finished');
  await shot(page, 'spot-test/19-finished-whole-page', { fullPage: true });
  await shot(page, 'spot-test/20-stages-list', { of: page.locator('section[aria-labelledby="spot-stages-h"]') });
  await shot(page, 'spot-test/21-left-out-list', { of: page.locator('section[aria-labelledby="spot-issues-h"]') });
  m.open();
});

test('Review: the doubt about the key with its picture, the contradicted line with its handout page, and the gate that opens', async ({ page, browser }) => {
  // The verifier contradicts the explanation of Q1 (the stand-in replies do so for any claim that says "contradict"), and the writer doubts station 4's key.
  const said = 'B marks the second branch, though the contradict check disagrees.';
  await build(page, browser, { explanation: said, doubt: true });
  const print = page.getByRole('button', { name: 'Print the PDF' });
  await expect(print).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Printing stays locked' })).toHaveText('Printing stays locked until 2 high-severity flags are approved, edited or rejected.');
  await settle(page);
  await top(page);
  await shot(page, 'spot-test/22-finished-printing-locked-review-4-flags');
  await shot(page, 'spot-test/23-finished-whole-page-locked', { fullPage: true });

  await page.getByRole('link', { name: 'Review 4 flags' }).click();
  await expect(page.locator('.flag')).toHaveCount(4);
  // The doubt about the key comes first and shows the station's picture, which no handout page cites.
  await expect(page.locator('.evidence figcaption')).toHaveText("Cited source · Station 4, the key's picture");
  await expect.poll(() => page.locator('.page-img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('.claim')).toContainText('Station 4, Q5: the key marks A (Placeholder 5); the writer would answer B (Another).');
  await settle(page);
  await top(page);
  await shot(page, 'spot-test/24-review-doubt-about-the-key');
  await shot(page, 'spot-test/25-review-whole-page', { fullPage: true });
  await shot(page, 'spot-test/26-review-flag-list', { of: page.locator('section[aria-labelledby="flags-h"]') });
  await shot(page, 'spot-test/27-review-doubt-and-the-keys-picture', { of: page.locator('.col-wide').first() });

  await page.getByRole('button', { name: 'Approve as is' }).click();
  // Then the contradicted explanation, with the handout page it cites.
  await expect(page.locator('.evidence figcaption')).toHaveText('Cited source · Neck vessels.pdf, p. 2');
  await expect(page.locator('.claim').first()).toHaveText(said);
  await expect.poll(() => page.locator('.page-img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByRole('status')).toHaveText('Printing stays locked until the high-severity flag is approved, edited or rejected.');
  await top(page);
  await shot(page, 'spot-test/28-review-contradicted-line-with-handout-page');
  await shot(page, 'spot-test/29-review-contradicted-whole-page', { fullPage: true });
  await shot(page, 'spot-test/30-review-contradicted-line-and-verifier', { of: page.locator('.col-wide').first() });

  await page.getByRole('button', { name: 'Approve fix' }).click();
  await expect(page.getByText('Every high-severity flag has a decision, so the PDF can be printed.')).toBeVisible();
  await settle(page);
  await top(page);
  await shot(page, 'spot-test/31-review-gate-open-pdf-can-be-printed');

  // The two stations left out are flags of their own, for the person to decide.
  const left = page.locator('.flag', { hasText: 'Station 2: Page 3 of the key could not be read' });
  await left.click();
  await expect(left).toHaveAttribute('aria-pressed', 'true');
  await top(page);
  await shot(page, 'spot-test/32-review-a-station-left-out');

  await page.locator('.crumbs').getByRole('link', { name: 'Spot test' }).click();
  await expect(print).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Review 2 flags' })).toBeVisible();
  await top(page);
  await shot(page, 'spot-test/33-studio-after-review-print-enabled');
});

/** The hidden print frame, shown at the top of the page, so each printed page can be photographed. */
async function showPrint(page: Page) {
  await page.evaluate(() => {
    document.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]')!.style.cssText = 'position:absolute;left:0;top:0;width:900px;height:1200px;border:0;background:#fff;z-index:99';
    window.scrollTo(0, 0);
  });
}

test('The printed PDF: the cover, the specification, then a station question page and its answer page, with the table and the map', async ({ page, browser }) => {
  await recordPrints(page);
  await build(page, browser);
  const print = page.getByRole('button', { name: 'Print the PDF' });
  await expect(print).toBeEnabled();
  await top(page);
  await shot(page, 'spot-test/40-finished-print-the-pdf-enabled');

  await print.click();
  await expect.poll(async () => (await prints(page)).length).toBe(1);
  expect((await prints(page))[0]!.name).toBe('Mock spot 82 · questions and answers');
  const frame = page.frameLocator('iframe[aria-hidden="true"]');
  await expect(frame.locator('.page')).toHaveCount(8);
  // The key's order and numbering, one question page and one answer page each, with the key's own answer.
  await expect(frame.locator('.page .nth')).toHaveText(['Station 1 / 5', 'Station 1 / 5', 'Station 4 / 5', 'Station 4 / 5', 'Station 5 / 5', 'Station 5 / 5']);
  await expect(frame.locator('.page.key').first()).toContainText('✓ B · Second placeholder');
  await expect(frame.locator('.page.key').first()).toContainText('B marks the second branch');
  await expect(frame.locator('.page.key').first().locator('figcaption')).toHaveText('Neck vessels · p.2 — The second placeholder');
  expect(await frame.locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).map((img) => img.naturalWidth > 0))).toEqual(Array(9).fill(true));
  await showPrint(page);
  const pages = frame.locator('.page');
  await shot(page, 'spot-test/41-printed-cover', { of: pages.nth(0) });
  await shot(page, 'spot-test/42-printed-specification-page', { of: pages.nth(1) });
  await shot(page, 'spot-test/43-printed-station-1-question-page', { of: pages.nth(2) });
  await shot(page, 'spot-test/44-printed-station-1-answer-page-with-table', { of: pages.nth(3) });
  await shot(page, 'spot-test/45-printed-station-4-question-page', { of: pages.nth(4) });
  await shot(page, 'spot-test/46-printed-station-4-answer-page-with-map', { of: pages.nth(5) });
  await shot(page, 'spot-test/47-printed-station-5-answer-page', { of: pages.nth(7) });
});

test('A page that A4 cannot hold: the Studio names it and prints nothing', async ({ page, browser }) => {
  await recordPrints(page);
  await build(page, browser, { explanation: `${Array(900).fill('lengthy').join(' ')}.` });
  const print = page.getByRole('button', { name: 'Print the PDF' });
  await print.click();
  await expect(page.getByRole('alert')).toHaveText('A4 cannot hold page 4 (Station 1), so nothing was printed.');
  expect(await prints(page)).toEqual([]);
  await expect(print).toBeEnabled();
  await settle(page);
  await top(page);
  await shot(page, 'spot-test/48-print-refused-a4-cannot-hold-page-4');
});

test('The Job in a ZIP: the Library row, the export, and a fresh browser that opens and prints it', async ({ page, browser, baseURL }) => {
  await recordPrints(page);
  const said = 'B marks the second branch, though the contradict check disagrees.';
  await build(page, browser, { explanation: said, doubt: true });
  await page.getByRole('link', { name: 'Review 4 flags' }).click();
  await page.getByRole('button', { name: 'Approve as is' }).click();
  await page.getByRole('button', { name: 'Approve fix' }).click();
  await expect(page.getByText('Every high-severity flag has a decision, so the PDF can be printed.')).toBeVisible();

  await page.goto('#/library');
  const row = page.locator('.row', { hasText: 'Mock spot 82' });
  await expect(row).toContainText('Spot test · 2 of 2 Stages done · 2 of 4 flags reviewed');
  await settle(page);
  await top(page);
  await shot(page, 'spot-test/50-library-row-of-the-spot-test');
  await shot(page, 'spot-test/51-library-row-close-up', { of: row });
  const download = page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.knowsis.zip'));
  await page.getByRole('button', { name: 'Export ZIP of Mock spot 82' }).click();
  const zip = readFileSync((await (await download).path())!);

  // A new browser holds nothing, so the pictures and handout pages it prints come out of the ZIP.
  const fresh = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await fresh.route(/^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.openai\.com|openrouter\.ai)/, (route) => route.abort());
  await lookAround(fresh);
  const other = await fresh.newPage();
  await recordPrints(other);
  await other.goto('#/library');
  await expect(other.getByText('No Jobs in this browser yet.')).toBeVisible();
  await other.setViewportSize({ width: 1280, height: 720 });
  await shot(other, 'spot-test/52-fresh-browser-library-empty');
  await other.locator('input[type="file"][accept*=".zip"]').setInputFiles({ name: 'spot.knowsis.zip', mimeType: 'application/zip', buffer: zip });
  await expect(other.getByRole('status')).toContainText('Imported the spot test "Mock spot 82"');
  await top(other);
  await shot(other, 'spot-test/53-fresh-browser-imported-the-spot-test');
  await other.locator('.row', { hasText: 'Mock spot 82' }).getByRole('link', { name: 'Open' }).click();
  await expect(other.getByRole('button', { name: 'Print the PDF' })).toBeEnabled();
  await top(other);
  await shot(other, 'spot-test/54-fresh-browser-opened-print-enabled');
  await other.getByRole('button', { name: 'Print the PDF' }).click();
  await expect.poll(async () => (await prints(other)).length).toBe(1);
  const frame = other.frameLocator('iframe[aria-hidden="true"]');
  expect(await frame.locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).map((img) => img.naturalWidth > 0))).toEqual(Array(9).fill(true));
  await showPrint(other);
  await shot(other, 'spot-test/55-fresh-browser-printed-station-1-question-page', { of: frame.locator('.page').nth(2) });
  await fresh.close();
});
