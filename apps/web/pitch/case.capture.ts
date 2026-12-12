import { readFileSync } from 'node:fs';
import { type Browser, type Locator, type Page, type Route, expect } from '@playwright/test';
import { unzipSync } from 'fflate';
import { CORS, claudeJson, geminiJson } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// Case presentation (/case, /case/review) as the live site serves it. Every model reply is recorded here, copied from
// apps/web/e2e/case-studio.spec.ts (PLAN, FLOW, SLIDES, the verifier's Verdicts and the web finder's note). The course
// file is a 3-page PDF this file lays out from those same recorded strings, so the slide a Flag cites says what the Flag says.
test.setTimeout(240_000);

const TOKEN = 'github_pat_pitch_case_0123456789';
const SITE = 'https://demo-tutor.github.io/acute-limb-ischemia-case/';
const CASE_TEXT = 'A 65-year-old man presents with acute cold painful right leg and absent dorsalis pedis pulse.';
const TITLE = 'Acute limb ischemia';
const COURSE = 'CVS I · Case 4';

const PLAN = {
  title: 'Acute limb ischemia',
  lede: 'Read the case, spot the findings and build the mechanism.',
  cover: { t: 15, say: 'Welcome to our case presentation on acute limb ischemia.' },
  sections: ['The case', 'Mechanism', 'Take-home'],
  flow: [{ source: 'f1', page: 2 }],
  slides: [
    { id: 'tap', kind: 'tap', sec: 0, t: 30, tag: 'Case findings', idea: 'Tap the signs of ischemia.', pages: [{ source: 'case', page: 1 }] },
    { id: 'q1', kind: 'poll', sec: 0, t: 45, tag: 'Cause', idea: 'Ask the most likely source.', pages: [{ source: 'case', page: 1 }, { source: 'f1', page: 2 }] },
    { id: 'f1', kind: 'flowpoll', sec: 1, t: 45, tag: 'Mechanism', idea: 'Reveal tissue ischemia.', pages: [{ source: 'f1', page: 2 }] },
    { id: 'tr1', kind: 'trace', sec: 1, t: 30, tag: 'Trace', idea: 'Trace cold leg back to occlusion.', pages: [{ source: 'f1', page: 2 }] },
    { id: 'end', kind: 'concept', sec: 2, t: 25, tag: 'Take-home', idea: 'Key points to remember.', pages: [{ source: 'f1', page: 2 }] },
    { id: 'recall', kind: 'recall', sec: 2, t: 0, tag: 'Recall', bonus: true, idea: 'Rebuild the flowchart.', pages: [{ source: 'f1', page: 2 }] },
  ],
};

const FLOW = {
  flow: {
    nodes: {
      occl: { t: 'Arterial occlusion', col: '2 / 6', hot: true },
      isch: { t: 'Tissue ischemia', sub: 'Cold painful leg', col: '2 / 6' },
    },
    rows: [['occl'], ['isch']],
    edges: [['occl', 'isch']],
    order: ['occl', 'isch'],
  },
  cites: [{ source: 'f1', page: 2 }],
};

const SLIDES: Record<string, unknown> = {
  tap: {
    slide: {
      id: 'tap', kind: 'tap', sec: 1, t: 30, tag: 'Case findings',
      say: 'Tap the key ischemic findings in this case.',
      title: 'Spot the findings',
      text: 'A [[65-year-old man]] presents with [[+acute cold painful right leg]] and [[+absent dorsalis pedis pulse]].',
      why: ['Acute cold pain and absent pulse point to arterial occlusion.'],
    },
    cites: [{ source: 'case', page: 1 }],
  },
  q1: {
    slide: {
      id: 'q1', kind: 'poll', sec: 1, t: 45, tag: 'Cause',
      say: 'Ask the class for the main mechanism.',
      q: 'Which vessel problem best explains this presentation?',
      o: ['Arterial occlusion', 'Venous valve reflux'],
      a: 0,
      why: ['<b>Arterial occlusion</b> stops distal perfusion and causes absent pulse.'],
    },
    cites: [{ source: 'case', page: 1 }, { source: 'f1', page: 2 }],
  },
  f1: {
    slide: {
      id: 'f1', kind: 'flowpoll', sec: 2, t: 45, tag: 'Mechanism',
      say: 'Connect arterial occlusion to tissue ischemia.',
      known: ['occl'], reveals: ['isch'],
      q: 'What follows acute arterial occlusion?',
      o: ['Tissue ischemia', 'Increased capillary flow'],
      a: 0,
      why: ['Reduced arterial blood flow produces tissue ischemia.'],
    },
    cites: [{ source: 'f1', page: 2 }],
  },
  tr1: {
    slide: {
      id: 'tr1', kind: 'trace', sec: 2, t: 30, tag: 'Trace',
      say: 'Trace each sign back to the occlusion.',
      title: 'Trace the signs',
      traces: [{ t: 'Cold leg', path: ['occl', 'isch'], line: 'Arterial occlusion → tissue ischemia → cold leg', note: 'Loss of arterial inflow cools the limb.' }],
    },
    cites: [{ source: 'f1', page: 2 }],
  },
  end: {
    slide: {
      id: 'end', kind: 'concept', sec: 3, t: 25, tag: 'Take-home',
      say: 'Review the key take-home message.',
      title: 'Take-home points',
      body: [{ block: 'list', style: 'takehome', items: ['Recognize {{arterial occlusion}} early from cold pain and absent pulse.'] }],
    },
    cites: [{ source: 'f1', page: 2 }],
  },
  recall: {
    slide: {
      id: 'recall', kind: 'recall', sec: 5, t: 0, tag: 'Recall', bonus: true,
      say: 'Rebuild the mechanism from memory.',
      title: 'Rebuild the mechanism',
    },
    cites: [{ source: 'f1', page: 2 }],
  },
};

/** The course file: three landscape pages that say what the recorded replies say, so the page a slide cites supports it. */
async function slidesPdf(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage();
  const slides = [
    ['Acute limb ischemia', 'Course case · CVS I'],
    ['Arterial occlusion → Tissue ischemia', 'Reduced arterial blood flow produces tissue ischemia. Cold painful leg.'],
    ['Take-home points', 'Acute cold pain and absent pulse point to arterial occlusion.'],
  ].map(([h, p]) => `<section><h1>${h}</h1><p>${p}</p></section>`).join('');
  await page.setContent(`<style>@page{size:254mm 143mm;margin:0}body{margin:0;font-family:Arial}
section{position:relative;width:254mm;height:143mm;padding:18mm;box-sizing:border-box;break-after:page}
h1{font-size:30pt;margin:0 0 8mm}p{font-size:18pt}</style>${slides}`);
  const bytes = await page.pdf({ width: '254mm', height: '143mm', printBackground: true });
  await page.close();
  return bytes;
}

/** Which Stage's request this is: the web finder, the planner, the flowchart, one slide's writer or the verifier. */
const kindOf = (url: string, raw: string) =>
  url.includes('generativelanguage') ? 'factcheck'
    : raw.includes('You find credible web pages') ? 'web'
      : raw.includes('Plan the case presentation.') ? 'plan'
        : raw.includes('Write the mechanism flowchart.') ? 'flow'
          : 'slide';

function recorded(kind: string, raw: string, contradict: boolean): unknown {
  switch (kind) {
    case 'web': return { id: 'msg_web', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Course files are sufficient.' }], stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 100, output_tokens: 20 } };
    case 'plan': return claudeJson(PLAN);
    case 'flow': return claudeJson(FLOW);
    case 'slide': return claudeJson(SLIDES[/Write slide ([\w-]+),/.exec(raw)?.[1] ?? 'tap']);
    default: {
      const claims = [...raw.matchAll(/- claim ([^\s:\\]+)[^:]*: (.*?)(?=\\n|$)/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
      return geminiJson({
        verdicts: claims.map((c) => contradict && c.id === 'q1.why.0'
          ? { claim: c.id, verdict: 'contradicted', rationale: 'Clarify distal arterial perfusion.', quote: null, fix: '<b>Arterial occlusion</b> abruptly halts distal arterial perfusion.' }
          : { claim: c.id, verdict: 'supported', rationale: 'The cited source supports it.', quote: null, fix: null }),
      });
    }
  }
}

interface Held { kind: string; go: () => void }
/**
 * Answers every model request with its recorded reply. A request of a kind in `hold` waits until the capture calls
 * `go`, so a picture can show the Stage in flight. The Studio gives a halted call up, so a held request may have no one left to answer.
 */
async function models(page: Page, contradict = true) {
  const hold = new Set<string>();
  const arrived: Held[] = [];
  await page.route(/^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com)\//, async (route: Route) => {
    const raw = route.request().postData() ?? '';
    const kind = kindOf(route.request().url(), raw);
    if (hold.has(kind)) await new Promise<void>((go) => arrived.push({ kind, go }));
    await route.fulfill({ json: recorded(kind, raw, contradict) as object, headers: CORS }).catch(() => undefined);
  });
  return {
    hold,
    /** The next held request of this kind, once it has arrived. */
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
    /** Answers every request still held and holds no more. */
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

/** No print dialog opens: each print() in the hidden frame is recorded with the name the saved file would get. */
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: Array<{ name: string }>; document: Document };
      (top.__printed ??= []).push({ name: top.document.title });
    };
  });
const prints = (page: Page) => page.evaluate(() => (window as unknown as { __printed?: Array<{ name: string }> }).__printed ?? []);

/** A viewport picture starts at the top of the screen, where the title and the run's step are. */
const top = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));
const centre = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
const settle = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/pdf', buffer });

async function fillForm(page: Page, browser: Browser) {
  await page.goto('#/case');
  await page.getByLabel('Course or activity').fill(COURSE);
  await page.getByLabel('Case text (verbatim)').fill(CASE_TEXT);
  await page.getByLabel('Course files (PDF)').setInputFiles(pdf('Microcirculation.pdf', await slidesPdf(browser)));
  await page.getByLabel('Target duration in minutes (optional)').fill('5');
}

/** What a person sees at a Stage that is held: the step's name in the panel, the Stage lit in the list, and Pause and Stop. */
async function atStage(page: Page, name: string, step: RegExp) {
  await expect(page.locator('.step.now .t')).toHaveText(name);
  await expect(page.locator('.now h2')).toHaveText(step);
  await expect(page.getByRole('button', { name: `Pause ${TITLE}` }).or(page.getByRole('button', { name: `Pause ${COURSE}` }))).toBeVisible();
  console.log(`${name}: ${await page.locator('.now h2').innerText()} | bar ${await page.getByRole('progressbar').getAttribute('aria-valuenow')}`);
}

test('Stop on reading the files, new today: the read is held, Stop says Stopping, and nothing is kept', async ({ page, browser }) => {
  await connectHere(page);
  await models(page);
  await page.goto('#/case');
  await expect(page.getByRole('heading', { name: 'Case presentation', level: 1 })).toBeVisible();
  await top(page);
  await shot(page, 'case/01-empty-form');
  await shot(page, 'case/02-empty-form-whole-page', { fullPage: true });

  await fillForm(page, browser);
  await expect(page.getByText('1 file chosen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Build the case' })).toBeEnabled();
  await top(page);
  await shot(page, 'case/03-form-filled');

  // The files are read only once the capture lets them go, so the picture shows the read, with its Stop.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    const held = new Promise<void>((done) => ((window as unknown as { releaseRead: () => void }).releaseRead = done));
    File.prototype.arrayBuffer = async function (this: File) {
      await held;
      return read.call(this);
    };
  });
  await page.getByRole('button', { name: 'Build the case' }).click();
  const stop = page.getByRole('button', { name: 'Stop reading the files' });
  await expect(stop).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause reading the files' })).toHaveCount(0);
  await centre(stop);
  await shot(page, 'case/04-reading-the-files-with-stop');
  await shot(page, 'case/05-reading-the-files-whole-page', { fullPage: true });

  await stop.click();
  const stopping = page.getByRole('button', { name: 'Stopping reading the files' });
  await expect(stopping).toBeVisible();
  await centre(stopping);
  await shot(page, 'case/06-reading-the-files-stopping');
  await page.evaluate(() => (window as unknown as { releaseRead: () => void }).releaseRead());
  const said = page.getByRole('status').filter({ hasText: /^Stopped/ });
  await expect(said).toHaveText('Stopped. No Job was made from the file being read, and nothing of it was kept.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await centre(said);
  await shot(page, 'case/07-reading-the-files-stopped');
});

test('Mock processing of a case: each Stage held in flight, Pause, Continue, Stop, Start again and the finished case', async ({ page, browser }) => {
  await connectHere(page);
  const m = await models(page);
  for (const kind of ['web', 'plan', 'flow', 'slide', 'factcheck']) m.hold.add(kind);
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the case' }).click();

  const web = await m.next('web');
  await atStage(page, 'Web sources', /./);
  await expect(page.getByRole('heading', { name: 'Stages', exact: true })).toBeVisible();
  await top(page);
  await shot(page, 'case/10-stage-1-web-sources-running');
  m.let(web);

  const plan = await m.next('plan');
  await atStage(page, 'Slide plan', /./);
  await expect(page.locator('.step.done')).toHaveCount(1);
  await top(page);
  await shot(page, 'case/11-stage-2-slide-plan-running');
  await shot(page, 'case/12-stage-2-whole-page', { fullPage: true });

  // Pause gives up the call in flight; Continue takes the Stage up again.
  await page.getByRole('button', { name: `Pause ${COURSE}` }).click();
  const said = page.getByRole('status').filter({ hasText: /^(Paused|Stopped)/ });
  await expect(said).toHaveText('Paused. Continue takes it up at the Stage it was in.');
  const resume = page.getByRole('button', { name: /^Continue/ });
  await expect(resume).toBeFocused();
  await top(page);
  await shot(page, 'case/13-paused-with-continue');
  plan.go();

  await resume.click();
  const again = await m.next('plan');
  await atStage(page, 'Slide plan', /./);
  await page.getByRole('button', { name: `Stop ${COURSE}` }).click();
  await expect(said).toHaveText('Stopped. Nothing continues it until you start it again.');
  await expect(page.getByText('Stopped by you', { exact: true })).toBeVisible();
  const restart = page.getByRole('button', { name: /^Start again/ });
  await expect(restart).toBeFocused();
  await top(page);
  await shot(page, 'case/14-stopped-with-start-again');
  again.go();

  await restart.click();
  const third = await m.next('plan');
  m.let(third);

  const flow = await m.next('flow');
  await atStage(page, 'Mechanism flowchart', /./);
  await expect(page.locator('.step.done')).toHaveCount(2);
  await top(page);
  await shot(page, 'case/15-stage-3-mechanism-flowchart-running');
  m.let(flow);

  const slide = await m.next('slide');
  await atStage(page, 'Slides', /./);
  await expect(page.locator('.step.done')).toHaveCount(3);
  await top(page);
  await shot(page, 'case/16-stage-4-slides-running');
  await shot(page, 'case/17-stage-4-whole-page', { fullPage: true });
  m.let(slide);

  const check = await m.next('factcheck');
  await atStage(page, 'Fact-check', /./);
  await expect(page.locator('.step.done')).toHaveCount(4);
  await top(page);
  await shot(page, 'case/18-stage-5-fact-check-running');
  m.let(check);

  await expect(page.locator('.step.done')).toHaveCount(5, { timeout: 60_000 });
  await expect(page.getByRole('link', { name: 'Review 1 flag' })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`^Pause`) })).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText(TITLE);
  await settle(page);
  await top(page);
  await shot(page, 'case/19-finished');
  await shot(page, 'case/20-finished-whole-page', { fullPage: true });
  await shot(page, 'case/21-stages-list', { of: page.locator('section[aria-labelledby="case-stages-h"]') });
  await shot(page, 'case/22-sources', { of: page.locator('section[aria-labelledby="case-files-h"]') });
  await shot(page, 'case/23-slide-plan-table', { of: page.locator('section[aria-labelledby="case-plan-h"]') });
  m.open();
});

/** The whole case, built at once from the recorded replies: the walk after "finished". */
async function buildCase(page: Page, browser: Browser, contradict = true) {
  await connectHere(page);
  await models(page, contradict);
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the case' }).click();
  await expect(page.locator('.step.done')).toHaveCount(5, { timeout: 90_000 });
  await expect(page.locator('h1')).toHaveText(TITLE);
  await expect(page.getByRole('button', { name: /^Pause/ })).toHaveCount(0);
}

test('Review: the Flag, the slide it cites, the fix, the decision, and the gate that opens', async ({ page, browser }) => {
  await buildCase(page, browser);
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(page.getByRole('button', { name: 'Hand-in PDF' })).toBeDisabled();
  await expect(publish).toBeDisabled();
  await expect(publish).toHaveAttribute('title', 'Publishing stays locked until the high-severity flag is approved, edited or rejected.');

  await page.getByRole('link', { name: 'Review 1 flag' }).click();
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
  await expect(page.locator('.flag')).toHaveCount(1);
  await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.evidence figcaption')).toContainText('Cited source');
  await expect(page.getByText('Clarify distal arterial perfusion.')).toBeVisible();
  await settle(page);
  await top(page);
  await shot(page, 'case/30-review-flag-open');
  await shot(page, 'case/31-review-whole-page', { fullPage: true });
  await shot(page, 'case/32-review-flag-and-fix', { of: page.locator('.col-wide').first() });
  await shot(page, 'case/33-review-flag-list', { of: page.locator('section[aria-labelledby="flags-h"]') });

  await page.getByRole('button', { name: 'Approve fix' }).click();
  await expect(page.locator('.flag').first()).toContainText('Approved');
  await expect(page.getByText('Every high-severity flag has a decision, so the case can be published.')).toBeVisible();
  await top(page);
  await shot(page, 'case/34-review-approved');

  await page.locator('.crumbs').getByRole('link', { name: 'Case presentation' }).click();
  await expect(publish).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Hand-in PDF' })).toBeEnabled();
  await expect(page.getByRole('link', { name: 'See the Review' })).toBeVisible();
  await top(page);
  await shot(page, 'case/35-case-after-review-gate-open');
});

/** Opens a deck in its own tab, as Preview student deck and Preview tutor view do. */
async function preview(page: Page, name: 'Preview student deck' | 'Preview tutor view') {
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name }).click();
  const deck = await opened;
  await deck.waitForLoadState('domcontentloaded');
  return deck;
}
const go = (deck: Page, id: string) => deck.evaluate((slide) => (window as unknown as { Deck: { go(id: string): void } }).Deck.go(slide), id);

test('The student deck and the tutor view: the cover, a tap slide, a poll, the flowchart, the trace, the take-home', async ({ page, browser }) => {
  await buildCase(page, browser, false);
  const student = await preview(page, 'Preview student deck');
  await expect(student.locator('#stage h1')).toHaveText(TITLE);
  await shot(student, 'case/40-student-deck-cover');

  await go(student, 'tap');
  await expect(student.locator('#stage')).toContainText('65-year-old man');
  await shot(student, 'case/41-student-deck-tap-slide');
  await student.locator('#stage .ph', { hasText: 'acute cold painful right leg' }).click();
  await shot(student, 'case/42-student-deck-tap-slide-one-finding-tapped');
  await student.locator('#stage .ph', { hasText: 'absent dorsalis pedis pulse' }).click();
  await expect(student.locator('#stage .explain.on')).toBeVisible();
  await shot(student, 'case/43-student-deck-tap-slide-answered');

  await go(student, 'q1');
  await expect(student.locator('#stage .opt')).toHaveCount(2);
  await expect(student.locator('#stage .explain.on')).toHaveCount(0);
  await shot(student, 'case/44-student-deck-poll-question');
  await student.locator('#stage .opt', { hasText: 'Arterial occlusion' }).click();
  await expect(student.locator('#stage .explain.on')).toContainText('Answer A · Arterial occlusion');
  await shot(student, 'case/45-student-deck-poll-answered');

  await go(student, 'f1');
  await expect(student.locator('#stage .opt')).toHaveCount(2);
  await shot(student, 'case/46-student-deck-flowchart-question');
  await student.locator('#stage .opt', { hasText: 'Tissue ischemia' }).click();
  await expect(student.locator('#stage .explain.on')).toBeVisible();
  await shot(student, 'case/47-student-deck-flowchart-revealed');

  await go(student, 'tr1');
  await expect(student.locator('#stage')).toContainText('Trace the signs');
  await shot(student, 'case/48-student-deck-trace-slide');

  await go(student, 'end');
  await expect(student.locator('#stage')).toContainText('Take-home points');
  await shot(student, 'case/49-student-deck-take-home');

  await go(student, 'refs');
  await expect(student.locator('#stage')).toContainText('Microcirculation.pdf');
  await shot(student, 'case/50-student-deck-sources');
  await student.close();

  const tutor = await preview(page, 'Preview tutor view');
  await expect(tutor.locator('#stage h1')).toHaveText(TITLE);
  await shot(tutor, 'case/51-tutor-view-cover');
  await go(tutor, 'q1');
  await expect(tutor.locator('#stage .explain.on')).toContainText('Answer A · Arterial occlusion');
  await expect(tutor.locator('#say')).toContainText('Ask the class for the main mechanism.');
  await shot(tutor, 'case/52-tutor-view-poll-with-answer-and-say-line');
  await go(tutor, 'f1');
  await expect(tutor.locator('#say')).toContainText('Connect arterial occlusion to tissue ischemia.');
  await shot(tutor, 'case/53-tutor-view-flowchart-slide');
  await go(tutor, 'tr1');
  await shot(tutor, 'case/54-tutor-view-trace-slide');
});

test('Hand-in PDF: the presenter details, the printed pages with every answer open, and the course size limit', async ({ page, browser }) => {
  await recordPrints(page);
  await buildCase(page, browser, false);

  await page.getByRole('button', { name: 'Hand-in PDF' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Hand-in PDF' })).toBeVisible();
  await shot(page, 'case/60-hand-in-pdf-dialog-empty');

  // Obviously made-up details, as the spec types them. They go on the PDF's cover only.
  await dialog.getByLabel('Presenter name (PDF cover only)').fill('Somchai Jaidee');
  await dialog.getByLabel('Student ID (PDF cover only)').fill('6430012021');
  await dialog.getByLabel('Group (PDF cover only)').fill('7');
  await shot(page, 'case/61-hand-in-pdf-dialog-details-filled');
  await dialog.getByRole('button', { name: 'Print hand-in PDF' }).click();
  await expect.poll(async () => (await prints(page)).length, { timeout: 90_000 }).toBe(1);
  expect((await prints(page))[0]!.name).toBe('acute-limb-ischemia-hand-in');

  // The size limit: a small file passes, a file over the limit is refused.
  await dialog.getByLabel('Course size limit (MB)').fill('1');
  await dialog.getByLabel('Saved hand-in PDF').setInputFiles(pdf('hand-in.pdf', Buffer.from('%PDF-1.4\n% small\n')));
  await expect(dialog.getByRole('status')).toContainText('within the 1 MB course limit');
  await centre(dialog.getByRole('status'));
  await shot(page, 'case/62-hand-in-pdf-size-within-limit');
  await dialog.getByLabel('Saved hand-in PDF').setInputFiles(pdf('too-big.pdf', Buffer.alloc(1.5 * 1024 * 1024, 0x20)));
  await expect(dialog.getByRole('alert')).toContainText('1.50 MB is over the 1 MB course limit');
  await centre(dialog.getByRole('alert'));
  await shot(page, 'case/63-hand-in-pdf-size-over-limit');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  // The pages the print dialog would show: the hidden print frame is brought on screen for the picture, at the size of a page (a 16:9 slide).
  const frame = page.frameLocator('iframe[aria-hidden="true"]');
  await expect(frame.locator('.pdf-page')).toHaveCount(8);
  await page.evaluate(() => {
    document.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]')!.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;border:0;background:#fff;z-index:99';
  });
  await expect(frame.locator('.pdf-page[data-slide="start"] .presenter')).toContainText('Somchai Jaidee');
  await shot(page, 'case/64-hand-in-pdf-cover-page', { of: frame.locator('.pdf-page[data-slide="start"]') });
  await expect(frame.locator('.pdf-page[data-slide="q1"] .explain.on')).toContainText('Answer A · Arterial occlusion');
  await shot(page, 'case/65-hand-in-pdf-poll-page-answer-open', { of: frame.locator('.pdf-page[data-slide="q1"]') });
  await expect(frame.locator('.pdf-page[data-slide="tr1"] .tracelist')).toContainText('Cold leg');
  await shot(page, 'case/66-hand-in-pdf-flowchart-page', { of: frame.locator('.pdf-page[data-slide="f1"]') });
  await shot(page, 'case/67-hand-in-pdf-trace-page', { of: frame.locator('.pdf-page[data-slide="tr1"]') });
  await shot(page, 'case/68-hand-in-pdf-take-home-page', { of: frame.locator('.pdf-page[data-slide="end"]') });
});

/**
 * Answers api.github.com as the spec does: a signed-in user, a new repository, every file saved, Pages turned on and built.
 * Nothing reaches GitHub. `hold` keeps a call waiting, so a picture can show the step it is on.
 */
async function githubRoutes(page: Page) {
  const saved = new Map<string, Buffer>();
  const calls: string[] = [];
  const gates: Partial<Record<'user' | 'pages', { arrived: Promise<void>; arrive: () => void; wait: Promise<void>; release: () => void }>> = {};
  const hold = (name: 'user' | 'pages') => {
    let arrive!: () => void;
    let release!: () => void;
    return (gates[name] = { arrived: new Promise<void>((done) => (arrive = done)), arrive, wait: new Promise<void>((done) => (release = done)), release });
  };
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    calls.push(`${request.method()} ${pathname}`);
    const reply = (status: number, json: unknown) => route.fulfill({ status, json, headers: CORS });
    if (request.headers()['authorization'] !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    if (pathname === '/user') {
      gates.user?.arrive();
      await gates.user?.wait;
      return reply(200, { login: 'demo-tutor' });
    }
    if (pathname === '/repos/demo-tutor/acute-limb-ischemia-case') return reply(404, { message: 'Not Found' });
    if (pathname === '/user/repos') return reply(201, { name: 'acute-limb-ischemia-case', default_branch: 'main' });
    const file = /^\/repos\/demo-tutor\/acute-limb-ischemia-case\/contents\/(.+)$/.exec(pathname);
    if (file && request.method() === 'GET') return reply(404, { message: 'Not Found' });
    if (file && request.method() === 'PUT') {
      saved.set(file[1]!, Buffer.from((request.postDataJSON() as { content: string }).content, 'base64'));
      return reply(201, { content: { path: file[1] } });
    }
    if (pathname.endsWith('/pages/builds/latest')) return reply(200, { status: 'built' });
    if (pathname.endsWith('/pages')) {
      gates.pages?.arrive();
      await gates.pages?.wait;
      return reply(201, {});
    }
    return reply(500, { message: 'unexpected call' });
  });
  return { saved, calls, hold };
}

test('Publish: the token, the dialog, the steps GitHub is asked for, the published link and the ZIP', async ({ page, browser }) => {
  await connectHere(page);
  await models(page, false);
  const github = await githubRoutes(page);

  // The token goes in on the AI connections screen, and GitHub answers who it belongs to.
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Add token' }).click();
  await page.getByLabel('GitHub token').fill(TOKEN);
  await top(page);
  await page.getByLabel('GitHub token').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'case/70-connections-github-token-entered');
  await page.locator('form', { has: page.getByLabel('GitHub token') }).getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('Signed in as demo-tutor')).toBeVisible();
  await page.getByText('Signed in as demo-tutor').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, 'case/71-connections-github-signed-in');

  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the case' }).click();
  await expect(page.locator('.step.done')).toHaveCount(5, { timeout: 90_000 });
  await expect(page.locator('h1')).toHaveText(TITLE);

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Repository for this case')).toHaveValue('acute-limb-ischemia-case');
  const submit = dialog.getByRole('button', { name: 'Publish to GitHub Pages' });
  await expect(submit).toBeDisabled();
  await shot(page, 'case/72-publish-dialog-before-the-permission-box');

  // The ZIP needs no GitHub at all, and holds no personal detail.
  const zipDownload = page.waitForEvent('download', (d) => d.suggestedFilename() === 'acute-limb-ischemia-case.zip');
  await dialog.getByRole('button', { name: 'Download ZIP' }).click();
  const zip = unzipSync(readFileSync((await (await zipDownload).path())!));
  expect(Object.keys(zip).sort()).toEqual(['README.md', 'index.html', 'tutor.html']);
  await shot(page, 'case/73-publish-dialog-after-download-zip');

  await dialog.getByLabel(/I have permission to put it on a public website/).check();
  await expect(submit).toBeEnabled();
  await shot(page, 'case/74-publish-dialog-ready');

  // Each step GitHub is asked for is held in turn, so the button says where the publish is.
  const signIn = github.hold('user');
  const pages = github.hold('pages');
  await submit.click();
  await signIn.arrived;
  await expect(dialog.getByRole('button', { name: 'Signing in to GitHub…' })).toBeVisible();
  await shot(page, 'case/75-publishing-signing-in-to-github');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'New case' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Signing in to GitHub…' })).toBeVisible();
  await top(page);
  await shot(page, 'case/76-publishing-new-case-locked-while-it-runs');
  signIn.release();
  await pages.arrived;
  await expect(page.getByRole('button', { name: 'Turning on GitHub Pages…' })).toBeVisible();
  await top(page);
  await shot(page, 'case/77-publishing-turning-on-github-pages');
  pages.release();

  const live = page.getByRole('status').filter({ hasText: 'Published at' });
  await expect(live).toContainText(SITE);
  await expect(page.getByRole('link', { name: 'tutor view' })).toHaveAttribute('href', `${SITE}tutor.html`);
  await expect(page.getByRole('button', { name: 'New case' })).toBeEnabled();
  await top(page);
  await shot(page, 'case/78-published-link-on-the-case-screen');
  expect(github.calls).toContain('POST /user/repos');
  expect([...github.saved.keys()].sort()).toEqual(['index.html', 'tutor.html']);
  expect(github.saved.get('index.html')!.toString('utf8')).toContain(`window.ALI_BASE = "${SITE}";`);

  // A reload keeps the published link.
  await page.reload();
  await expect(live).toContainText(SITE);
  await top(page);
  await shot(page, 'case/79-published-link-after-a-reload');
});
