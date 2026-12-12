import { type Locator, type Page, expect } from '@playwright/test';
import { CORS, connect, openMenu } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// The same screens at a phone's width (Pixel 7), on the live Studio: Home, the menu open, AI connections, the question of
// how to connect an AI, For MDCU and Examples. Run with --project phone; the pictures go under docs/pitch/screens/phone/.

const QUESTION = 'How do you want to connect an AI?';
const dialog = (page: Page) => page.getByRole('dialog', { name: QUESTION });
const status = (page: Page) => page.locator('.hero .status');
const noApp = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
const CLAUDE_OK = {
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
  content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', stop_details: null,
  usage: { input_tokens: 9, output_tokens: 1 },
};

async function bring(target: Locator, block: ScrollLogicalPosition = 'start') {
  await target.evaluate((el, at) => el.scrollIntoView({ block: at, behavior: 'instant' }), block);
  await target.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** The pictures of finished examples load as they scroll into view, so a full-page picture would show empty frames. */
async function loaded(page: Page) {
  for (const img of await page.locator('img[loading="lazy"]').all()) {
    await img.scrollIntoViewIfNeeded();
    await expect(img).toHaveJSProperty('complete', true);
  }
  await page.evaluate(() => scrollTo(0, 0));
}

const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('Home on a phone, before and after an AI is connected, and the menu that opens the other screens', async ({ page }) => {
  await noApp(page);
  await page.goto('#/');
  await expect(status(page)).toContainText('First step');
  await loaded(page);
  await shot(page, 'home/01-first-visit');
  await shot(page, 'home/02-first-visit-whole-page', { fullPage: true });
  await noSideways(page);

  // The sidebar is a bar with a Menu button; it opens over the screen, and Miscellaneous opens inside it.
  await openMenu(page);
  const menu = page.getByRole('button', { name: 'Menu' });
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link').first()).toBeVisible();
  await shot(page, 'home/03-menu-open');
  await nav.getByText('Miscellaneous', { exact: true }).click();
  await expect(nav.getByRole('link', { name: 'Examples' })).toBeVisible();
  await shot(page, 'home/04-menu-miscellaneous-open');
});

test('Home on a phone says Ready once an AI is connected', async ({ page }) => {
  await noApp(page);
  await connect(page);
  await page.goto('#/');
  await expect(status(page)).toContainText(/Ready\s*Claude Opus 5\.5 · high effort writes, Gemini 4 Carbon · high effort checks\./);
  await expect(page.locator('.hero .try .btn')).toHaveText(['Biology', 'Medicine', 'Physics']);
  await loaded(page);
  await shot(page, 'home/05-ready');
});

test('AI connections on a phone: Preset, Roles and Providers one under the other', async ({ page }) => {
  await noApp(page);
  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'AI connections' })).toBeVisible();
  await shot(page, 'connections/01-ai-connections-top');
  await shot(page, 'connections/02-ai-connections-whole-page', { fullPage: true });
  await noSideways(page);
  await bring(page.locator('#roles-h'));
  await shot(page, 'connections/03-roles');
  await bring(page.locator('#prov-h'));
  await shot(page, 'connections/04-providers');
  // The Knowsis App has no download for a phone, so the ChatGPT row says so.
  const chatgpt = page.locator('.row', { hasText: 'ChatGPT Plus or Pro' });
  await bring(chatgpt, 'center');
  await shot(page, 'connections/05-chatgpt-row-no-app');
  const local = page.locator('.row', { hasText: 'Models on your computer' });
  await bring(local, 'center');
  await shot(page, 'connections/06-local-models-row');
});

test('a connected AI on a phone: the Roles with a second family checking', async ({ page }) => {
  await noApp(page);
  await connect(page);
  await page.goto('#/connections');
  await expect(page.getByRole('button', { name: 'Best quality' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Other family')).toBeVisible();
  await bring(page.locator('#preset-h'));
  await shot(page, 'connections/07-preset-and-roles');
  await bring(page.locator('#roles-h'));
  await shot(page, 'connections/08-roles-other-family');
});

test.describe('a first visit on a phone', () => {
  test.use({ lookedAround: false });

  test('asks how to connect an AI, and the key way ends connected', async ({ page }) => {
    await noApp(page);
    let answer = () => {};
    const held = new Promise<void>((go) => (answer = go));
    await page.route('https://api.anthropic.com/**', async (route) => (await held, route.fulfill({ json: CLAUDE_OK, headers: CORS })));
    await page.goto('#/handout');
    await expect(dialog(page)).toBeVisible();
    await shot(page, 'connections/09-question');

    await dialog(page).getByRole('button', { name: 'Not now' }).click();
    await expect(page.getByRole('dialog', { name: 'Knowsis cannot make new material without an AI' })).toBeVisible();
    await shot(page, 'connections/10-question-not-now-warning');
    await page.getByRole('button', { name: 'Connect an AI' }).click();

    await dialog(page).getByRole('button', { name: /^An API key/ }).click();
    await dialog(page).getByLabel('Provider').selectOption('anthropic');
    await dialog(page).getByLabel('Anthropic API key').fill('sk-ant-e2e-phone');
    await dialog(page).getByRole('button', { name: 'Save and test' }).click();
    await expect(dialog(page).getByRole('status')).toHaveText('Testing…');
    await shot(page, 'connections/11-question-key-testing');
    answer();
    await expect(dialog(page).locator('.done')).toHaveText('Connected. Knowsis can make a handout now.');
    await shot(page, 'connections/12-question-key-connected');
  });

  test('the local way, with no model server running', async ({ page }) => {
    await noApp(page);
    await page.route('http://localhost:11434/**', (route) => route.abort('connectionrefused'));
    await page.goto('#/lecture');
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: /^Models on your computer/ }).click();
    await dialog(page).getByRole('button', { name: 'Save and test' }).click();
    await expect(dialog(page).getByRole('status')).toContainText('No model server answered at that address');
    await expect(dialog(page).getByRole('link', { name: 'Download Ollama' })).toBeVisible();
    await noSideways(page);
    await shot(page, 'connections/13-question-local-not-running');
  });
});

test('For MDCU on a phone: the two doors one under the other', async ({ page }) => {
  await noApp(page);
  await page.goto('#/mdcu');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('For MDCU');
  await expect(page.locator('a.door')).toHaveCount(2);
  await noSideways(page);
  await shot(page, 'for-mdcu/01-top');
  await shot(page, 'for-mdcu/02-whole-page', { fullPage: true });
});

test('Examples on a phone: the cases, games and flashcards, reached from the menu', async ({ page }) => {
  await noApp(page);
  await page.goto('#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await openMenu(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByText('Miscellaneous', { exact: true }).click();
  await nav.getByRole('link', { name: 'Examples' }).click();
  await expect(page).toHaveURL(/#\/misc$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Examples');
  await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');
  await loaded(page);
  await noSideways(page);
  await shot(page, 'examples/01-top');
  await shot(page, 'examples/02-whole-page', { fullPage: true });
});
