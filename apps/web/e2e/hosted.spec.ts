import { type Page, type Request, expect } from '@playwright/test';
import { CORS, claudeJson, connect, openMenu, test } from './fixtures.ts';

// The dev server has no Vercel Functions, so these routes stand in for /api/hosted and the Claude proxy.
async function fakeSite(page: Page, hosted: 'on' | 'html' = 'on') {
  await page.route('**/api/hosted', (route) =>
    hosted === 'on' ? route.fulfill({ json: { provider: 'anthropic' } }) : route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Knowsis</title>' }),
  );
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
  const sent = page.waitForRequest((request) => request.url().includes('anthropic') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Send' }).click();
  await sent;
  await expect(page.locator('.turns')).toContainText('Made it.');
}

test('anyone runs on Knowsis’s Claude with no code or sign-in, and a saved own key and a named Preset wait unused', async ({ page }) => {
  // Best quality and both keys, saved on this device, as a person who connected their own would have them.
  await connect(page);
  const { proxied, direct } = await fakeSite(page);

  await page.goto('#/connections');
  await openMenu(page);
  await expect(page.getByRole('heading', { name: 'Knowsis’s Claude' })).toBeVisible();
  const section = page.getByRole('region', { name: 'Knowsis’s Claude' });
  await expect(section).toContainText('Every Role runs on Claude through Knowsis’s account');
  await expect(section).toContainText('nothing to connect');
  await expect(section).not.toContainText(/code|sign in/i);
  await expect(page.getByRole('complementary', { name: 'Knowsis' }).getByText('Preset · Knowsis’s Claude')).toBeVisible();
  await page.keyboard.press('Escape');
  const preset = page.getByRole('group', { name: 'Preset' });
  await expect(preset.getByRole('button', { name: 'Knowsis’s Claude' })).toHaveAttribute('aria-pressed', 'true');
  await expect(preset.getByRole('button', { name: 'Knowsis’s Claude' })).toBeDisabled();
  await expect(preset.getByRole('button', { name: 'Best quality' })).toHaveCount(0);
  await expect(page.getByLabel('Writer model')).toBeDisabled();
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(page.getByRole('button', { name: 'Choose how to connect' })).toHaveCount(0);
  await page.screenshot({ path: `test-results/hosted-${test.info().project.name}.png`, fullPage: true });

  await send(page);
  expect(direct).toHaveLength(0);
  expect(proxied).toHaveLength(1);
  const headers = await proxied[0]!.allHeaders();
  expect(headers['x-api-key']).toBe('hosted');
  expect(headers['anthropic-dangerous-direct-browser-access']).toBeUndefined();
  expect((proxied[0]!.postDataJSON() as { model: string }).model).toBe('claude-sonnet-5-5');

  // The person's own keys and Preset are still saved, unchanged.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('synapse.connections')!))).toEqual({ anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('synapse.ai')!).preset)).toBe('best');
});

test('a site whose /api/hosted answers 200 with a page of HTML runs on the person’s own keys', async ({ page }) => {
  await connect(page);
  const { proxied, direct } = await fakeSite(page, 'html');

  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Knowsis’s Claude' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose how to connect' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Best quality' })).toHaveAttribute('aria-pressed', 'true');

  await send(page);
  expect(proxied).toHaveLength(0);
  expect(direct).toHaveLength(1);
  expect(direct[0]!.headers()['x-api-key']).toBe('sk-ant-e2e');
});

test('offers no Knowsis’s Claude where the site has no /api/hosted', async ({ page }) => {
  const checked = page.waitForResponse('**/api/hosted');
  await page.goto('#/connections');
  await checked;
  await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Knowsis’s Claude' })).toHaveCount(0);
});
