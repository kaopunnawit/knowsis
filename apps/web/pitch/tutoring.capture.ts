import { type Browser, type Locator, type Page, type Route, expect } from '@playwright/test';
import { CORS, claudeJson, deckPdf, geminiJson, paperPdf } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// Peer Tutoring Studio (/tutoring, /tutoring/review) as the live site serves it, with every model reply recorded by this
// file: the replies are the ones apps/web/e2e/studio.spec.ts, deck-publish.spec.ts and deck-print.spec.ts record, and the
// slides and past paper are fixtures.ts's own (the 8-page heme lecture, the recalled AC70 paper).
test.setTimeout(240_000);

const TOKEN = 'github_pat_pitch_0123456789';
const AC_PDF = 'heme-i-ac-based-learning.pdf';
const TUTOR_PDF = 'heme-i-tutor.pdf';
const AC_BYTES = Buffer.from('%PDF-1.4\n% ac-based-learning fixture\n');
const TUTOR_BYTES = Buffer.from('%PDF-1.4\n% tutor fixture\n');
const PAPER = 'AC70_Heme_metabolism_and_the_porphyrias_MCQ_recalled_by_MDCU70_final_version.pdf';
const STEM = 'Which enzyme is rate limiting in heme synthesis?';
const OPTS = ['ALA synthase', 'ALA dehydratase', 'Ferrochelatase'];

const PLAN = { sections: [{ id: 'H', short: 'Heme', title: 'Heme metabolism', kind: 'Lecture', blurb: 'Synthesis and the porphyrias.', source: 'f1', from: 2, to: 7 }] };
const CARD = { cards: [{ title: 'The first step', lines: ['> {{ALA synthase}} → ALA → {{porphobilinogen}}', '- needs vitamin {{B6}}'], figures: [{ page: 4, caption: 'Slide on the first step' }] }] };
const PAPER_ITEMS = { items: [{ number: '1', stem: STEM, options: OPTS, topic: 1, answer: null, gloss: null }] };
const ANSWERS = { answers: [{ id: 'ac-1', answer: 'A', explanation: 'The lecture names ALA synthase as the rate-limiting step.', basis: 'handout', recallNote: null, core: true }] };

function layerReply(raw: string): unknown {
  if (raw.includes('You plan the recorded videos')) {
    const sections = [...raw.matchAll(/- section ([A-Z]) /g)].map((m) => m[1]!);
    return { videos: [{ label: 'Video 1', sections, covers: 'The whole deck.', minutes: '20 min' }] };
  }
  const cards = [...raw.matchAll(/- card ([A-Z]-C\d+) /g)].map((m) => m[1]!);
  const questions = [...raw.matchAll(/- question ([A-Z]\d+)( \(core\))?( \(answer uncertain\))?:/g)].map((m) => ({ id: m[1]!, core: Boolean(m[2]), uncertain: Boolean(m[3]) }));
  return {
    big: 'ภาพรวมของ section นี้', traps: ['จุดหลอกที่ 1', 'จุดหลอกที่ 2', 'จุดหลอกที่ 3'], open: 'Let us start.',
    summary: ['One.', 'Two.', 'Three.', 'Four.', 'Five.'],
    cards: cards.map((id) => ({
      id, keyPoints: ['ประเด็นสำคัญ'], explain: ['<b>A</b> ขั้นแรก', '<b>B</b> ขั้นสอง', '<b>C</b> ขั้นสาม'],
      notes: [{ text: 'โน้ตที่ 1', settled: true }, { text: 'โน้ตที่ 2', settled: true }, { text: 'โน้ตที่ 3', settled: true }], diagram: `${id} -> step\n  |\n  v\nproduct`, say: `Say ${id}.`,
    })),
    questions: questions.map((q) => ({ id: q.id, bullets: q.uncertain ? [] : ['เหตุผลของคำตอบ'], say: q.core ? `Ask ${q.id}.` : null })),
  };
}

/** Which Stage's request this is: the planner, the card writer, the paper reader, the answerer, the layer writer, the video planner or the verifier. */
const kindOf = (url: string, raw: string) =>
  url.includes('generativelanguage') ? 'factcheck'
    : raw.includes('You plan a question-first peer-tutoring deck') ? 'plan'
      : raw.includes('You write the Thai layers') ? 'layers'
        : raw.includes('You plan the recorded videos') ? 'videos'
          : raw.includes('You read one past-paper (AC) file') ? 'paper'
            : raw.includes('You answer the past-paper (AC) items') ? 'answers'
              : 'cards';

function recorded(kind: string, raw: string, contradict: boolean): unknown {
  switch (kind) {
    case 'plan': return claudeJson(PLAN);
    case 'cards': return claudeJson(CARD);
    case 'paper': return claudeJson(PAPER_ITEMS);
    case 'answers': return claudeJson(ANSWERS);
    case 'layers':
    case 'videos': return claudeJson(layerReply(raw));
    default: {
      const claims = [...raw.matchAll(/- claim ([^\s:\\]+)[^:]*: (.*?)(?=\\n|$)/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
      return geminiJson({
        verdicts: claims.map((c) => contradict && c.text.startsWith('needs vitamin')
          ? { claim: c.id, verdict: 'contradicted', rationale: 'Slide 4 names the active form.', quote: null, fix: 'needs vitamin B6 as pyridoxal phosphate' }
          : { claim: c.id, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null }),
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
  const asked: string[] = [];
  await page.route(/^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com)\//, async (route: Route) => {
    const raw = route.request().postData() ?? '';
    const kind = kindOf(route.request().url(), raw);
    asked.push(kind);
    if (hold.has(kind)) await new Promise<void>((go) => arrived.push({ kind, go }));
    await route.fulfill({ json: recorded(kind, raw, contradict) as object, headers: CORS }).catch(() => undefined);
  });
  return {
    hold,
    asked,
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

/** Anthropic and Google keys with the Best quality Preset, as fixtures.ts's `connect` sets, but not in the sandboxed preview's frame, which has no storage to read. */
const connectHere = (page: Page) =>
  page.addInitScript(() => {
    if (window !== window.top) return;
    if (!localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'best' }));
    if (!localStorage.getItem('synapse.connections')) {
      localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } }));
    }
  });

/** A viewport picture starts at the top of the screen, where the title and the run's step are. */
const top = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));
const fold = async (page: Page) => {
  const how = page.locator('details', { hasText: 'How this works' });
  if (await how.evaluate((el) => (el as HTMLDetailsElement).open).catch(() => false)) await how.locator('summary').click();
  await top(page);
};

const centre = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: 'center' }));

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/pdf', buffer });
const settle = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

async function fillForm(page: Page, browser: Browser, withPaper = true) {
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles(pdf('Heme metabolism.pdf', await deckPdf(browser)));
  if (withPaper) await page.locator('input[aria-describedby="deck-papers-l"][multiple]').setInputFiles(pdf(PAPER, await paperPdf(browser, 'AC70 Heme', [{ n: 1, stem: STEM, options: OPTS }])));
}

/** What a person sees at a Stage that is held: the step's name in the panel, the Stage lit in the list, and Pause and Stop. */
async function atStage(page: Page, name: string, step: RegExp) {
  await expect(page.locator('.step.now .t')).toHaveText(name);
  await expect(page.locator('.now h2')).toHaveText(step);
  await expect(page.getByRole('button', { name: 'Pause Heme I' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop Heme I' })).toBeVisible();
}

test('Stop on reading the files, new today: the read is held, Stop says Stopping, and nothing is kept', async ({ page, browser }) => {
  await connectHere(page);
  await models(page);
  await page.goto('#/tutoring');
  await expect(page.getByRole('heading', { name: 'Deck builder' })).toBeVisible();
  await shot(page, 'tutoring/01-empty-form');
  await shot(page, 'tutoring/02-empty-form-whole-page', { fullPage: true });
  await shot(page, 'tutoring/03-sample-decks-line', { of: page.locator('.samples') });

  await fillForm(page, browser);
  await expect(page.getByText('1 file chosen')).toBeVisible();
  await expect(page.getByText('1 past-paper file chosen')).toBeVisible();
  // The How this works panel is folded, so the form and the run's line fit one screen.
  await fold(page);
  await shot(page, 'tutoring/04-form-filled');

  // The files are read only once the capture lets them go, so the picture shows the read, with its Stop.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    const held = new Promise<void>((done) => ((window as unknown as { releaseRead: () => void }).releaseRead = done));
    File.prototype.arrayBuffer = async function (this: File) {
      await held;
      return read.call(this);
    };
  });
  await page.getByRole('button', { name: 'Build the deck' }).click();
  const stop = page.getByRole('button', { name: 'Stop reading the files' });
  await expect(stop).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Reading Heme metabolism.pdf' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause reading the files' })).toHaveCount(0);
  await top(page);
  await shot(page, 'tutoring/05-reading-the-files-top');
  await centre(stop);
  await shot(page, 'tutoring/06-reading-the-files-with-stop');
  await shot(page, 'tutoring/07-reading-the-files-whole-page', { fullPage: true });

  await stop.click();
  const stopping = page.getByRole('button', { name: 'Stopping reading the files' });
  await expect(stopping).toBeVisible();
  await centre(stopping);
  await shot(page, 'tutoring/08-reading-the-files-stopping');
  await page.evaluate(() => (window as unknown as { releaseRead: () => void }).releaseRead());
  const said = page.getByRole('status').filter({ hasText: /^Stopped/ });
  await expect(said).toHaveText('Stopped. No Job was made from the file being read, and nothing of it was kept.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await centre(said);
  await shot(page, 'tutoring/09-reading-the-files-stopped');
});

test('Mock processing of a deck: each Stage held in flight, Pause, Continue, Stop, Start again and the finished deck', async ({ page, browser }) => {
  await connectHere(page);
  const m = await models(page);
  for (const kind of ['paper', 'plan', 'cards', 'answers', 'layers', 'factcheck']) m.hold.add(kind);
  await fillForm(page, browser);
  await fold(page);
  await page.getByRole('button', { name: 'Build the deck' }).click();

  const plan = await m.next('plan');
  await atStage(page, 'Section plan', /Section plan…/);
  await top(page);
  await shot(page, 'tutoring/11-stage-1-section-plan-running');
  m.let(plan);

  const cards = await m.next('cards');
  await atStage(page, 'Concept cards', /Writing the cards of section H/);
  await expect(page.locator('.step.done')).toHaveCount(1);
  await top(page);
  await shot(page, 'tutoring/12-stage-2-concept-cards-running');
  await shot(page, 'tutoring/13-stage-2-whole-page', { fullPage: true });

  // Pause gives up the call in flight; Continue takes the Stage up again.
  await page.getByRole('button', { name: 'Pause Heme I' }).click();
  const said = page.getByRole('status').filter({ hasText: /^(Paused|Stopped)/ });
  await expect(said).toHaveText('Paused. Continue takes it up at the Stage it was in.');
  const resume = page.getByRole('button', { name: /^Continue/ });
  await expect(resume).toBeFocused();
  await top(page);
  await shot(page, 'tutoring/14-paused-with-continue');
  cards.go();

  await resume.click();
  const again = await m.next('cards');
  await atStage(page, 'Concept cards', /Writing the cards of section H/);
  await page.getByRole('button', { name: 'Stop Heme I' }).click();
  await expect(said).toHaveText('Stopped. Nothing continues it until you start it again.');
  await expect(page.getByText('Stopped by you', { exact: true })).toBeVisible();
  const restart = page.getByRole('button', { name: /^Start again/ });
  await expect(restart).toBeFocused();
  await top(page);
  await shot(page, 'tutoring/15-stopped-with-start-again');
  again.go();

  await restart.click();
  m.hold.delete('cards');
  const paper = await m.next('paper');
  await atStage(page, 'Past papers', /Reading AC70/);
  await expect(page.locator('.step.done')).toHaveCount(2);
  await top(page);
  await shot(page, 'tutoring/16-stage-3-past-papers-running');
  m.let(paper);

  const answers = await m.next('answers');
  await atStage(page, 'Answers', /Answering the past papers/);
  await expect(page.locator('.step.done')).toHaveCount(3);
  await top(page);
  await shot(page, 'tutoring/17-stage-4-answers-running');
  m.let(answers);

  const layers = await m.next('layers');
  await atStage(page, 'Thai and tutor layers', /./);
  await top(page);
  await shot(page, 'tutoring/18-stage-5-thai-and-tutor-layers-running');
  m.let(layers);

  const check = await m.next('factcheck');
  await atStage(page, 'Fact-check', /./);
  await expect(page.locator('.step.done')).toHaveCount(5);
  await top(page);
  await shot(page, 'tutoring/19-stage-6-fact-check-running');
  m.let(check);

  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  await expect(page.getByRole('link', { name: 'Review 1 flag' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause Heme I' })).toHaveCount(0);
  await settle(page);
  await top(page);
  await shot(page, 'tutoring/20-finished');
  await shot(page, 'tutoring/21-finished-whole-page', { fullPage: true });
  await shot(page, 'tutoring/22-stages-list', { of: page.locator('section[aria-labelledby="deck-stages-h"]') });
  await shot(page, 'tutoring/23-section-plan-table', { of: page.locator('section[aria-labelledby="deck-plan-h"]') });
  await shot(page, 'tutoring/24-past-papers-read', { of: page.locator('section[aria-labelledby="deck-papers-h"]') });
  m.open();
});

/** The whole deck, built at once from the recorded replies: the walk after "finished". */
async function buildDeck(page: Page, browser: Browser, contradict = true) {
  await connectHere(page);
  await models(page, contradict);
  await fillForm(page, browser);
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 90_000 });
  await expect(page.getByRole('button', { name: 'Pause Heme I' })).toHaveCount(0);
}

test('Review: the Flag, the slide it cites, the fix, the decision, and the gate that opens', async ({ page, browser }) => {
  await buildDeck(page, browser);
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  await expect(publish).toHaveAttribute('title', 'Publishing stays locked until the high-severity flag is approved, edited or rejected.');

  await page.getByRole('link', { name: 'Review 1 flag' }).click();
  await expect(page.getByRole('heading', { name: 'Heme I', level: 1 })).toBeVisible();
  await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.evidence figcaption')).toContainText('Heme metabolism.pdf');
  await expect.poll(() => page.locator('.page-img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByText('Slide 4 names the active form.')).toBeVisible();
  await settle(page);
  await top(page);
  await shot(page, 'tutoring/30-review-flag-open');
  await shot(page, 'tutoring/31-review-whole-page', { fullPage: true });
  await shot(page, 'tutoring/32-review-flag-and-fix', { of: page.locator('.col-wide').first() });
  await shot(page, 'tutoring/33-review-flag-list', { of: page.locator('section[aria-labelledby="flags-h"]') });

  await page.getByRole('button', { name: 'Approve fix' }).click();
  await expect(page.locator('.flag').first()).toContainText('Approved');
  await expect(page.getByText('Every high-severity flag has a decision, so the deck can be published.')).toBeVisible();
  await top(page);
  await shot(page, 'tutoring/34-review-approved');

  await page.locator('.crumbs').getByRole('link', { name: 'Peer Tutoring Studio' }).click();
  await expect(publish).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Print Tutor PDF' })).toBeEnabled();
  await expect(page.getByRole('link', { name: 'See the Review' })).toBeVisible();
  await top(page);
  await shot(page, 'tutoring/35-studio-after-review-gate-open');
});

/** Opens a deck in its own tab, as Preview student deck and Preview tutor deck do. */
async function preview(page: Page, name: 'Preview student deck' | 'Preview tutor deck') {
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name }).click();
  const deck = await opened;
  await deck.waitForLoadState('domcontentloaded');
  return deck;
}

test('The student deck and the tutor deck: the start card, a concept card with its blanks, the past-paper question, Browse', async ({ page, browser }) => {
  await buildDeck(page, browser, false);
  const student = await preview(page, 'Preview student deck');
  await expect(student.locator('.secard h2')).toHaveText('Heme I');
  await shot(student, 'tutoring/40-student-deck-start-card');

  await student.keyboard.press('ArrowRight');
  await student.keyboard.press('ArrowRight');
  await expect(student.locator('#pos')).toContainText('H-C1');
  await expect(student.locator('#stage .cz')).toHaveCount(3);
  await expect(student.locator('#stage .cz.on')).toHaveCount(0);
  await expect(student.locator('#stage figure.scan img')).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => student.locator('#stage figure.scan img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await shot(student, 'tutoring/41-student-deck-concept-card-blanks-hidden');
  await student.keyboard.press(' ');
  await expect(student.locator('#stage .cz.on')).toHaveCount(1);
  await shot(student, 'tutoring/42-student-deck-one-blank-revealed');
  await student.keyboard.press('Enter');
  await expect(student.locator('#stage .cz.on')).toHaveCount(3);
  await shot(student, 'tutoring/43-student-deck-all-blanks-revealed');

  // The question from the past paper, with its key shown once an option is chosen.
  await student.keyboard.press('ArrowRight');
  await expect(student.locator('#pos')).toContainText('H1');
  await expect(student.locator('#stage .opt')).toHaveCount(3);
  await shot(student, 'tutoring/44-student-deck-past-paper-question');
  await student.locator('#stage .opt', { hasText: 'ALA synthase' }).click();
  await expect(student.locator('#stage')).toContainText('เฉลย A · ALA synthase');
  await shot(student, 'tutoring/45-student-deck-question-answered');

  await student.locator('#vBrowse').click();
  await expect(student.locator('#blist')).toContainText('The first step');
  await shot(student, 'tutoring/46-student-deck-browse');
  await student.close();

  const tutor = await preview(page, 'Preview tutor deck');
  await expect(tutor.locator('#pos')).toBeVisible();
  // The tutor deck follows the student deck, which was left on the question.
  await expect(tutor.locator('#follow')).toBeChecked();
  await expect(tutor.locator('#pos')).toContainText('H1');
  await tutor.keyboard.press('ArrowLeft');
  await expect(tutor.locator('#pos')).toContainText('H-C1');
  await expect(tutor.locator('#stage pre.tdiag')).toHaveText('H-C1 -> step\n  |\n  v\nproduct');
  await expect(tutor.locator('#stage')).toContainText('โน้ตที่ 1');
  await expect.poll(() => tutor.locator('#stage figure.scan img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await shot(tutor, 'tutoring/47-tutor-deck-concept-card-notes-and-diagram');
  await tutor.keyboard.press('ArrowRight');
  await expect(tutor.locator('#pos')).toContainText('H1');
  await expect(tutor.locator('#stage .opt.isans')).toContainText('ALA synthase');
  await shot(tutor, 'tutoring/49-tutor-deck-question-with-its-answer');
  await tutor.locator('#vBrowse').click();
  await expect(tutor.locator('#blist')).toContainText('The first step');
  await shot(tutor, 'tutoring/50-tutor-deck-browse');
});

// A flowchart and sub-points, from the Engine's own fixtures (packages/engines/src/deck/deck.fixture.ts): the baroreceptor
// card's lines, its "Not the same:" trap with sub-points, its Thai sub-points, and the audiogram flowchart that FLOW_FIXTURE
// puts on that card. The slides are a PDF made of those same strings, so the flowchart's cut-offs are found on its page.
const FLOW_SLIDES = [
  ['CVS I: Regulation of blood pressure', 'Regulation of blood pressure'],
  ['Baroreceptor reflex', 'BP ↑ → wall stretch → carotid sinus (CN IX) + aortic arch (CN X) → NTS', 'Carotid sinus = baroreceptor · carotid body = chemoreceptor'],
  ['Reading a pure-tone audiogram', 'Sound slides, p.84', 'BC ≤ 25 dB HL', 'BC > 25 dB HL', 'AC − BC ≥ 10 dB', 'AC − BC < 10 dB'],
];
const FLOW_PLAN = { sections: [{ id: 'R', short: 'Regulation', title: 'Short-term regulation of blood pressure', kind: 'Lecture', blurb: 'The baroreceptor reflex.', source: 'f1', from: 2, to: 3 }] };
const FLOW_CARDS = {
  cards: [{
    title: 'Short-term regulation of blood pressure',
    lines: ['> BP ↑ → wall stretch → carotid sinus ({{CN IX}}) + aortic arch (CN X) → {{NTS}}', '! Not the same:\n- carotid sinus = {{baroreceptor}}\n- carotid body = chemoreceptor', '---', '@flow:audiogram'],
    figures: [{ page: 2, caption: 'Slide on the reflex' }],
  }],
  flows: [{
    id: 'audiogram', title: 'Reading a pure-tone audiogram', page: 3,
    nodes: [
      { id: 'q1', label: 'Bone conduction normal?', kind: 'start', note: 'BC tests the cochlea and CN VIII.' },
      { id: 'q2', label: 'Air-bone gap present?', kind: 'decision', note: 'Compare AC against BC threshold.' },
      { id: 'norm', label: 'Normal or conductive', kind: 'outcome', note: 'Check AC threshold next.' },
      { id: 'mix', label: 'Mixed hearing loss', kind: 'outcome', note: 'Both outer/middle and inner ear affected.' },
      { id: 'snhl', label: 'Sensorineural hearing loss', kind: 'outcome', note: 'Inner ear or CN VIII affected.' },
    ],
    edges: [
      { from: 'q1', to: 'norm', label: 'yes', cutoff: 'BC ≤ 25 dB HL' },
      { from: 'q1', to: 'q2', label: 'no', cutoff: 'BC > 25 dB HL' },
      { from: 'q2', to: 'mix', label: 'gap', cutoff: 'AC − BC ≥ 10 dB' },
      { from: 'q2', to: 'snhl', label: 'no gap', cutoff: 'AC − BC < 10 dB' },
    ],
    cases: [
      { id: 'case_snhl', label: 'Sensorineural (p.87)', vignette: 'BC average 42 dB HL, AC average 43 dB HL.', path: ['q1', 'q2', 'snhl'], expected: 'snhl', cite: 'Sound slides p.87' },
      { id: 'case_mix', label: 'Mixed (p.89)', vignette: 'BC average 30 dB HL, AC average 58 dB HL.', path: ['q1', 'q2', 'mix'], expected: 'mix', cite: 'Sound slides p.89' },
    ],
  }],
};

type LayerReply = { cards: Array<{ keyPoints: string[]; notes: Array<{ text: string; settled: boolean }> }> };
/** The Thai layers of the recorded reply, with the SUB_FIXTURE's own Thai sub-points in a key point and a tutor note. */
function withSubPoints(reply: LayerReply): LayerReply {
  return {
    ...reply,
    cards: reply.cards.map((c) => ({
      ...c,
      keyPoints: ['Baroreceptor สองตำแหน่ง:\n- carotid sinus\n- aortic arch'],
      notes: [{ text: 'เปรียบเหมือน thermostat ของความดัน:\n- BP ↑ → vagus ↑\n- HR ↓', settled: true }, ...c.notes.slice(1)],
    })),
  };
}

async function slidesPdf(browser: Browser, slides: string[][]): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent(`<style>@page{size:254mm 143mm;margin:0}body{margin:0;font-family:Arial}
section{position:relative;width:254mm;height:143mm;padding:18mm;box-sizing:border-box;break-after:page}
h1{font-size:30pt;margin:0 0 8mm}p{font-size:18pt;margin:0 0 4mm}</style>${slides.map(([head, ...lines], i) => `<section><h1>${head}</h1>${lines.map((l) => `<p>${l}</p>`).join('')}${i ? `<span style="position:absolute;right:10mm;bottom:8mm;font-size:16pt">${i + 1}</span>` : ''}</section>`).join('')}`);
  const bytes = await page.pdf({ width: '254mm', height: '143mm', printBackground: true });
  await page.close();
  return bytes;
}

test('A flowchart and sub-points on a card: the student deck steps a preset case, the tutor deck shows the same', async ({ page, browser }) => {
  await connectHere(page);
  await page.route(/^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com)\//, async (route) => {
    const raw = route.request().postData() ?? '';
    const kind = kindOf(route.request().url(), raw);
    const reply = kind === 'plan' ? claudeJson(FLOW_PLAN)
      : kind === 'cards' ? claudeJson(FLOW_CARDS)
        : kind === 'layers' ? claudeJson(withSubPoints(layerReply(raw) as LayerReply))
          : kind === 'videos' ? claudeJson({ videos: [{ label: 'Video 1', sections: ['R'], covers: 'The baroreceptor reflex.', minutes: '10 min' }] })
            : recorded(kind, raw, false);
    await route.fulfill({ json: reply as object, headers: CORS });
  });
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('CVS I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles(pdf('Regulation slides.pdf', await slidesPdf(browser, FLOW_SLIDES)));
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 90_000 });
  await expect(page.locator('section[aria-labelledby="deck-issues-h"]')).toHaveCount(0);
  await top(page);
  await shot(page, 'tutoring/60-deck-with-a-flowchart-finished');

  const student = await preview(page, 'Preview student deck');
  await student.keyboard.press('ArrowRight');
  await student.keyboard.press('ArrowRight');
  await expect(student.locator('#pos')).toContainText('R-C1');
  const flow = student.locator('#stage .flowx[data-flow="audiogram"]');
  await expect(flow).toBeVisible();
  await expect(flow.locator('svg.fx-svg .fx-node')).toHaveCount(5);
  await expect(student.locator('#stage ul.sub').first()).toBeVisible();
  await shot(student, 'tutoring/61-student-card-with-sub-points-and-flowchart');
  // The flowchart's close-ups need the deck's sticky header and footer out of the way, which a taller window does.
  await student.setViewportSize({ width: 1280, height: 1100 });
  await expect(flow).toBeVisible();
  await shot(student, 'tutoring/63-flowchart-idle', { of: flow });
  await flow.locator('button[data-a="case"]', { hasText: 'Sensorineural (p.87)' }).click();
  await expect(flow.locator('.fx-pos')).toHaveText('Step 1 of 3');
  await expect(flow.locator('.fx-vignette')).toContainText('BC average 42 dB HL, AC average 43 dB HL.');
  await shot(student, 'tutoring/64-flowchart-step-1-of-3', { of: flow });
  await flow.locator('button[data-a="next"]').click();
  await flow.locator('button[data-a="next"]').click();
  await expect(flow.locator('.fx-pos')).toHaveText('Step 3 of 3');
  await expect(flow.locator('.fx-dx')).toContainText('Sensorineural hearing loss');
  await shot(student, 'tutoring/65-flowchart-step-3-of-3-diagnosis', { of: flow });
  await student.close();

  const tutor = await preview(page, 'Preview tutor deck');
  await expect(tutor.locator('#follow')).toBeChecked();
  await expect(tutor.locator('#pos')).toContainText('R-C1');
  await expect(tutor.locator('#stage .flowx[data-flow="audiogram"] .fx-node')).toHaveCount(5);
  await expect(tutor.locator('#stage .tpoints ul.sub, #stage .thx-body ul.sub').first()).toBeVisible();
  await shot(tutor, 'tutoring/66-tutor-card-with-sub-points');
});

type Printed = Array<{ name: string }>;
/** No print dialog opens: each call to print() in the hidden frame is recorded with the name the saved file would get. */
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: Printed; document: Document };
      (top.__printed ??= []).push({ name: top.document.title });
    };
  });
const printed = (page: Page) => page.evaluate(() => (window as unknown as { __printed?: Printed }).__printed ?? []);

test('The print-ready PDFs: the AC-based learning PDF and the Tutor PDF, page by page', async ({ page, browser }) => {
  await recordPrints(page);
  await buildDeck(page, browser, false);
  const ac = page.getByRole('button', { name: 'Print AC-based learning PDF' });
  const tutor = page.getByRole('button', { name: 'Print Tutor PDF' });
  await expect(ac).toBeEnabled();
  await top(page);
  await shot(page, 'tutoring/70-print-buttons-enabled', { of: page.locator('.actions').first() });

  for (const [n, button, file, pages] of [[71, tutor, 'heme-i-tutor', 'tutor'], [81, ac, 'heme-i-ac-based-learning', 'ac-based-learning']] as const) {
    const before = (await printed(page)).length;
    await button.click();
    await expect.poll(async () => (await printed(page)).length).toBe(before + 1);
    expect((await printed(page)).at(-1)!.name).toBe(file);
    const frame = page.frameLocator('iframe[aria-hidden="true"]');
    await expect(frame.locator('.cover h1')).toHaveText(pages === 'tutor' ? 'Heme I · Tutor' : /^Heme I/);
    await expect(frame.locator('[data-overflow]')).toHaveCount(0);
    // The hidden frame is shown at a page's width, as the dialog would print it, so each page can be photographed.
    await page.evaluate(() => {
      document.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]')!.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:1400px;border:0;background:#fff;z-index:99';
    });
    const sheets = frame.locator('.pg');
    const count = await sheets.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < Math.min(count, 4); i++) {
      await sheets.nth(i).scrollIntoViewIfNeeded();
      await shot(page, `tutoring/${n + i}-printed-${pages}-pdf-page-${i + 1}`, { of: sheets.nth(i) });
    }
    await page.evaluate(() => document.querySelector('iframe[aria-hidden="true"]')?.remove());
  }
});

const publishRoutes = async (page: Page, saved = new Map<string, Buffer>()) => {
  const calls: string[] = [];
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    calls.push(`${request.method()} ${pathname}`);
    const reply = (status: number, json: unknown) => route.fulfill({ status, json, headers: CORS });
    if (request.headers()['authorization'] !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    if (pathname === '/user') return reply(200, { login: 'demo-tutor' });
    if (pathname === '/repos/demo-tutor/heme-i-peer-tutoring') return reply(404, { message: 'Not Found' });
    if (pathname === '/user/repos') return reply(201, { name: 'heme-i-peer-tutoring', default_branch: 'main' });
    const file = /^\/repos\/demo-tutor\/heme-i-peer-tutoring\/contents\/(.+)$/.exec(pathname);
    if (file && request.method() === 'GET') return reply(404, { message: 'Not Found' });
    if (file && request.method() === 'PUT') {
      saved.set(file[1]!, Buffer.from((request.postDataJSON() as { content: string }).content, 'base64'));
      return reply(201, { content: { path: file[1] } });
    }
    if (pathname.endsWith('/pages')) return reply(201, {});
    if (pathname.endsWith('/pages/builds/latest')) return reply(200, { status: 'built' });
    return reply(500, { message: 'unexpected call' });
  });
  return { saved, calls };
};

test('Publishing: the dialog, the two PDF names, the confirmation, GitHub Pages published, the QR codes on the start card', async ({ page, browser }) => {
  // GitHub's answers are this capture's own; nothing is published. The token is a made-up one and is set only in the Studio's own frame.
  await page.addInitScript((token) => {
    if (window === window.top) localStorage.setItem('synapse.github', token);
  }, TOKEN);
  const { saved } = await publishRoutes(page);
  await buildDeck(page, browser, false);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Repository for this deck')).toHaveValue('heme-i-peer-tutoring');
  const submit = dialog.getByRole('button', { name: 'Publish to GitHub Pages' });
  await expect(submit).toBeDisabled();
  await shot(page, 'tutoring/90-publish-dialog-open');

  const acInput = dialog.getByLabel(/AC-based learning PDF/);
  const tutorInput = dialog.getByLabel(/Tutor PDF/);
  await acInput.setInputFiles(pdf(TUTOR_PDF, TUTOR_BYTES));
  await tutorInput.setInputFiles(pdf(AC_PDF, AC_BYTES));
  await expect(dialog.getByRole('alert')).toHaveCount(2);
  await shot(page, 'tutoring/91-publish-dialog-pdf-names-wrong');
  await acInput.setInputFiles(pdf(AC_PDF, AC_BYTES));
  await tutorInput.setInputFiles(pdf(TUTOR_PDF, TUTOR_BYTES));
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByLabel(/I have permission to put them on a public website/).check();
  await expect(submit).toBeEnabled();
  await shot(page, 'tutoring/92-publish-dialog-ready');

  // GitHub's first answer is held, so the picture shows the publish in flight, and nothing else can start meanwhile.
  let signIn!: () => void;
  const held = new Promise<void>((done) => (signIn = done));
  await page.route('https://api.github.com/user', async (route) => {
    await held;
    await route.fallback();
  });
  await submit.click();
  await expect(dialog.getByRole('button', { name: 'Signing in to GitHub…' })).toBeVisible();
  await expect(page.locator('button', { hasText: 'New deck' })).toBeDisabled();
  await shot(page, 'tutoring/93-publishing-signing-in');
  signIn();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText('https://demo-tutor.github.io/heme-i-peer-tutoring/');
  await settle(page);
  await top(page);
  await shot(page, 'tutoring/94-published-link');
  expect([...saved.keys()].sort()).toEqual([AC_PDF, 'img/f1-4.jpg', 'index.html', 'tutor.html', TUTOR_PDF].sort());

  const student = await preview(page, 'Preview student deck');
  const qrs = student.locator('.secard .qrlink');
  await expect(qrs).toHaveCount(2);
  await expect(qrs.nth(0).locator('svg')).toHaveCount(1);
  await expect(qrs.nth(1).locator('svg')).toHaveCount(1);
  await shot(student, 'tutoring/95-published-deck-start-card-with-two-qr-codes');
});

test('Publishing without a GitHub token: the dialog says so, and the ZIP waits for both PDFs', async ({ page, browser }) => {
  await buildDeck(page, browser, false);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('add a GitHub token in AI connections');
  await shot(page, 'tutoring/96-publish-dialog-no-token');
  await dialog.getByLabel(/AC-based learning PDF/).setInputFiles(pdf(AC_PDF, AC_BYTES));
  await dialog.getByLabel(/Tutor PDF/).setInputFiles(pdf(TUTOR_PDF, TUTOR_BYTES));
  await expect(dialog.getByRole('button', { name: 'Download ZIP' })).toBeEnabled();
  await shot(page, 'tutoring/97-publish-dialog-zip-ready');
});

test('A sample deck: loading the sample, reading its pages, the Section plan Stage in flight', async ({ page }) => {
  await connectHere(page);
  // No recorded reply exists for a sample's content, so every model request is held for good and no sample deck is ever written.
  await page.route(/^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com)\//, () => new Promise(() => {}));
  let download!: () => void;
  const gate = new Promise<void>((go) => (download = go));
  await page.route(/samples\/cardiac-cycle\.pdf/, async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto('#/tutoring');
  await expect(page.getByRole('heading', { name: 'Deck builder' })).toBeVisible();
  await page.getByRole('button', { name: 'Medicine', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Loading the Medicine sample…' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop reading the files' })).toBeVisible();
  await fold(page);
  await shot(page, 'tutoring/98-sample-deck-loading');
  download();

  await expect(page.locator('.section-h', { hasText: 'Files' })).toContainText('Sample · The cardiac cycle', { timeout: 60_000 });
  await expect(page.locator('.row', { hasText: 'cardiac-cycle.pdf' })).toContainText('10 pages');
  await expect(page.locator('.step.now .t')).toHaveText('Section plan');
  await top(page);
  await shot(page, 'tutoring/99-sample-deck-section-plan-running');
});
