import { readFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { CORS, SIGNED_OUT, DECK, anthropicRouter, claudeJson, connect, deckPdf, everShown, geminiJson, geminiRouter, holdDatabase, silenceModels, test } from './fixtures.ts';
import { openWebPage } from './web-page.ts';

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

async function fakeYouTube(page: Page, oembed: { status: number; json?: unknown }) {
  await page.route('https://www.youtube.com/oembed**', (route) => route.fulfill({ status: oembed.status, json: oembed.json ?? {}, headers: CORS }));
  await page.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.__seeks = [];
window.__players = 0;
window.YT = { Player: function (el, opts) {
  window.__players++;
  el.textContent = 'video ' + opts.videoId;
  this.seekTo = function (s) { window.__seeks.push(s); };
  this.playVideo = function () {};
  this.getDuration = function () { return 1500; };
  this.destroy = function () {};
  var self = this; setTimeout(function () { opts.events.onReady({ target: self }); }, 0);
} };
window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();`,
    }),
  );
}

test('turns a YouTube lecture into a transcript, chapters, quiz and flags that seek the player', async ({ page }) => {
  await connect(page);
  await fakeYouTube(page, { status: 200, json: { title: 'CVS EP.1 Physiology', author_name: 'Academic MDCU82' } });
  const windows: string[] = [];
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const start = /"startOffset":"(\d+)s"/.exec(raw)?.[1] ?? '0';
    windows.push(start);
    const segments = start === '0'
      ? [{ start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' }, { start: 600, end: 610, text: 'ต่อไปดู electrolyte แต่ละตัว' }]
      : [{ start: 5, end: 12, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' }, { start: 300, end: 305, text: 'hypocalcemia ทำให้ QT ยาวขึ้น' }];
    await route.fulfill({ json: geminiJson({ segments }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: claudeJson(ANALYSIS), headers: CORS }));

  await page.goto('#/lecture');
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByText('CVS EP.1 Physiology · Academic MDCU82')).toBeVisible();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });
  expect(windows).toEqual(['0', '900']);
  await expect(page.locator('.chapters li')).toHaveCount(3);
  await expect(page.locator('.tx-line')).toHaveCount(4);

  await page.getByRole('button', { name: 'Play from 15:05' }).click();
  await page.locator('.chapters').getByRole('button', { name: '20:00' }).click();
  await page.getByRole('button', { name: 'B Hypercalcemia' }).click();
  await expect(page.getByText('Calcium raises the threshold.').first()).toBeVisible();
  await page.locator('.q ~ p').getByRole('button', { name: '15:05' }).click();
  expect(await page.evaluate(() => (window as unknown as { __seeks: number[] }).__seeks)).toEqual([905, 1200, 905]);

  const flagged = page.locator('.tx-line.flagged');
  await expect(flagged).toContainText('Factual error');
  await expect(page.getByText('Amber marks: 1 flagged moment, 1 still to decide.')).toBeVisible();
  await flagged.getByRole('button', { name: 'Approve and pin' }).click();
  await expect(flagged).toContainText('Pinned to the description');
  await expect(page.getByText('Amber marks: 1 flagged moment, 0 still to decide.')).toBeVisible();

  await page.getByRole('button', { name: 'YouTube description' }).click();
  const text = await page.getByRole('textbox', { name: 'YouTube description' }).inputValue();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  // On Windows the browser stores copied text with CRLF line endings, as Windows apps expect; a paste gives LF back.
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(process.platform === 'win32' ? text.replaceAll('\n', '\r\n') : text);
  expect(text).toContain('15:05 Ca²⁺ ทำให้ threshold potential สูงขึ้น');
  expect(text).toMatch(/^0:00 Intro$/m);
  expect(text).not.toMatch(/[<>]/);

  const captions = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download captions' }).click();
  expect(readFileSync((await (await captions).path())!, 'utf8')).toContain('00:15:05.000 --> 00:15:12.000\nhypercalcemia');

  // For a player developer: the file and the plain HTML starter's own code. lecture-kit-readme.spec.ts follows the README link.
  await page.getByRole('button', { name: 'Build this into your player' }).click();
  const saved = page.waitForEvent('download', (d) => d.suggestedFilename() === 'lecture.json');
  await page.getByRole('button', { name: 'Download lecture.json' }).click();
  expect(JSON.parse(readFileSync((await (await saved).path())!, 'utf8'))).toMatchObject({ version: 1, source: { title: 'CVS EP.1 สรีรวิทยา' } });
  await expect(page.locator('pre code')).toContainText('<knowsis-transcript></knowsis-transcript>');
  // The panel scrolls, so the code stays inside it.
  expect(await page.locator('.tx-panel').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('downloads the lecture notes as one web page file beside Print notes to PDF, whose timestamps open the video', async ({ page, browser }) => {
  await connect(page);
  await fakeYouTube(page, { status: 200, json: { title: 'CVS EP.1 Physiology', author_name: 'Academic MDCU82' } });
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const start = /"startOffset":"(\d+)s"/.exec(route.request().postData() ?? '')?.[1] ?? '0';
    const segments = start === '0'
      ? [{ start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' }, { start: 600, end: 610, text: 'ต่อไปดู electrolyte แต่ละตัว' }]
      : [{ start: 5, end: 12, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' }, { start: 300, end: 305, text: 'hypocalcemia ทำให้ QT ยาวขึ้น' }];
    await route.fulfill({ json: geminiJson({ segments }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: claudeJson(ANALYSIS), headers: CORS }));
  await page.goto('#/lecture');
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  await page.getByRole('button', { name: 'Check link' }).click();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });

  const web = page.getByRole('button', { name: 'Download notes (web page)' });
  await expect(web).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), web.click()]);
  expect(download.suggestedFilename()).toBe('QYNaUkXtS-E.notes.html');
  const { page: opened } = await openWebPage(download, browser);
  // The notes the PDF holds, from a file: the same headings and timestamps, each stamp a link that opens the video at that moment.
  await expect(opened.locator('h1')).toHaveText('CVS EP.1 สรีรวิทยา');
  await expect(opened.locator('.at').first()).toHaveText('[00:00]');
  await expect(opened.locator('a.at[href="https://www.youtube.com/watch?v=QYNaUkXtS-E&t=905s"]').first()).toBeAttached();
  expect(await opened.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // Chrome and Edge keep the Thai face they print right: the page holds the embedded one for WebKit only, so it never loads here.
  expect(await opened.evaluate(() => document.fonts.load('400 11pt "IBM Plex Sans Thai"', 'ก').then((faces) => faces.length))).toBe(0);
  await opened.close();
});

test('explains that a private video needs the file or the Companion', async ({ page }) => {
  await connect(page);
  await fakeYouTube(page, { status: 401 });
  await page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
  await page.goto('#/lecture');
  // No Companion answers, so the screen says where to get the Knowsis App, for whatever system the browser is on.
  await expect(page.locator('p', { hasText: 'a link that needs your sign-in' }).getByRole('link')).toHaveAttribute('href', /KnowsisApp\.exe$|companion\/README\.md$/);
  await page.getByLabel('YouTube link').fill('https://www.youtube.com/watch?v=QYNaUkXtS-E');
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByRole('alert')).toContainText('This video is private');
  await expect(page.getByRole('alert')).toContainText('Companion');

  await page.getByLabel('YouTube link').fill('https://drive.google.com/file/d/1abcdefghijklmnopqrstuvwxyz/view');
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByRole('alert')).toContainText('or another site, use the Knowsis App');
});

test('spells the transcript from a linked handout, adds a glossary and exports the notes with their timestamps', async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  await connect(page);
  await fakeYouTube(page, { status: 200, json: { title: 'CVS EP.1 Physiology', author_name: 'Academic MDCU82' } });
  // The notes print from a hidden frame; record what it would print instead of opening a dialog.
  await page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: Array<{ ready: string; html: string }> };
      (top.__printed ??= []).push({ ready: document.readyState, html: document.documentElement.outerHTML });
    };
  });
  const handoutGemini = geminiRouter(DECK);
  const transcribed: string[] = [];
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    if (!raw.includes('startOffset')) return handoutGemini(route);
    transcribed.push(raw);
    const segments = raw.includes('"startOffset":"0s"')
      ? [{ start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' }, { start: 600, end: 610, text: 'ต่อไปดู electrolyte แต่ละตัว' }]
      : [{ start: 5, end: 12, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' }, { start: 300, end: 305, text: 'hypocalcemia ทำให้ QT ยาวขึ้น' }];
    await route.fulfill({ json: geminiJson({ segments }), headers: CORS });
  });
  const handoutClaude = anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] and [[ALAS2]].' });
  await page.route('https://api.anthropic.com/**', (route) =>
    (route.request().postData() ?? '').includes('You review lecture recordings')
      ? route.fulfill({ json: claudeJson({ ...ANALYSIS, glossary: GLOSSARY }), headers: CORS })
      : handoutClaude(route),
  );

  // A handout the person already made, with key terms marked in its bullets.
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByText(/claims checked blind by/)).toBeVisible({ timeout: 90_000 });

  await page.goto('#/lecture');
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  await page.getByLabel('Handout, for spelling hints (optional)').selectOption({ label: 'Heme metabolism · 6 key terms' });
  await page.getByRole('button', { name: 'Check link' }).click();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });

  // Both windows carried the handout's terms, in page order with their case.
  expect(transcribed).toHaveLength(2);
  for (const raw of transcribed) expect(raw).toContain('(write one only where it is said): term 1, cue 1, ALA synthase, ALAS2, term 3, cue 3.');
  await page.reload();
  await expect(page.getByText('6 key terms from “Heme metabolism” as spelling hints')).toBeVisible();

  // The glossary keeps what the lecture backs, in the order it is taught; the unsaid term and the time past the end are gone.
  await page.getByRole('button', { name: 'Glossary 2' }).click();
  await expect(page.locator('.qrow')).toHaveText([/electrolyte.*10:00.*ไอออนในเลือด/s, /hypercalcemia.*15:05.*Ca²⁺ ในเลือดสูง/s]);
  await expect(page.getByText('tetany')).toHaveCount(0);

  const notes = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download notes (Markdown)' }).click();
  const md = readFileSync((await (await notes).path())!, 'utf8');
  expect(md).toContain('# CVS EP.1 สรีรวิทยา');
  expect([...md.matchAll(/\[((?:\d+:)?\d{2}:\d{2})\]/g)].map((m) => m[1])).toEqual(['00:00', '10:00', '20:00', '15:05', '10:00', '15:05', '15:05']);
  expect(md).toContain('[[15:05]](https://www.youtube.com/watch?v=QYNaUkXtS-E&t=905s) **hypercalcemia:** Ca²⁺ ในเลือดสูง');

  await page.getByRole('button', { name: 'Print notes to PDF' }).click();
  type Printed = Array<{ ready: string; html: string }>;
  await page.waitForFunction(() => ((window as unknown as { __printed?: Printed }).__printed?.length ?? 0) > 0);
  const printed = await page.evaluate(() => (window as unknown as { __printed: Printed }).__printed);
  expect(printed).toHaveLength(1);
  expect(printed[0]!.ready).toBe('complete');
  const printPage = await context.newPage();
  await printPage.setContent(printed[0]!.html);
  await expect(printPage.locator('.at')).toHaveText(['[00:00]', '[10:00]', '[20:00]', '[15:05]', '[10:00]', '[15:05]', '[15:05]']);
  expect(await printPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const pdf = await getDocument({ data: new Uint8Array(await printPage.pdf({ preferCSSPageSize: true })) }).promise;
  const text = (await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => (await (await pdf.getPage(i + 1)).getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join('')))).join('');
  for (const label of ['[00:00]', '[10:00]', '[20:00]', '[15:05]']) expect(text).toContain(label);
  expect(text).toContain('Hypercalcemia');
});

test('starts a second lecture once one has finished, and keeps the first in the Library', async ({ page }) => {
  await connect(page);
  await fakeYouTube(page, { status: 200 });
  await page.route('https://www.youtube.com/oembed**', (route) => {
    const ep = route.request().url().includes('SECOND') ? 2 : 1;
    return route.fulfill({ json: { title: `CVS EP.${ep} Physiology`, author_name: 'Academic MDCU82' }, headers: CORS });
  });
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    route.fulfill({ json: geminiJson({ segments: [{ start: 0, end: 5, text: 'hypercalcemia ก็จะ block excitability' }] }), headers: CORS }));
  await page.route('https://api.anthropic.com/**', (route) => {
    const second = (route.request().postData() ?? '').includes('EP.2 Physiology');
    return route.fulfill({ json: claudeJson({ ...ANALYSIS, title: second ? 'CVS EP.2 สรีรวิทยา' : ANALYSIS.title }), headers: CORS });
  });
  const heading = page.getByRole('heading', { level: 1 });

  await page.goto('#/lecture');
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  await page.getByRole('button', { name: 'Check link' }).click();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(heading).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });

  // Coming back opens the finished lecture; New lecture shows the link form, and Cancel puts it away.
  await page.reload();
  await expect(heading).toHaveText('CVS EP.1 สรีรวิทยา');
  await expect(page.getByLabel('YouTube link')).toHaveCount(0);
  await page.getByRole('button', { name: 'New lecture' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('YouTube link')).toHaveCount(0);
  await page.getByRole('button', { name: 'New lecture' }).click();
  await page.getByLabel('YouTube link').fill('https://www.youtube.com/watch?v=SECOND0000a');
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByText('CVS EP.2 Physiology · Academic MDCU82')).toBeVisible();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(heading).toHaveText('CVS EP.2 สรีรวิทยา', { timeout: 30_000 });
  await expect(page.getByLabel('YouTube link')).toHaveCount(0);

  // The first lecture is still stored and opens from the Library.
  await page.goto('#/library');
  await page.locator('.row', { hasText: 'CVS EP.1 Physiology' }).getByRole('link', { name: 'Open' }).click();
  await expect(heading).toHaveText('CVS EP.1 สรีรวิทยา');
  await expect(page.locator('.tx-line')).toContainText(['hypercalcemia ก็จะ block excitability']);
});

test('two flags on one transcript line can each be decided', async ({ page }) => {
  await page.goto('#/library');
  // A second address before the first screen has opened can be lost.
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async () => {
    const { saveLecture } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const at = '2026-12-06T10:00:00.000Z';
    const flag = (id: string, suggestion: string) => ({ id, origin: 'lecture-check', severity: 'medium', kind: 'factual_error', message: 'Wrong.', suggestion, locator: { kind: 'time', sourceId: 'l', start: 905, end: 905 } });
    await saveLecture({
      id: 'l-two', kind: 'lecture', createdAt: at, source: 'file', url: 'a.mp4', title: 'CVS EP.1', durationSec: 1500, done: ['transcribe', 'analyze'], windowsDone: 0, segments: [],
      lecture: {
        version: 1, source: { title: 'CVS EP.1', durationSec: 1500, language: 'th' }, segments: [{ start: 905, end: 910, text: 'hypercalcemia' }], chapters: [],
        summary: { overview: '', bullets: [] }, quiz: [], flags: [flag('f-1', 'The first fix'), flag('f-2', 'The second fix')], provenance: { models: {}, createdAt: at },
      },
      reviews: [], log: [],
    } as never);
  });
  await page.goto('#/lecture?job=l-two');
  const fixes = page.locator('.tx-line .fix');
  await expect(fixes).toHaveCount(2);
  await fixes.filter({ hasText: 'The second fix' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect(fixes.filter({ hasText: 'The second fix' })).toContainText('Dismissed');
  await fixes.filter({ hasText: 'The first fix' }).getByRole('button', { name: 'Approve and pin' }).click();
  await expect(fixes.filter({ hasText: 'The first fix' })).toContainText('Pinned to the description');
  await expect(page.getByText('Amber marks: 2 flagged moments, 0 still to decide.')).toBeVisible();
});

test('a lecture names every model that transcribed it, from its record, not the transcriber picked now', async ({ page }) => {
  await fakeYouTube(page, { status: 200, json: { title: 'CVS EP.1', author_name: 'Academic MDCU82' } });
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async () => {
    const { saveLecture } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const at = '2026-12-06T10:00:00.000Z';
    const call = (model: string) => ({ at, stage: 'transcribe', kind: 'call', message: 'answered', model, tokens: { input: 1, output: 1 } });
    await saveLecture({
      id: 'l-moved', kind: 'lecture', createdAt: at, source: 'youtube', url: 'https://www.youtube.com/watch?v=QYNaUkXtS-E', videoId: 'QYNaUkXtS-E', title: 'CVS EP.1', durationSec: 1500,
      done: ['transcribe'], windowsDone: 2, segments: [{ start: 0, end: 5, text: 'สวัสดีครับ' }], reviews: [],
      log: [call('google:gemini-4-carbon'), call('google:gemini-4-neon'), call('google:gemini-4-neon')],
    } as never);
  });
  await page.goto('#/lecture?job=l-moved');
  await expect(page.locator('.lede').first()).toContainText('transcribed by Gemini 4 Carbon, Gemini 4 Neon');
});

/** A finished lecture `l-check` of two statements and the handout `h-cvs` whose pages cover them, with a newer handout beside it. */
async function seedHandoutCheck(page: Page) {
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async () => {
    const { putFile, saveJob, saveLecture } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const at = '2026-12-07T10:00:00.000Z';
    const pages = ['ECG: QT interval', 'Ca raises the threshold potential'].map((text, i) => ({ page: i + 1, text, landscape: true }));
    const segments = [{ start: 905, end: 910, text: 'hypercalcemia ก็จะ block excitability เหมือน hyperkalemia' }, { start: 1200, end: 1205, text: 'hypocalcemia ทำให้ QT ยาวขึ้น' }];
    await saveJob({ id: 'h-cvs', kind: 'handout', title: 'CVS handout', createdAt: at, source: { id: 'src-cvs', name: 'cvs.pdf', pageCount: 2, pages }, papers: [], done: [] } as never);
    for (const p of [1, 2]) await putFile(`full:h-cvs:${p}`, new Uint8Array([255, 216, 255, 217]));
    // A newer handout, which the list shows first.
    await saveJob({ id: 'h-new', kind: 'handout', title: 'Renal handout', createdAt: '2026-12-07T11:00:00.000Z', source: { id: 'src-new', name: 'renal.pdf', pageCount: 1, pages: [pages[0]!] }, papers: [], done: [] } as never);
    await saveLecture({
      id: 'l-check', kind: 'lecture', createdAt: at, source: 'file', url: 'session.mp4', title: 'CVS EP.1', durationSec: 1500, done: ['transcribe', 'analyze'], windowsDone: 0, segments,
      analysis: { title: 'CVS EP.1', overview: 'ติว CVS', topics: [], youtube: { intro: 'ติว CVS', chapters: [{ time: '00:00:00', title: 'Intro' }], hashtags: [] }, issues: [], summary: [], quiz: [], glossary: [] },
      lecture: {
        version: 1, source: { title: 'CVS EP.1', durationSec: 1500, language: 'th' }, chapters: [], summary: { overview: '', bullets: [] }, quiz: [], flags: [], provenance: { models: {}, createdAt: at }, segments,
      },
      reviews: [], log: [],
    } as never);
  });
}

test('checks a session against a handout: each Flag shows its handout page, and only a fix can be pinned', async ({ page }) => {
  await connect(page);
  const listing = {
    statements: [
      { time: '15:05', quote: 'hypercalcemia', claim: 'Hypercalcemia blocks excitability like hyperkalemia', pages: [2] },
      { time: '20:00', quote: 'QT ยาวขึ้น', claim: 'Hypocalcemia lengthens the QT interval', pages: [1] },
    ],
  };
  const verdicts = [
    { claim: 's1', verdict: 'contradicted', rationale: 'Page 2 says calcium raises the threshold.', quote: 'Ca raises the threshold potential', fix: 'Ca²⁺ raises the threshold potential.' },
    { claim: 's2', verdict: 'uncertain', rationale: 'Page 1 names QT without saying which way it moves.', quote: null, fix: null },
  ];
  const sent: string[] = [];
  await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: claudeJson(listing), headers: CORS }));
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    const raw = route.request().postData() ?? '';
    sent.push(raw);
    return route.fulfill({ json: geminiJson({ verdicts: verdicts.filter((v) => raw.includes(`claim ${v.claim}`)) }), headers: CORS });
  });
  await seedHandoutCheck(page);
  await page.goto('#/lecture?job=l-check');
  await page.getByRole('button', { name: /^Flags/ }).click();
  await page.getByLabel('Handout to check against').selectOption('h-cvs');
  // With one key or the plan, the verifier is the writer's own model, so the line does not say "second".
  await expect(page.getByText('The verifier sees each statement with only the handout pages that cover it.')).toBeVisible();
  await expect(page.getByText('A second model')).toHaveCount(0);
  await page.getByRole('button', { name: 'Check against this handout' }).click();
  await expect(page.getByText('Checked 2 of the 2 statements the handout covers.')).toBeVisible();
  // The verifier saw each claim with only the page it cites.
  expect(sent.find((r) => r.includes('claim s1'))).not.toContain('ECG: QT interval');
  await expect(page.locator('.qrow').filter({ hasText: 'Not what the handout says' })).toContainText('handout page 2');

  await page.getByRole('button', { name: 'Transcript' }).click();
  const fixes = page.locator('.tx-line .fix');
  await expect(fixes).toHaveCount(2);
  const unsettled = fixes.filter({ hasText: 'The handout does not settle it' });
  await expect(unsettled).toContainText('Page 1 names QT');
  await expect(unsettled.getByRole('button', { name: 'Approve and pin' })).toHaveCount(0);
  await unsettled.getByRole('button', { name: 'Dismiss' }).click();
  await fixes.filter({ hasText: 'Not what the handout says' }).getByRole('button', { name: 'Approve and pin' }).click();
  await page.getByRole('button', { name: 'YouTube description' }).click();
  await expect(page.locator('#yt-text')).toHaveValue(/15:05 Ca²⁺ raises the threshold potential\./);

  // After a reload the list still names the handout the check used, so one click does not start it over.
  await page.reload();
  await page.getByRole('button', { name: /^Flags/ }).click();
  await expect(page.getByLabel('Handout to check against')).toHaveValue('h-cvs');
});

test('a statement the verifier leaves out twice is not counted as checked, and its Flag says no model checked it', async ({ page }) => {
  await connect(page);
  const listing = {
    statements: [
      { time: '15:05', quote: 'hypercalcemia', claim: 'Hypercalcemia blocks excitability like hyperkalemia', pages: [2] },
      { time: '20:00', quote: 'QT ยาวขึ้น', claim: 'Hypocalcemia lengthens the QT interval', pages: [1] },
    ],
  };
  const s1 = { claim: 's1', verdict: 'contradicted', rationale: 'Page 2 says calcium raises the threshold.', quote: 'Ca raises the threshold potential', fix: 'Ca²⁺ raises the threshold potential.' };
  const asked: string[] = [];
  await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: claudeJson(listing), headers: CORS }));
  // The verifier answers for the first statement and never for the second, however often it is asked.
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    const raw = route.request().postData() ?? '';
    asked.push(raw);
    return route.fulfill({ json: geminiJson({ verdicts: raw.includes('claim s1') ? [s1] : [] }), headers: CORS });
  });
  await seedHandoutCheck(page);
  await page.goto('#/lecture?job=l-check');
  await page.getByRole('button', { name: /^Flags/ }).click();
  await page.getByLabel('Handout to check against').selectOption('h-cvs');
  await page.getByRole('button', { name: 'Check against this handout' }).click();
  await expect(page.getByText('1 statement not checked by any model.')).toBeVisible();
  await expect(page.getByText('Checked 1 of the 2 statements the handout covers.')).toBeVisible();
  // The second statement was asked for twice.
  expect(asked.filter((r) => r.includes('claim s2'))).toHaveLength(2);
  const row = page.locator('.qrow').filter({ hasText: 'QT ยาวขึ้น' });
  await expect(row).toContainText('Not checked by any model');
  await expect(row).not.toContainText('The handout does not settle it');
  await page.getByRole('button', { name: 'Transcript' }).click();
  await expect(page.locator('.tx-line .fix').filter({ hasText: 'Not checked by any model' })).toHaveCount(1);
  await expect(page.locator('.tx-line .fix').filter({ hasText: 'The handout does not settle it' })).toHaveCount(0);
});

/** A YouTube that plays one video, and saved lectures, one older one with its own video, that load only when the test lets them. */
async function slowSavedLectures(page: Page) {
  await connect(page);
  await silenceModels(page);
  await fakeYouTube(page, { status: 200, json: { title: 'CVS EP.1 Physiology', author_name: 'Academic MDCU82' } });
  const older = { id: 'l-older', kind: 'lecture', createdAt: '2026-01-01T00:00:00.000Z', url: 'https://www.youtube.com/watch?v=OLDERVIDEO1', videoId: 'OLDERVIDEO1', title: 'An older lecture', durationSec: 600, done: [] };
  return holdDatabase(page, 'synapse-lectures', 'lectures', { [older.id]: older });
}

async function checkLink(page: Page) {
  await page.goto('#/lecture');
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByText('video QYNaUkXtS-E')).toBeVisible();
}

test('a lecture started before the saved lectures have loaded stays open when they load, and its video does not reload', async ({ page }) => {
  const loadSavedLectures = await slowSavedLectures(page);
  await checkLink(page);
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 Physiology');

  await loadSavedLectures();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 Physiology');
  await expect(page.getByText('video QYNaUkXtS-E')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __players: number }).__players)).toBe(1);
});

test('a link checked before the saved lectures have loaded keeps its video when they load, and starts that lecture', async ({ page }) => {
  const loadSavedLectures = await slowSavedLectures(page);
  await checkLink(page);

  await loadSavedLectures();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lecture Digested™');
  await expect(page.getByText('video QYNaUkXtS-E')).toBeVisible();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 Physiology');
  await expect(page.getByText('video QYNaUkXtS-E')).toBeVisible();
});

test('a link typed before the saved lectures have loaded stays in its field when they load, and the older lecture never shows', async ({ page }) => {
  const olderShown = await everShown(page, 'An older lecture');
  const loadSavedLectures = await slowSavedLectures(page);
  await page.goto('#/lecture');
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');

  await loadSavedLectures();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lecture Digested™');
  await expect(page.getByLabel('YouTube link')).toHaveValue('https://youtu.be/QYNaUkXtS-E');
  await expect(page.getByText('video OLDERVIDEO1')).toHaveCount(0);
  expect(await olderShown()).toBe(false);
});

test('with nothing typed, the Lecture screen opens the newest saved lecture and its video once they load', async ({ page }) => {
  const loadSavedLectures = await slowSavedLectures(page);
  await page.goto('#/lecture');
  await expect(page.getByLabel('YouTube link')).toBeVisible();

  await loadSavedLectures();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('An older lecture');
  await expect(page.getByText('video OLDERVIDEO1')).toBeVisible();
});

test('a lecture file picked before the saved lectures have loaded stays when they load', async ({ page }) => {
  const loadSavedLectures = await slowSavedLectures(page);
  await page.route('http://127.0.0.1:8780/**', (route) =>
    route.fulfill({ json: new URL(route.request().url()).pathname === '/health' ? { ok: true, name: 'knowsis-companion', version: '0.1.0', runMode: 'Knowsis App' } : { gpus: [], auto: 'whisper.cpp-vulkan', whisperCpp: ['vulkan'] }, headers: CORS }),
  );
  await page.goto('#/lecture');
  await page.getByLabel('Lecture file', { exact: true }).setInputFiles({ name: 'NS tutoring.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a real video') });

  await loadSavedLectures();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lecture Digested™');
  await expect(page.getByRole('button', { name: 'Start: transcribe on this computer' })).toBeVisible();
  await expect(page.getByText('video OLDERVIDEO1')).toHaveCount(0);
});

test('a link the Companion is still fetching when the saved lectures load stays, and its lecture opens without the older video', async ({ page }) => {
  const loadSavedLectures = await slowSavedLectures(page);
  let fetched!: () => void;
  const done = new Promise<void>((resolve) => (fetched = resolve));
  let polls = 0;
  await page.route('http://127.0.0.1:8780/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/health') return route.fulfill({ json: { ok: true, name: 'knowsis-companion', version: '0.1.0', runMode: 'Knowsis App' }, headers: CORS });
    if (path === '/capabilities') return route.fulfill({ json: { gpus: [], auto: 'faster-whisper-cpu', whisperCpp: [], cookieBrowsers: ['chrome'] }, headers: CORS });
    if (path === '/chatgpt') return route.fulfill({ json: SIGNED_OUT, headers: CORS });
    if (route.request().method() === 'POST') return route.fulfill({ json: { id: 'job1' }, headers: CORS });
    if (++polls === 1) return route.fulfill({ json: { status: 'running', progress: 0.5, message: 'Downloading from Google Drive: 50%', segments: [], title: null, durationSec: null }, headers: CORS });
    await done;
    return route.fulfill({ json: { status: 'done', progress: 1, message: 'Done', title: 'NS EP.10', durationSec: 180, segments: [{ start: 0, end: 4, text: 'one' }] }, headers: CORS });
  });
  await page.goto('#/lecture');
  // This Companion names one browser, so there are no others to offer (#401).
  await expect(page.getByLabel('Sign-in to use').locator('option')).toHaveText(['None: the link is public', 'Use my Chrome sign-in']);
  // Gemini transcribes here, so a YouTube link is still checked for it, and the App's fetch stays the other way.
  await expect(page.getByRole('button', { name: 'Check link' })).toBeVisible();
  await expect(page.getByText('Or let the Companion fetch the link above on this computer')).toBeVisible();
  await page.getByLabel('YouTube link').fill('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/view?usp=sharing');
  await page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' }).click();
  const fetching = page.getByRole('heading', { name: 'Downloading from Google Drive: 50%' });
  await expect(fetching).toBeVisible({ timeout: 10_000 });

  await loadSavedLectures();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lecture Digested™');
  await expect(fetching).toBeVisible();
  fetched();
  await expect(page.getByText('NS EP.10 · 3:00 · transcribed on this computer by the Companion')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('video OLDERVIDEO1')).toHaveCount(0);
});

test('a lecture started with a handout for spelling hints offers that handout to check against without a reload, and the next one started with none offers the newest', async ({ page }) => {
  await connect(page);
  await fakeYouTube(page, { status: 200, json: { title: 'CVS EP.1 Physiology', author_name: 'Academic MDCU82' } });
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    route.fulfill({ json: geminiJson({ segments: [{ start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' }, { start: 600, end: 610, text: 'ต่อไปดู electrolyte แต่ละตัว' }] }), headers: CORS }),
  );
  await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: claudeJson(ANALYSIS), headers: CORS }));
  // Two saved handouts with key terms. The one picked for the lecture is the older, so the newest is not it.
  const handout = (id: string, title: string, createdAt: string, term: string) => ({
    id, kind: 'handout', title, createdAt, done: [],
    source: { id: `src-${id}`, name: `${id}.pdf`, pageCount: 1, pages: [{ page: 1, text: title, landscape: true }] },
    pages: [{ sections: [{ heading: 'Part 1', bullets: [{ text: `Point with [[${term}]].`, contrast: null, pages: [1] }] }], mnemonic: null, lookalike: null, usmle: null, diagram: null, checks: [], acKey: [] }],
  });
  const loadSavedHandouts = await holdDatabase(page, 'synapse-jobs', 'jobs', {
    'h-newer': handout('h-newer', 'A newer handout', '2026-12-07T11:00:00.000Z', 'term one'),
    'h-picked': handout('h-picked', 'The picked handout', '2026-12-07T10:00:00.000Z', 'term two'),
  });
  await page.goto('#/lecture');
  await loadSavedHandouts();
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  await page.getByLabel('Handout, for spelling hints (optional)').selectOption('h-picked');
  await page.getByRole('button', { name: 'Check link' }).click();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });

  await page.getByRole('button', { name: /^Flags/ }).click();
  await expect(page.getByLabel('Handout to check against')).toHaveValue('h-picked');

  // A second lecture on the same screen, started with no handout, is offered the newest one, as a reload offers it.
  await page.getByRole('button', { name: 'New lecture' }).click();
  await page.getByLabel('YouTube link').fill('https://www.youtube.com/watch?v=SECOND0000a');
  await page.getByLabel('Handout, for spelling hints (optional)').selectOption('');
  await page.getByRole('button', { name: 'Check link' }).click();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(page.getByText('video SECOND0000a')).toBeVisible();
  await page.getByRole('button', { name: /^Flags/ }).click();
  await expect(page.getByLabel('Handout to check against')).toHaveValue('h-newer');
});
