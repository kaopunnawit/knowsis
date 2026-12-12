import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Locator, type Page, type Route, expect } from '@playwright/test';
import { CORS, DECK, HEME_PLAN, anthropicRouter, claudeJson, connect, deckPdf, geminiJson, geminiRouter, lookAround, paperPdf } from '../e2e/fixtures.ts';
import { test as base } from './shots.ts';

// The backup recording of the pitch demo (issue #13, "A backup recording exists"): one continuous video of the live Studio
// walking the three demo slices, for the owner to play if the live demo fails. Every model call is answered here with a
// recorded reply (the same ones handout.capture.ts, lecture.capture.ts and connections.capture.ts use, copied as they are),
// and the harness's guard fails the run on any model request that is not.
//
// The run writes docs/pitch/recording/knowsis-demo-recorded-replies.webm, .mp4 and -still.png.
// For trying a change: PITCH_FAST=1 skips the holds, PITCH_ONLY=home,handout,review picks parts, PITCH_SNAPS=<folder>
// saves a picture of the window at each step. None of the three writes the deliverables.

// ---------------------------------------------------------------------------------------------------------------------
// The browser: a window of 1280 by 720 at one pixel for each pixel, which is what a projector shows, recorded to a video of
// 1280 by 720. The harness's own context is 2560 by 1440 and has no video. A Mac's Chrome, as the owner's own computer is.
// ---------------------------------------------------------------------------------------------------------------------
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const FFMPEG = process.env.PITCH_FFMPEG ?? 'ffmpeg';
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/pitch/recording');
const NAME = 'knowsis-demo-recorded-replies';
const MODEL_HOSTS = /^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.openai\.com|openrouter\.ai|[^/]+\/api\/(anthropic|gemini))/;

const test = base.extend({
  context: async ({ browser, baseURL }, use, info) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
      reducedMotion: 'no-preference',
      userAgent: MAC,
      recordVideo: { dir: join(info.outputDir, 'raw'), size: { width: 1280, height: 720 } },
    });
    await lookAround(context);
    // Playwright's video draws no pointer. A small dot follows the mouse in the top frame, so that a viewer sees where the
    // person is pointing; it ignores the mouse and is made once the page has a document to hold it.
    await context.addInitScript(() => {
      if (window !== window.top) return;
      const dot = document.createElement('div');
      dot.setAttribute('aria-hidden', 'true');
      dot.style.cssText =
        'position:fixed;z-index:2147483647;pointer-events:none;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;' +
        'background:rgba(255,196,0,.6);border:2px solid #1a2030;box-shadow:0 0 0 2px rgba(255,255,255,.85);left:-50px;top:-50px;transition:transform .12s ease;';
      const mount = () => {
        if (!dot.isConnected && document.documentElement) document.documentElement.appendChild(dot);
      };
      mount();
      addEventListener('DOMContentLoaded', mount);
      new MutationObserver(mount).observe(document, { childList: true });
      addEventListener('mousemove', (e) => { mount(); dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`; }, true);
      addEventListener('mousedown', () => { dot.style.transform = 'scale(.65)'; }, true);
      addEventListener('mouseup', () => { dot.style.transform = 'scale(1)'; }, true);
    });
    await use(context);
    await context.close();
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// Pace. A recording is the one place a sleep is right: each hold below is a moment the viewer needs to read the screen.
// ---------------------------------------------------------------------------------------------------------------------
const FAST = process.env.PITCH_FAST === '1';
const ALL = ['home', 'handout', 'review', 'lecture', 'models', 'end'];
const PARTS = new Set((process.env.PITCH_ONLY ?? ALL.join(',')).split(','));
const whole = ALL.every((part) => PARTS.has(part)) && !FAST;
const hold = (page: Page, ms: number) => (FAST ? Promise.resolve() : page.waitForTimeout(ms));
const SNAPS = process.env.PITCH_SNAPS;
let snaps = 0;
/** For trying a change: a picture of the window as it is, under PITCH_SNAPS. */
const snap = async (page: Page, name: string) => {
  if (SNAPS) await page.screenshot({ path: join(SNAPS, `${String(++snaps).padStart(2, '0')}-${name}.png`) });
};

/** Wall-clock moments, so that the video's timeline can be told afterwards. */
const marks: Array<{ name: string; at: number }> = [];
const mark = (name: string) => {
  marks.push({ name, at: Date.now() });
  console.log(`${new Date().toISOString().slice(11, 19)} ${name}`);
};

const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** Scrolls the window to `y` the way a hand on a wheel does: eased, over `ms`. */
async function scrollToY(page: Page, y: number, ms = 700) {
  await page.evaluate(
    ([to, over]) =>
      new Promise<void>((done) => {
        const from = scrollY;
        if (!over || Math.abs(to - from) < 2) {
          scrollTo(0, to);
          return done();
        }
        const t0 = performance.now();
        const step = (now: number) => {
          const k = Math.min(1, (now - t0) / over);
          const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
          scrollTo(0, from + (to - from) * ease);
          if (k < 1) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      }),
    [Math.max(0, Math.round(y)), FAST ? 0 : ms] as const,
  );
}
/** Scrolls so that the top of `target` sits `top` pixels below the top of the window. */
async function bringTo(page: Page, target: Locator, top = 24, ms = 700) {
  await scrollToY(page, await target.evaluate((el, at) => el.getBoundingClientRect().top + scrollY - at, top), ms);
}
/** Scrolls so that the bottom of `target` sits `gap` pixels above the bottom of the window. */
async function bringBottomTo(page: Page, target: Locator, gap = 16, ms = 700) {
  await scrollToY(page, await target.evaluate((el, at) => el.getBoundingClientRect().bottom + scrollY - innerHeight + at, gap), ms);
}

/** Makes sure `target` is in the window, scrolling to the middle for it when it is not. */
async function show(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (box && box.y > 8 && box.y + box.height < 712) return;
  await scrollToY(page, await target.evaluate((el) => el.getBoundingClientRect().top + scrollY - (innerHeight - el.getBoundingClientRect().height) / 2));
}
/** Moves the pointer to `target` along a path, as a hand does, so that the video shows it coming. */
async function glide(page: Page, target: Locator) {
  await show(page, target);
  const box = await target.boundingBox();
  if (!box) throw new Error('Nothing on screen to point at.');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: FAST ? 2 : 22 });
}
async function press(page: Page, target: Locator) {
  await glide(page, target);
  await hold(page, 250);
  await target.click();
}
/** Types into a field with the delay of a person typing. */
async function typeInto(page: Page, field: Locator, text: string) {
  await press(page, field);
  await field.pressSequentially(text, { delay: FAST ? 0 : 70 });
}

// ---------------------------------------------------------------------------------------------------------------------
// The recorded replies for Handout ProMax, copied from handout.capture.ts as they are.
//
// The lecture is e2e/fixtures.ts's DECK, planned by its HEME_PLAN. Past papers: handout-papers.spec.ts's AIP item, read
// from its two papers. The writer's bullets, Checks and quiz restate each slide's own words from DECK; the wrong claims
// ("Lead inhibits ALA synthase", "Barbiturates induce ALAS2") are review.spec.ts's, without its test marker. The
// mnemonic, look-alike, [USMLE] line, diagram, hook and quiz are the recorded Job in
// packages/pipelines/src/handout/mdcu-snapshot.test.ts. The verifier's Verdicts are fixtures.ts's geminiRouter, except that
// the contradicted claim's suggested wording is the slide's own ("ALA dehydratase: Inhibited by lead") in place of the
// spec's stand-in "The corrected wording from the page."
// ---------------------------------------------------------------------------------------------------------------------
const LECTURE = 'heme_metabolism_2026.pdf';
const AIP = { stem: 'Which enzyme is deficient in acute intermittent porphyria?', options: ['ALA synthase', 'ALA dehydratase', 'Porphobilinogen deaminase', 'Uroporphyrinogen decarboxylase', 'Ferrochelatase'] };
const PAPERS = [
  { name: 'AC_Heme_metabolism_MCQs_recalled_by_the_mdcu72_class_final_version.pdf', heading: 'AC Heme MCQs MDCU72', n: 7 },
  { name: 'Heme-MCQ md70.pdf', heading: 'Heme MCQ MDCU70', n: 15 },
];
const WRONG_LEAD = 'Lead inhibits [[⟨ALA synthase⟩]].';
const WRONG_DRUG = 'Barbiturates induce [[ALAS2]] in the liver.';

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

const lecturePdf = async (browser: Browser) => ({ name: LECTURE, mimeType: 'application/pdf', buffer: await deckPdf(browser) });
const papers = (browser: Browser) =>
  Promise.all(PAPERS.map(async ({ name, heading, n }) => ({ name, mimeType: 'application/pdf', buffer: await paperPdf(browser, heading, [{ n, ...AIP }]) })));

/** The text of the step in flight, and the bar's width. */
const now = (page: Page) => page.locator('section.now');
async function atStep(page: Page, step: string | RegExp) {
  await expect(now(page).locator('h2')).toHaveText(step);
  // A screen that replaced the form is shown from its top.
  await scrollToY(page, 0, 0);
  // The bar eases to its width.
  await page.waitForTimeout(FAST ? 0 : 400);
}
const reading = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const region = (page: Page, name: string) => page.locator(`section[aria-labelledby="${name}"]`);
const flags = (page: Page) => page.locator('.flag');
/** The Review's handout page has been drawn again with the approved wording, and the screen has settled after it. */
async function rendered(page: Page) {
  await expect(page.frameLocator('iframe.preview').locator('section.page').nth(2)).toContainText('Lead inhibits ⟨ALA dehydratase⟩.');
  await page.waitForTimeout(FAST ? 300 : 800);
}

// ---------------------------------------------------------------------------------------------------------------------
// The recorded replies for Lecture Digested, copied from lecture.capture.ts as they are.
// They are the ones apps/web/e2e/lecture.spec.ts uses. The YouTube player is the real one: its thumbnail is the owner's own
// public lecture, QYNaUkXtS-E, 1:38:10 long.
// ---------------------------------------------------------------------------------------------------------------------
const LINK = 'https://youtu.be/QYNaUkXtS-E';

const ANALYSIS = {
  title: 'CVS EP.1 สรีรวิทยา',
  overview: 'ติว excitability ของ cardiac muscle และผลของ electrolyte',
  topics: [
    { start: '00:00:00', end: '00:10:00', title: 'Intro', summary: 'แนะนำ', subtopics: [] },
    { start: '00:10:00', end: '00:20:00', title: 'Electrolytes', summary: 'K และ Ca', subtopics: [] },
    { start: '00:20:00', end: '00:25:00', title: 'ECG', summary: 'QT', subtopics: [] },
  ],
  youtube: { intro: 'ติว CVS: excitability <ของ> cardiac muscle', chapters: [{ time: '00:00:00', title: 'Intro' }, { time: '00:10:00', title: 'Electrolytes' }, { time: '00:20:00', title: 'ECG' }], hashtags: ['CVS', 'MDCU82'] },
  issues: [{ time: '00:15:05', type: 'factual_error', severity: 'medium', quote: 'hypercalcemia ก็จะ block excitability', problem: 'Ca ไม่ได้ทำแบบ K', correction: 'Ca²⁺ ทำให้ threshold potential สูงขึ้น excitability จึงลดลง' }],
  summary: [{ text: 'Ca²⁺ raises the threshold potential', time: '00:15:05' }],
  quiz: [{ question: 'Which change raises the threshold potential?', options: ['Hyperkalemia', 'Hypercalcemia', 'Hypokalemia', 'Hyponatremia'], answer: 'B', explanation: 'Calcium raises the threshold.', start: '00:15:05', end: '00:16:00' }],
};

// Two entries the lecture backs, one for a term the lecturer never says and one for a time past the end.
const GLOSSARY = [
  { term: 'hypercalcemia', definition: 'Ca²⁺ ในเลือดสูง ทำให้ excitability ลดลง', time: '00:15:05' },
  { term: 'electrolyte', definition: 'ไอออนในเลือดที่ผู้สอนไล่ทีละตัว', time: '00:10:00' },
  { term: 'tetany', definition: 'ไม่มีใน transcript', time: '00:15:05' },
  { term: 'hyperkalemia', definition: 'เวลานี้เกินความยาว lecture', time: '01:30:00' },
];

// What the check against a handout answers (lecture.spec.ts, "checks a session against a handout").
const LISTING = {
  statements: [
    { time: '15:05', quote: 'hypercalcemia', claim: 'Hypercalcemia blocks excitability like hyperkalemia', pages: [2] },
    { time: '20:00', quote: 'QT ยาวขึ้น', claim: 'Hypocalcemia lengthens the QT interval', pages: [1] },
  ],
};
const VERDICTS = [
  { claim: 's1', verdict: 'contradicted', rationale: 'Page 2 says calcium raises the threshold.', quote: 'Ca raises the threshold potential', fix: 'Ca²⁺ raises the threshold potential.' },
  { claim: 's2', verdict: 'uncertain', rationale: 'Page 1 names QT without saying which way it moves.', quote: null, fix: null },
];

/** The recorded reply for each window of the transcript: the spec's two, then nothing said in the rest. */
const WINDOW_SEGMENTS = [
  [{ start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' }, { start: 600, end: 610, text: 'ต่อไปดู electrolyte แต่ละตัว' }],
  [{ start: 5, end: 12, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' }, { start: 300, end: 305, text: 'hypocalcemia ทำให้ QT ยาวขึ้น' }],
];

/**
 * Answers every model call this screen makes, holding the ones a picture needs to catch in flight: `hold('w0', 'analyze')`
 * before the run starts, `release('w0')` to let that reply through. Names: w0 to w6 (a window of the transcript), analyze,
 * listing (what the tutor states) and s1, s2 (the verifier's Verdict for a statement).
 */
async function models(page: Page) {
  const held = new Map<string, { gate: Promise<void>; open: () => void }>();
  const hold = (...names: string[]) =>
    names.forEach((name) => {
      let open!: () => void;
      held.set(name, { gate: new Promise<void>((resolve) => (open = resolve)), open });
    });
  const release = (...names: string[]) => names.forEach((name) => held.get(name)?.open());
  const answer = async (name: string, send: () => Promise<void>) => {
    await held.get(name)?.gate;
    // A request the screen gave up on (Pause, Stop) can no longer be answered.
    await send().catch(() => undefined);
  };

  const handout = geminiRouter(DECK);
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    if (raw.includes('Return one verdict for every claim')) {
      const name = ['s1', 's2'].find((s) => raw.includes(`claim ${s}`));
      if (!name) return handout(route);
      return answer(name, () => route.fulfill({ json: geminiJson({ verdicts: VERDICTS.filter((v) => v.claim === name) }), headers: CORS }));
    }
    if (!raw.includes('startOffset')) return handout(route);
    const index = Number(/"startOffset":"(\d+)s"/.exec(raw)?.[1] ?? 0) / 900;
    return answer(`w${index}`, () => route.fulfill({ json: geminiJson({ segments: WINDOW_SEGMENTS[index] ?? [] }), headers: CORS }));
  });
  const heme = anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] and [[ALAS2]].' });
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    if (raw.includes('You review lecture recordings')) return answer('analyze', () => route.fulfill({ json: claudeJson({ ...ANALYSIS, glossary: GLOSSARY }), headers: CORS }));
    if (raw.includes("You prepare a tutor's recorded session")) return answer('listing', () => route.fulfill({ json: claudeJson(LISTING), headers: CORS }));
    return heme(route);
  });
  return { hold, release };
}

/**
 * A handout the way lecture.spec.ts seeds one for the check: two pages of text, and a stand-in for each page's picture,
 * written to the two IndexedDB stores the Studio keeps its Jobs and files in (jobs.ts: `synapse-jobs` and `synapse-files`).
 */
async function seedCvsHandout(page: Page) {
  await page.evaluate(async () => {
    const put = (db: string, store: string, key: string, value: unknown) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open(db);
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          try {
            const write = open.result.transaction(store, 'readwrite');
            write.objectStore(store).put(value, key);
            write.oncomplete = () => (open.result.close(), done());
            write.onerror = () => fail(write.error);
          } catch (error) {
            fail(error);
          }
        };
      });
    const pages = ['ECG: QT interval', 'Ca raises the threshold potential'].map((text, i) => ({ page: i + 1, text, landscape: true }));
    await put('synapse-jobs', 'jobs', 'h-cvs', { id: 'h-cvs', kind: 'handout', title: 'CVS handout', createdAt: '2026-12-07T10:00:00.000Z', source: { id: 'src-cvs', name: 'cvs.pdf', pageCount: 2, pages }, papers: [], done: [] });
    for (const n of [1, 2]) await put('synapse-files', 'files', `full:h-cvs:${n}`, new Uint8Array([255, 216, 255, 217]));
  });
}

const playerTitle = (page: Page) => page.frameLocator('iframe[src*="youtube.com/embed"]').getByText('Physiology of CVS by Kaopun').first();
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** Start, once the player has read the video's length (it takes a moment after the thumbnail shows). */
async function start(page: Page) {
  const button = page.getByRole('button', { name: 'Start: transcribe and analyse' });
  await glide(page, button);
  await hold(page, 250);
  await expect(async () => {
    await button.click();
    await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
}

// ---------------------------------------------------------------------------------------------------------------------
// The recorded replies for AI connections, copied from connections.capture.ts as they are: an Ollama that lacks the Fully
// local Preset's models, and its download answered line by line. Sizes are the placeholders of e2e/connections.spec.ts.
// ---------------------------------------------------------------------------------------------------------------------
/** Ollama's `/v1/models`, `/api/ps` and chat answers for a server holding `have`, as e2e/connections.spec.ts answers them. */
async function ollama(page: Page, have: string[]) {
  await page.route('http://localhost:11434/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/v1/models') return route.fulfill({ json: { data: have.map((id) => ({ id })) }, headers: CORS });
    if (pathname === '/api/ps') return route.fulfill({ json: { models: [{ name: have[0], context_length: 32_768 }] }, headers: CORS });
    const reply = { id: 'c1', object: 'chat.completion', created: 1, model: have[0], choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    return route.fulfill({ json: reply, headers: CORS });
  });
}
/** The Knowsis App is not running on this computer. */
const noApp = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));

const status = (page: Page) => page.locator('.hero .status');
const presets = (page: Page) => page.getByRole('group', { name: 'Preset' }).getByRole('button');
const presetBox = (page: Page) => page.locator('section[aria-labelledby="preset-h"]');
const local = (page: Page) => page.locator('.row', { hasText: 'Models on your computer' });
const side = (page: Page) => page.getByRole('complementary', { name: 'Knowsis' });

// ---------------------------------------------------------------------------------------------------------------------
// What is made of the raw recording: the first seconds of a page are white while it loads, so the video starts at the first
// frame that shows the Studio; the webm and the mp4 are the same video.
// ---------------------------------------------------------------------------------------------------------------------
const ffmpeg = (args: string[], options: { encoding?: 'utf8' } = {}) => execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 256e6, ...options });

/** The second at which Home is first on screen whole: the dark Start button of its first card, which the sidebar alone does not draw. */
function firstPaint(raw: string): number {
  // One grey pixel for each frame, 25 frames a second: the mean of the 40 by 20 pixels the button covers.
  const pixels = ffmpeg(['-t', '20', '-i', raw, '-vf', 'crop=40:20:300:650,fps=25,scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-']) as unknown as Buffer;
  const at = pixels.findIndex((grey) => grey < 100);
  if (at < 0) throw new Error('The recording never shows Home in its first 20 seconds.');
  return at / 25;
}

function makeFiles(raw: string, stillAt: (trimmedFrom: number) => number) {
  mkdirSync(OUT, { recursive: true });
  const from = firstPaint(raw);
  const webm = join(OUT, `${NAME}.webm`);
  const mp4 = join(OUT, `${NAME}.mp4`);
  ffmpeg(['-ss', String(from), '-i', raw, '-an', '-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', '-r', '25', webm]);
  // H.264 in yuv420p, no audio; the bitrate comes down before the size passes 20 MB.
  for (const crf of [20, 24, 28, 32, 36]) {
    ffmpeg(['-ss', String(from), '-i', raw, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', '25', '-movflags', '+faststart', mp4]);
    if (statSync(mp4).size < 20 * 1024 * 1024) break;
  }
  ffmpeg(['-ss', String(stillAt(from)), '-i', mp4, '-frames:v', '1', join(OUT, `${NAME}-still.png`)]);
  return { from, webm, mp4 };
}

test('The backup recording: Home, Handout ProMax, Review, Lecture Digested and Any model, in one video', async ({ context, browser }, info) => {
  test.setTimeout(FAST ? 240_000 : 1_200_000);
  const errors: string[] = [];
  let modelCalls = 0;
  context.on('request', (request) => {
    if (MODEL_HOSTS.test(request.url())) modelCalls++;
  });

  // The files are made before the recording starts: they are the owner's slides and past papers, chosen in the form.
  const lecture = await lecturePdf(browser);
  const past = await papers(browser);

  const created = Date.now();
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => message.type() === 'error' && errors.push(`console: ${message.text()}`));

  // Everything that answers a request is set up before the first page loads.
  const desk = new Desk();
  await connect(page);
  await installHolds(page);
  await desk.install(page);
  await noApp(page);
  const have = ['gpt-oss:20b'];
  await ollama(page, have);
  // Ollama sends a line of JSON for each step, and a line for each layer with its bytes so far. This page answers the
  // download itself, line by line, so the bar can be shown part-way (connections.capture.ts).
  await page.addInitScript(() => {
    const real = window.fetch;
    const open: Record<string, ReadableStreamDefaultController<Uint8Array>> = {};
    Object.assign(window, { pulled: open });
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin !== 'http://localhost:11434' || url.pathname !== '/api/pull') return real(input, init);
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      const body = new ReadableStream<Uint8Array>({ start: (controller) => void (open[model] = controller) });
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/x-ndjson', 'access-control-allow-origin': '*' } }));
    };
  });
  const say = (model: string, line: object) =>
    page.evaluate(([m, l]) => (window as unknown as { pulled: Record<string, ReadableStreamDefaultController<Uint8Array>> }).pulled[m as string]!.enqueue(new TextEncoder().encode(`${JSON.stringify(l)}\n`)), [model, line] as const);
  const finish = async (model: string) => {
    have.push(model);
    await say(model, { status: 'success' });
    await page.evaluate((m) => (window as unknown as { pulled: Record<string, ReadableStreamDefaultController<Uint8Array>> }).pulled[m]!.close(), model);
  };
  const layer = (model: string, completed: number) => say(model, { status: 'pulling layer', digest: `sha256:${model}`, total: 8e9, completed });

  // -------------------------------------------------------------------------------------------------------------------
  // 1. Home, Ready on the Best quality Preset.
  // -------------------------------------------------------------------------------------------------------------------
  await page.goto('#/');
  await expect(status(page)).toContainText(/Ready\s*Claude Opus 5\.5 · high effort writes, Gemini 4 Carbon · high effort checks\./);
  await expect(page.locator('.hero .try .btn')).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  mark('home');
  await snap(page, 'home');
  await hold(page, 3000);

  // -------------------------------------------------------------------------------------------------------------------
  // 2. Handout ProMax: the form, the read, each Stage, one Pause and Continue, the finished Job and its checks.
  // -------------------------------------------------------------------------------------------------------------------
  if (PARTS.has('handout')) {
    desk.hold('numbering', 'plan', 'papers', 'page2', 'summary', 'cdn', 'verify');
    await press(page, side(page).getByRole('link', { name: /^Handout ProMax/ }));
    await expect(page.getByRole('heading', { name: 'Start from a lecture PDF' })).toBeVisible();
    mark('handout-form');
    await hold(page, 1500);

    const lectureInput = page.getByLabel('Lecture PDF', { exact: true });
    await glide(page, lectureInput);
    await hold(page, 300);
    await lectureInput.setInputFiles(lecture);
    await expect(page.getByRole('button', { name: 'Start the handout' })).toBeEnabled();
    await hold(page, 900);
    await press(page, page.getByLabel('Subject block'));
    await page.getByLabel('Subject block').selectOption('cvs');
    await hold(page, 600);
    const choose = page.locator('label.btn', { hasText: 'Choose files' });
    await glide(page, choose);
    await hold(page, 300);
    await page.getByLabel('Choose files', { exact: true }).setInputFiles(past);
    await expect(page.getByText('2 files chosen')).toBeVisible();
    await bringTo(page, page.locator('section.start'), 24);
    await settle(page);
    mark('handout-form-filled');
    await snap(page, 'handout-form');
    await hold(page, 2500);

    // Reading the PDF: the lecture is read into the browser, then each page is drawn, then each past paper is read.
    await holdRead(page);
    await holdRender(page, 6);
    await holdRender(page, 17);
    await press(page, page.getByRole('button', { name: 'Start the handout' }));
    mark('handout-start');
    await scrollToY(page, 0, 600);
    await expect(reading(page, 'Reading').first()).toHaveText(`Reading ${LECTURE}`);
    await snap(page, 'handout-reading');
    await hold(page, 1500);
    await releaseRead(page);
    await expect(reading(page, 'Rendering page')).toHaveText('Rendering page 2 of 8');
    await hold(page, 1500);
    await releaseRender(page, 6);
    await expect(reading(page, 'Reading past paper')).toContainText('Reading past paper 1 of 2');
    await hold(page, 1500);
    await releaseRender(page, 17);

    // Stage 1 to 3, each on screen for as long as a person needs to read its name and its bar.
    await desk.asked('numbering');
    await atStep(page, 'Inventory and numbering…');
    mark('stage-1');
    await snap(page, 'stage-1');
    await hold(page, 2500);
    desk.release('numbering');

    await desk.asked('plan');
    await atStep(page, 'Topic plan…');
    mark('stage-2');
    await hold(page, 2500);
    desk.release('plan');

    await desk.asked('papers');
    await atStep(page, 'Past-paper pool…');
    mark('stage-3');
    await hold(page, 2500);
    desk.release('papers');

    // Stage 4, Pages: one topic a call. In the middle of the run, a Pause and a Continue.
    await desk.asked('page2');
    await atStep(page, 'Writing topic 2 of 3: Synthesis and its rate-limiting step');
    mark('stage-4');
    await snap(page, 'stage-4');
    await hold(page, 1500);
    await press(page, page.getByRole('button', { name: /^Pause / }));
    const said = page.getByRole('status').filter({ hasText: /^(Paused|Stopped)/ });
    await expect(said).toHaveText('Paused. Continue takes it up at the Stage it was in.');
    mark('paused');
    await snap(page, 'paused');
    await hold(page, 2000);
    await press(page, page.getByRole('button', { name: /^Continue/ }));
    await atStep(page, 'Writing topic 2 of 3: Synthesis and its rate-limiting step');
    mark('continued');
    await hold(page, 1500);
    desk.release('page2');

    await desk.asked('summary');
    await atStep(page, 'Writing the summary pages and hooks…');
    await hold(page, 2500);
    desk.release('summary');

    await desk.asked('cdn');
    await atStep(page, 'Build and check…');
    mark('stage-5');
    await hold(page, 2500);
    desk.release('cdn');

    await desk.asked('verify');
    await atStep(page, 'Fact-check…');
    mark('stage-6');
    await snap(page, 'stage-6');
    await hold(page, 2500);
    desk.release('verify');

    // The finished Job: its numbers, then the checks and the fact-check counts.
    await expect(page.getByRole('link', { name: 'Review 2 flags' })).toBeVisible({ timeout: 60_000 });
    await expect(now(page)).toHaveCount(0);
    await expect(page.getByText(/18 claims checked · 2 Flags/)).toBeVisible();
    await scrollToY(page, 0);
    await settle(page);
    mark('handout-finished');
    await snap(page, 'handout-finished');
    await hold(page, 3000);
    await expect(page.getByText('1 item kept, 1 merged across years')).toBeVisible();
    await bringTo(page, region(page, 'checks-h'), 70, 900);
    await expect(region(page, 'checks-h')).toContainText('18 claims checked blind by');
    mark('handout-checks');
    await snap(page, 'handout-checks');
    await hold(page, 4500);
    await scrollToY(page, 0, 800);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // 3. Review: the contradicted Flag, Approve fix, the second Flag, the reviewer's name, Publish, the handout page.
  // -------------------------------------------------------------------------------------------------------------------
  if (PARTS.has('review') && PARTS.has('handout')) {
    await press(page, page.getByRole('link', { name: 'Review 2 flags' }));
    await expect(heading(page)).toHaveText('Heme metabolism');
    await expect(flags(page).first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByAltText('Lecture page 4')).toBeVisible();
    await expect(page.frameLocator('iframe.preview').locator('section.page[data-fit]')).toHaveCount(5, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
    await scrollToY(page, 0, 0);
    await settle(page);
    mark('review');
    await snap(page, 'review');
    await hold(page, 2500);

    // The review log records the name a person typed when they decided, so the name comes first.
    await typeInto(page, page.getByLabel('Your name, for the review log'), 'Tutor Ploy');
    await hold(page, 500);

    // The contradicted Flag: the claim, the slide it cites and the verifier's line; then the suggested fix.
    const card = page.locator('div.col-wide').first();
    await expect(flags(page).first()).toContainText('Contradicted');
    await expect(page.getByText('The cited page says the opposite.')).toBeVisible();
    await bringTo(page, card, 8, 800);
    await settle(page);
    mark('review-flag');
    await snap(page, 'review-flag');
    await hold(page, 3000);
    await bringBottomTo(page, region(page, 'fix-h'), 14, 800);
    await settle(page);
    mark('review-fix');
    await snap(page, 'review-fix');
    await hold(page, 3000);
    await press(page, page.getByRole('button', { name: 'Approve fix' }));
    await expect(flags(page).filter({ hasText: 'Approved' })).toHaveCount(1);
    // The page is drawn again with the approved wording, and the screen scrolls to it as it loads; the capture waits for that.
    await rendered(page);

    // The second Flag is selected next: an unsupported claim, which no page backs. Nothing is decided on it: a claim the
    // cited page does not support is not something to approve, edit or reject on a recording.
    await expect(region(page, 'claim-h')).toContainText('Barbiturates induce');
    await bringTo(page, card, 8, 800);
    await expect(page.getByText('The cited page does not say this.')).toBeVisible();
    await settle(page);
    mark('review-second');
    await snap(page, 'review-second');
    await hold(page, 3000);

    // The gate is open on the one High Flag alone: Publish is enabled, and the list still says one Flag is left to review.
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeEnabled();
    await expect(page.getByText('2 flags, 1 still to review.')).toBeVisible();
    await expect(page.getByText('Every high-severity flag has a decision; the handout can be exported and published.')).toBeVisible();
    await scrollToY(page, 0, 800);
    await glide(page, page.getByRole('button', { name: 'Publish', exact: true }));
    await settle(page);
    mark('review-gate-open');
    await snap(page, 'review-gate-open');
    await hold(page, 3000);

    // The handout page, once: the approved Flag is opened and its page is drawn with the approved wording.
    await press(page, flags(page).filter({ hasText: 'Approved' }));
    await rendered(page);
    await bringTo(page, region(page, 'page-h'), 16, 900);
    await settle(page);
    mark('review-page');
    await snap(page, 'review-page');
    await hold(page, 3500);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // 4. Lecture Digested: the link, the run, the finished lecture, a chapter, the Quiz, the check against a handout, a pin.
  // -------------------------------------------------------------------------------------------------------------------
  if (PARTS.has('lecture')) {
    mark('lecture-begin');
    const { hold: holdModel, release } = await models(page);
    holdModel('w0', 'w1', 'analyze', 'listing', 's2');
    // The handout the lecture is checked against is the CVS one lecture.spec.ts seeds: written to the Studio's store now.
    // The Studio's stores exist once a handout has been made, as the run above made one.
    mark('lecture-seeding');
    await seedCvsHandout(page);
    mark('lecture-seeded');
    await scrollToY(page, 0, 0);
    await press(page, side(page).getByRole('link', { name: /^Lecture Digested/ }));
    await expect(page.getByLabel('YouTube link')).toBeVisible();
    await expect(page.getByText('A lecture file, or a link that needs your sign-in')).toBeVisible();
    mark('lecture-form');
    await snap(page, 'lecture-form');
    await hold(page, 1500);

    await typeInto(page, page.getByLabel('YouTube link'), LINK);
    await hold(page, 500);
    await press(page, page.getByRole('button', { name: 'Check link' }));
    await expect(page.getByText('[CVS I EP.1] Physiology of CVS by Kaopun · Academic MDCU82')).toBeVisible();
    await expect(playerTitle(page)).toBeVisible({ timeout: 30_000 });
    await hold(page, 1000);
    await bringTo(page, page.locator('form.start'), 24, 600);
    mark('lecture-checked');
    await snap(page, 'lecture-checked');
    await hold(page, 2500);

    await start(page);
    const step = page.locator('section.now h2');
    await expect(step).toHaveText(/^Transcribing 0:00–15:00 of 1:38:1\d$/);
    await scrollToY(page, 0, 400);
    await settle(page);
    mark('lecture-window-1');
    await snap(page, 'lecture-window-1');
    await hold(page, 2500);
    release('w0');
    await expect(step).toHaveText(/^Transcribing 15:00–30:00 of 1:38:1\d$/);
    mark('lecture-window-2');
    await hold(page, 2500);
    release('w1');
    await expect(step).toHaveText('Writing chapters, summary, quiz and flags…');
    await expect(page.locator('section.now [role=progressbar]')).toHaveAttribute('aria-valuenow', '50');
    mark('lecture-analysing');
    await snap(page, 'lecture-analysing');
    await hold(page, 2500);
    release('analyze');
    await expect(heading(page)).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });
    await expect(page.locator('.chapters li')).toHaveCount(3);
    await expect(page.locator('.tx-line')).toHaveCount(4);
    await expect(playerTitle(page)).toBeVisible();
    await scrollToY(page, 0, 0);
    await hold(page, 1000);
    mark('lecture-finished');
    await snap(page, 'lecture-finished');
    await hold(page, 3000);

    // The Quiz tab, and an answer to its question.
    const panel = page.locator('.tx-panel');
    await press(page, page.getByRole('button', { name: 'Quiz', exact: true }));
    await expect(panel.locator('.qrow')).toHaveCount(1);
    mark('lecture-quiz-tab');
    await snap(page, 'lecture-quiz-tab');
    await hold(page, 2000);
    const quiz = page.locator('section[aria-labelledby=quiz-h]');
    await bringTo(page, quiz, 24, 800);
    await press(page, page.getByRole('button', { name: 'B Hypercalcemia' }));
    await expect(page.getByText('Calcium raises the threshold.').first()).toBeVisible();
    mark('lecture-quiz-answered');
    await snap(page, 'lecture-quiz-answered');
    await hold(page, 2500);

    // The Flags tab: a handout to check against, and the run of the check.
    await scrollToY(page, 0, 800);
    await press(page, page.getByRole('button', { name: /^Flags/ }));
    await expect(panel.locator('.qrow')).toHaveCount(1);
    await show(page, page.getByLabel('Handout to check against'));
    await hold(page, 800);
    await press(page, page.getByLabel('Handout to check against'));
    await page.getByLabel('Handout to check against').selectOption({ label: 'CVS handout' });
    await hold(page, 800);
    await press(page, page.getByRole('button', { name: 'Check against this handout' }));
    await expect(step).toHaveText('Listing what the tutor states…');
    await scrollToY(page, 0, 400);
    mark('lecture-check-1');
    await snap(page, 'lecture-check-1');
    await hold(page, 2500);
    release('listing');
    await expect(step).toHaveText("Checking the tutor's statements: part 1 of 2");
    mark('lecture-check-2');
    await hold(page, 2500);
    release('s2');
    await expect(page.getByText('Checked 2 of the 2 statements the handout covers.')).toBeVisible();
    const handoutFlag = panel.locator('.qrow').filter({ hasText: 'Not what the handout says' });
    await expect(handoutFlag).toContainText('handout page 2');
    await bringTo(page, panel, 24, 700);
    await settle(page);
    mark('lecture-flag');
    await snap(page, 'lecture-flag');
    await hold(page, 3500);

    // Pin the handout Flag's fix, on the line it belongs to.
    await press(page, page.getByRole('button', { name: 'Transcript', exact: true }));
    const fixes = page.locator('.tx-line .fix');
    await expect(fixes).toHaveCount(3);
    const pinned = fixes.filter({ hasText: 'Not what the handout says' });
    await show(page, pinned);
    await hold(page, 1500);
    await press(page, pinned.getByRole('button', { name: 'Approve and pin' }));
    await expect(pinned).toContainText('Pinned to the description');
    mark('lecture-pinned');
    await snap(page, 'lecture-pinned');
    await hold(page, 2500);

    // A chapter, last: it seeks the player, and YouTube does not stream to an automated Chrome, so the player goes to its
    // loading mark and stays there. Done earlier, it would leave a black player beside every step that follows.
    await scrollToY(page, 0, 800);
    await press(page, page.locator('.chapters li').nth(1).locator('button, a').first());
    mark('lecture-chapter');
    await snap(page, 'lecture-chapter');
    await hold(page, 1800);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // 5. Any model: the Presets, the Roles, the Verifier's other family, then a local server that lacks the models.
  // -------------------------------------------------------------------------------------------------------------------
  if (PARTS.has('models')) {
    await scrollToY(page, 0, 0);
    await press(page, side(page).getByRole('link', { name: 'AI connections' }));
    await expect(page.getByRole('heading', { name: 'AI connections' })).toBeVisible();
    await expect(presets(page).first()).toHaveText('Automatic');
    await scrollToY(page, 0, 0);
    await settle(page);
    mark('models');
    await snap(page, 'models');
    await hold(page, 1500);
    // The Preset buttons and the whole Roles table are on screen together, once the page is as tall as it will be.
    await expect(page.locator('#prov-h')).toBeVisible();
    await scrollToY(page, 200, 800);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(150);
    for (const [name, writer] of [['Best quality', 'anthropic|claude-opus-5-5'], ['Balanced', 'anthropic|claude-sonnet-5-5'], ['Budget', 'anthropic|claude-haiku-5-5']] as const) {
      await press(page, page.getByRole('button', { name, exact: true }));
      await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByLabel('Writer model')).toHaveValue(writer);
      mark(`models-${name.toLowerCase().replace(' ', '-')}`);
      await snap(page, `models-${name}`);
      await hold(page, 1500);
    }
    const verifier = page.locator('tr', { hasText: 'Verifier' });
    await glide(page, verifier.getByText('Other family'));
    await expect(verifier.getByText('Other family')).toBeVisible();
    mark('models-other-family');
    await snap(page, 'models-other-family');
    await hold(page, 3000);

    // Fully local, with a server that has the writer's model and lacks the checker's and the planner's.
    await press(page, page.getByRole('button', { name: 'Fully local', exact: true }));
    await expect(page.getByRole('button', { name: 'Fully local', exact: true })).toHaveAttribute('aria-pressed', 'true');
    mark('models-fully-local');
    await snap(page, 'models-fully-local');
    await hold(page, 2000);
    await bringTo(page, local(page), 90, 900);
    await press(page, local(page).getByRole('button', { name: 'Save and test' }));
    await expect(local(page).getByText('The Fully local Preset uses models this server does not have.', { exact: false })).toBeVisible();
    await expect(local(page).getByText('ollama pull gemma4:12b')).toBeVisible();
    await bringTo(page, local(page), 90, 500);
    mark('models-lacks');
    await snap(page, 'models-lacks');
    await hold(page, 2500);

    await press(page, local(page).getByRole('button', { name: 'Download all 2 in Knowsis' }));
    const pulling = page.locator('.pulling');
    await expect(pulling).toHaveText('Asking Ollama for gemma4:12b…, then 1 more');
    await bringTo(page, local(page), 90, 500);
    await page.waitForFunction(() => 'gemma4:12b' in (window as unknown as { pulled: object }).pulled);
    await say('gemma4:12b', { status: 'pulling manifest' });
    await layer('gemma4:12b', 2.4e9);
    await expect(pulling).toHaveText('Downloading gemma4:12b: 2.4 of 8.0 GB, then 1 more');
    mark('models-download');
    await snap(page, 'models-download');
    await hold(page, 2200);
    await layer('gemma4:12b', 5.6e9);
    await expect(pulling).toHaveText('Downloading gemma4:12b: 5.6 of 8.0 GB, then 1 more');
    await hold(page, 1500);
    await finish('gemma4:12b');
    await page.waitForFunction(() => 'qwen3.6:27b' in (window as unknown as { pulled: object }).pulled);
    await layer('qwen3.6:27b', 3.2e9);
    await expect(pulling).toHaveText('Downloading qwen3.6:27b: 3.2 of 8.0 GB');
    await hold(page, 2000);
    await finish('qwen3.6:27b');
    // Both are in, so the card tests the server again by itself and has nothing left to ask for.
    await expect(local(page).getByText(/gpt-oss:20b answered in [\d.]+ s; 3 models found/)).toBeVisible();
    await expect(pulling).toHaveCount(0);
    await expect(local(page).getByText('Connected', { exact: true })).toBeVisible();
    await bringTo(page, local(page), 90, 500);
    mark('models-connected');
    await snap(page, 'models-connected');
    await hold(page, 3000);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // 6. Back to Home, Ready on the local models, and the end.
  // -------------------------------------------------------------------------------------------------------------------
  if (PARTS.has('end')) {
    await scrollToY(page, 0, 0);
    await press(page, side(page).getByRole('link', { name: 'Home', exact: true }));
    await expect(status(page)).toContainText(/Ready\s*gpt-oss 20B writes, Gemma 4 12B checks\./);
    await expect(page.locator('.hero .try')).toBeVisible();
    await scrollToY(page, 0, 0);
    await settle(page);
    mark('end');
    await snap(page, 'end');
    await hold(page, 3000);
    mark('stop');
    await hold(page, 300);
  }

  // The recording ends when the context closes; what came of it is made from the raw file.
  const raw = await page.video()!.path();
  await page.close();
  await context.close();
  writeFileSync(join(info.outputDir, 'marks.json'), JSON.stringify({ created, marks, modelCalls, errors }, null, 2));
  console.log(`model requests answered by a recorded reply: ${modelCalls}`);
  if (errors.length) console.log(`page errors seen:\n${errors.join('\n')}`);
  if (!whole) {
    console.log(`partial run: the raw recording is ${raw}`);
    return;
  }
  const marked = (name: string) => marks.find((m) => m.name === name)!.at;
  // The still: the middle of the contradicted Flag's hold, which is in the middle of the Review.
  const made = makeFiles(raw, (from) => (marked('review-flag') + 1500 - created) / 1000 - from);
  console.log(`first Studio frame at ${made.from.toFixed(2)} s of the raw video; webm ${statSync(made.webm).size} bytes, mp4 ${statSync(made.mp4).size} bytes`);
  const timeline = marks.map((m) => `${((m.at - created) / 1000 - made.from).toFixed(1)} s  ${m.name}`).join('\n');
  writeFileSync(join(info.outputDir, 'timeline.txt'), timeline);
  console.log(timeline);
});
