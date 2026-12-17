import { readFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { CORS, claudeJson, connect, deckPdf, everShown, geminiJson, holdDatabase, silenceModels, test } from './fixtures.ts';
import { openWebPage } from './web-page.ts';

test.setTimeout(120_000);

const TOKEN = 'github_pat_case_e2e_0123456789';
const SITE = 'https://tutor-ploy.github.io/acute-limb-ischemia-case/';
const CASE_TEXT = 'A 65-year-old man presents with acute cold painful right leg and absent dorsalis pedis pulse.';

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

function caseRoutes(page: Page, contradict: boolean) {
  return Promise.all([
    page.route('https://api.anthropic.com/**', async (route) => {
      const raw = route.request().postData() ?? '';
      if (raw.includes('You find credible web pages')) {
        await route.fulfill({
          json: { id: 'msg_web', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Course files are sufficient.' }], stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 100, output_tokens: 20 } },
          headers: CORS,
        });
        return;
      }
      const reply = raw.includes('Plan the case presentation.') ? PLAN : raw.includes('Write the mechanism flowchart.') ? FLOW : SLIDES[/Write slide ([\w-]+),/.exec(raw)?.[1] ?? 'tap'];
      await route.fulfill({ json: claudeJson(reply), headers: CORS });
    }),
    page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const claims = [...(route.request().postData() ?? '').matchAll(/- claim ([^\s:\\]+)[^:]*: (.*?)(?=\\n|$)/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
      const verdicts = claims.map((c) =>
        contradict && c.id === 'q1.why.0'
          ? { claim: c.id, verdict: 'contradicted', rationale: 'Clarify distal arterial perfusion.', quote: null, fix: '<b>Arterial occlusion</b> abruptly halts distal arterial perfusion.' }
          : { claim: c.id, verdict: 'supported', rationale: 'The cited source supports it.', quote: null, fix: null },
      );
      await route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
    }),
  ]);
}

async function buildCase(page: Page, browser: Parameters<typeof deckPdf>[0], contradict: boolean) {
  await caseRoutes(page, contradict);
  await page.goto('#/case');
  await page.getByLabel('Course or activity').fill('CVS I · Case 4');
  await page.getByLabel('Case text (verbatim)').fill(CASE_TEXT);
  await page.getByLabel('Course files (PDF)').setInputFiles({ name: 'Microcirculation.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByLabel('Target duration in minutes (optional)').fill('5');
  await page.getByRole('button', { name: 'Build the case' }).click();
  await expect(page.locator('.step.done')).toHaveCount(5, { timeout: 60_000 });
}

type Printed = Array<{ name: string; html: string }>;
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __printed?: Printed; document: Document };
      (top.__printed ??= []).push({ name: top.document.title, html: document.documentElement.outerHTML });
    };
  });
const prints = (page: Page) => page.evaluate(() => (window as unknown as { __printed?: Printed }).__printed ?? []);

async function githubRoutes(page: Page, saved = new Map<string, Buffer>()) {
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const reply = (status: number, json: unknown) => route.fulfill({ status, json, headers: CORS });
    if (request.headers()['authorization'] !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    if (pathname === '/user') return reply(200, { login: 'Tutor-Ploy' });
    if (pathname === '/repos/Tutor-Ploy/acute-limb-ischemia-case') return reply(404, { message: 'Not Found' });
    if (pathname === '/user/repos') return reply(201, { name: 'acute-limb-ischemia-case', default_branch: 'main' });
    const file = /^\/repos\/Tutor-Ploy\/acute-limb-ischemia-case\/contents\/(.+)$/.exec(pathname);
    if (file && request.method() === 'GET') return reply(404, { message: 'Not Found' });
    if (file && request.method() === 'PUT') {
      const body = request.postDataJSON() as { content: string };
      saved.set(file[1]!, Buffer.from(body.content, 'base64'));
      return reply(201, { content: { path: file[1] } });
    }
    if (pathname.endsWith('/pages')) return reply(201, {});
    if (pathname.endsWith('/pages/builds/latest')) return reply(200, { status: 'built' });
    return reply(500, { message: 'unexpected call' });
  });
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Add token' }).click();
  await page.getByLabel('GitHub token').fill(TOKEN);
  await page.locator('form', { has: page.getByLabel('GitHub token') }).getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('Signed in as Tutor-Ploy')).toBeVisible();
  return saved;
}

const readCases = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('knowsis-cases');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const all = await new Promise<unknown[]>((resolve, reject) => {
      const req = db.transaction('cases', 'readonly').objectStore('cases').getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return JSON.stringify(all);
  });

test('builds a case, previews student and tutor views, reviews a flag to unlock the gate, and round-trips a Job ZIP', async ({ page, browser }) => {
  await connect(page);
  await buildCase(page, browser, true);

  await expect(page.locator('h1')).toHaveText('Acute limb ischemia');
  await expect(page.getByRole('button', { name: 'Hand-in PDF' })).toBeDisabled();
  // The two web page files stay locked with the PDF, for the same reason.
  const webPages = [page.getByRole('button', { name: 'Download student web page' }), page.getByRole('button', { name: 'Download tutor web page' })];
  for (const web of webPages) {
    await expect(web).toBeDisabled();
    await expect(web).toHaveAttribute('title', 'Printing stays locked until the high-severity flag is approved, edited or rejected.');
  }
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText('Publishing stays locked until the high-severity flag is approved, edited or rejected.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const studentPopup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Preview student deck' }).click();
  const student = await studentPopup;
  await expect(student.locator('#stage h1')).toHaveText('Acute limb ischemia');
  await student.evaluate(() => (window as unknown as { Deck: { go(id: string): void } }).Deck.go('q1'));
  await expect(student.locator('#stage .explain.on')).toHaveCount(0);
  await student.close();

  const tutorPopup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Preview tutor view' }).click();
  const tutor = await tutorPopup;
  await expect(tutor.locator('#stage h1')).toHaveText('Acute limb ischemia');
  await tutor.evaluate(() => (window as unknown as { Deck: { go(id: string): void } }).Deck.go('q1'));
  await expect(tutor.locator('#stage .explain.on')).toContainText('Answer A · Arterial occlusion');
  await expect(tutor.locator('#say')).toContainText('Ask the class for the main mechanism.');
  await tutor.close();

  await page.getByRole('link', { name: 'Review 1 flag' }).click();
  await expect(page.locator('.flag')).toHaveCount(1);
  await page.getByRole('button', { name: 'Approve fix' }).click();
  await expect(page.locator('.flag').first()).toContainText('Approved');
  await expect(page.getByText('Every high-severity flag has a decision, so the case can be published.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.locator('.crumbs').getByRole('link', { name: 'Case presentation' }).click();
  await expect(page.getByRole('button', { name: 'Hand-in PDF' })).toBeEnabled();
  for (const web of webPages) await expect(web).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeEnabled();

  await page.goto('#/library');
  await expect(page.locator('.row', { hasText: 'Acute limb ischemia' })).toContainText('Case · 5 of 5 Stages done · 1 of 1 flags reviewed');
  const dl = page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.knowsis.zip'));
  await page.getByRole('button', { name: 'Export ZIP of Acute limb ischemia' }).click();
  const zipBytes = readFileSync((await (await dl).path())!);

  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('input[type="file"][accept*=".zip"]').setInputFiles({ name: 'case.knowsis.zip', mimeType: 'application/zip', buffer: zipBytes });
  await expect(page.getByRole('status')).toContainText('Imported the case "Acute limb ischemia"');
  await page.locator('.row', { hasText: 'Acute limb ischemia' }).getByRole('link', { name: 'Open' }).click();
  await expect(page.locator('h1')).toHaveText('Acute limb ischemia');
});

test('prints hand-in PDF with open answers and PDF-only personal cover, checks PDF size limit, and publishes with per-slide QR codes', async ({ page, browser }) => {
  await connect(page);
  await recordPrints(page);

  const saved = await githubRoutes(page);

  await buildCase(page, browser, false);

  // Hand-in PDF dialog: enter personal details (PDF cover only), print, verify all talk slides have answers open, check size limit.
  await page.getByRole('button', { name: 'Hand-in PDF' }).click();
  const pdfDialog = page.getByRole('dialog');
  await pdfDialog.getByLabel('Presenter name (PDF cover only)').fill('Somchai Jaidee');
  await pdfDialog.getByLabel('Student ID (PDF cover only)').fill('6430012021');
  await pdfDialog.getByLabel('Group (PDF cover only)').fill('7');
  await pdfDialog.getByRole('button', { name: 'Print hand-in PDF' }).click();

  await expect.poll(async () => (await prints(page)).length).toBe(1);
  const printed = (await prints(page))[0]!;
  expect(printed.name).toBe('acute-limb-ischemia-hand-in');

  const frame = page.frameLocator('iframe[aria-hidden="true"]');
  // Cover + sources + 5 talk slides + refs = 8 pages (bonus recall slide excluded).
  await expect(frame.locator('.pdf-page')).toHaveCount(8);
  await expect(frame.locator('.pdf-page[data-slide="start"] .presenter')).toContainText('Somchai Jaidee');
  await expect(frame.locator('.pdf-page[data-slide="start"] .presenter')).toContainText('6430012021');
  await expect(frame.locator('.pdf-page[data-slide="q1"] .explain.on')).toContainText('Answer A · Arterial occlusion');
  await expect(frame.locator('.pdf-page[data-slide="end"] .cz.on')).toHaveText('arterial occlusion');
  await expect(frame.locator('.pdf-page[data-slide="tr1"] .tracelist')).toContainText('Cold leg');
  expect(await frame.locator('.pdf-page[data-slide="f1"] svg.edges line.e').count()).toBeGreaterThan(0);

  // PDF size-limit check: pass under limit, reject over limit.
  await pdfDialog.getByLabel('Course size limit (MB)').fill('1');
  await pdfDialog.getByLabel('Saved hand-in PDF').setInputFiles({ name: 'hand-in.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% small\n') });
  await expect(pdfDialog.getByRole('status')).toContainText('within the 1 MB course limit');
  await pdfDialog.getByLabel('Saved hand-in PDF').setInputFiles({ name: 'too-big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1.5 * 1024 * 1024, 0x20) });
  await expect(pdfDialog.getByRole('alert')).toContainText('1.50 MB is over the 1 MB course limit');
  await pdfDialog.getByRole('button', { name: 'Close' }).click();

  // The file's address and QR codes point nowhere until the case is published; the notice says so, and stops once it is.
  const qrNotice = page.getByText('The QR codes and the address in the file work once the case is published, so publish before you save it.');
  await expect(qrNotice).toBeVisible();
  // Publish to GitHub Pages behind the gate; New case stays disabled while publishing.
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const pubDialog = page.getByRole('dialog');
  await expect(pubDialog.getByLabel('Repository for this case')).toHaveValue('acute-limb-ischemia-case');

  // Download site ZIP fallback and confirm zero personal details in the ZIP.
  const zipDl = page.waitForEvent('download', (d) => d.suggestedFilename() === 'acute-limb-ischemia-case.zip');
  await pubDialog.getByRole('button', { name: 'Download ZIP' }).click();
  const zipEntries = unzipSync(readFileSync((await (await zipDl).path())!));
  expect(Object.keys(zipEntries).sort()).toEqual(['README.md', 'index.html', 'tutor.html']);
  for (const content of Object.values(zipEntries)) expect(strFromU8(content)).not.toMatch(/Somchai|6430012021/);

  await pubDialog.getByLabel(/I have permission to put it on a public website/).check();
  let releaseSignIn!: () => void;
  const held = new Promise<void>((done) => (releaseSignIn = done));
  await page.route('https://api.github.com/user', async (route) => {
    await held;
    await route.fallback();
  });
  await pubDialog.getByRole('button', { name: 'Publish to GitHub Pages' }).click();
  await expect(pubDialog.getByRole('button', { name: 'Signing in to GitHub…' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New case' })).toBeDisabled();
  releaseSignIn();
  await expect(pubDialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'New case' })).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(SITE);
  await expect(page.getByRole('link', { name: 'tutor view' })).toHaveAttribute('href', `${SITE}tutor.html`);
  await expect(page.getByText('is made from your course files')).toBeVisible();
  await expect(qrNotice).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Share with other students' })).toHaveAttribute('href', `https://github.com/kaopunnawit/knowsis/issues/new?template=share.yml&page-link=${encodeURIComponent(SITE)}`);

  const indexHtml = saved.get('index.html')!.toString('utf8');
  const tutorHtml = saved.get('tutor.html')!.toString('utf8');
  expect(indexHtml).toContain(`window.ALI_BASE = "${SITE}";`);
  expect(indexHtml).toContain('<svg ');
  expect(indexHtml).toContain("window.ALI_PRESENTER = { name: '', id: '', group: '' };");
  expect(indexHtml).not.toMatch(/Somchai|6430012021/);
  expect(tutorHtml).not.toMatch(/Somchai|6430012021/);

  // Saved CaseJob in IndexedDB also holds zero personal details.
  const storedText = await readCases(page);
  expect(storedText).toContain('Acute limb ischemia');
  expect(storedText).not.toMatch(/Somchai|6430012021/);

  // Reloading keeps the published link and per-slide QR SVGs point to the live site.
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(SITE);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('keeps PublishDialog locked while gate is closed and preserves a mid-publish Review edit alongside the published link', async ({ page, browser }) => {
  await connect(page);
  await githubRoutes(page);
  await buildCase(page, browser, true);

  // Even if PublishDialog is opened directly via showModal() while a high-severity flag is open, its actions stay disabled.
  await page.evaluate(() => document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="publish-h"]')?.showModal());
  const lockedDialog = page.locator('dialog[aria-labelledby="publish-h"]');
  await expect.soft(lockedDialog.getByRole('button', { name: 'Download ZIP' })).toBeDisabled();
  await expect.soft(lockedDialog.getByRole('button', { name: 'Download ZIP' })).toHaveAttribute('title', /high-severity flag/);
  await page.evaluate(() => document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="publish-h"]')?.close());

  await page.getByRole('link', { name: 'Review 1 flag' }).click();
  await page.getByRole('button', { name: 'Approve fix' }).click();
  await page.locator('.crumbs').getByRole('link', { name: 'Case presentation' }).click();

  // Start publishing while holding the GitHub request open, then navigate to Review and edit the flag mid-publish.
  let releasePublish!: () => void;
  const held = new Promise<void>((done) => (releasePublish = done));
  await page.route('https://api.github.com/user', async (route) => {
    await held;
    await route.fallback();
  });

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const pubDialog = page.getByRole('dialog');
  await pubDialog.getByLabel(/I have permission to put it on a public website/).check();
  await pubDialog.getByRole('button', { name: 'Publish to GitHub Pages' }).click();
  await expect(pubDialog.getByRole('button', { name: 'Signing in to GitHub…' })).toBeVisible();

  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'See the Review' }).click();
  await expect(page.locator('.flag')).toHaveCount(1);
  const editedText = '<b>Arterial occlusion</b> halts distal perfusion immediately.';
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.locator('#edit-text').fill(editedText);
  await page.getByRole('button', { name: 'Save edit' }).click();
  await expect(page.locator('.flag').first()).toContainText('Edited');

  // Release the in-flight publish and verify both published.url and the mid-publish edit survive in knowsis-cases.
  releasePublish();
  await expect.poll(() => readCases(page), { timeout: 15_000 }).toContain(SITE);
  const stored = await readCases(page);
  expect(stored).toContain(editedText);

  await page.locator('.crumbs').getByRole('link', { name: 'Case presentation' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(SITE);
  await page.getByRole('link', { name: 'See the Review' }).click();
  await expect(page.locator('.flag').first()).toContainText('Edited');
  await expect(page.locator('.flag').first()).toContainText('Arterial occlusion halts distal perfusion immediately.');
});

test('a case started before the saved cases have loaded stays open when they load', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  const loadSavedCases = await holdDatabase(page, 'knowsis-cases', 'cases');
  await page.goto('#/case');
  await page.getByLabel('Course or activity').fill('CVS I · Case 4');
  await page.getByLabel('Case text (verbatim)').fill(CASE_TEXT);
  await page.getByLabel('Course files (PDF)').setInputFiles({ name: 'Microcirculation.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Build the case' }).click();
  const stages = page.getByRole('heading', { name: 'Stages', exact: true });
  await expect(stages).toBeVisible({ timeout: 60_000 });

  await loadSavedCases();
  await expect(stages).toBeVisible();
  await expect(page.getByRole('button', { name: 'Build the case' })).toHaveCount(0);
});

test('a case still being read when the saved cases load keeps its form on screen, then opens', async ({ page, browser }) => {
  await connect(page);
  await silenceModels(page);
  const source = { id: 'f1', name: 'Heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] };
  const older = { id: 'c-older', kind: 'case', createdAt: '2026-01-01T00:00:00.000Z', course: 'An older case', text: 'A case.', sources: [source], done: [] };
  const loadSavedCases = await holdDatabase(page, 'knowsis-cases', 'cases', { [older.id]: older });
  const storePages = await holdDatabase(page, 'synapse-files', 'files');
  await page.goto('#/case');
  await page.getByLabel('Course or activity').fill('CVS I · Case 4');
  await page.getByLabel('Case text (verbatim)').fill(CASE_TEXT);
  await page.getByLabel('Course files (PDF)').setInputFiles({ name: 'Microcirculation.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  const build = page.getByRole('button', { name: 'Build the case' });
  await build.click();
  await expect(build).toBeDisabled();

  await loadSavedCases();
  await expect(build).toBeDisabled();
  await expect(page.getByRole('main').getByText('An older case')).toHaveCount(0);
  await storePages();
  await expect(page.getByRole('heading', { name: 'Stages', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('main').getByText('CVS I · Case 4', { exact: true })).toBeVisible();
});

const olderCase = {
  id: 'c-older', kind: 'case', createdAt: '2026-01-01T00:00:00.000Z', course: 'An older case', text: 'A case.', done: [],
  sources: [{ id: 'f1', name: 'Heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] }],
};

test('a case form filled before the saved cases have loaded stays when they load', async ({ page, browser }) => {
  await connect(page);
  const olderShown = await everShown(page, 'An older case');
  const loadSavedCases = await holdDatabase(page, 'knowsis-cases', 'cases', { [olderCase.id]: olderCase });
  await page.goto('#/case');
  await page.getByLabel('Course or activity').fill('CVS I · Case 4');
  await page.getByLabel('Case text (verbatim)').fill(CASE_TEXT);
  await page.getByLabel('Course files (PDF)').setInputFiles({ name: 'Microcirculation.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });

  await loadSavedCases();
  await expect(page.getByLabel('Course or activity')).toHaveValue('CVS I · Case 4');
  await expect(page.getByRole('button', { name: 'Build the case' })).toBeEnabled();
  expect(await olderShown()).toBe(false);
});

test('a target duration typed before the saved cases have loaded stays when they load', async ({ page }) => {
  await connect(page);
  const olderShown = await everShown(page, 'An older case');
  const loadSavedCases = await holdDatabase(page, 'knowsis-cases', 'cases', { [olderCase.id]: olderCase });
  await page.goto('#/case');
  await page.getByLabel('Target duration in minutes (optional)').fill('7');

  await loadSavedCases();
  await expect(page.getByLabel('Target duration in minutes (optional)')).toHaveValue('7');
  expect(await olderShown()).toBe(false);
});

test('a course file picked before the saved cases have loaded stays when they load', async ({ page, browser }) => {
  await connect(page);
  const olderShown = await everShown(page, 'An older case');
  const loadSavedCases = await holdDatabase(page, 'knowsis-cases', 'cases', { [olderCase.id]: olderCase });
  await page.goto('#/case');
  const files = page.getByLabel('Course files (PDF)');
  await files.setInputFiles({ name: 'Microcirculation.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });

  await loadSavedCases();
  await expect(files).toHaveValue(/Microcirculation\.pdf$/);
  expect(await olderShown()).toBe(false);
});

test('downloads the student and the tutor case as one web page file each, which open from disk with every slide', async ({ page, browser }) => {
  await connect(page);
  await buildCase(page, browser, false);
  await expect(page.getByText('is made from your course files')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const [studentFile] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download student web page' }).click()]);
  const [tutorFile] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download tutor web page' }).click()]);
  expect([studentFile.suggestedFilename(), tutorFile.suggestedFilename()]).toEqual(['acute-limb-ischemia-case.html', 'acute-limb-ischemia-case-tutor.html']);

  const { page: student } = await openWebPage(studentFile, browser);
  await expect(student.locator('#stage h1')).toHaveText('Acute limb ischemia');
  await student.evaluate(() => (window as unknown as { Deck: { go(id: string): void } }).Deck.go('q1'));
  await expect(student.locator('#stage .explain.on')).toHaveCount(0);
  await student.close();

  const { page: tutor } = await openWebPage(tutorFile, browser);
  await expect(tutor.locator('#stage h1')).toHaveText('Acute limb ischemia');
  await tutor.evaluate(() => (window as unknown as { Deck: { go(id: string): void } }).Deck.go('q1'));
  await expect(tutor.locator('#stage .explain.on')).toContainText('Answer A · Arterial occlusion');
  await expect(tutor.locator('#say')).toContainText('Ask the class for the main mechanism.');
  await tutor.close();

  // A double click on either button saves one file, as it does on the deck, the spot test and the handout.
  for (const name of ['Download student web page', 'Download tutor web page']) {
    const saved: string[] = [];
    const count = (download: { suggestedFilename(): string }) => saved.push(download.suggestedFilename());
    page.on('download', count);
    await page.getByRole('button', { name }).dblclick();
    await page.waitForTimeout(1500);
    page.off('download', count);
    expect(saved, name).toHaveLength(1);
    await expect(page.getByRole('button', { name })).toBeEnabled();
  }
});
