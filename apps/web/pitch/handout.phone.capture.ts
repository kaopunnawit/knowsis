import { type Browser, type FrameLocator, type Locator, type Page, type Route, expect } from '@playwright/test';
import { CORS, DECK, HEME_PLAN, claudeJson, connect, deckPdf, geminiJson, holdStore, openMenu, paperPdf } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// The same Handout ProMax and Review screens at the width of a phone (Pixel 7). The recorded replies, the Desk and the
// helpers are handout.capture.ts's, copied here because a capture file cannot import another one; run with --project phone.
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


const TOKEN = 'github_pat_e2e_0123456789';
const SITE = 'https://tutor-ploy.github.io/cvs-handouts/heme-metabolism-handout.html';
const DRIVE = 'https://drive.google.com/drive/folders/heme-block';



test.describe('phone', () => {
  test('Handout ProMax on a phone: the form, a run, the result and a Flag to review', async ({ page, browser }) => {
    const desk = new Desk();
    await connect(page);
    await installHolds(page);
    await desk.install(page);
    desk.hold('plan');
    await page.goto('#/handout');
    await expect(page.getByRole('heading', { name: 'Start from a lecture PDF' })).toBeVisible();
    await shot(page, 'handout/01-phone-empty-screen');
    await fillForm(page, browser);
    await toTop(page.locator('section.start'));
    await shot(page, 'handout/02-phone-form-filled');

    // A run in its topic plan Stage, with the Stages, the bar, Pause and Stop in a narrow column.
    await page.getByRole('button', { name: 'Start the handout' }).click();
    await desk.asked('plan');
    await atStep(page, 'Topic plan…');
    await view(page, 'handout/03-phone-stage-running');
    await shot(page, 'handout/04-phone-stage-running-whole-page', { fullPage: true });
    desk.release('plan');

    await expect(page.getByRole('link', { name: 'Review 2 flags' })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('section.now')).toHaveCount(0);
    await view(page, 'handout/05-phone-finished-numbers-and-actions');
    await shot(page, 'handout/06-phone-checks-and-fact-check-counts', { of: region(page, 'checks-h') });

    // The handout's own pages, then the Review of the high Flag.
    await page.getByRole('button', { name: 'Preview pages' }).click();
    const frame = await previewReady(page, 5);
    await pageShot(page, 'handout/07-phone-handout-page-topic-2', frame, 2);
    await page.getByRole('link', { name: 'Review 2 flags' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heme metabolism');
    await expect(flags(page).first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByAltText('Lecture page 4')).toBeVisible();
    await view(page, 'review/01-phone-review-publishing-locked');
    const showPage = await withoutPage(page);
    await shot(page, 'review/02-phone-flag-card-contradicted', { of: card(page) });
    await showPage();
    await shot(page, 'review/03-phone-flag-list', { of: page.locator('section[aria-labelledby="flags-h"]') });
  });

  test('Library on a phone', async ({ page, browser }) => {
    const desk = new Desk();
    await connect(page);
    await installHolds(page);
    await desk.install(page);
    await page.goto('#/handout');
    await fillForm(page, browser);
    await page.getByRole('button', { name: 'Start the handout' }).click();
    await expect(page.getByRole('link', { name: 'Review 2 flags' })).toBeVisible({ timeout: 60_000 });
    await page.goto('#/library');
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
    await view(page, 'library/01-phone-library-with-a-handout');
    await page.goto('#/');
    // A screen that opens closes the menu, so Home is waited for before the menu is.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
    await openMenu(page);
    const recent = page.getByRole('navigation', { name: 'Recent' });
    await expect(recent.getByRole('link')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'true');
    await expect(recent).toBeVisible();
    await shot(page, 'library/02-phone-menu-with-recent-job');
  });
});
