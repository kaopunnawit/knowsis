import { type Locator, type Page, devices, expect } from '@playwright/test';
import { CORS, claudeJson, connect, geminiJson, lookAround } from '../e2e/fixtures.ts';
import { shot, test as base } from './shots.ts';

// The key screens of Lecture Digested at a phone's width, with the live YouTube player and every model call answered here.
// The recorded replies are the ones in lecture.capture.ts (apps/web/e2e/lecture.spec.ts), copied as they are.
//
// The real YouTube player is a frame of another process, which a browser that only emulates a phone's density draws at the
// wrong size, so this file makes its own context in a window that really is at 2.625 times the density. Chrome will not make
// a window narrower than 500 pixels, so the page is 500 wide, a large phone's width, not the Pixel 7's 412. The user agent is
// the Pixel 7's, so the Knowsis App offer is the one for a phone. `shot` tells a phone by the viewport's width, which a window
// has none of, so the page says it.
const test = base.extend({
  context: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({
      baseURL,
      viewport: null,
      deviceScaleFactor: undefined,
      isMobile: undefined,
      hasTouch: undefined,
      reducedMotion: 'reduce',
      userAgent: devices['Pixel 7'].userAgent,
    });
    await lookAround(context);
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => {
    const page = await context.newPage();
    Object.assign(page, { viewportSize: () => ({ width: 500, height: 915 }) });
    await use(page);
  },
});
test.use({ launchOptions: { ...(process.env.PITCH_CHROME ? { executablePath: process.env.PITCH_CHROME } : {}), args: ['--force-device-scale-factor=2.625', '--window-size=500,1002'] } });
// The config also matches this file for its desktop project; the pictures are the phone project's.
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', 'phone pictures only'));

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
const WINDOW_SEGMENTS = [
  [{ start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' }, { start: 600, end: 610, text: 'ต่อไปดู electrolyte แต่ละตัว' }],
  [{ start: 5, end: 12, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' }, { start: 300, end: 305, text: 'hypocalcemia ทำให้ QT ยาวขึ้น' }],
];

/** Answers every model call; the writer's reply waits for `release()` when `hold()` was called first. */
async function models(page: Page) {
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  let held = false;
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    const index = Number(/"startOffset":"(\d+)s"/.exec(route.request().postData() ?? '')?.[1] ?? 0) / 900;
    return route.fulfill({ json: geminiJson({ segments: WINDOW_SEGMENTS[index] ?? [] }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', async (route) => {
    if (held) await gate;
    await route.fulfill({ json: claudeJson(ANALYSIS), headers: CORS }).catch(() => undefined);
  });
  return { hold: () => void (held = true), release: () => open() };
}

const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
async function view(page: Page, target?: Locator, before = 24) {
  await (target
    ? target.evaluate((el, gap) => window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - gap)), before)
    : page.evaluate(() => window.scrollTo(0, 0)));
  await settle(page);
}
const playerTitle = (page: Page) => page.frameLocator('iframe[src*="youtube.com/embed"]').getByText('Physiology of CVS by Kaopun').first();

test('Lecture Digested on a phone: the link, the run, the finished lecture and the quiz', async ({ page }) => {
  test.setTimeout(180_000);
  await connect(page);
  const writer = await models(page);
  writer.hold();

  await page.goto('#/lecture');
  await expect(page.getByLabel('YouTube link')).toBeVisible();
  await shot(page, 'lecture/01-empty-screen');

  await page.getByLabel('YouTube link').fill(LINK);
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(playerTitle(page)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
  await view(page, page.locator('form.start'));
  await shot(page, 'lecture/02-link-checked-video-shown');

  const start = page.getByRole('button', { name: 'Start: transcribe and analyse' });
  await expect(async () => {
    await start.click();
    await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  await expect(page.locator('section.now h2')).toHaveText('Writing chapters, summary, quiz and flags…', { timeout: 30_000 });
  await view(page);
  await shot(page, 'lecture/03-analysing-with-pause-and-stop');

  writer.release();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });
  await expect(page.locator('.tx-line')).toHaveCount(4);
  await expect(playerTitle(page)).toBeVisible();
  await page.waitForTimeout(1_000);
  await view(page);
  await shot(page, 'lecture/04-finished');
  await view(page, page.locator('.tx-panel'));
  await shot(page, 'lecture/05-transcript-with-a-flag');

  const quiz = page.locator('section[aria-labelledby=quiz-h]');
  await page.getByRole('button', { name: 'A Hyperkalemia' }).click();
  await page.getByRole('button', { name: 'B Hypercalcemia' }).click();
  await expect(page.getByText('Calcium raises the threshold.').first()).toBeVisible();
  await view(page, quiz);
  await shot(page, 'lecture/06-quiz-answered');
});

test('The Knowsis App offer on a phone', async ({ page }) => {
  await connect(page);
  await page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
  await page.goto('#/lecture');
  await expect(page.getByText('A lecture file, or a link that needs your sign-in')).toBeVisible();
  await view(page, page.locator('form.start'));
  await shot(page, 'lecture-on-this-computer/01-no-knowsis-app-on-a-phone');
});
