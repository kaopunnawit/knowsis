import { type Page, expect } from '@playwright/test';
import { CORS, claudeJson, connect, deckPdf, everShown, geminiJson, holdDatabase, paperPdf, silenceModels, test } from './fixtures.ts';

test.setTimeout(90_000);

const PLAN = {
  sections: [
    { id: 'H', short: 'Heme', title: 'Heme metabolism', kind: 'Lecture', blurb: 'Synthesis and the porphyrias.', source: 'f1', from: 2, to: 7 },
    { id: 'L', short: 'Lab', title: 'Heme lab sheet', kind: 'Lab', blurb: 'The lab sheet.', source: 'f2', from: 1, to: 1 },
  ],
};
const CARDS: Record<string, unknown> = {
  H: { cards: [{ title: 'The first step', lines: ['> {{ALA synthase}} → ALA → {{porphobilinogen}}', '- needs vitamin {{B6}}'], figures: [{ page: 4, caption: 'Slide on the first step' }] }] },
  L: { cards: [{ title: 'Reading the sheet', lines: ['> sample → {{spectrum}} → {{Soret}} band', '- compare with the {{blank}} tube'], figures: [{ page: 1, caption: 'The lab sheet' }] }] },
};

/** The blind verifier, on Gemini in the default Preset: every claim in each request is supported. */
async function verifyAll(page: Page) {
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const ids = [...(route.request().postData() ?? '').matchAll(/- claim ([^\s:\\]+)/g)].map((m) => m[1]!);
    const verdicts = ids.map((claim) => ({ claim, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null }));
    await route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
}

/** Layer and video-plan replies built from the request's own card, question and section ids. */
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
      notes: [{ text: 'โน้ตที่ 1', settled: true }, { text: 'โน้ตที่ 2', settled: true }, { text: 'อาจเป็นเพราะ เหตุผลนี้', settled: false }],
      diagram: `${id} -> step\n  |\n  v\nproduct`, say: `Say ${id}.`,
    })),
    questions: questions.map((q) => ({ id: q.id, bullets: q.uncertain ? [] : ['เหตุผลของคำตอบ'], say: q.core ? `Ask ${q.id}.` : null })),
  };
}

test('builds a deck from two files: section plan, concept cards, then the decks open from the Studio', async ({ page, browser }) => {
  await connect(page);
  await verifyAll(page);
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const reply = raw.includes('You write the Thai layers') || raw.includes('You plan the recorded videos')
      ? layerReply(raw)
      : raw.includes('You plan a question-first peer-tutoring deck') ? PLAN : CARDS[/Section ([A-Z]), /.exec(raw)?.[1] ?? 'H'];
    await route.fulfill({ json: claudeJson(reply), headers: CORS });
  });

  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles([
    { name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) },
    { name: 'Heme lab.pdf', mimeType: 'application/pdf', buffer: await paperPdf(browser, 'Heme lab', [{ n: 1, stem: 'Read the spectrum.', options: ['A', 'B'] }]) },
  ]);
  await page.getByRole('button', { name: 'Build the deck' }).click();

  const rows = page.locator('table tbody tr');
  await expect(rows).toHaveCount(2, { timeout: 60_000 });
  await expect(rows.nth(0)).toContainText('Heme metabolism.pdf, p. 2–7');
  await expect(rows.nth(1)).toContainText('Lab');
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  await expect(page.locator('.step.done').nth(1)).toContainText('2 cards');
  await expect(page.locator('.step.done').nth(4)).toContainText('1 video planned');
  await expect(page.locator('.step.done').nth(5)).toContainText(/\d+ flags?, 0 high/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Preview student deck' }).click();
  const deck = await opened;
  await expect(deck.locator('.secard h2')).toHaveText('Heme I');
  await deck.keyboard.press('ArrowRight');
  await deck.keyboard.press('ArrowRight');
  await expect(deck.locator('#pos')).toContainText('H-C1');
  await expect(deck.locator('#stage .cz')).toHaveCount(3);
  await expect(deck.locator('#stage figure.scan img')).toHaveAttribute('src', /^blob:/);
  await expect(deck.locator('#stage figure.scan figcaption')).toContainText('Heme metabolism.pdf, p.4');

  // The tutor deck opens on the card the student deck shows, with its notes and diagram, and Browse lists both cards.
  const notes = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Preview tutor deck' }).click();
  const tutor = await notes;
  await expect(tutor.locator('#pos')).toContainText('H-C1');
  await expect(tutor.locator('#stage pre.tdiag')).toHaveText('H-C1 -> step\n  |\n  v\nproduct');
  await expect(tutor.locator('#stage')).toContainText('โน้ตที่ 1');
  await tutor.locator('#vBrowse').click();
  await expect(tutor.locator('#blist')).toContainText('The first step');
  await expect(tutor.locator('#blist')).toContainText('Reading the sheet');
});

test('reads a past paper into the deck: the item sits after the card it tests, with its year and answer', async ({ page, browser }) => {
  const STEM = 'Which enzyme is rate limiting in heme synthesis?';
  const OPTS = ['ALA synthase', 'ALA dehydratase', 'Ferrochelatase'];
  await connect(page);
  await verifyAll(page);
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const reply = raw.includes('You write the Thai layers') || raw.includes('You plan the recorded videos')
      ? layerReply(raw)
      : raw.includes('You plan a question-first peer-tutoring deck')
      ? { sections: [PLAN.sections[0]] }
      : raw.includes('You read one past-paper (AC) file')
        ? { items: [{ number: '1', stem: STEM, options: OPTS, topic: 1, answer: null, gloss: null }, { number: '9', stem: 'A stem the paper does not have?', options: ['One', 'Two'], topic: 1, answer: null, gloss: null }] }
        : raw.includes('You answer the past-paper (AC) items')
          ? { answers: [{ id: 'ac-1', answer: 'A', explanation: 'The lecture names ALA synthase as the rate-limiting step.', basis: 'handout', recallNote: null, core: true }] }
          : CARDS.H;
    await route.fulfill({ json: claudeJson(reply), headers: CORS });
  });

  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.locator('input[aria-describedby="deck-papers-l"][multiple]').setInputFiles({
    name: 'AC70_Heme_metabolism_and_the_porphyrias_MCQ_recalled_by_MDCU70_final_version.pdf', mimeType: 'application/pdf', buffer: await paperPdf(browser, 'AC70 Heme', [{ n: 1, stem: STEM, options: OPTS }]),
  });
  await page.getByRole('button', { name: 'Build the deck' }).click();

  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  await expect(page.locator('table tbody tr').first().locator('td').last()).toHaveText('1');
  await expect(page.locator('.step.done').nth(3)).toHaveText(/1 answered$/);
  await expect(page.getByText('AC70 · paper · 1 item kept')).toBeVisible();
  await expect(page.getByText(/final_version\.pdf, item 9: left out because/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Preview student deck' }).click();
  const deck = await opened;
  await expect(deck.locator('.secard h2')).toHaveText('Heme I');
  for (let i = 0; i < 3; i++) await deck.keyboard.press('ArrowRight');
  await expect(deck.locator('#pos')).toContainText('H1');
  await expect(deck.locator('#stage')).toContainText(STEM);
  await expect(deck.locator('#stage')).toContainText('AC70');
  await deck.locator('#stage .opt', { hasText: 'ALA synthase' }).click();
  await expect(deck.locator('#stage .opt.isans')).toContainText('ALA synthase');
  await expect(deck.locator('#stage')).toContainText('เหตุผลของคำตอบ');
});

test('reviews the deck’s flags: the cited slide, an approved fix written into the deck, and the publish gate', async ({ page, browser }) => {
  await connect(page);
  // The verifier contradicts one card line and suggests the slide's wording; every other claim holds.
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const claims = [...(route.request().postData() ?? '').matchAll(/- claim ([^\s:\\]+)[^:]*: (.*?)(?=\\n|$)/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
    const verdicts = claims.map((c) => c.text.startsWith('needs vitamin')
      ? { claim: c.id, verdict: 'contradicted', rationale: 'Slide 4 names the active form.', quote: null, fix: 'needs vitamin B6 as pyridoxal phosphate' }
      : { claim: c.id, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null });
    await route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const reply = raw.includes('You write the Thai layers') || raw.includes('You plan the recorded videos')
      ? layerReply(raw)
      : raw.includes('You plan a question-first peer-tutoring deck') ? { sections: [PLAN.sections[0]] } : CARDS.H;
    await route.fulfill({ json: claudeJson(reply), headers: CORS });
  });

  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  await expect(page.locator('.step.done').nth(5)).toContainText('1 flag, 1 high');
  // The PDF stays locked while the high flag is open, like publishing.
  const printAc = page.getByRole('button', { name: 'Print AC-based learning PDF' });
  await expect(printAc).toBeDisabled();
  await expect(printAc).toHaveAttribute('title', /Printing stays locked until the high-severity flag is approved/);
  // So do the two web page files, for the same reason.
  const webPages = [page.getByRole('button', { name: 'Download student web page' }), page.getByRole('button', { name: 'Download tutor web page' })];
  for (const web of webPages) {
    await expect(web).toBeDisabled();
    await expect(web).toHaveAttribute('title', /Printing stays locked until the high-severity flag is approved/);
  }
  await page.getByRole('link', { name: 'Review 1 flag' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heme I');
  await expect(page.getByRole('status')).toHaveText('Publishing stays locked until the high-severity flag is approved, edited or rejected.');
  await expect(page.locator('.flag')).toHaveCount(1);
  await expect(page.locator('.flag').first()).toContainText('Contradicted');
  await expect(page.locator('#claim-h')).toHaveText('Claim · Section H, card H-C1 “The first step”, line 2');
  await expect(page.locator('.claim').first()).toHaveText('- needs vitamin B6');
  await expect(page.locator('.claim .k')).toHaveText('B6');
  await expect(page.getByText('Slide 4 names the active form.')).toBeVisible();
  await expect(page.getByRole('note')).toHaveCount(0);
  await expect(page.getByAltText('Page 4 of Heme metabolism.pdf')).toBeVisible();
  const deck = page.frameLocator('iframe.preview');
  await expect(deck.locator('#pos')).toContainText('H-C1');
  await expect(deck.locator('#stage')).not.toContainText('pyridoxal phosphate');

  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await expect(page.locator('.flag').first()).toContainText('Approved');
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.locator('.lede')).toContainText('Every high-severity flag has a decision');
  await expect(deck.locator('#stage')).toContainText('needs vitamin B6 as pyridoxal phosphate');

  // The decision is saved with the deck: the Studio and a reload both see it.
  await page.reload();
  await expect(page.locator('.flag').first()).toContainText('Approved');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.locator('.crumbs').getByRole('link', { name: 'Peer Tutoring Studio' }).click();
  await expect(page.getByRole('link', { name: 'See the Review' })).toBeVisible();

  // With the decision made the PDF prints: its page is laid out in the hidden frame, with the slide loaded and the file named after the deck.
  await expect(printAc).toBeEnabled();
  for (const web of webPages) await expect(web).toBeEnabled();
  await printAc.click();
  const frame = page.frameLocator('iframe[aria-hidden="true"]');
  await expect(frame.locator('html')).toHaveAttribute('data-fitted', '1', { timeout: 30_000 });
  await expect(frame.locator('.cover h1')).toHaveText('Heme I');
  await expect(frame.locator('.cpage .czb')).toHaveCount(3);
  await expect(frame.locator('[data-overflow]')).toHaveCount(0);
  expect(await frame.locator('.cpage img').evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).naturalWidth > 0))).toEqual([true]);
  expect(await page.locator('iframe[aria-hidden="true"]').evaluate((f) => (f as HTMLIFrameElement).contentDocument!.title)).toBe('heme-i-ac-based-learning');
});

test('says an answer follows the official key, refuses a fix that names no option, then writes the tutor’s edited key into the deck', async ({ page, browser }) => {
  const STEM = 'Which enzyme does lead inhibit?';
  const OPTS = ['ALA synthase', 'ALA dehydratase', 'Ferrochelatase'];
  const OPEN = 'Where is the first step of heme synthesis?';
  await connect(page);
  // The verifier contradicts the keyed answer with prose that names no option; every other claim holds.
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const ids = [...(route.request().postData() ?? '').matchAll(/- claim ([^\s:\\]+)/g)].map((m) => m[1]!);
    const verdicts = ids.map((claim) => claim === 'H1.a'
      ? { claim, verdict: 'contradicted', rationale: 'The slide names ALA dehydratase.', quote: null, fix: 'Lead inhibits ALA dehydratase, not ALA synthase.' }
      : { claim, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null });
    await route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const reply = raw.includes('You write the Thai layers') || raw.includes('You plan the recorded videos')
      ? layerReply(raw)
      : raw.includes('You plan a question-first peer-tutoring deck')
      ? { sections: [PLAN.sections[0]] }
      : raw.includes('You read one past-paper (AC) file')
        ? { items: [
          { number: '1', stem: STEM, options: OPTS, topic: 1, answer: raw.includes('(answer key)') ? 'A' : null, gloss: null },
          { number: '2', stem: OPEN, options: null, topic: 1, answer: null, gloss: null },
        ] }
        : raw.includes('You answer the past-paper (AC) items')
          ? { answers: [
            { id: 'ac-1', answer: 'A', explanation: 'Lead inhibits ALA synthase.', basis: 'key', recallNote: null, core: true },
            { id: 'ac-2', answer: 'answer uncertain', explanation: 'Not settled.', basis: 'uncertain', recallNote: null, core: false },
          ] }
          : CARDS.H;
    await route.fulfill({ json: claudeJson(reply), headers: CORS });
  });

  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  const paper = await paperPdf(browser, 'AC70 Heme', [{ n: 1, stem: STEM, options: OPTS }, { n: 2, stem: OPEN, options: [] }]);
  await page.locator('input[aria-describedby="deck-papers-l"][multiple]').setInputFiles(
    ['AC70 Heme MCQ.pdf', 'AC70 Heme key.pdf'].map((name) => ({ name, mimeType: 'application/pdf', buffer: paper })),
  );
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  await page.getByRole('link', { name: /Review \d+ flags?/ }).click();

  // An answer the deck could not settle opens the tutor deck on its question, not on the start page.
  await page.locator('.flag', { hasText: 'Answer uncertain' }).click();
  await expect(page.frameLocator('iframe.preview').locator('#pos')).toContainText('H2');

  // Approving prose that names no option is refused: the reason shows and the Flag stays open.
  const answer = page.locator('.flag', { hasText: `Question: ${STEM}` });
  await answer.click();
  await expect(page.getByRole('note')).toContainText('This answer follows the official key.');
  await page.getByRole('button', { name: 'Approve fix', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('write the fix as "Answer: <letter A to C>. <why>"');
  await expect(answer).not.toContainText('Approved');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#edit-text').fill('Answer: B. Lead inhibits ALA dehydratase, not ALA synthase.');
  await page.locator('#edit-text').press('Control+Enter');
  await expect(answer).toContainText('Edited');
  await expect(page.getByRole('alert')).toHaveCount(0);

  // The student deck keys the new answer and shows its explanation, not the Thai reasons written for the old key.
  await page.locator('.crumbs').getByRole('link', { name: 'Peer Tutoring Studio' }).click();
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Preview student deck' }).click();
  const deck = await opened;
  await expect(deck.locator('.secard h2')).toHaveText('Heme I');
  for (let i = 0; i < 3; i++) await deck.keyboard.press('ArrowRight');
  await expect(deck.locator('#pos')).toContainText('H1');
  await deck.locator('#stage .opt', { hasText: 'ALA synthase' }).click();
  await expect(deck.locator('#stage .opt.isans')).toContainText('ALA dehydratase');
  await expect(deck.locator('#stage')).toContainText('Lead inhibits ALA dehydratase, not ALA synthase.');
  await expect(deck.locator('#stage')).not.toContainText('เหตุผลของคำตอบ');
});

test('checks the summary and the tutor diagram: the diagram is outside knowledge, and an approved fix shows in the tutor deck', async ({ page, browser }) => {
  await connect(page);
  const fixes: Record<string, string> = { 'H.u1': 'Heme starts from glycine and succinyl-CoA.', 'H-C1.d': 'ALA\n  |\n  v\nheme' };
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const ids = [...(route.request().postData() ?? '').matchAll(/- claim ([^\s:\\]+)/g)].map((m) => m[1]!);
    const verdicts = ids.map((claim) => claim in fixes
      ? { claim, verdict: 'contradicted', rationale: 'This is not what the textbook says.', quote: null, fix: fixes[claim] }
      : { claim, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null });
    await route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const reply = raw.includes('You write the Thai layers') || raw.includes('You plan the recorded videos')
      ? layerReply(raw)
      : raw.includes('You plan a question-first peer-tutoring deck') ? { sections: [PLAN.sections[0]] } : CARDS.H;
    await route.fulfill({ json: claudeJson(reply), headers: CORS });
  });

  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  await page.getByRole('link', { name: 'Review 2 flags' }).click();

  await page.locator('.flag', { hasText: 'H-C1 -> step' }).click();
  await expect(page.locator('#claim-h')).toContainText('tutor diagram');
  await expect(page.getByText('· outside knowledge')).toBeVisible();
  await page.getByRole('button', { name: 'Approve fix', exact: true }).click();
  await page.locator('.flag', { hasText: 'One.' }).click();
  await expect(page.locator('#claim-h')).toContainText('summary point 1');
  await page.getByRole('button', { name: 'Approve fix', exact: true }).click();
  await expect(page.locator('.flag', { hasText: 'Approved' })).toHaveCount(2);

  // The tutor deck shows both fixes where the tutor reads them: the diagram on its card, the summary on the section.
  const deck = page.frameLocator('iframe.preview');
  await page.locator('.flag', { hasText: 'ALA' }).click();
  await expect(deck.locator('#stage pre.tdiag')).toHaveText('ALA\n  |\n  v\nheme');
  await page.locator('.flag', { hasText: 'glycine' }).click();
  await expect(deck.locator('.u80 li').first()).toHaveText('Heme starts from glycine and succinyl-CoA.');
});

test('continues a failed fact-check by sending only the claims it has no verdict for', async ({ page, browser }) => {
  await connect(page);
  const asked: string[] = [];
  let busy = true;
  // The verifier answers every claim; the textbook check fails until `busy` is cleared.
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const textbook = raw.includes('settled textbook fact');
    asked.push(textbook ? 'textbook' : 'slides');
    if (textbook && busy) return route.fulfill({ status: 503, json: { error: { message: 'The model is busy.' } }, headers: CORS });
    const ids = [...raw.matchAll(/- claim ([^\s:\\]+)/g)].map((m) => m[1]!);
    const verdicts = ids.map((claim) => ({ claim, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null }));
    await route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const reply = raw.includes('You write the Thai layers') || raw.includes('You plan the recorded videos')
      ? layerReply(raw)
      : raw.includes('You plan a question-first peer-tutoring deck') ? { sections: [PLAN.sections[0]] } : CARDS.H;
    await route.fulfill({ json: claudeJson(reply), headers: CORS });
  });

  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.getByRole('alert')).toContainText('busy', { timeout: 60_000 });
  await expect(page.locator('.step.done')).toHaveCount(5);
  expect(asked.filter((a) => a === 'slides')).toHaveLength(1);

  busy = false;
  asked.length = 0;
  await page.getByRole('button', { name: 'Continue: Fact-check' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  expect(asked).toEqual(['textbook']);
});

test('shows keyboard focus on a file picker, whose input is visually hidden', async ({ page }) => {
  await connect(page);
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').focus();
  const onPicker = () => page.evaluate(() => Boolean(document.activeElement?.matches('label.btn > input[type="file"]')));
  for (let i = 0; i < 10 && !(await onPicker()); i++) await page.keyboard.press('Tab');
  expect(await onPicker()).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!.parentElement!).outlineStyle)).toBe('solid');
});

test('a deck started before the saved decks have loaded stays open when they load', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  const loadSavedDecks = await holdDatabase(page, 'synapse-decks', 'decks');
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Build the deck' }).click();
  const stages = page.getByRole('heading', { name: 'Stages', exact: true });
  await expect(stages).toBeVisible({ timeout: 60_000 });

  await loadSavedDecks();
  await expect(stages).toBeVisible();
  await expect(page.getByRole('button', { name: 'Build the deck' })).toHaveCount(0);
});

test('a deck still being read when the saved decks load keeps its reading on screen, then opens', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  const source = { id: 'f1', name: 'Heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] };
  const older = { id: 'd-older', kind: 'deck', createdAt: '2026-01-01T00:00:00.000Z', course: 'An older deck', brand: 'Peer support', sources: [source], papers: [], done: [] };
  const loadSavedDecks = await holdDatabase(page, 'synapse-decks', 'decks', { [older.id]: older });
  const storePages = await holdDatabase(page, 'synapse-files', 'files');
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Build the deck' }).click();
  const reading = page.getByRole('status').filter({ hasText: 'Heme metabolism.pdf' });
  await expect(reading).toBeVisible({ timeout: 60_000 });

  await loadSavedDecks();
  await expect(reading).toBeVisible();
  await expect(page.getByRole('main').getByText('An older deck')).toHaveCount(0);
  await storePages();
  await expect(page.getByRole('heading', { name: 'Stages', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('main').getByText('Heme I', { exact: true })).toBeVisible();
});

const olderDeck = {
  id: 'd-older', kind: 'deck', createdAt: '2026-01-01T00:00:00.000Z', course: 'An older deck', brand: 'Peer support', papers: [], done: [],
  sources: [{ id: 'f1', name: 'Heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] }],
};

test('a sample deck started before the saved decks have loaded stays when they load, and no older deck shows', async ({ page }) => {
  await connect(page);
  await silenceModels(page);
  const olderShown = await everShown(page, 'An older deck');
  const loadSavedDecks = await holdDatabase(page, 'synapse-decks', 'decks', { [olderDeck.id]: olderDeck });
  await page.goto('#/tutoring');
  await page.getByRole('button', { name: 'Medicine', exact: true }).click();
  const sample = page.getByRole('main').getByText('Sample · The cardiac cycle', { exact: true });
  await expect(sample).toBeVisible({ timeout: 60_000 });

  await loadSavedDecks();
  await expect(sample).toBeVisible();
  expect(await olderShown()).toBe(false);
});

test('a deck form filled before the saved decks have loaded stays when they load', async ({ page, browser }) => {
  await connect(page);
  const olderShown = await everShown(page, 'An older deck');
  const loadSavedDecks = await holdDatabase(page, 'synapse-decks', 'decks', { [olderDeck.id]: olderDeck });
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });

  await loadSavedDecks();
  await expect(page.getByLabel('Course or block')).toHaveValue('Heme I');
  await expect(page.getByText('1 file chosen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Build the deck' })).toBeEnabled();
  expect(await olderShown()).toBe(false);
});

test('a branding line edited before the saved decks have loaded stays when they load', async ({ page }) => {
  await connect(page);
  const olderShown = await everShown(page, 'An older deck');
  const loadSavedDecks = await holdDatabase(page, 'synapse-decks', 'decks', { [olderDeck.id]: olderDeck });
  await page.goto('#/tutoring');
  await page.getByLabel('Branding line').fill('Year 2 tutors');

  await loadSavedDecks();
  await expect(page.getByLabel('Branding line')).toHaveValue('Year 2 tutors');
  expect(await olderShown()).toBe(false);
});

test('a deck file picked before the saved decks have loaded stays when they load', async ({ page, browser }) => {
  await connect(page);
  const olderShown = await everShown(page, 'An older deck');
  const loadSavedDecks = await holdDatabase(page, 'synapse-decks', 'decks', { [olderDeck.id]: olderDeck });
  await page.goto('#/tutoring');
  const handouts = page.getByLabel('Lecture handouts and lab manuals (PDF)');
  await handouts.setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });

  await loadSavedDecks();
  await expect(handouts).toHaveValue(/Heme metabolism\.pdf$/);
  expect(await olderShown()).toBe(false);
});
