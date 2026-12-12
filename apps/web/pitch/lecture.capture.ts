import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Locator, type Page, expect } from '@playwright/test';
import { CORS, DECK, anthropicRouter, claudeJson, connect, deckPdf, geminiJson, geminiRouter, lookAround } from '../e2e/fixtures.ts';
import { build } from 'vite';
import { shot, test as base } from './shots.ts';

// Lecture Digested, from the live Studio, with every model call answered by this file (docs/pitch/README.md).
// The recorded replies are the ones apps/web/e2e/lecture.spec.ts uses, copied as they are.
// The YouTube player is the real one: its thumbnail is the owner's own public lecture, QYNaUkXtS-E, 1:38:10 long.

// The real YouTube player is a frame of another process, and a browser that only emulates a denser screen draws it at one
// pixel for every two. A window that really is at twice the density draws it whole, so these tests make their own context
// in such a window: 1280 by 720 of page (the 87 is the window's own bar), pictures 2560 by 1440 as the config's are. The
// browser reports itself as the harness's Desktop Chrome does, a Windows one, which is what the Knowsis App's download offer
// reads; `system: 'mac'` makes it a Mac's Chrome.
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const test = base.extend<{ system: 'mac' | 'windows' }>({
  system: ['windows', { option: true }],
  context: async ({ browser, baseURL, system }, use) => {
    const context = await browser.newContext({
      baseURL,
      viewport: null,
      deviceScaleFactor: undefined,
      reducedMotion: 'reduce',
      ...(system === 'mac' ? { userAgent: MAC } : {}),
    });
    await lookAround(context);
    await use(context);
    await context.close();
  },
});
test.use({ launchOptions: { ...(process.env.PITCH_CHROME ? { executablePath: process.env.PITCH_CHROME } : {}), args: ['--force-device-scale-factor=2', '--window-size=1280,807'] } });

const LINK = 'https://youtu.be/QYNaUkXtS-E';
/** 1:38:10 as the player reads it from the real video: seven 15-minute windows to transcribe. */
const WINDOWS = 7;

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

const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** Scrolls so `target` begins the picture, as a person scrolls to it; with none, back to the top of the screen. */
async function view(page: Page, target?: Locator) {
  await (target
    ? target.evaluate((el) => window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 24)))
    : page.evaluate(() => window.scrollTo(0, 0)));
  await settle(page);
}

/** A picture of the whole screen top to bottom. */
async function whole(page: Page, name: string) {
  await view(page);
  await shot(page, name, { fullPage: true });
}

const playerTitle = (page: Page) => page.frameLocator('iframe[src*="youtube.com/embed"]').getByText('Physiology of CVS by Kaopun').first();
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** Types the link and checks it, as the person does; the real video's thumbnail is on screen when this returns. */
async function checkLink(page: Page) {
  await page.getByLabel('YouTube link').fill(LINK);
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByText('[CVS I EP.1] Physiology of CVS by Kaopun · Academic MDCU82')).toBeVisible();
  await expect(playerTitle(page)).toBeVisible({ timeout: 30_000 });
}

/** Start, once the player has read the video's length (it takes a moment after the thumbnail shows). */
async function start(page: Page) {
  const button = page.getByRole('button', { name: 'Start: transcribe and analyse' });
  await expect(async () => {
    await button.click();
    await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
}

test('From a YouTube link: the empty screen, the link checked, the run in its steps, and the finished lecture', async ({ page }) => {
  test.setTimeout(240_000);
  await connect(page);
  const { hold, release } = await models(page);
  hold('w0', 'w1', 'w6', 'analyze');

  await page.goto('#/lecture');
  await expect(page.getByLabel('YouTube link')).toBeVisible();
  await expect(page.getByText('A lecture file, or a link that needs your sign-in')).toBeVisible();
  await shot(page, 'lecture/01-empty-screen');
  await whole(page, 'lecture/02-empty-screen-whole-page');

  await page.getByLabel('YouTube link').fill(LINK);
  await view(page, page.locator('form.start'));
  await shot(page, 'lecture/03-link-typed');

  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByText('[CVS I EP.1] Physiology of CVS by Kaopun · Academic MDCU82')).toBeVisible();
  await expect(playerTitle(page)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
  await view(page, page.locator('form.start'));
  await shot(page, 'lecture/04-link-checked-video-shown');
  await view(page, page.locator('.video-frame'));
  await shot(page, 'lecture/05-video-closeup', { of: page.locator('.video-frame') });

  // Start: the transcriber reads the video in 15-minute windows. Each held reply is one picture of the run.
  await start(page);
  const step = page.locator('section.now h2');
  await expect(step).toHaveText(/^Transcribing 0:00–15:00 of 1:38:1\d$/);
  await expect(page.getByRole('button', { name: /^Pause / })).toBeVisible();
  await view(page);
  await shot(page, 'lecture/06-transcribing-first-window');
  await shot(page, 'lecture/07-transcribing-progress-bar', { of: page.locator('section.now') });

  // Pause ends the turn where it is, and Continue takes it up again.
  await page.getByRole('button', { name: /^Pause / }).click();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Paused. Continue takes it up at the Stage it was in.' })).toBeVisible();
  await expect(page.locator('section.now')).toHaveCount(0);
  await view(page);
  await shot(page, 'lecture/08-paused-with-continue');

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(step).toHaveText(/^Transcribing 0:00–15:00 of 1:38:1\d$/);
  release('w0');
  await expect(step).toHaveText(/^Transcribing 15:00–30:00 of 1:38:1\d$/);
  await view(page);
  await shot(page, 'lecture/09-transcribing-second-window');

  // Stop marks the lecture stopped by the person, and Start again begins where the transcript stopped.
  await page.getByRole('button', { name: /^Stop / }).click();
  await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  await expect(page.getByText('Stopped by you')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Stopped. Nothing continues it until you start it again.' })).toBeVisible();
  await view(page);
  await shot(page, 'lecture/10-stopped-with-start-again');

  await page.getByRole('button', { name: 'Start again' }).click();
  release('w1');
  await expect(step).toHaveText(/^Transcribing 1:30:00–1:38:1\d of 1:38:1\d$/);
  await view(page);
  await shot(page, 'lecture/11-transcribing-last-window');

  release('w6');
  await expect(step).toHaveText('Writing chapters, summary, quiz and flags…');
  await expect(page.locator('section.now [role=progressbar]')).toHaveAttribute('aria-valuenow', '50');
  await view(page);
  await shot(page, 'lecture/12-analysing');

  release('analyze');
  await expect(heading(page)).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });
  await expect(page.locator('.chapters li')).toHaveCount(3);
  await expect(page.locator('.tx-line')).toHaveCount(4);
  await expect(playerTitle(page)).toBeVisible();
  await page.waitForTimeout(1_000);
  await view(page);
  await shot(page, 'lecture/13-finished');
  await whole(page, 'lecture/14-finished-whole-page');
  await shot(page, 'lecture/15-numbers-for-the-run', { of: page.locator('header.head') });

  // The panel beside the player, tab by tab.
  const panel = page.locator('.tx-panel');
  await shot(page, 'lecture/16-chapters', { of: page.locator('section[aria-labelledby=ch-h]') });
  await shot(page, 'lecture/17-transcript-tab', { of: panel });
  await page.getByRole('button', { name: 'Summary' }).click();
  await expect(page.getByText('Ca²⁺ raises the threshold potential')).toBeVisible();
  await shot(page, 'lecture/18-summary-tab', { of: panel });
  await page.getByRole('button', { name: 'Quiz', exact: true }).click();
  await expect(panel.locator('.qrow')).toHaveCount(1);
  await shot(page, 'lecture/19-quiz-tab', { of: panel });
  await page.getByRole('button', { name: /^Flags/ }).click();
  await expect(panel.locator('.qrow')).toHaveCount(1);
  await shot(page, 'lecture/20-flags-tab', { of: panel });
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();

  // A quiz question: a wrong answer, then the right one, which says why and where it was taught.
  const quiz = page.locator('section[aria-labelledby=quiz-h]');
  await view(page, quiz);
  await shot(page, 'lecture/21-quiz-question', { of: quiz });
  await page.getByRole('button', { name: 'A Hyperkalemia' }).click();
  await expect(quiz.locator('.opt.wrong')).toHaveCount(1);
  await shot(page, 'lecture/22-quiz-wrong-answer', { of: quiz });
  await page.getByRole('button', { name: 'B Hypercalcemia' }).click();
  await expect(page.getByText('Calcium raises the threshold.').first()).toBeVisible();
  await shot(page, 'lecture/23-quiz-right-answer', { of: quiz });

  // The flagged line, its suggested fix, and the tutor's decision.
  const flagged = page.locator('.tx-line.flagged');
  await expect(flagged).toContainText('Factual error');
  await expect(page.getByText('Amber marks: 1 flagged moment, 1 still to decide.')).toBeVisible();
  await view(page);
  await shot(page, 'lecture/24-flag-on-the-timeline');
  await shot(page, 'lecture/25-flagged-line-close-up', { of: flagged });
  await flagged.getByRole('button', { name: 'Approve and pin' }).click();
  await expect(flagged).toContainText('Pinned to the description');
  await expect(page.getByText('Amber marks: 1 flagged moment, 0 still to decide.')).toBeVisible();
  await shot(page, 'lecture/26-flag-pinned', { of: flagged });

  await page.getByRole('button', { name: 'YouTube description' }).click();
  await expect(page.locator('#yt-text')).toHaveValue(/15:05 Ca²⁺ ทำให้ threshold potential สูงขึ้น/);
  const description = page.locator('section[aria-labelledby=yt-h]');
  await view(page, description);
  await shot(page, 'lecture/27-youtube-description', { of: description });
});

/** The whole run of the first test with nothing held: a finished lecture, as the person has it. */
async function finishLecture(page: Page) {
  await page.goto('#/lecture');
  await checkLink(page);
  await start(page);
  await expect(heading(page)).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 60_000 });
  await expect(page.locator('.tx-line')).toHaveCount(4);
  await expect(playerTitle(page)).toBeVisible();
}

/**
 * A handout the way lecture.spec.ts seeds one for the check: two pages of text, and a stand-in for each page's picture,
 * written to the two IndexedDB stores the Studio keeps its Jobs and files in (jobs.ts: `synapse-jobs` and `synapse-files`).
 */
async function seedCvsHandout(page: Page) {
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async () => {
    const put = (db: string, store: string, key: string, value: unknown) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open(db);
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const write = open.result.transaction(store, 'readwrite');
          write.objectStore(store).put(value, key);
          write.oncomplete = () => (open.result.close(), done());
          write.onerror = () => fail(write.error);
        };
      });
    const pages = ['ECG: QT interval', 'Ca raises the threshold potential'].map((text, i) => ({ page: i + 1, text, landscape: true }));
    await put('synapse-jobs', 'jobs', 'h-cvs', { id: 'h-cvs', kind: 'handout', title: 'CVS handout', createdAt: '2026-12-07T10:00:00.000Z', source: { id: 'src-cvs', name: 'cvs.pdf', pageCount: 2, pages }, papers: [], done: [] });
    for (const n of [1, 2]) await put('synapse-files', 'files', `full:h-cvs:${n}`, new Uint8Array([255, 216, 255, 217]));
  });
}

/** A page of its own for a file the Studio hands over, such as the notes, shown as it opens on a person's computer. */
async function showFile(page: Page, html: string, size: { width: number; height: number }, media: 'screen' | 'print' = 'screen') {
  const context = await page.context().browser()!.newContext({ viewport: size, deviceScaleFactor: 2 });
  const shown = await context.newPage();
  await shown.emulateMedia({ media });
  await shown.setContent(html);
  return { shown, close: () => context.close() };
}

test('Checked against a handout: spelling hints, the glossary and notes, the check of what the tutor said, and its Flags', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await connect(page);
  // The notes print from a hidden frame; this records what it would print instead of opening a dialog.
  await page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: string[] };
      (top.__printed ??= []).push(document.documentElement.outerHTML);
    };
  });
  const { hold, release } = await models(page);

  // A handout the person already made, with its key terms marked: made the way a person makes one, from its PDF.
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByText(/claims checked blind by/)).toBeVisible({ timeout: 90_000 });

  await page.goto('#/lecture');
  await expect(page.getByLabel('Handout, for spelling hints (optional)')).toBeVisible();
  await page.getByLabel('YouTube link').fill(LINK);
  await page.getByLabel('Handout, for spelling hints (optional)').selectOption({ label: 'Heme metabolism · 6 key terms' });
  await view(page, page.locator('form.start'));
  await shot(page, 'lecture/28-handout-chosen-for-spelling-hints');
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(playerTitle(page)).toBeVisible({ timeout: 30_000 });
  await start(page);
  await expect(heading(page)).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 60_000 });
  await expect(page.getByText('6 key terms from “Heme metabolism” as spelling hints')).toBeVisible();
  await view(page);
  await shot(page, 'lecture/29-finished-with-the-handouts-terms', { of: page.locator('header.head') });

  // The glossary keeps what the lecture backs, in the order it is taught.
  const panel = page.locator('.tx-panel');
  await page.getByRole('button', { name: 'Glossary 2' }).click();
  await expect(panel.locator('.qrow')).toHaveText([/electrolyte.*10:00.*ไอออนในเลือด/s, /hypercalcemia.*15:05.*Ca²⁺ ในเลือดสูง/s]);
  await shot(page, 'lecture/30-glossary-tab', { of: panel });
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();

  // The notes, with the time of every line they cite: the Markdown file, then the PDF's print view.
  const notes = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download notes (Markdown)' }).click();
  const markdown = readFileSync((await (await notes).path())!, 'utf8');
  expect(markdown).toContain('[[15:05]](https://www.youtube.com/watch?v=QYNaUkXtS-E&t=905s)');
  const text = await showFile(page, `<body style="margin:0;padding:24px;background:#fff"><pre style="margin:0;font:14px/1.6 ui-monospace,Menlo,monospace;white-space:pre-wrap">${markdown.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre></body>`, { width: 900, height: 700 });
  await shot(text.shown, 'lecture/31-notes-markdown-file', { fullPage: true });
  await text.close();
  await page.getByRole('button', { name: 'Print notes to PDF' }).click();
  await page.waitForFunction(() => ((window as unknown as { __printed?: string[] }).__printed?.length ?? 0) > 0);
  const printed = await page.evaluate(() => (window as unknown as { __printed: string[] }).__printed[0]!);
  const print = await showFile(page, printed, { width: 794, height: 700 }, 'print');
  await expect(print.shown.locator('.at').first()).toHaveText('[00:00]');
  await shot(print.shown, 'lecture/32-notes-print-view', { fullPage: true });
  await print.close();

  // Another handout to check against: a CVS one, which a reload brings into the list.
  await seedCvsHandout(page);
  await page.goto('#/lecture');
  await expect(heading(page)).toHaveText('CVS EP.1 สรีรวิทยา');
  await expect(playerTitle(page)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Flags/ }).click();
  await page.getByLabel('Handout to check against').selectOption({ label: 'CVS handout' });
  await expect(panel.locator('.qrow')).toHaveCount(1);
  await view(page);
  await shot(page, 'lecture/33-flags-tab-handout-to-check-against');
  await shot(page, 'lecture/34-handout-chooser-close-up', { of: panel.locator('.field') });

  // Check: the writer lists what the tutor states, then the second model reads each statement against only its own page.
  hold('listing', 's2');
  await page.getByRole('button', { name: 'Check against this handout' }).click();
  const step = page.locator('section.now h2');
  await expect(step).toHaveText('Listing what the tutor states…');
  await expect(page.getByRole('button', { name: /^Pause / })).toBeVisible();
  await view(page);
  await shot(page, 'lecture/35-check-listing-the-statements');
  release('listing');
  await expect(step).toHaveText("Checking the tutor's statements: part 1 of 2");
  await view(page);
  await shot(page, 'lecture/36-check-first-statement-read');
  release('s2');
  await expect(page.getByText('Checked 2 of the 2 statements the handout covers.')).toBeVisible();
  await expect(panel.locator('.qrow').filter({ hasText: 'Not what the handout says' })).toContainText('handout page 2');
  await view(page);
  await shot(page, 'lecture/37-check-finished');
  await shot(page, 'lecture/38-flags-with-handout-pages', { of: panel });
  await shot(page, 'lecture/39-flag-handout-page-and-fix', { of: panel.locator('.qrow').filter({ hasText: 'Not what the handout says' }) });
  await shot(page, 'lecture/40-flag-the-handout-does-not-settle', { of: panel.locator('.qrow').filter({ hasText: 'The handout does not settle it' }) });

  // On the transcript the 15:05 line has two Flags, the lecture check's and the handout's, each decided on its own.
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  const fixes = page.locator('.tx-line .fix');
  await expect(fixes).toHaveCount(3);
  await expect(page.locator('.tx-line.flagged').first().locator('.fix')).toHaveCount(2);
  await shot(page, 'lecture/41-transcript-line-with-two-flags', { of: panel });
  const unsettled = fixes.filter({ hasText: 'The handout does not settle it' });
  await expect(unsettled.getByRole('button', { name: 'Approve and pin' })).toHaveCount(0);
  await unsettled.getByRole('button', { name: 'Dismiss' }).click();
  await fixes.filter({ hasText: 'Not what the handout says' }).getByRole('button', { name: 'Approve and pin' }).click();
  await expect(fixes.filter({ hasText: 'Not what the handout says' })).toContainText('Pinned to the description');
  await shot(page, 'lecture/42-flags-decided', { of: panel });

  await page.getByRole('button', { name: 'YouTube description' }).click();
  await expect(page.locator('#yt-text')).toHaveValue(/15:05 Ca²⁺ raises the threshold potential\./);
  const description = page.locator('section[aria-labelledby=yt-h]');
  await view(page, description);
  await shot(page, 'lecture/43-description-with-the-pinned-correction', { of: description });
});

// The Lecture Kit as a player developer meets it: the Studio's own panel and its README, then the kit's starters, built from
// packages/lecture-kit as lecture-kit.spec.ts builds them and shown beside a video of plain dark frames made here with ffmpeg.
const KIT = fileURLToPath(new URL('../../../packages/lecture-kit/', import.meta.url));
let built = '';
let video: Buffer | undefined;

test.describe('The Lecture Kit', () => {
  test.beforeAll(async () => {
    built = mkdtempSync(join(tmpdir(), 'lecture-kit-'));
    await build({ root: KIT, logLevel: 'error', build: { outDir: join(built, 'dist') } });
    for (const starter of ['vue', 'angular']) await build({ root: join(KIT, 'examples', starter), logLevel: 'error', build: { outDir: join(built, starter) } });
    const file = join(built, 'lecture.mp4');
    try {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x1b2230:s=960x540:r=10:d=40', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32', '-movflags', '+faststart', file]);
      video = readFileSync(file);
    } catch {
      video = undefined;
    }
  });

  /** Serves the kit and a starter's own files from a made-up address, and the video with the Range answers a player asks for. */
  async function openStarter(page: Page, path: string) {
    await page.route('http://lecture-kit.test/**', (route) => {
      const { pathname } = new URL(route.request().url());
      if (/\/lecture\.mp4$/.test(pathname) && video) {
        const from = Number(/bytes=(\d+)-/.exec(route.request().headers()['range'] ?? '')?.[1] ?? 0);
        return route.fulfill({ status: 206, contentType: 'video/mp4', headers: { 'content-range': `bytes ${from}-${video.length - 1}/${video.length}`, 'accept-ranges': 'bytes' }, body: video.subarray(from) });
      }
      const file = /^\/(dist|vue|angular)\//.test(pathname) ? join(built, pathname) : join(KIT, pathname);
      return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    await page.goto(`http://lecture-kit.test${path}`);
  }
  /** The video is read through and is not waiting on the data of a seek, so its controls show no loading mark. */
  const ready = (page: Page) =>
    expect.poll(() => page.locator('video').evaluate((el: HTMLVideoElement) => el.readyState === 4 && el.networkState === 1 && !el.seeking)).toBe(true);
  const playTo = (page: Page, seconds: number) =>
    page.locator('video').evaluate((el: HTMLVideoElement, at) => {
      el.currentTime = at;
      el.dispatchEvent(new Event('timeupdate'));
    }, seconds);

  test('In the Studio: the panel for a player developer, the Lecture Format file, and the README', async ({ page }) => {
    test.setTimeout(180_000);
    await connect(page);
    await models(page);
    await finishLecture(page);
    const panel = page.locator('.tx-panel');
    await page.getByRole('button', { name: 'Build this into your player' }).click();
    await expect(page.locator('pre code')).toContainText('<knowsis-transcript></knowsis-transcript>');
    await view(page);
    await shot(page, 'lecture-kit/01-build-into-your-player-tab');
    await shot(page, 'lecture-kit/02-panel-steps', { of: panel });
    await panel.locator('.kit').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await settle(page);
    await shot(page, 'lecture-kit/03-panel-plain-html-starter-code', { of: panel });

    // The Lecture Format file, as the Lecture Format button hands it over, opened as text.
    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Lecture Format' }).click();
    const json = readFileSync((await (await saved).path())!, 'utf8');
    expect(JSON.parse(json)).toMatchObject({ version: 1, source: { title: 'CVS EP.1 สรีรวิทยา' } });
    const file = await showFile(page, `<body style="margin:0;padding:24px;background:#fff"><pre style="margin:0;font:13px/1.55 ui-monospace,Menlo,monospace;white-space:pre-wrap">${json.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre></body>`, { width: 900, height: 900 });
    await shot(file.shown, 'lecture-kit/04-lecture-format-file');
    await file.close();

    // The README, which opens on the Studio's own site because the repository is private.
    const address = await page.getByRole('link', { name: 'its README' }).getAttribute('href');
    const readme = await page.context().newPage();
    await readme.goto(address!);
    await expect(readme.getByRole('heading', { level: 1 })).toBeVisible();
    await shot(readme, 'lecture-kit/05-readme');
    await shot(readme, 'lecture-kit/06-readme-whole-page', { fullPage: true });
  });

  test('In a page of the player developer\'s own: the kit beside a video, and the Vue and Angular starters', async ({ page }) => {
    test.setTimeout(180_000);
    await openStarter(page, '/examples/html/index.html');
    await expect(page.locator('knowsis-transcript button')).toHaveCount(4);
    // Read through, and a few seconds more: until then the video's controls show a loading mark.
    await ready(page);
    await page.waitForTimeout(5_000);
    await view(page);
    await shot(page, 'lecture-kit/07-html-starter');
    await shot(page, 'lecture-kit/08-html-starter-whole-page', { fullPage: true });
    // A line pressed plays the video from there, and the line being spoken is marked as the video plays.
    await page.locator('knowsis-transcript button', { hasText: 'Press a line' }).click();
    await playTo(page, 20);
    await expect(page.locator('knowsis-transcript [aria-current]')).toHaveText('0:18 The line being spoken is marked as the video plays.');
    await expect(page.locator('knowsis-chapters [aria-current]')).toHaveText('0:18 Following along');
    await ready(page);
    await page.waitForTimeout(500);
    await shot(page, 'lecture-kit/09-html-starter-following-the-video', { fullPage: true });
    // A quiz answer shows its explanation, which plays the moment it was taught.
    const quiz = page.locator('knowsis-quiz');
    await quiz.getByRole('button', { name: 'The page reloads' }).click();
    await quiz.getByRole('button', { name: 'The video plays from that line' }).click();
    await quiz.scrollIntoViewIfNeeded();
    await shot(page, 'lecture-kit/10-html-starter-quiz-answered', { of: quiz });

    for (const starter of ['vue', 'angular']) {
      await openStarter(page, `/${starter}/index.html`);
      await expect(page.locator('.video-js .vjs-control-bar')).toBeAttached();
      await expect(page.locator('knowsis-transcript button')).toHaveCount(4);
      await page.waitForTimeout(500);
      await shot(page, `lecture-kit/${starter === 'vue' ? '11' : '13'}-${starter}-starter`);
      await page.locator('knowsis-transcript button', { hasText: 'Press a line' }).click();
      await page.locator('video').evaluate((el: HTMLVideoElement) => (el.currentTime = 31));
      await expect(page.locator('knowsis-transcript [aria-current]')).toContainText('Answer a question');
      await shot(page, `lecture-kit/${starter === 'vue' ? '12' : '14'}-${starter}-starter-following-the-video`, { fullPage: true });
    }
  });
});
