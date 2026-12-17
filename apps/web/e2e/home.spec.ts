import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { connect, openMenu, test } from './fixtures.ts';

type Example = { kind: string; title: string; url: string };
const EXAMPLES = (JSON.parse(readFileSync(new URL('../../../data/gallery.json', import.meta.url), 'utf8')) as { examples: Example[] }).examples;
const first = (kind: string) => EXAMPLES.find((e) => e.kind === kind)!;
const PILLARS = [
  { name: 'Lecture Digested™', screen: /#\/lecture$/, example: undefined },
  { name: 'Peer Tutoring Studio', screen: /#\/tutoring$/, example: first('deck') },
  { name: 'Handout ProMax™', screen: /#\/handout$/, example: first('handout') },
];

/** A stored lecture Job, as the Lecture screen saves one before its first Stage. */
async function storeLectures(page: import('@playwright/test').Page, titles: string[]) {
  await page.goto('#/library');
  // The Library has opened: a jump to another screen while the first one still loads would be undone when it lands.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Library');
  await page.evaluate(async (titles) => {
    const open = indexedDB.open('synapse-lectures');
    open.onupgradeneeded = () => open.result.createObjectStore('lectures');
    const db = await new Promise<IDBDatabase>((done) => (open.onsuccess = () => done(open.result)));
    const store = db.transaction('lectures', 'readwrite').objectStore('lectures');
    titles.forEach((title, i) => {
      const id = `l${i}`;
      store.put({ kind: 'lecture', id, createdAt: `2026-12-0${i + 1}T00:00:00.000Z`, title, source: 'youtube', url: `https://youtu.be/${id}`, durationSec: 60, context: [], done: [], cost: [] }, id);
    });
    await new Promise((done) => (store.transaction.oncomplete = done));
  }, titles);
}

test('opens on the question and the three pillars, each with a Start and, where one exists, a live example', async ({ page }) => {
  await page.goto('#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const cards = page.locator('.pillar');
  await expect(cards.locator('h3')).toHaveText(PILLARS.map((p) => p.name));
  for (const [i, pillar] of PILLARS.entries()) {
    const example = cards.nth(i).getByRole('link', { name: /See an example/ });
    await expect(example).toHaveCount(pillar.example ? 1 : 0);
    if (pillar.example) {
      await expect(example).toHaveAttribute('href', pillar.example.url);
      await expect(example).toHaveAttribute('target', '_blank');
      await expect(example).toHaveAccessibleName(`See an example of ${pillar.name}: ${pillar.example.title} (opens in a new tab)`);
    }
    await cards.nth(i).getByRole('link', { name: `Start ${pillar.name}` }).click();
    await expect(page).toHaveURL(pillar.screen);
    await page.goBack();
  }
  // A drawing stands for each pillar; it is decoration, so a screen reader skips it.
  await expect(cards.locator('svg[aria-hidden="true"]')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('links the other tools and a strip of finished examples, and says what to do about the AI', async ({ page }) => {
  await page.goto('#/');
  const tools = page.getByRole('region', { name: 'More tools' });
  for (const [name, screen] of [['Case presentation', /#\/case$/], ['Spot test', /#\/spot$/], ['Playground', /#\/playground$/]] as const) {
    await tools.getByRole('link', { name }).click();
    await expect(page).toHaveURL(screen);
    await page.goBack();
  }
  const strip = page.getByRole('region', { name: 'Finished examples' });
  await expect(strip.locator('.shot')).toHaveCount(4);
  await expect(strip.locator('.shot .tag')).toHaveText(['Handout', 'Deck', 'Case', 'Game']);
  await strip.getByRole('link', { name: 'Cases, games and flashcards' }).click();
  await expect(page).toHaveURL(/#\/misc$/);
  await page.goBack();

  // No Jobs yet: nothing to continue. No key yet: the first step is named, with its link.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await expect(page.getByRole('region', { name: 'Continue' })).toHaveCount(0);
  const status = page.locator('.hero .status');
  await expect(status).toContainText('No AI is connected yet');
  await status.getByRole('link', { name: 'Connect an AI' }).click();
  await expect(page).toHaveURL(/#\/connections$/);
});

test('says Ready only when every Role’s provider is connected', async ({ page }) => {
  // A named Preset writes with Claude and checks with Gemini; only Gemini has a key here. (Automatic never names an unconnected provider: automatic.spec.ts.)
  await page.addInitScript(() => {
    localStorage.getItem('synapse.connections') ?? localStorage.setItem('synapse.connections', JSON.stringify({ google: { apiKey: 'AIza-e2e' } }));
    localStorage.getItem('synapse.ai') ?? localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'best' }));
  });
  await page.goto('#/');
  const status = page.locator('.hero .status');
  await expect(status).toContainText(/One more step\s*Your models run on Anthropic, which is not connected\./);
  await expect(status).not.toContainText('Ready');

  // Both keys, but the planner is moved to a provider with no key: a handout would stop at its plan.
  await page.evaluate(() => {
    localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } }));
    localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'best', overrides: { planner: { provider: 'openai', model: 'gpt-e2e' } } }));
  });
  await page.reload();
  await expect(status).toContainText('Your models run on OpenAI, which is not connected.');
  await status.getByRole('link', { name: 'Connect it or pick another Preset' }).click();
  await expect(page).toHaveURL(/#\/connections$/);
});

test('tells everyone on the website the AI is ready, and says nothing about the AI until the site has answered', async ({ page }) => {
  let answer = () => {};
  const asked = new Promise<void>((done) => (answer = done));
  await page.route('**/api/hosted', async (route) => {
    await asked;
    await route.fulfill({ json: { provider: 'anthropic' } });
  });
  await page.goto('#/');
  const status = page.locator('.hero .status');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await expect(status).toBeEmpty();
  answer();
  await expect(status).toContainText(/Ready\s*Every Role runs on Knowsis’s Claude, so there is nothing to connect\./);
  await expect(status).not.toContainText(/No AI is connected|First step|judge/i);
  // No Knowsis App answers here, so a Lecture link says where it is transcribed, and never asks for a Gemini key.
  await expect(status).toContainText('A Lecture link needs the Knowsis App, which transcribes on this computer.');
  await expect(status).not.toContainText('Gemini');
});

test('lays the pillars out three to a line or one, and the examples four, two or one, at every width', async ({ page }) => {
  // 923 and 675 px put the content a fraction of a pixel under the widths where the rows change.
  for (const width of [1440, 1280, 1024, 923, 900, 820, 768, 675, 600, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('#/');
    for (const [cards, allowed] of [['.pillar', [1, 3]], ['.hero ~ section .shots > li', [1, 2, 4]]] as const) {
      await expect(page.locator(cards).first()).toBeVisible();
      const tops = await page.locator(cards).evaluateAll((all) => all.map((card) => Math.round(card.getBoundingClientRect().top)));
      const perLine = tops.filter((top) => top === tops[0]).length;
      expect(allowed, `${cards} at ${width} px: ${perLine} to a line`).toContain(perLine);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${width} px`).toBeLessThanOrEqual(0);
  }
});

test('names the connected Preset, and continues the newest three Jobs', async ({ page }) => {
  await connect(page);
  await storeLectures(page, ['Oldest lecture', 'Second lecture', 'Third lecture', 'Newest lecture']);
  await page.goto('#/');
  await expect(page.locator('.hero .status')).toContainText(/Ready\s*.+ writes, .+ checks\./);
  const rows = page.getByRole('region', { name: 'Continue' }).locator('.row');
  await expect(rows.locator('b')).toHaveText(['Newest lecture', 'Third lecture', 'Second lecture']);
  await expect(rows.first()).toContainText('Lecture');
  await rows.first().getByRole('link', { name: 'Open Newest lecture' }).click();
  await expect(page).toHaveURL(/#\/lecture\?job=l3$/);
});

test('keeps the Library, at its own address and under the history in the sidebar', async ({ page }) => {
  await page.goto('#/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await openMenu(page);
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('complementary', { name: 'Knowsis' }).getByRole('link', { name: 'All Jobs' }).click();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(page.getByRole('heading')).toHaveText(['Library', 'Your Jobs']);
});
