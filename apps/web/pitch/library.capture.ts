import { type Browser, type Page, type Route, expect } from '@playwright/test';
import { CORS, DECK, anthropicRouter, connect, deckPdf, geminiRouter, openMenu } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// The Library: every Job in this browser, of every kind, with the buttons a running Job and a batch of handouts have.
// Jobs of several kinds are stored the way the screen specs store them (all-jobs.spec.ts, runs.spec.ts, pause-stop.spec.ts,
// handout-numbers.spec.ts); a live site has no dev-server module to import, so they are written straight into the
// IndexedDB stores that src/jobs.ts lays out. A batch is queued the way a person queues it, and every model request is
// answered here with fixtures.ts's recorded replies, held until the capture lets them go.

test.setTimeout(240_000);

const GEMINI = 'https://generativelanguage.googleapis.com/**';
const ANTHROPIC = 'https://api.anthropic.com/**';
const IMAGE = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

const source = (id: string, name: string, pageCount = 1) => ({ id, name, pageCount, pages: [{ page: 1, text: 'Heme', landscape: true }] });
const STORES = {
  handout: { db: 'synapse-jobs', store: 'jobs' },
  deck: { db: 'synapse-decks', store: 'decks' },
  lecture: { db: 'synapse-lectures', store: 'lectures' },
  case: { db: 'knowsis-cases', store: 'cases' },
  spot: { db: 'knowsis-spots', store: 'spots' },
  files: { db: 'synapse-files', store: 'files' },
} as const;
type Seed = { in: keyof typeof STORES; key: string; value: unknown };

/** Writes into the Studio's own IndexedDB stores; the Library has been opened once, so the stores exist. */
async function seed(page: Page, seeds: Seed[]) {
  await page.evaluate(async (all) => {
    for (const { target, key, value } of all) {
      const open = indexedDB.open(target.db);
      // As idb-keyval makes a store: a database nothing has stored into yet is made here, with the store the Studio expects.
      open.onupgradeneeded = () => open.result.createObjectStore(target.store);
      const connection = await new Promise<IDBDatabase>((done, fail) => {
        open.onsuccess = () => done(open.result);
        open.onerror = () => fail(open.error);
      });
      await new Promise<void>((done, fail) => {
        const tx = connection.transaction(target.store, 'readwrite');
        tx.objectStore(target.store).put(value, key);
        tx.oncomplete = () => done();
        tx.onerror = () => fail(tx.error);
      });
      connection.close();
    }
  }, seeds.map((s) => ({ target: STORES[s.in], key: s.key, value: s.value })));
}
/** The files a Job's first Stage reads, as pause-stop.spec.ts stores them. */
const filesOf = (id: string): Seed[] => [`pdf:${id}`, `view:${id}:1`, `full:${id}:1`, `pdf:${id}:f1`, `view:${id}:f1:1`, `full:${id}:f1:1`, `photo:${id}:2`].map((key) => ({ in: 'files', key, value: IMAGE }));

const BUILT = ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck'];
/** One Job of each kind. The handout is built and fact-checked with one Flag, as handout-numbers.spec.ts stores it. */
const JOBS: Seed[] = [
  {
    in: 'handout', key: 'h-1',
    value: {
      id: 'h-1', kind: 'handout', title: 'Heme metabolism', createdAt: '2026-12-11T10:00:00.000Z', done: BUILT, source: source('h-1', 'heme_metabolism_2026.pdf'),
      log: [{ at: '2026-12-11T10:00:00.000Z', stage: 'factcheck', kind: 'call', message: 'answered', model: 'anthropic:claude-sonnet-5-5', tokens: { input: 1_000_000, output: 100_000 } }],
      flags: [{ id: 'f1', origin: 'verifier', severity: 'medium', kind: 'unsupported', message: 'Slide 2 does not say this.' }],
    },
  },
  { in: 'deck', key: 'd-1', value: { id: 'd-1', kind: 'deck', createdAt: '2026-12-10T10:00:00.000Z', reviews: [], log: [], course: 'CVS I', brand: 'Peer support', sources: [source('f1', 'Heme.pdf')], papers: [], done: [] } },
  {
    in: 'lecture', key: 'l-1',
    value: { id: 'l-1', kind: 'lecture', createdAt: '2026-12-09T09:00:00.000Z', source: 'file', url: 'a.mp4', title: 'Excitability', durationSec: 1500, done: ['transcribe'], windowsDone: 0, segments: [{ start: 0, end: 5, text: 'hello' }], reviews: [], log: [] },
  },
  { in: 'case', key: 'c-1', value: { id: 'c-1', kind: 'case', createdAt: '2026-12-08T10:00:00.000Z', reviews: [], log: [], course: 'CVS I', text: 'A man with a cold leg.', sources: [source('f1', 'Heme.pdf')], done: [] } },
  {
    in: 'spot', key: 's-1',
    value: {
      id: 's-1', kind: 'spot', createdAt: '2026-12-07T10:00:00.000Z', reviews: [], log: [], title: 'Mock spot', course: 'NS I', chapters: ['Neck'], sources: [source('f1', 'Heme.pdf')], done: [], written: [null],
      stations: [{ page: 2, number: 1, items: [{ number: '1', stem: 'Identify A', options: ['Artery', 'Vein'], answer: 'A' }] }],
    },
  },
];
const stored = (id: string, extra: object): Seed[] => [
  { in: 'handout', key: id, value: { id, kind: 'handout', createdAt: '2026-12-11T11:00:00.000Z', reviews: [], log: [], papers: [], done: [], ...extra } },
  ...filesOf(id),
];

const row = (page: Page, text: string) => page.locator('.row').filter({ has: page.getByText(text, { exact: true }) });
const frames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
/** A picture of the screen from its top. */
async function view(page: Page, name: string, options: { fullPage?: boolean; of?: import('@playwright/test').Locator } = {}) {
  await frames(page);
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, name, options);
}
const openLibrary = async (page: Page) => {
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
};
/** Opens a screen inside the loaded Studio, as a link does. */
const go = (page: Page, hash: string) => page.evaluate((to) => (location.hash = to), hash);

/** Holds every model request until `release()`, then refuses it, as pause-stop.spec.ts does: a Job mid-call has Pause and Stop. */
async function holdModels(page: Page) {
  const held: Array<() => void> = [];
  const models = { asked: 0, release: () => held.shift()?.() };
  await page.route(/^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com)\//, async (route) => {
    models.asked += 1;
    await new Promise<void>((answer) => held.push(answer));
    await route.fulfill({ status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'No.' } }, headers: CORS }).catch(() => undefined);
  });
  return models;
}

/** fixtures.ts's recorded replies for the 8-page heme DECK, each kind held until the capture lets it go. One Flag a handout. */
class Desk {
  readonly arrived = new Map<string, number>();
  private gates = new Map<string, { open: () => void; opened: Promise<void> }>();
  hold(...kinds: string[]) {
    for (const kind of kinds) {
      let open!: () => void;
      const opened = new Promise<void>((done) => (open = done));
      this.gates.set(kind, { open, opened });
    }
  }
  release(...kinds: string[]) {
    for (const kind of kinds) {
      this.gates.get(kind)?.open();
      this.gates.delete(kind);
    }
  }
  async asked(kind: string, count = 1) {
    await expect.poll(() => this.arrived.get(kind) ?? 0, { message: `${count} ${kind} request(s)`, timeout: 90_000 }).toBeGreaterThanOrEqual(count);
  }
  private async pass(kind: string) {
    this.arrived.set(kind, (this.arrived.get(kind) ?? 0) + 1);
    await this.gates.get(kind)?.opened;
  }
  async install(page: Page) {
    const gemini = geminiRouter(DECK);
    const claude = anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).' });
    await page.route(GEMINI, async (route: Route) => {
      await this.pass((route.request().postData() ?? '').includes('Return one verdict for every claim') ? 'verify' : 'numbering');
      await gemini(route).catch(() => undefined);
    });
    await page.route(ANTHROPIC, async (route: Route) => {
      const raw = route.request().postData() ?? '';
      const topic = /Write the page for topic (\d+)/.exec(raw)?.[1];
      await this.pass(raw.includes('planning a follow-along lecture handout') ? 'plan' : raw.includes('writing the Summary pages') ? 'summary' : raw.includes('Netflix-based learning') ? 'hooks' : `page${topic ?? 1}`);
      await claude(route).catch(() => undefined);
    });
  }
}

const lectures = async (browser: Browser, names: string[]) => {
  const buffer = await deckPdf(browser);
  return names.map((name) => ({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer }));
};

test('Library: empty, then Jobs of every kind', async ({ page }) => {
  await connect(page);
  await openLibrary(page);
  await expect(page.getByText('No Jobs in this browser yet.')).toBeVisible();
  await expect(page.getByLabel('Import ZIP')).toBeAttached();
  await view(page, 'library/01-empty-library');
  await openMenu(page);
  await shot(page, 'library/02-empty-sidebar-all-jobs-link', { of: page.locator('.recent') });

  // One Job of each kind: a built handout with a Flag to review, a deck, a lecture, a case and a spot test.
  await seed(page, JOBS);
  await page.reload();
  await expect(page.locator('.row b')).toHaveText(['Heme metabolism', 'CVS I', 'Excitability', 'CVS I', 'Mock spot']);
  await view(page, 'library/03-jobs-of-every-kind');
  await view(page, 'library/04-jobs-of-every-kind-whole-page', { fullPage: true });
  await shot(page, 'library/05-job-rows-close-up', { of: page.locator('.sheet.rows') });
  await shot(page, 'library/06-handout-row-with-flag-close-up', { of: row(page, 'Heme metabolism') });
  await expect(row(page, 'Heme metabolism')).toContainText('Handout · 6 of 8 Stages done · 0 of 1 flags reviewed');

  // The sidebar's Recent lists the newest five, each with where it stands.
  await go(page, '#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await openMenu(page);
  const recent = page.getByRole('navigation', { name: 'Recent' });
  await expect(recent.getByRole('link')).toHaveCount(5);
  await view(page, 'library/07-home-with-recent-jobs');
  await shot(page, 'library/08-sidebar-recent-close-up', { of: page.locator('.recent') });
});

test('Library: a running Job has Pause and Stop in its row, on Home and in Recent', async ({ page }) => {
  const models = await holdModels(page);
  await connect(page);
  await openLibrary(page);
  // A handout to run, and a deck with a different name beside it, so that Home's Continue rows are drawn.
  await seed(page, [...stored('x-1', { title: 'Heme metabolism', source: source('x-1', 'heme_metabolism_2026.pdf') }), ...JOBS.filter((j) => j.in === 'deck')]);
  await page.reload();
  await expect(page.locator('.row b')).toHaveText(['Heme metabolism', 'CVS I']);
  await shot(page, 'library/09-library-before-the-run-continue-offered', { of: page.locator('.sheet.rows') });

  await go(page, '#/handout?job=x-1');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect.poll(() => models.asked).toBe(1);

  // The Library row of a running Job carries its Pause and Stop.
  await go(page, '#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause Heme metabolism' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop Heme metabolism' })).toBeVisible();
  await view(page, 'library/10-running-job-row-with-pause-and-stop');
  await shot(page, 'library/11-running-job-row-close-up', { of: row(page, 'Heme metabolism') });

  // Home lists it under Continue, and the sidebar's Recent marks it as running; both open its screen, which has the buttons.
  await go(page, '#/');
  await expect(page.getByRole('link', { name: 'Open Heme metabolism' })).toBeVisible();
  await openMenu(page);
  await expect(page.getByRole('navigation', { name: 'Recent' }).getByRole('link', { name: /^Heme metabolism, Handout, running/ })).toBeVisible();
  await view(page, 'library/12-home-continue-rows-with-a-running-job');
  await shot(page, 'library/13-sidebar-recent-with-a-running-job', { of: page.locator('.recent') });

  // Pause from the Library row: no error, and Continue is back.
  await go(page, '#/library');
  await page.getByRole('button', { name: 'Pause Heme metabolism' }).click();
  const said = row(page, 'Heme metabolism').getByRole('status');
  await expect(said).toContainText('Paused');
  models.release();
  await view(page, 'library/14-row-paused-after-pause');
  await shot(page, 'library/15-paused-row-close-up', { of: row(page, 'Heme metabolism') });
});

test('Library: a batch of handouts, queued, running, paused and resumed', async ({ page, browser }) => {
  const desk = new Desk();
  await connect(page);
  await desk.install(page);
  desk.hold('numbering');
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(await lectures(browser, ['lecture-01', 'lecture-02', 'lecture-03']));
  await expect(page.getByRole('button', { name: 'Queue 3 handouts' })).toBeEnabled();
  await page.locator('section.start').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'library/16-batch-form-three-lectures-queue-button');

  // Queued, the PDFs are read and the Library opens on the batch; the first Job is in its first Stage.
  await page.getByRole('button', { name: 'Queue 3 handouts' }).click();
  const batch = page.locator('.row').filter({ hasText: 'Batch of 3 handouts' });
  await expect(batch).toBeVisible({ timeout: 60_000 });
  await desk.asked('numbering');
  await expect(row(page, 'lecture-01')).toContainText('Running: Inventory and numbering');
  await expect(batch.getByRole('button', { name: 'Pause the batch' })).toBeVisible();
  await view(page, 'library/17-batch-queued-first-job-running');
  await shot(page, 'library/18-batch-and-job-rows-close-up', { of: page.locator('.sheet.rows') });

  // One Job at a time: each is read, numbered and planned, then waits for the person to approve its topic plan.
  desk.hold('plan');
  desk.release('numbering');
  await desk.asked('plan');
  await expect(row(page, 'lecture-01')).toContainText('Running: Topic plan');
  await view(page, 'library/19-batch-first-job-planning');
  desk.release('plan');
  await expect(page.getByText('Waiting for you to approve the topic plan')).toHaveCount(3, { timeout: 120_000 });
  await expect(page.getByText('0 still to run here, 3 waiting for you')).toBeVisible();
  await view(page, 'library/20-batch-three-plans-waiting-for-approval');
  await shot(page, 'library/21-plan-waiting-approve-button-close-up', { of: row(page, 'lecture-01') });

  // The first plan is approved: the Job writes its pages. Pause the batch while it is in a call.
  desk.hold('page2');
  await page.getByRole('button', { name: 'Approve the topic plan of lecture-01' }).click();
  await desk.asked('page2');
  await expect(row(page, 'lecture-01')).toContainText('Running: Pages');
  await view(page, 'library/22-plan-approved-job-writing-pages');
  await batch.getByRole('button', { name: 'Pause the batch' }).click();
  await expect(batch.getByRole('status')).toContainText('Paused');
  desk.release('page2');
  await expect(batch.getByRole('button', { name: 'Resume the batch' })).toBeVisible();
  await view(page, 'library/23-batch-paused-resume-offered');
  await shot(page, 'library/24-batch-paused-row-close-up', { of: batch });

  // Resume the batch: the Job takes up its Pages Stage again, runs the fact-check and waits for its Review.
  await batch.getByRole('button', { name: 'Resume the batch' }).click();
  await expect(row(page, 'lecture-01')).toContainText('Waiting for you to review 1 flag', { timeout: 120_000 });
  await view(page, 'library/25-batch-resumed-first-job-waiting-for-review');
  await shot(page, 'library/26-batch-resumed-rows-close-up', { of: page.locator('.sheet.rows') });
});

test('Library: Export ZIP, delete with Undo, and import the ZIP', async ({ page, browser }) => {
  const desk = new Desk();
  await connect(page);
  await desk.install(page);
  // A real handout, made by the pipeline, so that its ZIP is a whole Job; the other kinds are stored beside it.
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles((await lectures(browser, ['heme_metabolism_2026']))[0]!);
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('link', { name: 'Review 1 flag' })).toBeVisible({ timeout: 60_000 });
  await openLibrary(page);
  await seed(page, JOBS.filter((job) => job.in !== 'handout'));
  await page.reload();
  const name = 'heme metabolism 2026';
  await expect(page.locator('.row b')).toHaveCount(5);
  await expect(row(page, name)).toContainText('Handout · 6 of 8 Stages done · 0 of 1 flags reviewed');

  // The ZIP holds the Job and its files; the same file imports on another computer.
  const zip = page.waitForEvent('download');
  await page.getByRole('button', { name: `Export ZIP of ${name}` }).click();
  const file = await (await zip).path();
  expect(file).toBeTruthy();

  await page.getByRole('button', { name: `Delete ${name}` }).click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText('Delete this handout?');
  await shot(page, 'library/27-delete-dialog-asks');
  await shot(page, 'library/28-delete-dialog-close-up', { of: ask });
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Deleted the handout' })).toContainText(`Deleted the handout “${name}”.`);
  await expect(page.locator('.row b')).toHaveCount(4);
  await shot(page, 'library/29-deleted-with-undo-toast');

  // Undo puts it back, and an imported ZIP does the same for a Job that came from another computer.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.row b')).toHaveCount(5);
  await shot(page, 'library/30-undo-put-it-back');
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.row b')).toHaveCount(4);
  await page.getByLabel('Import ZIP').setInputFiles(file!);
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText(`Imported the handout "${name}".`);
  await expect(page.locator('.row b')).toHaveCount(5);
  await view(page, 'library/31-job-file-imported');
  await shot(page, 'library/32-import-notice-and-rows-close-up', { of: page.locator('section[aria-labelledby="jobs-h"]') });
});
