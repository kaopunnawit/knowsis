import { expect } from '@playwright/test';
import { CORS, DECK, anthropicRouter, connect, deckPdf, geminiRouter, test } from './fixtures.ts';

test.setTimeout(90_000);

const TOKEN = 'github_pat_e2e_0123456789';
const PAGE = 'https://tutor-ploy.github.io/cvs-handouts/heme-metabolism-handout.html';
const DRIVE = 'https://drive.google.com/drive/folders/heme-block';

test('publishes the reviewed study page to GitHub Pages with QR codes on its cover', async ({ page, browser }) => {
  await connect(page);
  await page.route('https://generativelanguage.googleapis.com/**', geminiRouter(DECK));
  await page.route('https://api.anthropic.com/**', anthropicRouter({ 2: 'Lead inhibits [[⟨ALA synthase⟩]] (contradict).' }));

  // A stand-in GitHub: no repository yet, then Pages builds at once.
  const saved = new Map<string, string>();
  const calls: string[] = [];
  let refuse = true;
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    calls.push(`${request.method()} ${pathname}`);
    const reply = (status: number, json: unknown) => route.fulfill({ status, json, headers: CORS });
    if (request.headers()['authorization'] !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    if (pathname === '/user') return reply(200, { login: 'Tutor-Ploy' });
    if (pathname === '/repos/Tutor-Ploy/cvs-handouts') return reply(404, { message: 'Not Found' });
    if (pathname === '/user/repos' && refuse) return reply(403, { message: 'Resource not accessible by personal access token' });
    if (pathname === '/user/repos') return reply(201, { name: 'cvs-handouts', default_branch: 'main' });
    const file = /^\/repos\/Tutor-Ploy\/cvs-handouts\/contents\/(.+)$/.exec(pathname);
    if (file && request.method() === 'GET') return reply(404, { message: 'Not Found' });
    if (file && request.method() === 'PUT') {
      const body = request.postDataJSON() as { content: string; branch: string };
      expect(body.branch).toBe('main');
      saved.set(file[1]!, Buffer.from(body.content, 'base64').toString('utf8'));
      return reply(201, { content: { path: file[1] } });
    }
    if (pathname.endsWith('/pages')) return reply(201, {});
    if (pathname.endsWith('/pages/builds/latest')) return reply(200, { status: 'built' });
    return reply(500, { message: 'unexpected call' });
  });
  const leaks: string[] = [];
  const toGitHub: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('https://api.github.com/') && JSON.stringify(r.headers()).includes(TOKEN)) leaks.push(r.url());
    if (new URL(r.url()).hostname === 'github.com') toGitHub.push(r.url());
  });

  // The token goes in once, on the Connections screen.
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Add token' }).click();
  await page.getByLabel('GitHub token').fill(TOKEN);
  await page.locator('form', { has: page.getByLabel('GitHub token') }).getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('Signed in as Tutor-Ploy')).toBeVisible();

  await page.goto('#/handout');
  await page.getByLabel('Subject block').selectOption('cvs');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await page.getByRole('link', { name: 'Review 1 flag' }).click({ timeout: 60_000 });
  await expect(page.getByText('1 flag, 1 still to review.')).toBeVisible();
  // The Review screen listens for A, E and R once it has picked the first Flag.
  await expect(page.locator('.flag').first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Repository for this subject block')).toHaveValue('cvs-handouts');
  await dialog.getByLabel('Google Drive folder of the block (optional)').fill(DRIVE);
  const publish = dialog.getByRole('button', { name: 'Publish to GitHub Pages' });
  await expect(publish).toBeDisabled();
  await dialog.getByLabel(/I have permission to put them on a public website/).check();
  // A failed publish keeps the dialog open with the error.
  await publish.click();
  await expect(dialog.getByRole('alert')).toContainText('This token may not do that.');
  // Nothing is up yet, so there is no page to offer to share.
  await expect(page.getByRole('status').filter({ hasText: 'Want other students to find it?' })).toHaveCount(0);
  refuse = false;
  calls.length = 0;
  await publish.click();

  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(PAGE);
  expect(calls).toEqual([
    'GET /user',
    'GET /repos/Tutor-Ploy/cvs-handouts',
    'POST /user/repos',
    'GET /repos/Tutor-Ploy/cvs-handouts/contents/heme-metabolism-handout.html',
    'PUT /repos/Tutor-Ploy/cvs-handouts/contents/heme-metabolism-handout.html',
    'GET /repos/Tutor-Ploy/cvs-handouts/contents/heme-metabolism-fact-check.md',
    'PUT /repos/Tutor-Ploy/cvs-handouts/contents/heme-metabolism-fact-check.md',
    'POST /repos/Tutor-Ploy/cvs-handouts/pages',
    'GET /repos/Tutor-Ploy/cvs-handouts/pages/builds/latest',
  ]);
  const html = saved.get('heme-metabolism-handout.html')!;
  expect(html).toContain('Reveal next');
  expect(html).toContain(`<a href="${PAGE}"><svg`);
  expect(html).toContain(`<a href="${DRIVE}"><svg`);
  expect(saved.get('heme-metabolism-fact-check.md')).toContain('Publish gate: open.');

  await expect(dialog).toBeHidden();
  // The page is up, so the Studio offers to share it: GitHub's new-issue form for this repository, with the page link filled and nothing sent from here.
  const offer = page.getByRole('status').filter({ hasText: 'Want other students to find it?' });
  const share = offer.getByRole('link', { name: 'Share with other students' });
  await expect(share).toHaveAttribute('href', `https://github.com/kaopunnawit/knowsis/issues/new?template=share.yml&page-link=${encodeURIComponent(PAGE)}`);
  await expect(share).toHaveAttribute('target', '_blank');
  await expect(share).toHaveAttribute('rel', /\bnoopener\b/);
  expect(toGitHub).toEqual([]);
  await offer.getByRole('button', { name: 'Not now' }).click();
  await expect(offer).toHaveCount(0);
  // The printed handout keeps the codes: the preview's cover now has both.
  await expect(page.frameLocator('iframe.preview').locator('.cover .qr a')).toHaveCount(2);
  expect(leaks).toEqual([]);
});
