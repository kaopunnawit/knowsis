import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type FrameLocator, type Locator, type Page, expect } from '@playwright/test';
import { unzipSync } from 'fflate';
import { CORS, claudeJson } from '../e2e/fixtures.ts';
import { test } from './shots.ts';

// The Playground (/playground) as the live site serves it. The coder's replies are the ones apps/web/e2e/playground.spec.ts
// records: a counter page about cranial nerves, its revision, a broken script, and the three.js maze. The four templates are
// the Studio's own (prompts/playground). Nothing here is written by a model, and no GitHub call leaves the capture.
test.setTimeout(240_000);

// The preview is a frame of its own origin, which Chrome draws in a process of its own. With the twice-the-pixels screen that
// the config emulates, that frame is laid out at half its size and a click made from outside lands beside its button (a
// template's game is drawn in a quarter of the preview). So this file lays the page out at 1280x720 on a one-pixel screen and
// takes each picture at twice the scale through the browser's own screenshot call, which is as sharp and the same size.
test.use({ deviceScaleFactor: 1 });

const SCREENS = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/pitch/screens');
async function shot(page: Page, name: string, options: { of?: Locator; fullPage?: boolean } = {}) {
  if (!/^[a-z0-9-]+\/[0-9]{2}-[a-z0-9-]+$/.test(name)) throw new Error(`"${name}" is not <folder>/<nn>-<name> in lower case.`);
  const path = resolve(SCREENS, `${name}.png`);
  mkdirSync(dirname(path), { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  if (options.of) await options.of.scrollIntoViewIfNeeded();
  const box = options.of ? await options.of.boundingBox() : undefined;
  const at = await page.evaluate(() => ({ x: scrollX, y: scrollY, w: innerWidth, h: innerHeight, whole: Math.max(document.documentElement.scrollHeight, innerHeight) }));
  const clip = box
    ? { x: box.x + at.x, y: box.y + at.y, width: box.width, height: box.height }
    : options.fullPage ? { x: 0, y: 0, width: at.w, height: at.whole } : { x: at.x, y: at.y, width: at.w, height: at.h };
  const session = await page.context().newCDPSession(page);
  const { data } = await session.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...clip, scale: 2 } });
  await session.detach();
  writeFileSync(path, Buffer.from(data, 'base64'));
}

interface Reply { write: Array<{ path: string; content: string }>; remove?: string[]; libraries?: string[]; summary: string }

const page1 = (body: string, script = 'app.js') => `<!doctype html><html><head><meta charset="utf-8"><title>Site</title><link rel="stylesheet" href="style.css"></head><body>${body}<script ${script.endsWith('main.js') ? 'type="module" ' : ''}src="${script}"></script></body></html>`;
const COUNTER_JS = "let n = 0; const b = document.getElementById('count'); b.onclick = () => { b.textContent = 'Count ' + ++n; };";
const counter = (heading: string): Reply['write'] => [
  { path: 'index.html', content: page1(`<h1>${heading}</h1><button id="count">Count 0</button>`) },
  { path: 'style.css', content: 'body { font-family: sans-serif; } h1 { color: rgb(163, 38, 28); }' },
  { path: 'app.js', content: COUNTER_JS },
];
const MAZE = [
  { path: 'index.html', content: '<!doctype html><html><head><title>Maze</title><link rel="stylesheet" href="style.css"></head><body><h1>Labyrinth ท่อน้ำดี</h1><p id="out"></p><script type="module" src="main.js"></script></body></html>' },
  { path: 'style.css', content: 'body { font-family: sans-serif; margin: 12px; } h1 { color: rgb(163, 38, 28); }' },
  { path: 'main.js', content: `import * as THREE from 'three';
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
camera.position.z = 5;
camera.updateMatrixWorld();
document.getElementById('out').textContent = 'three r' + THREE.REVISION + ' x=' + new THREE.Vector3(1, 1, 0).project(camera).x.toFixed(3);` },
];
const BROKEN = `setTimeout(() => { throw new Error('boom from the preview'); }, 50);
console.error('score is NaN');
Promise.reject(new Error('lost promise'));`;

/** What the coder answers to each message. A message of `hold` waits until `answer()`, and each request is kept for the capture to read. */
const REPLIES: Array<[string, Reply]> = [
  ['counts taps, titled Cranial nerves', { write: counter('Cranial nerves'), summary: 'Made a counter page about cranial nerves.' }],
  ['heading say revised', { write: [{ path: 'index.html', content: page1('<h1>Cranial nerves, revised</h1><button id="count">Count 0</button>') }], summary: 'Changed the heading.' }],
  ['A scoreboard', { write: [{ path: 'index.html', content: page1('<h1 id="state">broken</h1>') }, { path: 'style.css', content: '' }, { path: 'app.js', content: BROKEN }], summary: 'First try.' }],
  ['Fix the errors', { write: [{ path: 'app.js', content: "document.getElementById('state').textContent = 'fixed';" }], summary: 'Fixed the errors.' }],
  ['A maze with a ball', { write: MAZE, libraries: ['three'], summary: 'Made a maze.' }],
];

async function coder(page: Page) {
  const bodies: string[] = [];
  const held: Array<() => void> = [];
  let hold = false;
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    bodies.push(raw);
    if (hold) await new Promise<void>((go) => held.push(go));
    // A request carries the earlier messages too, so the newest message decides.
    const reply = REPLIES.map(([ask, r]) => [raw.lastIndexOf(ask), r] as const).filter(([at]) => at >= 0).sort((a, b) => b[0] - a[0])[0]?.[1];
    await (reply
      ? route.fulfill({ json: claudeJson({ remove: [], libraries: [], ...reply }), headers: CORS })
      : route.fulfill({ status: 500, json: { error: 'no recorded reply' }, headers: CORS })).catch(() => undefined);
  });
  return {
    bodies,
    /** From now on each request waits for `answer`. */
    holding(on: boolean) {
      hold = on;
    },
    async arrived(count: number) {
      await expect.poll(() => held.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(count);
    },
    answer() {
      for (const go of held.splice(0)) go();
    },
  };
}

/** Keys as fixtures.ts's `connect` sets them, and the GitHub token the Publish dialog needs: not in the sandboxed preview's frame, which has no storage to read. */
const connectHere = (page: Page, github = false) =>
  page.addInitScript((token) => {
    if (window !== window.top) return;
    if (!localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'best' }));
    if (!localStorage.getItem('synapse.connections')) {
      localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } }));
    }
    if (token) localStorage.setItem('synapse.github', token);
  }, github ? 'github_pat_pitch_0123456789' : '');

const TOKEN = 'github_pat_pitch_0123456789';
const frameOf = (page: Page): FrameLocator => page.frameLocator('iframe[title="Site preview"]');
/**
 * A tap on something inside the sandboxed preview. The preview is a frame of its own origin, which Chrome draws in its own
 * process; at twice the pixels a mouse click made from outside lands beside the button there, so the page is asked to click it.
 */
const tap = (target: Locator) => target.evaluate((el) => (el as HTMLElement).click());
const top = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));
const centre = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
const settle = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const box = (page: Page) => page.getByLabel('Describe the site or the change');

async function ask(page: Page, text: string) {
  await box(page).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
}

test('The empty Playground and its four templates', async ({ page }) => {
  await connectHere(page);
  await coder(page);
  await page.goto('#/playground');
  await expect(page.getByRole('heading', { name: 'Or start from a template' })).toBeVisible();
  await expect(page.getByText('The site appears here as soon as the coder has written it.')).toBeVisible();
  await settle(page);
  await shot(page, 'playground/01-empty');
  await shot(page, 'playground/02-empty-whole-page', { fullPage: true });
  await shot(page, 'playground/03-templates', { of: page.locator('section[aria-labelledby="gallery-h"]') });
  await expect(page.locator('.errors')).toHaveCount(0);
});

test('A described site: the coder turn running with Stop, a stopped turn, the site in the sandbox, a second turn that changes it', async ({ page }) => {
  await connectHere(page);
  const c = await coder(page);
  await page.goto('#/playground');
  await expect(page.getByRole('heading', { name: 'Or start from a template' })).toBeVisible();

  await box(page).fill('A page that counts taps, titled Cranial nerves');
  await shot(page, 'playground/10-description-typed');

  // The coder's answer is held, so the picture shows the turn in flight: Send says it is writing, and Stop is the only button.
  c.holding(true);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('button', { name: 'Writing the site…' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop the coder' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause the coder' })).toHaveCount(0);
  await c.arrived(1);
  await shot(page, 'playground/11-coder-turn-running-with-stop');
  await shot(page, 'playground/12-coder-turn-running-whole-page', { fullPage: true });

  await page.getByRole('button', { name: 'Stop the coder' }).click();
  const said = page.getByRole('status').filter({ hasText: /^Stopped/ });
  await expect(said).toHaveText('Stopped. The coder’s reply is dropped, and the site and the chat are as they were.');
  await expect(said).toBeFocused();
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(box(page)).toHaveValue('A page that counts taps, titled Cranial nerves');
  await shot(page, 'playground/13-coder-turn-stopped');
  c.answer();
  c.holding(false);

  // The same words sent again are written as any other turn.
  await page.getByRole('button', { name: 'Send' }).click();
  const site = frameOf(page);
  await expect(site.getByRole('heading', { name: 'Cranial nerves' })).toBeVisible();
  await expect(page.locator('.turns')).toContainText('Made a counter page about cranial nerves.');
  await expect(page.locator('.rows .path')).toHaveText(['index.html', 'style.css', 'app.js']);
  await expect(site.getByRole('heading')).toHaveCSS('color', 'rgb(163, 38, 28)');

  await expect(page.locator('iframe[title="Site preview"]')).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(page.locator('.errors')).toHaveCount(0);
  await settle(page);
  await top(page);
  await shot(page, 'playground/14-site-in-the-sandboxed-preview');
  await shot(page, 'playground/15-site-whole-page', { fullPage: true });
  await shot(page, 'playground/16-preview-close-up', { of: page.locator('.preview') });
  await shot(page, 'playground/17-chat-and-files-close-up', { of: page.locator('.side-col') });

  await tap(site.getByRole('button', { name: 'Count 0' }));
  await tap(site.getByRole('button', { name: 'Count 1' }));
  await expect(site.getByRole('button', { name: 'Count 2' })).toBeVisible();
  await shot(page, 'playground/18-site-running-in-the-preview');

  // A second turn that changes it: the coder is asked with the files as they are.
  c.holding(true);
  await ask(page, 'Make the heading say revised');
  await expect(page.getByRole('button', { name: 'Stop the coder' })).toBeVisible();
  await c.arrived(1);
  await shot(page, 'playground/19-second-turn-running');
  c.answer();
  c.holding(false);
  await expect(site.getByRole('heading', { name: 'Cranial nerves, revised' })).toBeVisible();
  await expect(site.getByRole('button', { name: 'Count 0' })).toBeVisible();
  await expect(page.locator('.turns')).toContainText('Changed the heading.');
  expect(c.bodies.at(-1)).toContain('Count 0');
  await top(page);
  await shot(page, 'playground/20-second-turn-changed-the-site');
  await shot(page, 'playground/21-second-turn-whole-page', { fullPage: true });
  await expect(page.locator('.errors')).toHaveCount(0);
});

test('Console errors in the preview reach the next coder request', async ({ page }) => {
  await connectHere(page);
  const c = await coder(page);
  await page.goto('#/playground');
  await ask(page, 'A scoreboard');
  await expect(page.locator('.errors li')).toHaveCount(3);
  await expect(page.locator('.errors')).toContainText('boom from the preview');
  await top(page);
  await shot(page, 'playground/30-console-errors-listed');
  await shot(page, 'playground/31-console-errors-close-up', { of: page.locator('.inset', { has: page.locator('.errors') }) });

  await ask(page, 'Fix the errors');
  await expect(frameOf(page).locator('#state')).toHaveText('fixed');
  await expect(page.locator('.errors')).toHaveCount(0);
  for (const seen of ['boom from the preview', 'score is NaN', 'lost promise', 'Fix the errors']) expect(c.bodies.at(-1)).toContain(seen);
  await top(page);
  await shot(page, 'playground/32-errors-fixed-by-the-next-turn');
});

const TEMPLATES = [
  { t: 'Flashcards', n: 40, play: async (site: FrameLocator, page: Page, snap: (what: string) => Promise<void>) => {
    await expect(site.locator('#count')).toHaveText('Card 1 of 51 · 0 of 51 known');
    await snap('opened');
    await tap(site.locator('#card'));
    await expect(site.locator('#card')).toHaveClass(/flip/);
    await snap('card-flipped');
    await tap(site.getByRole('button', { name: 'Got it' }));
    await expect(site.locator('#count')).toHaveText('Card 2 of 51 · 1 of 51 known');
    await snap('next-card');
  } },
  { t: 'Quiz show', n: 44, play: async (site: FrameLocator, page: Page, snap: (what: string) => Promise<void>) => {
    await snap('opened');
    await tap(site.getByRole('button', { name: 'Start the show' }));
    await expect(site.locator('#question')).toContainText('Placeholder question 1');
    await snap('question');
    await tap(site.getByRole('button', { name: 'A. Right answer' }));
    await expect(site.locator('#feedback')).toContainText('Correct!');
    await snap('answered');
  } },
  { t: 'Escape room', n: 48, play: async (site: FrameLocator, page: Page, snap: (what: string) => Promise<void>) => {
    await snap('opened');
    await tap(site.getByRole('button', { name: 'Enter the room' }));
    await tap(site.getByRole('button', { name: 'Bookshelf' }));
    await tap(site.getByRole('button', { name: 'Hint' }));
    await expect(site.locator('#says')).toContainText('Hint: Placeholder hint 1');
    await snap('puzzle-with-hint');
  } },
  { t: 'PFT labyrinth', n: 52, play: async (site: FrameLocator, page: Page, snap: (what: string) => Promise<void>) => {
    await snap('opened');
    await tap(site.getByRole('button', { name: 'Play', exact: true }));
    await tap(site.locator('.scard').first());
    await expect(site.locator('#panel')).toBeVisible();
    await snap('first-junction');
  } },
] as const;

for (const { t, n, play } of TEMPLATES) {
  test(`The ${t} template opens as a new site with its message unsent, and plays`, async ({ page }) => {
    await connectHere(page);
    let sent = 0;
    await page.route('https://api.anthropic.com/**', (route) => (sent++, route.abort()));
    await page.goto('#/playground');
    await page.getByRole('button', { name: `Start with ${t}` }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t);
    await expect(page.locator('.turns')).toContainText(`This is the ${t} template.`);
    await expect(page.locator('iframe[title="Site preview"]')).toBeVisible();
    const slug = t.toLowerCase().replaceAll(' ', '-');
    let k = 0;
    await play(frameOf(page), page, async (what) => {
      await top(page);
      await shot(page, `playground/${n + k++}-${slug}-${what}`);
    });
    await expect(page.locator('.errors')).toHaveCount(0);
    expect(sent).toBe(0);
  });
}

const THREE = readFileSync(new URL('../public/vendor/three.js', import.meta.url));

test('A 3D site that imports three.js, published to GitHub Pages: the dialog, the publish in flight, the link', async ({ page }) => {
  // GitHub's answers are this capture's own; nothing is published. The token is a made-up one, set only in the Studio's own frame.
  await connectHere(page, true);
  await coder(page);
  const saved = new Map<string, Buffer>();
  await page.route('https://api.github.com/**', (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const reply = (status: number, json: unknown) => route.fulfill({ status, json, headers: CORS });
    if (pathname === '/user') return reply(200, { login: 'demo-tutor' });
    if (/^\/repos\/demo-tutor\/[^/]+$/.test(pathname)) return reply(404, {});
    if (pathname === '/user/repos') return reply(201, { default_branch: 'main' });
    const file = /\/contents\/(.+)$/.exec(pathname);
    if (file && request.method() === 'PUT') {
      saved.set(file[1]!, Buffer.from((request.postDataJSON() as { content: string }).content, 'base64'));
      return reply(201, {});
    }
    if (file) return reply(404, {});
    return reply(pathname.endsWith('/builds/latest') ? 200 : 201, { status: 'built' });
  });
  await page.goto('#/playground');
  await expect(page.getByRole('button', { name: 'Publish' })).toHaveCount(0);
  await ask(page, 'A maze with a ball');
  const out = frameOf(page).locator('#out');
  await expect(out).toHaveText(/^three r\d+ x=0\.346$/);
  await expect(page.locator('.rows li', { hasText: 'vendor/three.js' })).toContainText('vendored');
  await expect(page.locator('.errors')).toHaveCount(0);
  await top(page);
  await shot(page, 'playground/60-three-js-site-with-a-vendored-library');
  await shot(page, 'playground/61-files-with-the-vendored-library', { of: page.locator('section[aria-labelledby="files-h"]') });

  await page.getByRole('button', { name: 'Publish' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('published as you wrote it');
  await expect(dialog).toContainText('does not fact-check it');
  await shot(page, 'playground/62-publish-dialog');

  let signIn!: () => void;
  const held = new Promise<void>((done) => (signIn = done));
  await page.route('https://api.github.com/user', async (route) => {
    await held;
    await route.fallback();
  });
  await dialog.getByRole('button', { name: 'Publish to GitHub Pages' }).click();
  await expect(dialog.getByRole('button', { name: 'Signing in to GitHub…' })).toBeVisible();
  await shot(page, 'playground/63-publishing-signing-in');
  signIn();
  const name = await dialog.getByLabel('Repository for this site').inputValue();
  await expect(page.getByRole('status').filter({ hasText: 'Published at' })).toContainText(`https://demo-tutor.github.io/${name}/`);
  await expect(dialog).toBeHidden();
  expect([...saved.keys()].sort()).toEqual(['.nojekyll', 'index.html', 'main.js', 'style.css', 'vendor/three.js']);
  expect(saved.get('vendor/three.js')!.equals(THREE)).toBe(true);
  await top(page);
  await shot(page, 'playground/64-published-link');
});

test('The ZIP of a site: the dialog without a token, and the site running from a plain static server', async ({ page, context }, info) => {
  await connectHere(page);
  await coder(page);
  await page.goto('#/playground');
  await ask(page, 'A maze with a ball');
  const out = frameOf(page).locator('#out');
  await expect(out).toHaveText(/^three r\d+ x=0\.346$/);
  const shown = await out.innerText();
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('dialog')).toContainText('add a GitHub token');
  await shot(page, 'playground/65-publish-dialog-no-token-with-zip');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: 'Download ZIP' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^a-maze-with-a-ball-p-[a-z0-9]+\.zip$/);
  const zip = unzipSync(new Uint8Array(readFileSync(await download.path())));
  expect(Object.keys(zip).sort()).toEqual(['.nojekyll', 'README.md', 'index.html', 'main.js', 'style.css', 'vendor/three.js']);

  // The plainest static server there is: the ZIP's files from a folder, a type by extension, no headers.
  const dir = info.outputPath('site');
  for (const [file, bytes] of Object.entries(zip)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), bytes);
  }
  const types: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
  const server = createServer((req, res) => {
    const file = new URL(req.url!, 'http://x').pathname.replace(/\/$/, '/index.html').slice(1);
    const bytes = file in zip ? Buffer.from(zip[file]!) : undefined;
    res.writeHead(bytes ? 200 : 404, { 'Content-Type': types[extname(file)] ?? 'text/plain' }).end(bytes);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const site = await context.newPage();
    await site.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    await expect(site.locator('#out')).toHaveText(shown);
    await expect(site.getByRole('heading')).toHaveText('Labyrinth ท่อน้ำดี');
    await shot(site, 'playground/66-the-zip-running-from-a-static-server');
  } finally {
    server.close();
  }
});

test('Saved sites: the list, and a saved site that waits for Run the site after a reload', async ({ page }) => {
  await connectHere(page);
  await coder(page);
  await page.goto('#/playground');
  await ask(page, 'A page that counts taps, titled Cranial nerves');
  await expect(frameOf(page).getByRole('heading', { name: 'Cranial nerves' })).toBeVisible();
  await page.getByRole('button', { name: 'New site' }).click();
  await expect(page.getByText('The site appears here as soon as the coder has written it.')).toBeVisible();
  await page.getByRole('button', { name: 'Start with Quiz show' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quiz show');
  await expect(page.getByLabel('Saved sites').locator('option')).toHaveText(['Quiz show', 'A page that counts taps, titled Cranial nerves']);
  await top(page);
  await shot(page, 'playground/70-two-saved-sites');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Run the site' })).toBeVisible();
  await expect(page.locator('iframe[title="Site preview"]')).toHaveCount(0);
  await top(page);
  await shot(page, 'playground/71-saved-site-waits-for-run-the-site');
  await page.getByRole('button', { name: 'Run the site' }).click();
  await expect(frameOf(page).getByRole('button', { name: 'Start the show' })).toBeVisible();
  await top(page);
  await shot(page, 'playground/72-saved-site-running-again');
});
