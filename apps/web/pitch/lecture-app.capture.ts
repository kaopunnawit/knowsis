import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Locator, type Page, expect } from '@playwright/test';
import { CORS, SIGNED_OUT, claudeJson, connect, lookAround } from '../e2e/fixtures.ts';
import { shot, test as base } from './shots.ts';

// Lecture Digested on this computer, with the Knowsis App (the Companion): this file answers http://127.0.0.1:8780 as
// apps/web/e2e/companion.spec.ts does, so the live Studio finds an App that is not there. Every model call is answered here too.
// The recorded replies are the spec's, copied as they are.

// The same context as lecture.capture.ts makes: a window at twice the density, with the harness's own Windows browser unless a test says Mac.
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

const ANALYSIS = {
  title: 'NS I tutoring',
  overview: 'ติว NS',
  topics: [
    { start: '00:00:00', end: '00:01:00', title: 'Intro', summary: 'แนะนำ', subtopics: [] },
    { start: '00:01:00', end: '00:02:00', title: 'Reflexes', summary: 'reflex', subtopics: [] },
    { start: '00:02:00', end: '00:03:00', title: 'Tracts', summary: 'tract', subtopics: [] },
  ],
  youtube: { intro: 'ติว NS', chapters: [{ time: '00:00:00', title: 'Intro' }, { time: '00:01:00', title: 'Reflexes' }, { time: '00:02:00', title: 'Tracts' }], hashtags: ['NS'] },
  issues: [],
  summary: [{ text: 'Reflex arcs', time: '00:01:00' }],
  quiz: [{ question: 'Which tract carries pain?', options: ['Spinothalamic', 'Corticospinal', 'DCML', 'Spinocerebellar'], answer: 'A', explanation: 'Spinothalamic.', start: '00:02:00', end: '00:02:30' }],
};
const SEGMENTS = [{ start: 0, end: 4, text: 'สวัสดีครับ' }, { start: 60, end: 64, text: 'reflex arc มีห้าส่วน' }, { start: 120, end: 125, text: 'spinothalamic tract ส่ง pain' }];
const BROWSERS = ['brave', 'chrome', 'chromium', 'edge', 'firefox', 'opera', 'safari', 'vivaldi', 'whale'];
const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/view?usp=sharing';
const RUNNING = { status: 'running', progress: 0.5, message: 'Downloading from Google Drive: 50%', segments: [], title: null, durationSec: null };
const STOPPED_THERE = { status: 'stopped', progress: 0.5, message: 'Stopped by you.', segments: [], title: null, durationSec: null };
const STOPPED_HERE = 'Stopped. The Knowsis App ended the transcription on this computer.';
const CANNOT_STOP =
  'Stopped on this screen only: this Knowsis App cannot stop a transcription it has started. It goes on transcribing on this computer to the end, unless you close the Knowsis App; nothing from it is analysed. Knowsis App 0.1.2 and later can stop one.';
const PRIVATE = 'That video is private. If your own account can watch it, choose the browser you are signed in with and try again.';
const DONE_LINK = { status: 'done', progress: 1, message: 'Done', title: 'NS EP.10', durationSec: 180, segments: SEGMENTS };

/**
 * A Knowsis App on this computer: it answers what the real one does. `poll` is what its progress route says now, which a
 * test changes as the run moves on; `hold()` keeps the answer to the upload or the fetch request until `release()`, so a
 * picture can catch "Sending the file…" or "Asking the Companion to fetch the link…". `stops` lists the jobs Stop was sent for.
 */
async function app(page: Page, options: { gpus?: string[]; auto?: string; whisperCpp?: string[]; fetch?: boolean; stop?: 'ends' | 'cannot' } = {}) {
  const state = { poll: RUNNING as object, posted: [] as string[], stops: [] as string[], gate: undefined as Promise<void> | undefined, open: () => {} };
  await page.route('http://127.0.0.1:8780/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    if (pathname === '/health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.0', runMode: 'Knowsis App' });
    if (pathname === '/capabilities') {
      return json({ gpus: options.gpus ?? [], auto: options.auto ?? 'faster-whisper-cpu', whisperCpp: options.whisperCpp ?? [], ...(options.fetch ? { cookieBrowsers: BROWSERS } : {}) });
    }
    if (pathname === '/chatgpt') return json(SIGNED_OUT);
    if (pathname === '/transcribe' && route.request().method() === 'POST') {
      state.posted.push(route.request().postData() ?? '');
      await state.gate;
      return json({ id: 'job1' });
    }
    return json(state.poll);
  });
  await page.route('http://127.0.0.1:8780/transcribe/*/stop', (route) => {
    state.stops.push(new URL(route.request().url()).pathname.split('/')[2]!);
    return options.stop === 'cannot' ? route.fulfill({ status: 404, json: { detail: 'Not Found' }, headers: CORS }) : route.fulfill({ json: { status: 'running' }, headers: CORS });
  });
  return {
    state,
    hold: () => void (state.gate = new Promise<void>((open) => (state.open = open))),
    release: () => state.open(),
  };
}

/** The writer: holds its reply until `release()`, so a picture can catch "Writing chapters, summary, quiz and flags…". */
async function writer(page: Page) {
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  let held = false;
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
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

/** A lecture file the Studio can play: three minutes of plain dark frames, made here with ffmpeg (the spec's file is not a video). */
let lectureFile = { name: 'NS tutoring.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a real video') };
test.beforeAll(() => {
  const file = join(mkdtempSync(join(tmpdir(), 'lecture-app-')), 'NS tutoring.mp4');
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x1b2230:s=960x540:r=2:d=180', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-movflags', '+faststart', file]);
    lectureFile = { ...lectureFile, buffer: readFileSync(file) };
  } catch {
    // Without ffmpeg the spec's own bytes go up: the Companion's answers are the same, and the player shows no video.
  }
});

// With no Knowsis App: the screen says where to get it, for whatever system the browser is on, and why a link or file needs it.
for (const system of ['windows', 'mac'] as const) {
  test.describe(`no Knowsis App on ${system}`, () => {
    test.use({ system });
    test(`the offer to download the Knowsis App, with its first-run steps for ${system}`, async ({ page }) => {
      await connect(page);
      await page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
      await page.goto('#/lecture');
      const offer = page.locator('p', { hasText: 'A lecture file, or a link that needs your sign-in' });
      await expect(offer).toContainText(system === 'windows' ? 'Download it for Windows and open it' : 'Download it for Mac and open it');
      await expect(offer).toContainText(system === 'windows' ? 'Windows asks before it runs' : 'macOS says it cannot open Knowsis App');
      const n = system === 'windows' ? '01' : '03';
      await view(page, page.locator('form.start'));
      await shot(page, `lecture-on-this-computer/${n}-no-knowsis-app-${system}`);
      await shot(page, `lecture-on-this-computer/${system === 'windows' ? '02' : '04'}-offer-close-up-${system}`, { of: offer });
    });
  });
}

test.describe('no Knowsis App, a link that needs a sign-in', () => {
  test.use({ system: 'windows' });
  test('says a private video needs the Knowsis App, and so does a link from another site', async ({ page }) => {
    await connect(page);
    // YouTube's answer for a video that is not public, which is what a private lecture gets.
    await page.route('https://www.youtube.com/oembed**', (route) => route.fulfill({ status: 401, json: {}, headers: CORS }));
    await page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
    await page.goto('#/lecture');
    await expect(page.getByText('A lecture file, or a link that needs your sign-in')).toBeVisible();
    await page.getByLabel('YouTube link').fill('https://www.youtube.com/watch?v=QYNaUkXtS-E');
    await page.getByRole('button', { name: 'Check link' }).click();
    await expect(page.getByRole('alert')).toContainText('This video is private');
    await view(page, page.locator('form.start'));
    await shot(page, 'lecture-on-this-computer/05-private-video-needs-the-app');
    await page.getByLabel('YouTube link').fill('https://drive.google.com/file/d/1abcdefghijklmnopqrstuvwxyz/view');
    await page.getByRole('button', { name: 'Check link' }).click();
    await expect(page.getByRole('alert')).toContainText('or another site, use the Knowsis App');
    await shot(page, 'lecture-on-this-computer/06-another-site-needs-the-app');
  });
});

test('With the Knowsis App found: a lecture file is sent, transcribed on this computer with its progress, then analysed', async ({ page }) => {
  test.setTimeout(180_000);
  await connect(page);
  const companion = await app(page, { gpus: ['AMD Radeon RX 9070 XT'], auto: 'whisper.cpp-vulkan', whisperCpp: ['vulkan'] });
  const analysis = await writer(page);
  analysis.hold();

  await page.goto('#/lecture');
  await expect(page.getByText('Knowsis™ App · Companion 0.1.0')).toBeVisible();
  await expect(page.getByText(/runs Whisper with whisper.cpp-vulkan/)).toBeVisible();
  await view(page);
  await shot(page, 'lecture-on-this-computer/07-app-found-start-of-the-screen');
  await view(page, page.locator('form.start'));
  await shot(page, 'lecture-on-this-computer/08-app-found-lecture-file-offered');

  await page.getByLabel('Lecture file', { exact: true }).setInputFiles(lectureFile);
  await expect(page.getByRole('button', { name: 'Start: transcribe on this computer' })).toBeVisible();
  // The file is read through, and then a few seconds more: until then the video's controls show a loading mark.
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.readyState === 4 && v.networkState === 1), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(5_000);
  await view(page, page.locator('form.start'));
  await shot(page, 'lecture-on-this-computer/09-file-chosen');

  // The upload is held, then the Companion's progress is walked up to the end of its transcription.
  companion.hold();
  await page.getByRole('button', { name: 'Start: transcribe on this computer' }).click();
  await expect(page.getByRole('heading', { name: 'Sending the file to the Companion…' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop the transcription on this computer' })).toBeVisible();
  // The Companion keeps no part of a transcription, so it offers Stop alone.
  await expect(page.getByRole('button', { name: /^Pause/ })).toHaveCount(0);
  await view(page, page.locator('section.now'), 420);
  await shot(page, 'lecture-on-this-computer/10-sending-the-file');

  companion.state.poll = { status: 'running', progress: 0.4, message: 'Transcribing 40%', segments: [] };
  companion.release();
  await expect(page.getByRole('heading', { name: 'Transcribing on this computer: Transcribing 40%' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('section.now [role=progressbar]')).toHaveAttribute('aria-valuenow', '20');
  await view(page, page.locator('section.now'), 420);
  await shot(page, 'lecture-on-this-computer/11-transcribing-on-this-computer-40');
  await shot(page, 'lecture-on-this-computer/12-progress-and-stop-close-up', { of: page.locator('section.now') });

  companion.state.poll = { status: 'running', progress: 0.8, message: 'Transcribing 80%', segments: [] };
  await expect(page.getByRole('heading', { name: 'Transcribing on this computer: Transcribing 80%' })).toBeVisible({ timeout: 20_000 });
  await view(page, page.locator('section.now'), 420);
  await shot(page, 'lecture-on-this-computer/13-transcribing-on-this-computer-80');

  // The transcript is back; the writer analyses it, and the lecture's own Pause and Stop take over from here.
  companion.state.poll = { status: 'done', progress: 1, message: 'Done', segments: SEGMENTS };
  const step = page.locator('section.now h2');
  await expect(step).toHaveText('Writing chapters, summary, quiz and flags…', { timeout: 20_000 });
  await expect(page.locator('section.now [role=progressbar]')).toHaveAttribute('aria-valuenow', '50');
  await expect(page.getByRole('button', { name: /^Pause / })).toBeVisible();
  await view(page, page.locator('section.now'), 420);
  await shot(page, 'lecture-on-this-computer/14-analysing-the-transcript');

  analysis.release();
  await expect(heading(page)).toHaveText('NS I tutoring', { timeout: 20_000 });
  await expect(page.getByText('transcribed on this computer by the Companion')).toBeVisible();
  await expect(page.locator('.tx-line')).toHaveCount(3);
  await expect(page.locator('.chapters li')).toHaveCount(3);
  await page.waitForTimeout(1_000);
  await view(page);
  await shot(page, 'lecture-on-this-computer/15-finished');
  await shot(page, 'lecture-on-this-computer/16-finished-whole-page', { fullPage: true });
  await shot(page, 'lecture-on-this-computer/17-header-close-up', { of: page.locator('header.head') });

  // A chapter seeks the lecture file's own player, which plays beside the transcript once the file is chosen again.
  await page.getByLabel('Play the lecture file').setInputFiles(lectureFile);
  await page.locator('.chapters').getByRole('button', { name: '1:00' }).click();
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => Math.round(v.currentTime))).toBeGreaterThanOrEqual(60);
  await view(page);
  await shot(page, 'lecture-on-this-computer/18-chapter-seeks-the-file-player');
  const panel = page.locator('.tx-panel');
  await shot(page, 'lecture-on-this-computer/19-transcript-panel', { of: panel });
  await page.getByRole('button', { name: 'Quiz', exact: true }).click();
  await shot(page, 'lecture-on-this-computer/20-quiz-tab', { of: panel });
});

test.describe('a link fetched on this computer', () => {
  test('is typed, fetched with its progress and Stop, and ended as the person says', async ({ page }) => {
    test.setTimeout(180_000);
    await connect(page);
    const companion = await app(page, { fetch: true });
    await writer(page);

    await page.goto('#/lecture');
    await expect(page.getByLabel('YouTube link')).toBeVisible();
    await expect(page.getByLabel('Sign-in to use')).toBeVisible();
    await page.getByLabel('YouTube link').fill(DRIVE);
    await view(page, page.locator('form.start'));
    await shot(page, 'lecture-on-this-computer/21-link-typed-fetch-on-this-computer');
    await shot(page, 'lecture-on-this-computer/22-fetch-block-close-up', { of: page.locator('.field.local').first() });

    // Which browser's sign-in the Companion may borrow: Chrome, Firefox and Safari first, the rest behind "Other browsers…".
    await page.getByLabel('Sign-in to use').selectOption({ label: 'Other browsers…' });
    await expect(page.getByText('Choose the browser you are signed in with. Start waits until you do.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' })).toBeDisabled();
    await view(page, page.locator('form.start'));
    await shot(page, 'lecture-on-this-computer/23-sign-in-other-browsers-start-waits');
    await page.getByLabel('Sign-in to use').selectOption('');

    // Start: the fetch request is held, then the Companion reports the download.
    companion.hold();
    await page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' }).click();
    await expect(page.getByRole('heading', { name: 'Asking the Companion to fetch the link…' })).toBeVisible();
    await view(page, page.locator('section.now'), 420);
    await shot(page, 'lecture-on-this-computer/24-asking-the-companion-to-fetch-the-link');
    companion.release();
    await expect(page.getByRole('heading', { name: 'Downloading from Google Drive: 50%' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('section.now [role=progressbar]')).toHaveAttribute('aria-valuenow', '25');
    await expect(page.getByRole('button', { name: 'Pause the transcription on this computer' })).toHaveCount(0);
    await view(page, page.locator('section.now'), 420);
    await shot(page, 'lecture-on-this-computer/25-downloading-from-google-drive');

    // Away to the Library and back: the progress and Stop are still there, and no second fetch started (#434).
    await go(page, '#/library');
    await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
    await shot(page, 'lecture-on-this-computer/26-away-in-the-library-while-it-runs');
    await go(page, '#/lecture');
    await expect(page.getByRole('heading', { name: 'Downloading from Google Drive: 50%' })).toBeVisible();
    await expect(page.locator('section.now [role=progressbar]')).toHaveAttribute('aria-valuenow', '25');
    await page.getByLabel('YouTube link').fill(DRIVE);
    await expect(page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' })).toBeDisabled();
    await view(page, page.locator('section.now'), 420);
    await shot(page, 'lecture-on-this-computer/27-back-from-the-library-progress-and-stop-still-there');
    expect(companion.state.posted).toHaveLength(1);

    // Stop: the screen says it is stopping until the Knowsis App has ended the transcription, which is at the end of its step.
    await page.getByRole('button', { name: 'Stop the transcription on this computer' }).click();
    await expect(page.getByRole('heading', { name: 'Stopping…' })).toBeVisible();
    await expect(page.getByText('The Knowsis App ends the transcription at the end of its current step, which can take a few minutes on this computer.')).toBeVisible();
    await expect.poll(() => companion.state.stops).toEqual(['job1']);
    await expect(page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' })).toBeDisabled();
    await view(page, page.locator('section.now'), 420);
    await shot(page, 'lecture-on-this-computer/28-stopping');
    companion.state.poll = STOPPED_THERE;
    await expect(page.getByRole('status').filter({ hasText: STOPPED_HERE })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' })).toBeEnabled();
    await view(page, page.getByRole('status').filter({ hasText: STOPPED_HERE }), 420);
    await shot(page, 'lecture-on-this-computer/29-stopped-the-app-ended-it');
    await shot(page, 'lecture-on-this-computer/30-stopped-line-close-up', { of: page.getByRole('status').filter({ hasText: STOPPED_HERE }) });
  });

  test('ends in a transcript that is analysed, or in the Companion’s own words when the link cannot be read', async ({ page }) => {
    test.setTimeout(180_000);
    await connect(page);
    const companion = await app(page, { fetch: true });
    const analysis = await writer(page);
    analysis.hold();

    await page.goto('#/lecture');
    await page.getByLabel('YouTube link').fill(DRIVE);
    await page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' }).click();
    await expect(page.getByRole('heading', { name: 'Downloading from Google Drive: 50%' })).toBeVisible({ timeout: 15_000 });
    companion.state.poll = DONE_LINK;
    await expect(page.locator('section.now h2')).toHaveText('Writing chapters, summary, quiz and flags…', { timeout: 20_000 });
    await view(page, page.locator('section.now'), 420);
    await shot(page, 'lecture-on-this-computer/31-link-transcribed-now-analysing');
    analysis.release();
    await expect(heading(page)).toHaveText('NS I tutoring', { timeout: 20_000 });
    await expect(page.getByText('NS EP.10 · 3:00 · transcribed on this computer by the Companion')).toBeVisible();
    await page.waitForTimeout(500);
    await view(page);
    await shot(page, 'lecture-on-this-computer/32-link-lecture-finished');

    // A link the Companion cannot read: its own plain sentence, as it is.
    await page.getByRole('button', { name: 'New lecture' }).click();
    companion.state.poll = { status: 'error', progress: 0.05, message: PRIVATE, segments: [], title: null, durationSec: null };
    await page.getByLabel('YouTube link').fill('https://www.youtube.com/watch?v=QYNaUkXtS-E');
    await page.getByLabel('Sign-in to use').selectOption('firefox');
    await page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' }).click();
    await expect(page.getByRole('alert')).toHaveText(PRIVATE, { timeout: 15_000 });
    await view(page, page.getByRole('alert'), 420);
    await shot(page, 'lecture-on-this-computer/33-the-companions-own-words-for-a-private-video');
  });

  test('a Knowsis App that cannot stop says so at once and analyses nothing', async ({ page }) => {
    test.setTimeout(120_000);
    await connect(page);
    await app(page, { fetch: true, stop: 'cannot' });
    await writer(page);

    await page.goto('#/lecture');
    await page.getByLabel('YouTube link').fill(DRIVE);
    await page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' }).click();
    await expect(page.getByRole('heading', { name: 'Downloading from Google Drive: 50%' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Stop the transcription on this computer' }).click();
    const told = page.getByRole('status').filter({ hasText: 'cannot stop a transcription' });
    await expect(told).toContainText(CANNOT_STOP, { timeout: 5_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await view(page, told, 420);
    await shot(page, 'lecture-on-this-computer/34-an-app-that-cannot-stop');
  });
});
