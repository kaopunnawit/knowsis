import { type Browser, type FrameLocator, type Locator, type Page, type Route, expect } from '@playwright/test';
import { CORS, DECK, HEME_PLAN, claudeJson, connect, deckPdf, geminiJson, holdStore, paperPdf } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// Handout ProMax, as a person meets it: the form, a run Stage by Stage, the finished handout, the Review that signs it
// off, and what leaves the Studio. Every model request is answered here with a recorded reply (see `Desk`); a stage that
// is held shows its in-progress screen until the capture lets its reply go.

test.setTimeout(240_000);

const LECTURE = 'heme_metabolism_2026.pdf';

// ---------------------------------------------------------------------------------------------------------------------
// The recorded replies.
//
// The lecture is e2e/fixtures.ts's DECK, planned by its HEME_PLAN. Past papers: handout-papers.spec.ts's AIP item, read
// from its two papers. The writer's bullets, Checks and quiz restate each slide's own words from DECK; the wrong claims
// ("Lead inhibits ALA synthase", "Barbiturates induce ALAS2") are review.spec.ts's, without its test marker. The
// mnemonic, look-alike, [USMLE] line, diagram, hook and quiz are the recorded Job in
// packages/pipelines/src/handout/mdcu-snapshot.test.ts. The verifier's Verdicts are fixtures.ts's geminiRouter, except that
// the contradicted claim's suggested wording is the slide's own ("ALA dehydratase: Inhibited by lead") in place of the
// spec's stand-in "The corrected wording from the page."

// ---------------------------------------------------------------------------------------------------------------------
const AIP = { stem: 'Which enzyme is deficient in acute intermittent porphyria?', options: ['ALA synthase', 'ALA dehydratase', 'Porphobilinogen deaminase', 'Uroporphyrinogen decarboxylase', 'Ferrochelatase'] };
const PAPERS = [
  { name: 'AC_Heme_metabolism_MCQs_recalled_by_the_mdcu72_class_final_version.pdf', heading: 'AC Heme MCQs MDCU72', n: 7 },
  { name: 'Heme-MCQ md70.pdf', heading: 'Heme MCQ MDCU70', n: 15 },
];
const WRONG_LEAD = 'Lead inhibits [[⟨ALA synthase⟩]].';
const WRONG_DRUG = 'Barbiturates induce [[ALAS2]] in the liver.';
const topic = (n: number) => HEME_PLAN.topics[n - 1]!;

const PAGES: Record<number, unknown> = {
  1: {
    sections: [
      { heading: 'Heme structure', bullets: [{ text: '[[Iron]] in a [[protoporphyrin ring]].', contrast: null, pages: [2] }] },
      { heading: 'Roles of heme', bullets: [{ text: '[[Hemoglobin]], [[myoglobin]] and [[cytochromes]].', contrast: null, pages: [3] }] },
    ],
    mnemonic: null, lookalike: null, usmle: null, diagram: null,
    checks: [{ stem: 'What sits in the centre of the protoporphyrin ring?', options: null, answer: 'Iron', explanation: 'The slide: iron in a protoporphyrin ring.', pages: [2] }],
    acKey: [],
  },
  2: {
    sections: [
      { heading: 'Rate-limiting step', bullets: [{ text: '[[⟨ALA synthase⟩]] is the rate-limiting step and needs [[vitamin B6]].', contrast: null, pages: [4] }] },
      { heading: 'Lead', bullets: [{ text: WRONG_LEAD, contrast: null, pages: [4] }, { text: '[[⟨ALA dehydratase⟩]] is inhibited by lead.', contrast: null, pages: [5] }] },
    ],
    mnemonic: null, lookalike: null, usmle: null, diagram: null,
    checks: [{ stem: 'Which enzyme of heme synthesis is the rate-limiting step?', options: ['ALA synthase', 'ALA dehydratase'], answer: 'A', explanation: 'The slide: rate-limiting step; needs vitamin B6.', pages: [4] }],
    acKey: [],
  },
  3: {
    sections: [
      { heading: 'Porphyrias', bullets: [{ text: '[[Acute intermittent porphyria]] and [[porphyria cutanea tarda]].', contrast: null, pages: [6] }, { text: WRONG_DRUG, contrast: null, pages: [6] }] },
      { heading: 'Lead poisoning', bullets: [{ text: '[[Basophilic stippling]] marks lead poisoning.', contrast: null, pages: [7] }] },
    ],
    mnemonic: 'm.) Hemes need glycine and succinyl-CoA.',
    lookalike: 'not lead poisoning, which also raises ALA.',
    usmle: 'Attacks follow fasting or CYP inducers.',
    diagram: { title: 'Heme pathway blocks', mermaid: 'flowchart LR\n  ALA --> PBG\n  class PBG dx' },
    checks: [],
    acKey: [{ id: 'ac-1', answer: 'C', explanation: 'Precursors pile up behind the porphobilinogen deaminase block.', basis: 'handout', recallNote: null }],
  },
};
const SUMMARY = {
  pages: [{
    title: 'Summary',
    sections: [{ heading: 'Heme', bullets: [{ text: '[[⟨ALA synthase⟩]] is rate limiting.', contrast: null, pages: [4] }] }],
    quiz: [
      { stem: 'Quiz: Which vitamin does ALA synthase need?', options: null, answer: 'Vitamin B6', explanation: 'It is the cofactor.', pages: [4] },
      { stem: 'Think: Why does fasting trigger an attack?', options: null, answer: 'Less glucose, more ALA synthase', explanation: 'Glucose suppresses it.', pages: [6] },
    ],
  }],
};
const HOOKS = { hooks: [{ topic: 3, episode: 'House M.D. S1E22', summary: 'House treats Mark, whose stomach pain and normal tests hide a failing brain.' }] };

/** What the verifier says of a claim: review.spec.ts's two wrong claims are flagged, every other claim is supported. */
const verdictFor = (claim: string, text: string) =>
  text.includes('Lead inhibits')
    ? { claim, verdict: 'contradicted', rationale: 'The cited page says the opposite.', quote: null, fix: 'Lead inhibits [[⟨ALA dehydratase⟩]].' }
    : text.includes('Barbiturates induce')
      ? { claim, verdict: 'unsupported', rationale: 'The cited page does not say this.', quote: null, fix: null }
      : { claim, verdict: 'supported', rationale: 'The cited page states it.', quote: null, fix: null };

type Kind = 'numbering' | 'plan' | 'papers' | 'page1' | 'page2' | 'page3' | 'summary' | 'hooks' | 'verify' | 'cdn';

/** Answers every model request with its recorded reply, and keeps the kinds the capture holds until it lets them go. */
class Desk {
  readonly arrived = new Map<Kind, number>();
  private gates = new Map<Kind, { open: () => void; opened: Promise<void> }>();

  hold(...kinds: Kind[]) {
    for (const kind of kinds) {
      let open!: () => void;
      const opened = new Promise<void>((done) => (open = done));
      this.gates.set(kind, { open, opened });
    }
  }
  release(...kinds: Kind[]) {
    for (const kind of kinds) {
      this.gates.get(kind)?.open();
      this.gates.delete(kind);
    }
  }
  /** Resolves once a request of this kind has reached the desk. */
  async asked(kind: Kind) {
    await expect.poll(() => this.arrived.get(kind) ?? 0, { message: `a ${kind} request`, timeout: 60_000 }).toBeGreaterThan(0);
  }

  private async answer(kind: Kind, route: Route, json: unknown) {
    this.arrived.set(kind, (this.arrived.get(kind) ?? 0) + 1);
    await this.gates.get(kind)?.opened;
    // A request the page gave up when it was paused or stopped has no one left to answer.
    await route.fulfill({ json, headers: CORS }).catch(() => undefined);
  }

  /** `numbering: 'by-page'` is for a PDF that is not DECK: every slide prints its own page number, as home-sample.spec.ts answers it. */
  async install(page: Page, options: { papers?: boolean; numbering?: 'deck' | 'by-page' } = {}) {
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const body = route.request().postDataJSON() as { contents: Array<{ parts: Array<{ text?: string }> }> };
      const texts = body.contents.flatMap((c) => c.parts).map((p) => p.text ?? '');
      const all = texts.join('\n');
      if (all.includes('Return one verdict for every claim')) {
        const claims = [...all.matchAll(/^- claim ([\w.-]+)[^:]*: (.*)$/gm)].map((m) => verdictFor(m[1]!, m[2]!));
        return this.answer('verify', route, geminiJson({ verdicts: claims }));
      }
      const asked = texts.flatMap((t) => [...t.matchAll(/^PDF page (\d+):$/gm)].map((m) => Number(m[1])));
      return this.answer('numbering', route, geminiJson({ pages: asked.map((n) => ({ page: n, printed: options.numbering === 'by-page' ? (n === 1 ? null : String(n)) : DECK[n - 1]!.printed })) }));
    });
    // The handout page draws its diagram with mermaid from this CDN: holding it keeps the Build and check Stage on screen.
    await page.route('https://cdnjs.cloudflare.com/**', async (route) => {
      this.arrived.set('cdn', (this.arrived.get('cdn') ?? 0) + 1);
      await this.gates.get('cdn')?.opened;
      await route.continue().catch(() => undefined);
    });
    await page.route('https://api.anthropic.com/**', async (route) => {
      const raw = route.request().postData() ?? '';
      if (raw.includes('planning a follow-along lecture handout')) return this.answer('plan', route, claudeJson(HEME_PLAN));
      if (raw.includes('You read one past-paper (AC) file')) {
        const number = raw.includes('mdcu72') ? '7' : '15';
        return this.answer('papers', route, claudeJson({ items: options.papers === false ? [] : [{ number, ...AIP, topic: 3, answer: null, gloss: null }] }));
      }
      if (raw.includes('writing the Summary pages')) return this.answer('summary', route, claudeJson(SUMMARY));
      if (raw.includes('Netflix-based learning')) return this.answer('hooks', route, claudeJson(HOOKS));
      const n = Number(/Write the page for topic (\d+)/.exec(raw)?.[1] ?? 1);
      return this.answer(`page${n}` as Kind, route, claudeJson(PAGES[n]));
    });
  }
}

/**
 * Holds the app's own file read of the lecture, or its render at the nth image encoded since the page loaded (a lecture
 * of 8 pages encodes 16 images, a past paper 2), until the capture lets go.
 */
async function installHolds(page: Page) {
  await page.addInitScript(() => {
    type Gate = { done: Promise<void>; open: () => void };
    const w = window as unknown as { __hold: { read?: Gate; render: Record<number, Gate>; calls: number } };
    w.__hold = { render: {}, calls: 0 };
    const arrayBuffer = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function (this: File) {
      await w.__hold.read?.done;
      return arrayBuffer.call(this);
    };
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, ...args: Parameters<typeof toBlob>) {
      const gate = w.__hold.render[++w.__hold.calls];
      if (gate) void gate.done.then(() => toBlob.apply(this, args));
      else toBlob.apply(this, args);
    };
  });
}
const holdRead = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as { __hold: { read?: { done: Promise<void>; open: () => void } } }).__hold;
    let open!: () => void;
    h.read = { done: new Promise<void>((done) => (open = done)), open };
  });
const releaseRead = (page: Page) => page.evaluate(() => (window as unknown as { __hold: { read: { open: () => void } } }).__hold.read.open());
const holdRender = (page: Page, at: number) =>
  page.evaluate((at) => {
    const h = (window as unknown as { __hold: { render: Record<number, { done: Promise<void>; open: () => void }> } }).__hold;
    let open!: () => void;
    h.render[at] = { done: new Promise<void>((done) => (open = done)), open };
  }, at);
const releaseRender = (page: Page, at: number) => page.evaluate((at) => (window as unknown as { __hold: { render: Record<number, { open: () => void }> } }).__hold.render[at]!.open(), at);

/**
 * Holds IndexedDB's files store the way a stalled disk does (fixtures.ts's holdStore, which can hold a store once per
 * page): the Stage that reads page images waits, so a Pause or Stop pressed meanwhile shows "Pausing…" or "Stopping…".
 */
async function holdFiles(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => delete (window as unknown as Record<string, unknown>)['let go synapse-files']);
  return holdStore(page, 'synapse-files', 'files');
}

const lecturePdf = async (browser: Browser) => ({ name: LECTURE, mimeType: 'application/pdf', buffer: await deckPdf(browser) });
const papers = (browser: Browser) =>
  Promise.all(PAPERS.map(async ({ name, heading, n }) => ({ name, mimeType: 'application/pdf', buffer: await paperPdf(browser, heading, [{ n, ...AIP }]) })));

/** The Handout form with the lecture, a subject and the past papers chosen. */
async function fillForm(page: Page, browser: Browser, what: { papers?: boolean } = {}) {
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(await lecturePdf(browser));
  await page.getByLabel('Subject block').selectOption('cvs');
  if (what.papers !== false) {
    await page.getByLabel('Choose files', { exact: true }).setInputFiles(await papers(browser));
    await expect(page.getByText('2 files chosen')).toBeVisible();
  }
}

/** The text of the step in flight, and the bar's width. */
const now = (page: Page) => page.locator('section.now');
async function atStep(page: Page, step: string | RegExp) {
  await expect(now(page).locator('h2')).toHaveText(step);
  // The bar eases to its width.
  await page.waitForTimeout(400);
}
/** Brings the top of an element to the top of the screen, so a picture of the screen starts at it. */
const toTop = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: 'start' }));
const stageRow = (page: Page, name: string) => page.locator('.steps li', { hasText: name });

/**
 * Settles the preview's pages and fonts, then lets its frame grow to the whole document, so that a page in it is
 * photographed whole (the frame is otherwise a window of 80% of the screen with a scroll of its own).
 */
async function previewReady(page: Page, pages: number) {
  const frame = page.frameLocator('iframe.preview');
  await expect(frame.locator('section.page[data-fit]')).toHaveCount(pages, { timeout: 30_000 });
  await frame.locator('body').evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator('iframe.preview').evaluate((el: HTMLIFrameElement) => {
    el.style.height = `${el.contentDocument!.documentElement.scrollHeight}px`;
  });
  return frame;
}
/** A page of the handout, photographed whole. */
async function pageShot(page: Page, name: string, frame: FrameLocator, at: number) {
  const target = frame.locator('section.page').nth(at);
  await target.scrollIntoViewIfNeeded();
  await shot(page, name, { of: target });
}

test('Handout ProMax: the empty screen, the form and the samples on Home', async ({ page, browser }) => {
  await connect(page);
  await page.goto('#/handout');
  await expect(page.getByRole('heading', { name: 'Start from a lecture PDF' })).toBeVisible();
  await shot(page, 'handout/01-empty-screen');
  // The pictures of the handouts the Studio's makers published load as the screen is read: wait for all of them.
  await expect.poll(() => page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await shot(page, 'handout/02-empty-screen-whole-page', { fullPage: true });

  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles(await lecturePdf(browser));
  await expect(page.getByRole('button', { name: 'Start the handout' })).toBeEnabled();
  await toTop(page.locator('section.start'));
  await shot(page, 'handout/03-lecture-chosen');

  await page.getByLabel('Subject block').selectOption('cvs');
  await page.getByLabel('Choose files', { exact: true }).setInputFiles(await papers(browser));
  await expect(page.getByText('2 files chosen')).toBeVisible();
  await toTop(page.locator('section.start'));
  await shot(page, 'handout/04-form-filled-subject-and-past-papers');
  await shot(page, 'handout/05-form-close-up', { of: page.locator('section.start') });

  await page.goto('#/');
  const samples = page.locator('.hero .try');
  await expect(samples.getByRole('link')).toHaveText(['Biology', 'Medicine', 'Physics']);
  await shot(page, 'handout/06-home-sample-handouts');
  await shot(page, 'handout/07-home-sample-handouts-close-up', { of: page.locator('.hero') });
});

/** A picture of the screen from its top, where the header's Pause, Stop and Continue sit. */
async function view(page: Page, name: string, options: { of?: Locator; fullPage?: boolean } = {}) {
  // A screen that scrolls a frame into view does so a frame or two after its last change, so the top is taken twice.
  const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await frames();
  await page.evaluate(() => scrollTo(0, 0));
  await frames();
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, name, options);
}
const reading = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test('Handout ProMax: a run, Stage by Stage', async ({ page, browser }) => {
  const desk = new Desk();
  await connect(page);
  await installHolds(page);
  await desk.install(page);
  desk.hold('numbering', 'plan', 'papers', 'page2', 'summary', 'cdn', 'verify');
  await page.goto('#/handout');
  await fillForm(page, browser);

  // Reading the PDF: the lecture is read into the browser, then each page is drawn, then each past paper is read.
  await holdRead(page);
  await holdRender(page, 6);
  await holdRender(page, 17);
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(reading(page, 'Reading').first()).toHaveText(`Reading ${LECTURE}`);
  await expect(page.getByRole('button', { name: 'Stop reading the lecture' })).toBeVisible();
  await view(page, 'handout/08-reading-the-pdf');
  await shot(page, 'handout/09-reading-the-pdf-stop', { of: page.locator('section.start') });
  await releaseRead(page);
  await expect(reading(page, 'Rendering page')).toHaveText('Rendering page 2 of 8');
  await view(page, 'handout/10-rendering-page-2-of-8');
  await releaseRender(page, 6);
  await expect(reading(page, 'Reading past paper')).toContainText('Reading past paper 1 of 2');
  await view(page, 'handout/11-reading-past-paper-1-of-2');
  await releaseRender(page, 17);

  // Stage 1, Inventory and numbering: the printed slide numbers are read from the page images by the second model.
  await desk.asked('numbering');
  await atStep(page, 'Inventory and numbering…');
  await view(page, 'handout/12-stage-1-inventory-running');
  desk.release('numbering');

  // Stage 2, the topic plan.
  await desk.asked('plan');
  await atStep(page, 'Topic plan…');
  await view(page, 'handout/13-stage-2-topic-plan-running');
  desk.release('plan');

  // Stage 3, the past-paper pool.
  await desk.asked('papers');
  await atStep(page, 'Past-paper pool…');
  await view(page, 'handout/14-stage-3-past-papers-running');
  desk.release('papers');

  // Stage 4, Pages: one topic a call, so the screen counts the topics written.
  await desk.asked('page2');
  await atStep(page, 'Writing topic 2 of 3: Synthesis and its rate-limiting step');
  await view(page, 'handout/15-stage-4-pages-writing-topic-2');
  desk.release('page2');
  await desk.asked('summary');
  await atStep(page, 'Writing the summary pages and hooks…');
  await view(page, 'handout/16-stage-4-pages-summary-and-hooks');
  desk.release('summary');

  // Stage 5, Build and check: the pages are laid out in a hidden frame and measured against A4.
  await desk.asked('cdn');
  await atStep(page, 'Build and check…');
  await view(page, 'handout/17-stage-5-build-and-check-running');
  desk.release('cdn');

  // Stage 6, the fact-check: a model from another family reads every claim blind.
  await desk.asked('verify');
  await atStep(page, 'Fact-check…');
  await view(page, 'handout/18-stage-6-fact-check-running');
  desk.release('verify');
  await expect(page.getByRole('link', { name: 'Review 2 flags' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('section.now')).toHaveCount(0);
  await view(page, 'handout/19-run-finished-review-waiting');
});

test('Handout ProMax: Pause, Continue and Stop on a running Job', async ({ page, browser }) => {
  const desk = new Desk();
  await connect(page);
  await installHolds(page);
  await desk.install(page);
  desk.hold('numbering');
  await page.goto('#/handout');
  await fillForm(page, browser, { papers: false });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await desk.asked('numbering');

  // The next Stage reads the page images from the browser's store. The store is held as a slow disk holds it, so the
  // Stage is still reading when Pause is pressed: the button says Pausing… until the read lands.
  const letGo = await holdFiles(page);
  desk.release('numbering');
  await atStep(page, 'Topic plan…');
  await page.getByRole('button', { name: /^Pause / }).click();
  await expect(page.getByRole('button', { name: /^Pausing / })).toHaveText('Pausing…');
  await view(page, 'handout/20-pausing');
  await letGo();
  const said = page.getByRole('status').filter({ hasText: /^(Paused|Stopped)/ });
  await expect(said).toHaveText('Paused. Continue takes it up at the Stage it was in.');
  await expect(page.getByRole('button', { name: 'Continue: Topic plan' })).toBeFocused();
  await view(page, 'handout/21-paused-continue');

  // Continue takes the Job up at the same Stage; Stop ends it the same way, and the Job says it was stopped by the person.
  const letGoAgain = await holdFiles(page);
  await page.getByRole('button', { name: 'Continue: Topic plan' }).click();
  await atStep(page, 'Topic plan…');
  await view(page, 'handout/22-continued-running-again');
  await page.getByRole('button', { name: /^Stop / }).click();
  await expect(page.getByRole('button', { name: /^Stopping / })).toHaveText('Stopping…');
  await view(page, 'handout/23-stopping');
  await letGoAgain();
  await expect(said).toHaveText('Stopped. Nothing continues it until you start it again.');
  await expect(page.getByRole('button', { name: 'Start again: Topic plan' })).toBeFocused();
  await expect(page.getByText('Stopped by you', { exact: true })).toBeVisible();
  await view(page, 'handout/24-stopped-start-again');
});

test('Handout ProMax: Stop while the lecture is read makes no Job', async ({ page, browser }) => {
  const desk = new Desk();
  await connect(page);
  await installHolds(page);
  await desk.install(page);
  await page.goto('#/handout');
  await fillForm(page, browser, { papers: false });
  // The read stops at the next page boundary, so a drawing that is held keeps "Stopping…" on screen.
  await holdRender(page, 4);
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(reading(page, 'Rendering page')).toHaveText('Rendering page 1 of 8');
  await page.getByRole('button', { name: 'Stop reading the lecture' }).click();
  await expect(page.getByRole('button', { name: /^Stopping reading the lecture/ })).toHaveText('Stopping…');
  await shot(page, 'handout/25-stopping-the-read', { of: page.locator('section.start') });
  await releaseRender(page, 4);
  const said = page.getByRole('status').filter({ hasText: /^Stopped/ });
  await expect(said).toHaveText('Stopped. No Job was made from the file being read, and nothing of it was kept.');
  await expect(page.getByRole('button', { name: 'Start the handout' })).toBeEnabled();
  await shot(page, 'handout/26-read-stopped-no-job-made', { of: page.locator('section.start') });
});

/** Runs a whole handout, with the past papers, to the Review link, with every reply answered at once. */
async function finishedHandout(page: Page, browser: Browser) {
  const desk = new Desk();
  await connect(page);
  await installHolds(page);
  await desk.install(page);
  await page.goto('#/handout');
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('link', { name: 'Review 2 flags' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('section.now')).toHaveCount(0);
  return desk;
}
const region = (page: Page, name: string) => page.locator(`section[aria-labelledby="${name}"]`);

test('Handout ProMax: the finished handout, its numbers and its pages', async ({ page, browser }) => {
  await finishedHandout(page, browser);
  await view(page, 'handout/27-result-top');
  await view(page, 'handout/28-result-whole-page', { fullPage: true });
  await shot(page, 'handout/29-numbers-and-actions-close-up', { of: page.locator('header.head') });
  await shot(page, 'handout/30-stages-all-done-close-up', { of: region(page, 'stages-h') });
  await shot(page, 'handout/31-topic-plan-close-up', { of: region(page, 'plan-h') });
  await shot(page, 'handout/32-past-papers-read-close-up', { of: region(page, 'papers-h') });
  await expect(page.getByText('1 item kept, 1 merged across years')).toBeVisible();
  await shot(page, 'handout/33-checks-and-fact-check-counts-close-up', { of: region(page, 'checks-h') });

  // The handout as it prints: A4 pages, the cover, three topic pages and the Summary page.
  await page.getByRole('button', { name: 'Preview pages' }).click();
  const frame = await previewReady(page, 5);
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toHaveAttribute('title', 'Review the high-severity flags first');
  await region(page, 'preview-h').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot(page, 'handout/34-preview-pages-print-locked');
  await pageShot(page, 'handout/35-handout-cover', frame, 0);
  await pageShot(page, 'handout/36-handout-page-topic-1', frame, 1);
  await pageShot(page, 'handout/37-handout-page-topic-2-wrong-claim', frame, 2);
  await pageShot(page, 'handout/38-handout-page-topic-3-past-paper-diagram-hook', frame, 3);
  await pageShot(page, 'handout/39-handout-summary-page', frame, 4);
});

/** Hides "The page" under a Flag, so that a picture of the Flag's card ends with its decision. The function returned shows it again. */
async function withoutPage(page: Page) {
  const style = await page.addStyleTag({ content: 'section[aria-labelledby="page-h"] { display: none !important; }' });
  return () => style.evaluate((el) => el.remove());
}
const card = (page: Page) => page.locator('div.col-wide').first();
const flags = (page: Page) => page.locator('.flag');

async function openReview(page: Page, browser: Browser) {
  await finishedHandout(page, browser);
  await page.getByRole('link', { name: 'Review 2 flags' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heme metabolism');
  await expect(flags(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByAltText('Lecture page 4')).toBeVisible();
  await expect(page.frameLocator('iframe.preview').locator('section.page[data-fit]')).toHaveCount(5, { timeout: 30_000 });
}

test('Review: the Flags, their cards, an edit, a rejection and the sign-off', async ({ page, browser }) => {
  await openReview(page, browser);
  // Publishing and printing wait for the one high-severity Flag.
  await expect(page.getByRole('status').filter({ hasText: 'Publishing stays locked until the high-severity flag is approved, edited or rejected.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeDisabled();
  await view(page, 'review/01-review-publishing-locked');
  await view(page, 'review/02-review-whole-page', { fullPage: true });
  await shot(page, 'review/03-flag-list-close-up', { of: page.locator('section[aria-labelledby="flags-h"]') });

  // The high Flag first: the Claim, the slide it cites, the Verdict and the model that checked it blind.
  await expect(flags(page).first()).toContainText('Contradicted');
  await expect(page.getByText('The cited page says the opposite.')).toBeVisible();
  await shot(page, 'review/04-claim-close-up', { of: region(page, 'claim-h') });
  await shot(page, 'review/05-cited-slide-and-verifier-close-up', { of: page.locator('div.col-wide > div.cols') });
  await shot(page, 'review/06-verifier-close-up', { of: region(page, 'ver-h') });
  const showPage = await withoutPage(page);
  await shot(page, 'review/07-flag-card-contradicted', { of: card(page) });
  await flags(page).nth(1).click();
  await expect(region(page, 'claim-h')).toContainText('Barbiturates induce');
  await expect(page.getByText('The cited page does not say this.')).toBeVisible();
  await shot(page, 'review/08-flag-card-unsupported', { of: card(page) });
  await flags(page).first().click();

  // A person edits the contradicted claim: the box opens on the verifier's suggested wording.
  await page.getByLabel('Your name, for the review log').fill('Tutor Ploy');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel(/Your wording/)).toHaveValue('Lead inhibits [[⟨ALA dehydratase⟩]].');
  await shot(page, 'review/09-editing-the-wording', { of: card(page) });
  await page.getByRole('button', { name: 'Save edit' }).click();
  await showPage();

  // The page is drawn again with the new wording, and the one high Flag has a decision: the gate opens.
  const handoutPage = page.frameLocator('iframe.preview').locator('section.page').nth(2);
  await expect(handoutPage).toContainText('Lead inhibits ⟨ALA dehydratase⟩.');
  await expect(page.getByRole('button', { name: 'Publish' })).toBeEnabled();
  await expect(flags(page).filter({ hasText: 'Edited' })).toHaveCount(1);
  await expect(flags(page).filter({ hasText: 'Unsupported' })).toHaveAttribute('aria-pressed', 'true');
  await view(page, 'review/10-high-flag-edited-gate-open');

  // The other Flag is rejected: the handout keeps the page as the writer made it, and the Flag is closed.
  await page.getByRole('button', { name: 'Reject flag' }).click();
  await expect(flags(page).filter({ hasText: 'Rejected' })).toHaveCount(1);
  await expect(page.getByText('2 flags, 0 still to review.')).toBeVisible();
  await view(page, 'review/11-signed-off-top');
  await shot(page, 'review/12-flag-list-after-sign-off-close-up', { of: page.locator('section[aria-labelledby="flags-h"]') });
  await view(page, 'review/13-signed-off-whole-page', { fullPage: true });

  // The re-rendered page, whole.
  const frame = await previewReady(page, 5);
  await pageShot(page, 'review/14-page-after-the-edit', frame, 2);

  // Print to PDF is open now. The same document Print prints, in a page of its own at A4 with the print rules.
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeEnabled();
  const url = await page.evaluate(() => URL.createObjectURL(new Blob([document.querySelector<HTMLIFrameElement>('iframe.preview')!.srcdoc], { type: 'text/html' })));
  const print = await page.context().newPage();
  await print.setViewportSize({ width: 794, height: 1123 });
  await print.emulateMedia({ media: 'print' });
  await print.goto(url);
  await expect(print.locator('section.page[data-fit]')).toHaveCount(5, { timeout: 30_000 });
  await print.evaluate(() => document.fonts.ready.then(() => undefined));
  await shot(print, 'review/15-print-layout-a4-pages', { fullPage: true });
  await shot(print, 'review/16-print-layout-topic-2-page', { of: print.locator('section.page').nth(2) });
});

const TOKEN = 'github_pat_e2e_0123456789';
const SITE = 'https://tutor-ploy.github.io/cvs-handouts/heme-metabolism-handout.html';
const DRIVE = 'https://drive.google.com/drive/folders/heme-block';

test('Out of the Studio: the exports, the ZIP and the Publish dialog', async ({ page, browser }) => {
  await openReview(page, browser);
  // The sign-off: the high Flag is approved with its suggested wording, the other as it stands.
  await page.getByLabel('Your name, for the review log').fill('Tutor Ploy');
  await page.getByRole('button', { name: 'Approve fix' }).click();
  await expect(flags(page).filter({ hasText: 'Approved' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Approve as is' }).click();
  await expect(flags(page).filter({ hasText: 'Approved' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Publish' })).toBeEnabled();
  await view(page, 'review/17-both-flags-approved-signed-off');
  await shot(page, 'review/18-flag-list-both-approved-close-up', { of: page.locator('section[aria-labelledby="flags-h"]') });

  // A stand-in AnkiConnect, closed at first and then answering what the push asks.
  let ankiOpen = false;
  await page.route('http://127.0.0.1:8765/**', async (route) => {
    if (!ankiOpen) return route.abort('connectionrefused');
    const call = JSON.parse(route.request().postData() ?? '{}') as { action: string; params?: Record<string, unknown> };
    const results: Record<string, unknown> = { version: 6, modelFieldNames: ['Text', 'Back Extra'], createDeck: 1, storeMediaFile: call.params?.filename, addNotes: [11, 12, 13, 14], findCards: [99], setSpecificValueOfCard: [true] };
    return route.fulfill({ json: { result: results[call.action] ?? null, error: null }, headers: CORS });
  });
  await page.getByRole('button', { name: 'Exports' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Anki deck name')).toHaveValue('Heme metabolism');
  await shot(page, 'handout/40-exports-dialog-anki-and-question-bank');
  const bank = page.waitForEvent('download', (d) => d.suggestedFilename() === 'heme-metabolism-question-bank.csv');
  await dialog.getByRole('button', { name: 'Download question bank (.csv)' }).click();
  await bank;
  await expect(dialog.getByRole('status').filter({ hasText: /saved\./ })).toContainText('1 question saved.');
  await shot(page, 'handout/41-question-bank-downloaded', { of: dialog });
  const anki = page.waitForEvent('download', (d) => d.suggestedFilename() === 'heme-metabolism-anki.txt');
  await dialog.getByRole('button', { name: 'Download for import (.txt)' }).click();
  await anki;
  await dialog.getByRole('button', { name: 'Send to Anki' }).click();
  await expect(dialog.getByRole('alert')).toContainText('AnkiConnect add-on (code 2055492159)');
  await shot(page, 'handout/42-anki-closed-how-to-connect', { of: dialog });
  ankiOpen = true;
  await dialog.getByRole('button', { name: 'Send to Anki' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Added' })).toHaveText('Added 4 notes to “Heme metabolism”.');
  await shot(page, 'handout/43-anki-notes-added', { of: dialog });
  await dialog.getByRole('button', { name: 'Close' }).click();

  // With no GitHub token, Publish offers the ZIP: the study page, the fact-check report and the steps to publish them by hand.
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(dialog).toContainText('add a GitHub token in AI connections');
  await shot(page, 'handout/44-publish-dialog-no-token-zip');
  const zip = page.waitForEvent('download', (d) => d.suggestedFilename() === 'heme-metabolism-handout.zip');
  await dialog.getByRole('button', { name: 'Download ZIP' }).click();
  await zip;
  await dialog.getByRole('button', { name: 'Close' }).click();

  // A stand-in GitHub: no repository yet, the first create refused, then Pages builds at once. Nothing is published for real.
  const reply = (route: Route, status: number, json: unknown) => route.fulfill({ status, json, headers: CORS });
  let refuse = true;
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.headers()['authorization'] !== `Bearer ${TOKEN}`) return reply(route, 401, { message: 'Bad credentials' });
    if (pathname === '/user') return reply(route, 200, { login: 'Tutor-Ploy' });
    if (pathname === '/repos/Tutor-Ploy/cvs-handouts') return reply(route, 404, { message: 'Not Found' });
    if (pathname === '/user/repos' && refuse) return reply(route, 403, { message: 'Resource not accessible by personal access token' });
    if (pathname === '/user/repos') return reply(route, 201, { name: 'cvs-handouts', default_branch: 'main' });
    const file = /^\/repos\/Tutor-Ploy\/cvs-handouts\/contents\/(.+)$/.exec(pathname);
    if (file && request.method() === 'GET') return reply(route, 404, { message: 'Not Found' });
    if (file && request.method() === 'PUT') return reply(route, 201, { content: { path: file[1] } });
    if (pathname.endsWith('/pages')) return reply(route, 201, {});
    if (pathname.endsWith('/pages/builds/latest')) return reply(route, 200, { status: 'built' });
    return reply(route, 500, { message: 'unexpected call' });
  });
  const review = page.url();
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Add token' }).click();
  await page.getByLabel('GitHub token').fill(TOKEN);
  await page.locator('form', { has: page.getByLabel('GitHub token') }).getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('Signed in as Tutor-Ploy')).toBeVisible();
  await page.goto(review);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heme metabolism');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(dialog.getByLabel('Repository for this subject block')).toHaveValue('cvs-handouts');
  await dialog.getByLabel('Google Drive folder of the block (optional)').fill(DRIVE);
  const publish = dialog.getByRole('button', { name: 'Publish to GitHub Pages' });
  await expect(publish).toBeDisabled();
  await shot(page, 'handout/45-publish-dialog-needs-permission');
  await dialog.getByLabel(/I have permission to put them on a public website/).check();
  await shot(page, 'handout/46-publish-dialog-ready');
  await publish.click();
  await expect(dialog.getByRole('alert')).toContainText('This token may not do that.');
  await shot(page, 'handout/47-publish-refused-by-github');
  refuse = false;
  await publish.click();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(SITE);
  await expect(dialog).toBeHidden();
  await view(page, 'handout/48-published-address-shown');
  // The cover now carries the QR codes of the page and of the Drive folder.
  await expect(page.frameLocator('iframe.preview').locator('.cover .qr a')).toHaveCount(2);
  const frame = await previewReady(page, 5);
  await pageShot(page, 'handout/49-cover-with-qr-codes', frame, 0);
});

test('Handout ProMax: a sample tapped on Home', async ({ page }) => {
  const desk = new Desk();
  await connect(page);
  await installHolds(page);
  await desk.install(page, { numbering: 'by-page' });
  // The sample's PDF is the Studio's own file; the capture keeps it waiting, then lets it come. The plan is never answered.
  desk.hold('numbering', 'plan');
  let fetched!: () => void;
  const fetching = new Promise<void>((done) => (fetched = done));
  await page.route(/samples\/cardiac-cycle\.pdf/, async (route) => {
    await fetching;
    await route.continue();
  });
  await page.goto('#/');
  await expect(page.locator('.hero .try').getByRole('link')).toHaveText(['Biology', 'Medicine', 'Physics']);
  await holdRead(page);
  await holdRender(page, 6);
  await page.getByRole('link', { name: 'Try the Medicine sample handout' }).click();
  await expect(reading(page, 'Loading')).toHaveText('Loading the Medicine sample…');
  await view(page, 'handout/50-sample-loading');
  fetched();
  await expect(reading(page, 'Reading')).toHaveText('Reading cardiac-cycle.pdf');
  await view(page, 'handout/51-sample-reading');
  await releaseRead(page);
  await expect(reading(page, 'Rendering page')).toHaveText('Rendering page 2 of 10');
  await view(page, 'handout/52-sample-rendering-page-2-of-10');
  await releaseRender(page, 6);
  await desk.asked('numbering');
  await atStep(page, 'Inventory and numbering…');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('cardiac-cycle');
  await view(page, 'handout/53-sample-inventory-running');
  desk.release('numbering');
  await desk.asked('plan');
  await atStep(page, 'Topic plan…');
  await view(page, 'handout/54-sample-topic-plan-running');
});
