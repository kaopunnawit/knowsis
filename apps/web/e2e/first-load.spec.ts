import { expect } from '@playwright/test';
import { openMenu, test } from './fixtures.ts';

// The modules Home does not need to draw: the Job store, the Pipelines' barrel and the model gateway with its provider libraries.
const LATER = /\/src\/jobs\.ts|\/packages\/pipelines\/src\/index\.ts|\/packages\/ai\/src\/gateway\.ts/;

test('Home draws before the Job code and the model gateway arrive; the history and the Continue rows follow them', async ({ page }) => {
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async () => {
    const { saveLecture } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await saveLecture({ id: 'l-first', kind: 'lecture', createdAt: '2026-12-10T09:00:00.000Z', source: 'file', url: 'a.mp4', title: 'Excitability', durationSec: 1500, done: ['transcribe'], windowsDone: 0, segments: [{ start: 0, end: 5, text: 'hello' }], reviews: [], log: [] } as never);
  });

  // Hold those modules back, as a slow line does, and open the Studio afresh on Home.
  let release!: () => void;
  const line = new Promise<void>((open) => (release = open));
  const held: string[] = [];
  await page.route(LATER, async (route) => {
    held.push(route.request().url());
    await line;
    await route.continue();
  });
  // A list of Jobs reads the Job schemas, never the Engines that render Material, so their index never arrives (#361).
  await page.route(/\/packages\/engines\/src\/index\.ts/, (route) => route.abort());
  // The page's load event waits for a held module, so the wait is for the heading.
  await page.goto('#/');
  await page.reload({ waitUntil: 'commit' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await expect(page.getByRole('region', { name: 'Start from a lecture' }).getByRole('heading', { level: 3 })).toHaveText(['Lecture Digested™', 'Peer Tutoring Studio', 'Handout ProMax™']);
  await expect(page.getByRole('region', { name: 'More tools' }).getByRole('link')).toHaveCount(3);
  await expect(page.getByRole('region', { name: 'Finished examples' }).locator('.shot')).toHaveCount(4);
  // The status line needs the settings and the catalog, not the gateway.
  await expect(page.getByRole('link', { name: 'Connect an AI' })).toBeVisible();
  // Nothing that reads Jobs is on the page yet, though the Job store has been asked for.
  await expect(page.getByRole('heading', { name: 'Continue' })).toHaveCount(0);
  await expect(page.locator('.recent')).toHaveCount(0);
  await expect.poll(() => held.some((url) => /\/src\/jobs\.ts/.test(url))).toBe(true);

  release();
  await expect(page.getByRole('region', { name: 'Continue' }).getByRole('link', { name: 'Open Excitability' })).toBeVisible();
  await openMenu(page);
  const side = page.getByRole('complementary', { name: 'Knowsis' });
  await expect(side.getByRole('navigation', { name: 'Recent' }).getByRole('link')).toHaveCount(1);
  await expect(side.getByRole('link', { name: 'All Jobs' })).toBeVisible();
});

// What neither the history nor a Job screen needs to draw: the model gateway with its provider libraries, and pdf.js (#361).
const HEAVY = /\/packages\/ai\/src\/gateway\.ts|\/deps\/pdfjs-dist\.js/;

test('the history and every Job screen draw while the model gateway and pdf.js are held back', async ({ page }) => {
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async () => {
    const { saveLecture } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    await saveLecture({ id: 'l-first', kind: 'lecture', createdAt: '2026-12-10T09:00:00.000Z', source: 'file', url: 'a.mp4', title: 'Excitability', durationSec: 1500, done: ['transcribe'], windowsDone: 0, segments: [{ start: 0, end: 5, text: 'hello' }], reviews: [], log: [] } as never);
  });

  // Neither is let through before the test ends, as on a line too slow to bring them.
  let release!: () => void;
  const line = new Promise<void>((open) => (release = open));
  await page.route(HEAVY, async (route) => {
    await line;
    await route.continue().catch(() => undefined);
  });
  await page.goto('#/');
  await page.reload({ waitUntil: 'commit' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  // Home's Continue row reads the Job store, which once brought the gateway with it.
  await expect(page.getByRole('region', { name: 'Continue' }).getByRole('link', { name: 'Open Excitability' })).toBeVisible();
  for (const [address, heading] of [
    ['#/handout', 'Handout ProMax™'],
    ['#/tutoring', 'Deck builder'],
    ['#/lecture?job=l-first', 'Excitability'],
    ['#/case', 'Case presentation'],
    ['#/spot', 'Spot test'],
    ['#/library', 'Library'],
  ] as const) {
    await page.goto(address);
    await expect(page.getByRole('heading', { level: 1 }), address).toHaveText(heading);
  }
  await openMenu(page);
  const side = page.getByRole('complementary', { name: 'Knowsis' });
  await expect(side.getByRole('navigation', { name: 'Recent' }).getByRole('link')).toHaveCount(1);
  await expect(side.getByRole('link', { name: 'All Jobs' })).toBeVisible();
  release();
});

test('a Job screen opened by its address still gets the history: the sidebar waits for the first screen, not for Home', async ({ page }) => {
  await page.goto('#/handout');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Handout ProMax™');
  await openMenu(page);
  await expect(page.getByRole('complementary', { name: 'Knowsis' }).getByRole('link', { name: 'All Jobs' })).toBeVisible();
});

test('the shell asks for the Job store and the history only after the first screen has its code', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    if (/\/src\/jobs\.ts|\/components\/RecentJobs\.vue/.test(request.url())) asked.push(request.url());
  });
  let release!: () => void;
  const line = new Promise<void>((open) => (release = open));
  await page.route('**/views/GuideView.vue*', async (route) => {
    await line;
    await route.continue();
  });
  await page.goto('#/guide', { waitUntil: 'commit' });
  // The shell is drawn and the Guide's code is held: three seconds is long enough for a request the shell made at once.
  await expect(page.getByRole('complementary', { name: 'Knowsis' })).toBeAttached();
  await page.waitForTimeout(3000);
  expect(asked).toEqual([]);
  release();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guide');
  await expect(page.locator('.recent a', { hasText: 'All Jobs' })).toHaveCount(1);
});

test('an address typed in while the first screen still loads opens that screen, and the bar keeps it', async ({ page }) => {
  // Home's code is held, as on a slow line, so the first screen is still loading when the address changes.
  let release!: () => void;
  const line = new Promise<void>((open) => (release = open));
  let loading!: () => void;
  const asked = new Promise<void>((done) => (loading = done));
  await page.route('**/views/HomeView.vue*', async (route) => {
    loading();
    await line;
    await route.continue();
  });
  await page.goto('#/', { waitUntil: 'commit' });
  await asked;
  await page.goto('#/mdcu');
  release();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('For MDCU');
  await expect(page).toHaveURL(/#\/mdcu$/);
});
