import { readFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { CORS, claudeJson, connect, deckPdf, geminiJson, test } from './fixtures.ts';

test.setTimeout(120_000);

const TOKEN = 'github_pat_deck_e2e_0123456789';
const SITE = 'https://tutor-ploy.github.io/heme-i-peer-tutoring/';
const AC_PDF = 'heme-i-ac-based-learning.pdf';
const TUTOR_PDF = 'heme-i-tutor.pdf';
const AC_BYTES = Buffer.from('%PDF-1.4\n% ac-based-learning fixture\n');
const TUTOR_BYTES = Buffer.from('%PDF-1.4\n% tutor fixture\n');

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

async function buildDeck(page: Page, browser: Parameters<typeof deckPdf>[0], contradict: boolean) {
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const claims = [...(route.request().postData() ?? '').matchAll(/- claim ([^\s:\\]+)[^:]*: (.*?)(?=\\n|$)/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
    const verdicts = claims.map((c) => contradict && c.text.startsWith('needs vitamin')
      ? { claim: c.id, verdict: 'contradicted', rationale: 'Slide 4 names the active form.', quote: null, fix: 'needs vitamin B6 as pyridoxal phosphate' }
      : { claim: c.id, verdict: 'supported', rationale: 'The slide states it.', quote: null, fix: null });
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

test('gates deck publishing behind Review, checks both PDF names, publishes decks and PDFs, and shows QR codes on the start card', async ({ page, browser }) => {
  await connect(page);
  const saved = new Map<string, Buffer>();
  const calls: string[] = [];
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    calls.push(`${request.method()} ${pathname}`);
    const reply = (status: number, json: unknown) => route.fulfill({ status, json, headers: CORS });
    if (request.headers()['authorization'] !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    if (pathname === '/user') return reply(200, { login: 'Tutor-Ploy' });
    if (pathname === '/repos/Tutor-Ploy/heme-i-peer-tutoring') return reply(404, { message: 'Not Found' });
    if (pathname === '/user/repos') return reply(201, { name: 'heme-i-peer-tutoring', default_branch: 'main' });
    const file = /^\/repos\/Tutor-Ploy\/heme-i-peer-tutoring\/contents\/(.+)$/.exec(pathname);
    if (file && request.method() === 'GET') return reply(404, { message: 'Not Found' });
    if (file && request.method() === 'PUT') {
      const body = request.postDataJSON() as { content: string; branch: string };
      expect(body.branch).toBe('main');
      saved.set(file[1]!, Buffer.from(body.content, 'base64'));
      return reply(201, { content: { path: file[1] } });
    }
    if (pathname.endsWith('/pages')) return reply(201, {});
    if (pathname.endsWith('/pages/builds/latest')) return reply(200, { status: 'built' });
    return reply(500, { message: 'unexpected call' });
  });
  const leaks: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('https://api.github.com/') && JSON.stringify(r.headers()).includes(TOKEN)) leaks.push(r.url());
  });

  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Add token' }).click();
  await page.getByLabel('GitHub token').fill(TOKEN);
  await page.locator('form', { has: page.getByLabel('GitHub token') }).getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('Signed in as Tutor-Ploy')).toBeVisible();

  await buildDeck(page, browser, true);

  // Publish gate: disabled with the reason while the high-severity flag is open.
  const publishBtn = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(publishBtn).toBeDisabled();
  await expect(publishBtn).toHaveAttribute('title', 'Publishing stays locked until the high-severity flag is approved, edited or rejected.');
  await expect(page.getByRole('status')).toHaveText('Publishing stays locked until the high-severity flag is approved, edited or rejected.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Resolve the high-severity flag on the deck Review screen, then return to the deck.
  await page.getByRole('link', { name: 'Review 1 flag' }).click();
  await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await expect(page.locator('.flag').first()).toContainText('Approved');
  await page.locator('.crumbs').getByRole('link', { name: 'Peer Tutoring Studio' }).click();
  await expect(publishBtn).toBeEnabled();

  // Open Publish dialog: check repo default, PDF name validation, and confirmation checkbox.
  await publishBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Repository for this deck')).toHaveValue('heme-i-peer-tutoring');
  const submit = dialog.getByRole('button', { name: 'Publish to GitHub Pages' });
  const zip = dialog.getByRole('button', { name: 'Download ZIP' });
  await expect(submit).toBeDisabled();
  await expect(zip).toBeDisabled();

  const acInput = dialog.getByLabel(/AC-based learning PDF/);
  const tutorInput = dialog.getByLabel(/Tutor PDF/);
  await acInput.setInputFiles({ name: TUTOR_PDF, mimeType: 'application/pdf', buffer: TUTOR_BYTES });
  await expect(dialog.getByRole('alert')).toContainText(`Expected ${AC_PDF}, got ${TUTOR_PDF}`);
  await tutorInput.setInputFiles({ name: AC_PDF, mimeType: 'application/pdf', buffer: AC_BYTES });
  await expect(dialog.getByRole('alert')).toHaveCount(2);
  await expect(submit).toBeDisabled();
  await expect(zip).toBeDisabled();

  await acInput.setInputFiles({ name: AC_PDF, mimeType: 'application/pdf', buffer: AC_BYTES });
  await tutorInput.setInputFiles({ name: TUTOR_PDF, mimeType: 'application/pdf', buffer: TUTOR_BYTES });
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(zip).toBeEnabled();
  await expect(submit).toBeDisabled();
  await dialog.getByLabel(/I have permission to put them on a public website/).check();
  await expect(submit).toBeEnabled();

  // Another deck cannot take this one's place while it publishes.
  let signIn!: () => void;
  const held = new Promise<void>((done) => (signIn = done));
  await page.route('https://api.github.com/user', async (route) => {
    await held;
    await route.fallback();
  });
  calls.length = 0;
  await submit.click();
  await expect(dialog.getByRole('button', { name: 'Signing in to GitHub…' })).toBeVisible();
  const newDeck = page.locator('button', { hasText: 'New deck' });
  await expect(newDeck).toBeDisabled();
  signIn();
  await expect(dialog).not.toBeVisible();
  await expect(newDeck).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(SITE);
  await expect(page.getByRole('link', { name: 'Share with other students' })).toHaveAttribute('href', `https://github.com/kaopunnawit/knowsis/issues/new?template=share.yml&page-link=${encodeURIComponent(SITE)}`);
  await expect(page.getByRole('link', { name: 'tutor deck' })).toHaveAttribute('href', `${SITE}tutor.html`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  expect(calls).toEqual([
    'GET /user',
    'GET /repos/Tutor-Ploy/heme-i-peer-tutoring',
    'POST /user/repos',
    'GET /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/index.html',
    'PUT /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/index.html',
    'GET /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/tutor.html',
    'PUT /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/tutor.html',
    `GET /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/${AC_PDF}`,
    `PUT /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/${AC_PDF}`,
    `GET /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/${TUTOR_PDF}`,
    `PUT /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/${TUTOR_PDF}`,
    'GET /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/img/f1-4.jpg',
    'PUT /repos/Tutor-Ploy/heme-i-peer-tutoring/contents/img/f1-4.jpg',
    'POST /repos/Tutor-Ploy/heme-i-peer-tutoring/pages',
    'GET /repos/Tutor-Ploy/heme-i-peer-tutoring/pages/builds/latest',
  ]);
  expect(saved.get(AC_PDF)!.equals(AC_BYTES)).toBe(true);
  expect(saved.get(TUTOR_PDF)!.equals(TUTOR_BYTES)).toBe(true);
  expect(saved.get('img/f1-4.jpg')!.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true);

  const studentHtml = saved.get('index.html')!.toString('utf8');
  expect(studentHtml).toContain(SITE);
  expect(studentHtml).toContain(`${SITE}${AC_PDF}`);
  expect(studentHtml).toContain('img/f1-4.jpg');
  const tutorHtml = saved.get('tutor.html')!.toString('utf8');
  expect(tutorHtml).toContain(`${SITE}${TUTOR_PDF}`);
  expect(tutorHtml).toContain(`${SITE}${AC_PDF}`);
  expect(tutorHtml).toContain('img/f1-4.jpg');
  expect(leaks).toEqual([]);

  // Reloading keeps the published state, and the student deck's start card shows both QR codes.
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(SITE);
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Preview student deck' }).click();
  const deck = await popup;
  const qrs = deck.locator('.secard .qrlink');
  await expect(qrs).toHaveCount(2);
  await expect(qrs.nth(0)).toHaveAttribute('href', SITE);
  await expect(qrs.nth(0).locator('svg')).toHaveCount(1);
  await expect(qrs.nth(1)).toHaveAttribute('href', `${SITE}${AC_PDF}`);
  await expect(qrs.nth(1)).toHaveAttribute('download', '');
  await expect(qrs.nth(1).locator('svg')).toHaveCount(1);
  expect(await deck.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('downloads the deck ZIP without a GitHub token once both saved PDFs are chosen', async ({ page, browser }) => {
  await connect(page);
  await buildDeck(page, browser, false);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('add a GitHub token in AI connections');
  const zip = dialog.getByRole('button', { name: 'Download ZIP' });
  await expect(zip).toBeDisabled();

  await dialog.getByLabel(/AC-based learning PDF/).setInputFiles({ name: AC_PDF, mimeType: 'application/pdf', buffer: AC_BYTES });
  await dialog.getByLabel(/Tutor PDF/).setInputFiles({ name: TUTOR_PDF, mimeType: 'application/pdf', buffer: TUTOR_BYTES });
  await expect(zip).toBeEnabled();

  const download = page.waitForEvent('download', (d) => d.suggestedFilename() === 'heme-i-deck.zip');
  await zip.click();
  const entries = unzipSync(readFileSync((await (await download).path())!));
  expect(Object.keys(entries).sort()).toEqual(['README.md', AC_PDF, TUTOR_PDF, 'img/f1-4.jpg', 'index.html', 'tutor.html']);
  expect(Buffer.from(entries[AC_PDF]!).equals(AC_BYTES)).toBe(true);
  expect(Buffer.from(entries[TUTOR_PDF]!).equals(TUTOR_BYTES)).toBe(true);
  expect(strFromU8(entries['README.md']!)).toContain("The deck shows the lecturers' slides. Publish it only with permission.");
});

test("the Studio's preview of a deck keeps the blanks a card with a slide had open when the preview is opened again", async ({ page, browser }) => {
  await connect(page);
  await buildDeck(page, browser, false);
  const open = async () => {
    const popup = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Preview student deck' }).click();
    return popup;
  };
  const first = await open();
  await first.evaluate(() => (location.hash = '#H-C1'));
  await expect(first.locator('#stage figure.scan img')).toHaveCount(1);
  expect(await first.locator('#stage figure.scan img').getAttribute('src')).toMatch(/^blob:/);
  await first.keyboard.press(' ');
  await first.keyboard.press(' ');
  await expect(first.locator('#stage .cz.on')).toHaveCount(2);
  await first.close();

  const again = await open();
  await again.evaluate(() => (location.hash = '#H-C1'));
  await expect(again.locator('#stage .cz')).toHaveCount(3);
  await expect(again.locator('#stage .cz.on')).toHaveCount(2);
});
