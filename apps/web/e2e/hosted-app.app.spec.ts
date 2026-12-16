import { type Page, type Request, expect } from '@playwright/test';
import { CORS, SIGNED_OUT, claudeJson, connect, everShown, openAdvanced, openMenu, test } from './fixtures.ts';

// The Knowsis App passes /api/hosted and /api/anthropic/messages on to knowsis.vercel.app, so its Studio reaches
// Knowsis's Claude too (ADR 0007). It runs there only while the person has connected no AI of their own. The Studio's
// address is the Companion's, so these routes stand in for both the Companion and the site behind it.
const HEALTH = { ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' };
const SIGNED_IN = { signedIn: true, email: 'student@example.com', planUsage: true };

async function app(page: Page, { plan = SIGNED_OUT, site = 'on' }: { plan?: typeof SIGNED_OUT | typeof SIGNED_IN; site?: 'on' | 'down' } = {}) {
  await page.route('**/api/hosted', (route) => (site === 'on' ? route.fulfill({ json: { provider: 'anthropic' } }) : route.fulfill({ status: 502, json: { error: { message: 'Knowsis could not reach knowsis.vercel.app.' } } })));
  await page.route((url) => ['/health', '/capabilities', '/chatgpt', '/chatgpt/v1/models'].includes(url.pathname), (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === '/health' ? HEALTH : path === '/chatgpt' ? plan : path === '/chatgpt/v1/models' ? { models: [{ slug: 'gpt-6-luna' }] } : { gpus: [], auto: null, whisperCpp: [] }, headers: CORS });
  });
  const reply = (route: Parameters<Parameters<Page['route']>[1]>[0]) =>
    route.fulfill({ json: claudeJson({ write: [{ path: 'index.html', content: '<h1>Quiz</h1>' }], remove: [], libraries: [], summary: 'Made it.' }), headers: CORS });
  const proxied: Request[] = [];
  const direct: Request[] = [];
  await page.route('**/api/anthropic/messages', (route) => (proxied.push(route.request()), reply(route)));
  await page.route('https://api.anthropic.com/**', (route) => (direct.push(route.request()), reply(route)));
  return { proxied, direct };
}

async function send(page: Page) {
  await page.goto('#/playground');
  await page.getByLabel('Describe the site or the change').fill('A quiz');
  const sent = page.waitForRequest((request) => request.url().includes('/api/anthropic/messages') || request.url().includes('api.anthropic.com'));
  await page.getByRole('button', { name: 'Send' }).click();
  await sent;
  await expect(page.locator('.turns')).toContainText('Made it.');
}

test('a person who has connected nothing runs on Knowsis’s Claude in the App, and every screen says so in words that are true there', async ({ page }) => {
  const { proxied, direct } = await app(page);

  await page.goto('/');
  const status = page.locator('.status');
  await expect(status).toContainText('Ready');
  await expect(status).toContainText('Every Role runs on Knowsis’s Claude, so there is nothing to connect. Your own AI takes over once you connect one.');
  await expect(page.getByRole('link', { name: /Try the .* sample handout/ }).first()).toBeVisible();

  await page.goto('#/connections');
  await openMenu(page);
  const section = page.getByRole('region', { name: 'Knowsis’s Claude' });
  await expect(section).toContainText('Every Role runs on Claude through Knowsis’s account');
  await expect(section).toContainText('It runs until you connect your own AI below');
  await expect(section).not.toContainText('this website');
  // What is about the website stays there: the App still offers the ChatGPT plan, and a way to choose how to connect.
  await expect(page.locator('.lede')).toContainText('Connect an AI so Knowsis can make material for you.');
  await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Choose how to connect' })).toBeVisible();
  await page.keyboard.press('Escape');
  await openAdvanced(page);
  await expect(page.getByRole('group', { name: 'Preset' }).getByRole('button', { name: 'Knowsis’s Claude' })).toBeDisabled();
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');

  await page.goto('#/handout');
  await expect(page.locator('.start')).toContainText('With Knowsis’s Claude the PDF and its pages go through Knowsis’s server to Anthropic; Knowsis does not keep or log them.');
  await expect(page.locator('.start')).not.toContainText('On this website');
  await expect(page.locator('details.how ol > li').first()).not.toContainText(/connect|\bkey\b/i);
  await page.goto('#/guide');
  const first = page.getByRole('region', { name: 'Start here' }).locator('ol > li').first();
  await expect(first).toContainText('Nothing to connect');
  await expect(first).not.toContainText('On this website');

  await send(page);
  expect(direct).toHaveLength(0);
  expect(proxied).toHaveLength(1);
  expect(await proxied[0]!.headerValue('x-api-key')).toBe('hosted');
  expect(new URL(proxied[0]!.url()).origin).toBe(new URL(page.url()).origin);
});

test('a key the person already saved runs in the App in place of Knowsis’s Claude, as it did before', async ({ page }) => {
  await connect(page);
  const { proxied, direct } = await app(page);

  await page.goto('/');
  await expect(page.locator('.status')).toContainText('Ready');
  await expect(page.locator('.status')).not.toContainText('Knowsis’s Claude');

  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Knowsis’s Claude' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Preset' }).getByRole('button', { name: 'Best quality' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Writer model')).toBeEnabled();

  await page.goto('#/handout');
  await expect(page.locator('.start')).toContainText('The PDF and its pages stay on this device; only the models in your Preset see them.');

  await send(page);
  expect(proxied).toHaveLength(0);
  expect(direct).toHaveLength(1);
  expect(await direct[0]!.headerValue('x-api-key')).toBe('sk-ant-e2e');
});

test('a person signed in with ChatGPT never sees Knowsis’s Claude run, not for a moment on the way in', async ({ page }) => {
  await app(page, { plan: SIGNED_IN });
  const ran = await everShown(page, 'Every Role runs on Knowsis’s Claude');

  await page.goto('/');
  await expect(page.locator('.status')).toContainText('Ready');
  await expect(page.locator('.status')).toContainText('GPT-6 Luna writes');
  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'Knowsis’s Claude' })).toHaveCount(0);
  await openAdvanced(page);
  await expect(page.getByRole('group', { name: 'Preset' }).getByRole('button', { name: 'Automatic' })).toHaveAttribute('aria-pressed', 'true');
  expect(await ran()).toBe(false);
});

test('an App that cannot reach the website through its Companion runs on the person’s own AI alone, as before', async ({ page }) => {
  await app(page, { site: 'down' });

  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Knowsis’s Claude' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose how to connect' })).toBeVisible();
});
