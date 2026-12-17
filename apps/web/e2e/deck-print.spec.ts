import { type Page, expect } from '@playwright/test';
import { CORS, claudeJson, connect, deckPdf, geminiJson, test } from './fixtures.ts';
import { openWebPage, picturesLoaded } from './web-page.ts';

test.setTimeout(120_000);

// The Studio's two print buttons, with a built deck. The model replies are recorded; each section needs no more than one card.
const PLAN = { sections: [{ id: 'H', short: 'Heme', title: 'Heme metabolism', kind: 'Lecture', blurb: 'Synthesis and the porphyrias.', source: 'f1', from: 2, to: 7 }] };
const CARD = { cards: [{ title: 'The first step', lines: ['> {{ALA synthase}} → ALA → {{porphobilinogen}}', '- needs vitamin {{B6}}'], figures: [{ page: 4, caption: 'Slide on the first step' }] }] };

function layerReply(raw: string): unknown {
  if (raw.includes('You plan the recorded videos')) return { videos: [{ label: 'Video 1', sections: ['H'], covers: 'The whole deck.', minutes: '20 min' }] };
  const cards = [...raw.matchAll(/- card ([A-Z]-C\d+) /g)].map((m) => m[1]!);
  return {
    big: 'ภาพรวมของ section นี้', traps: ['จุดหลอกที่ 1', 'จุดหลอกที่ 2', 'จุดหลอกที่ 3'], open: 'Let us start.', summary: ['One.', 'Two.', 'Three.', 'Four.', 'Five.'],
    cards: cards.map((id) => ({
      id, keyPoints: ['ประเด็นสำคัญ'], explain: ['<b>A</b> ขั้นแรก', '<b>B</b> ขั้นสอง', '<b>C</b> ขั้นสาม'],
      notes: [{ text: 'โน้ตที่ 1', settled: true }, { text: 'โน้ตที่ 2', settled: true }, { text: 'โน้ตที่ 3', settled: true }], diagram: `${id} -> step`, say: `Say ${id}.`,
    })),
    questions: [],
  };
}

/** Builds a one-section deck called "Heme I" from recorded replies; the print buttons are then enabled. */
async function buildDeck(page: Page, browser: Parameters<typeof deckPdf>[0]) {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const verdicts = [...(route.request().postData() ?? '').matchAll(/- claim ([^\s:\\]+)/g)].map((m) => ({ claim: m[1]!, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null }));
    await route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const reply = raw.includes('You write the Thai layers') || raw.includes('You plan the recorded videos') ? layerReply(raw) : raw.includes('You plan a question-first peer-tutoring deck') ? PLAN : CARD;
    await route.fulfill({ json: claudeJson(reply), headers: CORS });
  });
  await page.goto('#/tutoring');
  await page.getByLabel('Course or block').fill('Heme I');
  await page.getByLabel('Lecture handouts and lab manuals (PDF)').setInputFiles({ name: 'Heme metabolism.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Build the deck' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
}

type Printed = Array<{ name: string; html: string }>;
/** No print dialog opens in the test: each call to print() in the hidden frame is recorded with the name the saved file would get, which is the title of the page that opened the dialog. */
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: Printed; document: Document };
      (top.__printed ??= []).push({ name: top.document.title, html: document.documentElement.outerHTML });
    };
  });
const prints = (page: Page) => page.evaluate(() => (window as unknown as { __printed?: Printed }).__printed ?? []);
const frames = (page: Page) => page.locator('iframe[aria-hidden="true"]');

test('prints the Tutor PDF from the Studio, named after the course, with the tutor layers open; a double click opens one dialog', async ({ page, browser }) => {
  await recordPrints(page);
  await buildDeck(page, browser);
  const appTitle = await page.title();
  const tutor = page.getByRole('button', { name: 'Print Tutor PDF' });
  await expect(tutor).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await tutor.dblclick();
  await expect.poll(async () => (await prints(page)).length).toBeGreaterThan(0);
  // Both clicks were one print: one hidden frame, one dialog, and the dialog opened while the page carried the file's name.
  await expect(frames(page)).toHaveCount(1);
  expect(await prints(page)).toHaveLength(1);
  expect((await prints(page))[0]!.name).toBe('heme-i-tutor');
  await expect(page).toHaveTitle(appTitle);

  const frame = page.frameLocator('iframe[aria-hidden="true"]');
  await expect(frame.locator('.cover h1')).toHaveText('Heme I · Tutor');
  await expect(frame.locator('.cover .chip.core')).toHaveText('Tutor guide · all answers revealed');
  await expect(frame.locator('.tsecpage')).toContainText('Let us start.');
  await expect(frame.locator('.cpage .czr')).toHaveText(['ALA synthase', 'porphobilinogen', 'B6']);
  await expect(frame.locator('.cpage .czb')).toHaveCount(0);
  await expect(frame.locator('.cpage .tsay')).toContainText('Say H-C1.');
  await expect(frame.locator('.cpage .tnotes')).toContainText('โน้ตที่ 1');
  await expect(frame.locator('[data-overflow]')).toHaveCount(0);
  expect(await frame.locator('.cpage img').evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).naturalWidth > 0))).toEqual([true]);

  // The other button prints after it: its own file name, and the same frame function.
  await page.getByRole('button', { name: 'Print AC-based learning PDF' }).click();
  await expect.poll(async () => (await prints(page)).length).toBe(2);
  expect((await prints(page))[1]!.name).toBe('heme-i-ac-based-learning');
});

test('refuses to print a page that never lays out, instead of printing a blank one a minute later', async ({ page, browser }) => {
  await page.clock.install();
  await recordPrints(page);
  // Fonts that never finish loading in the print frame keep its page from ever settling.
  await page.addInitScript(() => {
    if (window !== window.top) Object.defineProperty(document, 'fonts', { value: { ready: new Promise(() => {}) } });
  });
  await buildDeck(page, browser);
  await page.getByRole('button', { name: 'Print Tutor PDF' }).click();
  await expect(frames(page)).toHaveCount(1);
  // The frame is checked every 100 ms for a minute, and each tick of the fake clock lets one check run. Tick until the Studio answers.
  const answered = () => page.evaluate(() => Boolean(document.querySelector('[role="alert"]')) || ((window as unknown as { __printed?: Printed }).__printed?.length ?? 0) > 0);
  for (let i = 0; i < 1500 && !(await answered()); i++) await page.clock.runFor(100);
  await expect(page.getByRole('alert')).toHaveText('The page did not finish laying out, so nothing was printed. Try again.');
  await expect(frames(page)).toHaveCount(0);
  expect(await prints(page)).toHaveLength(0);
  // The buttons work again once it has refused.
  await expect(page.getByRole('button', { name: 'Print Tutor PDF' })).toBeEnabled();
});

test('refuses to print a page that holds more than A4 fits, or whose page numbers never settled', async ({ page, browser }) => {
  await recordPrints(page);
  // The print frame's page reports each fault the way its own layout does, once it has finished.
  await page.addInitScript(() => {
    if (window === window.top) return;
    new MutationObserver(() => {
      const fault = localStorage.getItem('e2e:fault');
      if (!document.documentElement.hasAttribute('data-fitted')) return;
      if (fault === 'overflow') document.querySelector('.pg')?.setAttribute('data-overflow', '');
      if (fault === 'unsettled') document.documentElement.setAttribute('data-unsettled', '');
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-fitted'] });
  });
  await buildDeck(page, browser);
  const tutor = page.getByRole('button', { name: 'Print Tutor PDF' });
  for (const [fault, message] of [['overflow', 'A page of the PDF holds more than an A4 page fits, so nothing was printed. Shorten that page’s content, or print the deck from Knowsis Web in Chrome or Edge.'], ['unsettled', 'The page numbers in the PDF did not settle, so nothing was printed.']]) {
    await page.evaluate((f) => localStorage.setItem('e2e:fault', f!), fault);
    await tutor.click();
    await expect(page.getByRole('alert')).toHaveText(message!);
  }
  expect(await prints(page)).toHaveLength(0);
  // Without a fault the same click prints, and the old message is gone.
  await page.evaluate(() => localStorage.removeItem('e2e:fault'));
  await tutor.click();
  await expect.poll(async () => (await prints(page)).length).toBe(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('gives the page its own title back when the print dialog cannot open, and says so', async ({ page, browser }) => {
  await page.addInitScript(() => {
    window.print = () => {
      throw new Error('The print dialog could not open.');
    };
  });
  await buildDeck(page, browser);
  const appTitle = await page.title();
  await page.getByRole('button', { name: 'Print Tutor PDF' }).click();
  // The error comes from the frame's own realm, so the message is all the Studio can rely on.
  await expect(page.getByRole('alert')).toContainText('The print dialog could not open.');
  await expect(page).toHaveTitle(appTitle);
});

test('downloads the student and the tutor deck as one web page file each, with the slides inside, and the tutor deck follows the student from the files', async ({ page, browser }) => {
  await buildDeck(page, browser);
  const student = page.getByRole('button', { name: 'Download student web page' });
  const tutor = page.getByRole('button', { name: 'Download tutor web page' });
  await expect(student).toBeEnabled();
  await expect(tutor).toBeEnabled();
  await expect(page.getByText('holds the lecturers’ slides')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const [studentFile] = await Promise.all([page.waitForEvent('download'), student.click()]);
  const [tutorFile] = await Promise.all([page.waitForEvent('download'), tutor.click()]);
  expect([studentFile.suggestedFilename(), tutorFile.suggestedFilename()]).toEqual(['heme-i-deck.html', 'heme-i-deck-tutor.html']);

  // Both files open from disk in one browser, as two tabs of the same student do.
  const room = await browser.newContext();
  const { page: deck } = await openWebPage(studentFile, room);
  const { page: notes } = await openWebPage(tutorFile, room);
  await expect(deck.locator('.secard h2')).toHaveText('Heme I');
  await expect(notes.locator('#follow')).toBeChecked();
  for (let i = 0; i < 2; i++) await deck.keyboard.press('ArrowRight');
  await expect(deck.locator('#pos')).toContainText('H-C1');
  expect(await picturesLoaded(deck)).toBe(true);
  await expect(notes.locator('#pos')).toContainText('H-C1');
  await expect(notes.locator('#stage')).toContainText('Say H-C1.');
  expect(await picturesLoaded(notes)).toBe(true);
  await room.close();
});

test('says which slide is missing from this browser and saves no web page rather than one with broken pictures', async ({ page, browser }) => {
  await buildDeck(page, browser);
  const saved: string[] = [];
  page.on('download', (download) => saved.push(download.suggestedFilename()));
  await page.evaluate(async () => {
    const jobs = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await jobs.discardFiles((await jobs.listDecks())[0]!.id);
  });
  await page.getByRole('button', { name: 'Download student web page' }).click();
  await expect(page.getByRole('alert')).toHaveText('Page 4 of Heme metabolism.pdf is missing from this browser, so no web page was saved.');
  await expect(page.getByRole('button', { name: 'Download student web page' })).toBeEnabled();
  expect(saved).toEqual([]);
});
