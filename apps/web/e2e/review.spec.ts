import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { CORS, DECK, anthropicRouter, connect, deckPdf, geminiJson, geminiRouter, openMenu, test } from './fixtures.ts';
import { openWebPage, picturesLoaded } from './web-page.ts';

test.setTimeout(90_000);

test('reviews flags by keyboard, re-renders the page and unlocks publishing', async ({ page, browser }) => {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter({
    2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).',
    3: 'Barbiturates induce [[ALAS2]] in the liver (unsupported-claim).',
  }));

  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await page.getByRole('link', { name: 'Review 2 flags' }).click({ timeout: 60_000 });

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heme metabolism');
  await expect(page.getByRole('status').filter({ hasText: 'Publishing stays locked until the high-severity flag is approved, edited or rejected.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeDisabled();

  // The high flag comes first, with the verifier's rationale and its suggested fix.
  const flags = page.locator('.flag');
  await expect(flags.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(flags.first()).toContainText('Contradicted');
  await expect(page.getByText('The cited page says the opposite.')).toBeVisible();
  await expect(page.getByText('The corrected wording from the page.')).toBeVisible();
  await expect(page.getByAltText('Lecture page 4')).toBeVisible();

  await page.getByLabel('Your name, for the review log').fill('Tutor Ploy');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('e');
  await page.getByLabel('Your wording').fill('Lead inhibits [[⟨ALA dehydratase⟩]] and ⟨ferrochelatase⟩.');
  // Choosing another flag drops the edit, so it cannot be saved there.
  await flags.nth(1).click();
  await expect(page.getByLabel('Your wording')).toHaveCount(0);
  await flags.first().click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Your wording').fill('Lead inhibits [[⟨ALA dehydratase⟩]] and ⟨ferrochelatase⟩.');
  await page.getByRole('button', { name: 'Save edit' }).click();

  const handoutPage = page.frameLocator('iframe.preview').locator('section.page').nth(2);
  await expect(handoutPage).toContainText('Lead inhibits ⟨ALA dehydratase⟩ and ⟨ferrochelatase⟩.');
  await expect(handoutPage.locator('.k', { hasText: '⟨ALA dehydratase⟩' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeEnabled();

  // J moved to the next open flag; R rejects it.
  await expect(flags.filter({ hasText: 'Unsupported' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('r');
  await expect(flags.filter({ hasText: 'Rejected' })).toHaveCount(1);
  await expect(flags.filter({ hasText: 'Edited' })).toHaveCount(1);

  const downloads: string[] = [];
  page.on('download', async (d) => downloads.push(readFileSync((await d.path())!, 'utf8')));
  const report = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  const md = readFileSync((await (await report).path())!, 'utf8');
  expect(md).toContain('Publish gate: open.');
  expect(md).toMatch(/\| high \| contradicted \| Topic 2, “Part 2” \| .* \| Edited \| Tutor Ploy \|/);
  expect(md).toMatch(/\| medium \| unsupported \| Topic 3, “Part 3” \| .* \| Rejected the flag \| Tutor Ploy \|/);

  // The Job file holds the Job and the page images its fact-check reads, for the evals harness.
  const jobDownload = page.waitForEvent('download', (d) => d.suggestedFilename() === 'heme-metabolism.job.json');
  await page.getByRole('button', { name: 'Job file' }).click();
  const jobPath = test.info().outputPath('heme-metabolism.job.json');
  await (await jobDownload).saveAs(jobPath);
  const saved = JSON.parse(readFileSync(jobPath, 'utf8'));
  expect(saved.version).toBe(1);
  expect(saved.job.reviews.map((r: { decision: string }) => r.decision)).toEqual(['edit', 'reject']);
  expect(Object.keys(saved.images)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  expect(Object.values(saved.images).every((b) => String(b).startsWith('/9j/'))).toBe(true);

  // Without a GitHub token, Publish offers the ZIP: the study page, the report and the steps to publish them by hand.
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('add a GitHub token in AI connections');
  const zipDownload = page.waitForEvent('download', (d) => d.suggestedFilename() === 'heme-metabolism-handout.zip');
  await page.getByRole('button', { name: 'Download ZIP' }).click();
  const files = unzipSync(readFileSync((await (await zipDownload).path())!));
  expect(Object.keys(files).sort()).toEqual(['README.md', 'heme-metabolism-fact-check.md', 'heme-metabolism-handout.html']);
  expect(strFromU8(files['README.md']!)).toContain('Deploy from a branch');
  const html = strFromU8(files['heme-metabolism-handout.html']!);
  await page.getByRole('button', { name: 'Close' }).click();
  expect(html).toContain('Reveal next');
  expect(html).toContain('Lead inhibits <span class="k">⟨ALA dehydratase⟩</span> and ⟨ferrochelatase⟩.');
  expect(html).toContain('src="data:image/jpeg;base64,');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a flag from a code check gives its own reason, not the verifier’s', async ({ page, browser }) => {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter());
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  // The verifier supports this line, and a code check flags the same line.
  await page.evaluate(async () => {
    const { listJobs, saveJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const job = (await listJobs())[0];
    const { claimId } = job.verdicts.find((v: { verdict: string }) => v.verdict === 'supported');
    await saveJob({ ...job, flags: [{ id: `flag-dose-${claimId}`, origin: 'rule', severity: 'high', kind: 'uncertain', message: 'Topic 1: gives a drug dose.', claimId }] });
  });
  await page.goto('#/review');
  await expect(page.getByRole('heading', { name: 'Code check' })).toBeVisible();
  await expect(page.getByText('Topic 1: gives a drug dose.')).toBeVisible();
  await expect(page.getByText('The cited page states it.')).toHaveCount(0);
});

test('a claim the verifier leaves out twice is checked by no model on the Handout screen, the Review panel and the report (#245)', async ({ page, browser }) => {
  await connect(page);
  const gemini = geminiRouter(DECK);
  const asked: string[] = [];
  // The verifier answers every claim but one, the line of topic 2's page, each time it is asked.
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    if (!raw.includes('Return one verdict for every claim')) return gemini(route);
    const ids = [...raw.matchAll(/- claim ([\w.-]+)/g)].map((m) => m[1]!);
    asked.push(...ids);
    const verdicts = ids.filter((id) => id !== 't2.s1.b1').map((claim) => ({ claim, verdict: 'supported', rationale: 'The cited page states it.', quote: null, fix: null }));
    return route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', anthropicRouter());
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  const review = page.getByRole('link', { name: 'Review 1 flag', exact: true });
  await expect(review).toBeVisible({ timeout: 60_000 });
  expect(asked.filter((id) => id === 't2.s1.b1')).toHaveLength(2);
  const checked = new Set(asked).size - 1;

  await expect(page.locator('.steps .d', { hasText: 'claims checked' })).toHaveText(`${checked} claims checked; 1 not checked by any model; 1 Flag to review`);
  const factcheck = page.locator('.row', { hasText: 'Fact-check' });
  await expect(factcheck).toContainText(`${checked} claims checked blind by google:gemini-4-carbon: ${checked} supported`);
  await expect(factcheck).toContainText('1 claim not checked by any model.');
  await expect(factcheck).toContainText('1 Flag, 1 still to review (1 high).');

  await review.click();
  await expect(page.getByRole('heading', { name: 'Not checked by any model' })).toBeVisible();
  await expect(page.getByText('The verifier returned no verdict for this claim.')).toBeVisible();
  await expect(page.getByText('Checked blind')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  const report = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  const md = readFileSync((await (await report).path())!, 'utf8');
  expect(md).toContain(`Claims checked: ${checked}. Supported ${checked}, contradicted 0, unsupported 0, uncertain 0.`);
  expect(md).toContain('Not checked by any model: 1. A person must review its Flag.');
  expect(md).toContain('Publish gate: closed (1 high-severity Flag without a Review).');
});

test('a handout saved before #245 with a medium Flag for a claim the verifier left out stays locked until a person reviews it', async ({ page, browser }) => {
  await connect(page);
  const gemini = geminiRouter(DECK);
  // The verifier answers every claim but one, the line of topic 2's page, each time it is asked.
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    if (!raw.includes('Return one verdict for every claim')) return gemini(route);
    const ids = [...raw.matchAll(/- claim ([\w.-]+)/g)].map((m) => m[1]!);
    const verdicts = ids.filter((id) => id !== 't2.s1.b1').map((claim) => ({ claim, verdict: 'supported', rationale: 'The cited page states it.', quote: null, fix: null }));
    return route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
  });
  await page.route('https://api.anthropic.com/**', anthropicRouter());
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('link', { name: 'Review 1 flag', exact: true })).toBeVisible({ timeout: 60_000 });
  // What code before #245 saved: the same stand-in Verdict, its Flag medium.
  await page.evaluate(async () => {
    const { listJobs, saveJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const job = (await listJobs())[0];
    await saveJob({ ...job, flags: job.flags.map((f: { claimId?: string }) => (f.claimId === 't2.s1.b1' ? { ...f, severity: 'medium' } : f)) });
  });
  await page.reload();

  await expect(page.locator('.row', { hasText: 'Fact-check' })).toContainText('1 Flag, 1 still to review (1 high).');
  await page.getByRole('link', { name: 'Review 1 flag', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Not checked by any model' })).toBeVisible();
  await expect(page.locator('.sev')).toHaveText(['high', 'high']);
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeDisabled();
  const report = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  expect(readFileSync((await (await report).path())!, 'utf8')).toContain('Publish gate: closed (1 high-severity Flag without a Review).');

  await page.getByLabel('Your name, for the review log').fill('Tutor Ploy');
  await page.getByRole('button', { name: 'Approve as is' }).click();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeEnabled();
});

test('a handout whose fact-check stopped can be neither printed nor published', async ({ page, browser }) => {
  await connect(page);
  const gemini = geminiRouter(DECK);
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    (route.request().postData() ?? '').includes('Return one verdict for every claim') ? route.fulfill({ status: 400, json: { error: { code: 400, message: 'Down.', status: 'INVALID_ARGUMENT' } }, headers: CORS }) : gemini(route),
  );
  await page.route('https://api.anthropic.com/**', anthropicRouter());
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('alert')).toHaveText('Google Gemini returned an error (400).', { timeout: 60_000 });
  await expect(page.locator('.step.done')).toHaveCount(5);

  await page.getByRole('button', { name: 'Preview pages' }).click();
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toHaveAttribute('title', 'Printing waits for the fact-check.');
  await expect(page.getByRole('button', { name: 'Download web page' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download web page' })).toHaveAttribute('title', 'Printing waits for the fact-check.');

  const id = await page.evaluate(async () => (await (await import(/* @vite-ignore */ '/knowsis/src/jobs.ts')).listJobs())[0].id);
  await page.goto(`#/review?job=${id}`);
  await expect(page.getByRole('status').filter({ hasText: 'Publishing waits for the fact-check.' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print to PDF' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download web page' })).toBeDisabled();
});

test('the sidebar opens the newest handout that still has a flag to review', async ({ page, browser }) => {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).' }));
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  const reviewNewest = page.getByRole('link', { name: 'Review 1 flag', exact: true });
  await expect(reviewNewest).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('1 Flag, 1 still to review (1 high).')).toBeVisible();
  // An older handout whose flag nobody has reviewed yet.
  await page.evaluate(async () => {
    const { listJobs, saveJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const job = (await listJobs())[0];
    await saveJob({ ...job, id: 'older', createdAt: '2026-01-01T00:00:00.000Z', plan: { ...job.plan, lecture: { ...job.plan.lecture, title: 'Older lecture' } } });
  });
  const heading = page.getByRole('heading', { level: 1 });
  const savedReviews = () => page.evaluate(async () => {
    const { listJobs } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    return (await listJobs()).flatMap((j: { reviews: unknown[] }) => j.reviews).length;
  });
  const approve = async (total: number) => {
    await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('a');
    await expect.poll(savedReviews).toBe(total);
  };

  await reviewNewest.click();
  await expect(heading).toHaveText('Heme metabolism');
  await approve(1);
  // From a Review screen that is already open, by its bare address (the menu no longer lists Review), and from a fresh one.
  await page.goto('#/review');
  await expect(heading).toHaveText('Older lecture');
  await page.reload();
  await expect(heading).toHaveText('Older lecture');
  await approve(2);

  // With nothing left to review anywhere, it opens the newest handout with flags.
  await page.reload();
  await expect(heading).toHaveText('Heme metabolism');
});

test('a handout with no topic plan yet, opened at its own Review address, says there is no handout to review (#369)', async ({ page }) => {
  await connect(page);
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  // As the Studio saves a handout before its plan Stage has run.
  await page.evaluate(async () => {
    const store = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const source = { id: 'h-noplan1', name: 'Heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] };
    for (const key of ['pdf:h-noplan1', 'view:h-noplan1:1', 'full:h-noplan1:1', 'pdf:h-noplan2', 'view:h-noplan2:1', 'full:h-noplan2:1']) await store.putFile(key, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    await store.saveJob({ id: 'h-noplan1', kind: 'handout', title: 'Heme', createdAt: '2026-12-08T10:00:00.000Z', done: [], source });
    // And one whose slide numbers are read but whose plan Stage has not run: it has no plan to draw from either.
    const numbering = { source: 'slides', labels: { 1: '1' }, unreadable: [], doubts: [] };
    await store.saveJob({ id: 'h-noplan2', kind: 'handout', title: 'Bilirubin', createdAt: '2026-12-08T10:00:00.000Z', done: ['inventory'], source: { ...source, id: 'h-noplan2' }, numbering });
  });

  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('#/review?job=h-noplan2');
  await expect(page.getByText('“Bilirubin” has no topic plan yet, so there is no handout to draw or review. Its Flags appear here after its fact-check.')).toBeVisible();

  await page.goto('#/review?job=h-noplan1');
  // The screen shows its empty state, headed Review, until the Job is read, so the sentence is waited for first.
  await expect(page.getByText('“Heme” has no topic plan yet, so there is no handout to draw or review. Its Flags appear here after its fact-check.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review');
  await expect(page.getByText('This handout has no flags.')).toHaveCount(0);
  await page.getByRole('link', { name: 'Go to Handout ProMax™' }).click();
  await expect(page).toHaveURL(/#\/handout\?job=h-noplan1$/);
  expect(errors).toEqual([]);
});

test('downloads the handout as a web page from the Review, once the high-severity flag has a decision', async ({ page, browser }) => {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).' }));
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await page.getByRole('link', { name: 'Review 1 flag' }).click({ timeout: 60_000 });

  // The handout screen has a button of the same name, locked for its own reason; assert only once the Review has loaded its flag.
  await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
  const web = page.getByRole('button', { name: 'Download web page' });
  await expect(web).toBeDisabled();
  await expect(web).toHaveAttribute('title', 'Publishing stays locked until the high-severity flag is approved, edited or rejected.');
  await expect(page.getByText('holds the lecturers’ slides')).toBeVisible();
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await expect(web).toBeEnabled();

  const [download] = await Promise.all([page.waitForEvent('download'), web.click()]);
  expect(download.suggestedFilename()).toBe('heme-metabolism-handout.html');
  const { page: opened } = await openWebPage(download, browser);
  await expect(opened.locator('section.page')).toHaveCount(5);
  expect(await picturesLoaded(opened)).toBe(true);
  await opened.close();
});
