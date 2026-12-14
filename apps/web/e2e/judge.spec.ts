import { type Page, type Request, expect } from '@playwright/test';
import { CORS, claudeJson, connect, openMenu, test } from './fixtures.ts';

// The dev server has no Vercel Functions, so these routes stand in for /api/session and the Claude proxy.
async function fakeSite(page: Page) {
  let signedIn = false;
  await page.route('**/api/session', (route) => {
    const method = route.request().method();
    if (method === 'DELETE') return (signedIn = false), route.fulfill({ status: 204 });
    if (method === 'POST') signedIn = (route.request().postDataJSON() as { code: string }).code === 'pitch-2026';
    return signedIn ? route.fulfill({ json: { role: 'judge' } }) : route.fulfill({ status: 401, json: { error: 'That judge code is not right.' } });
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
  const sent = page.waitForRequest((request) => request.url().includes('anthropic') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Send' }).click();
  await sent;
  await expect(page.locator('.turns')).toContainText('Made it.');
}

test('a judge link signs in, runs the AI on Knowsis’s account, and sign-out brings back the person’s own keys', async ({ page }) => {
  await connect(page);
  const { proxied, direct } = await fakeSite(page);

  await page.goto('?judge=pitch-2026#/connections');
  await openMenu(page);
  await expect(page.getByRole('status').filter({ hasText: 'Judge mode: AI runs on Knowsis’s account' })).toBeVisible();
  expect(page.url()).not.toContain('pitch-2026');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Balanced' })).toBeDisabled();
  await expect(page.getByLabel('Writer model')).toBeDisabled();
  // The person's two keys are still there, so the choice of main provider is shown, locked as the Presets are, and says so.
  await expect(page.getByLabel('Automatic runs on')).toBeDisabled();
  await expect(page.locator('.main-pick')).toContainText('The Balanced Preset has its own models.');
  await page.screenshot({ path: `test-results/judge-${test.info().project.name}.png`, fullPage: true });

  await send(page);
  expect(direct).toHaveLength(0);
  expect(proxied).toHaveLength(1);
  const headers = await proxied[0]!.allHeaders();
  expect(headers['x-api-key']).toBe('hosted');
  expect(headers['anthropic-dangerous-direct-browser-access']).toBeUndefined();
  expect((proxied[0]!.postDataJSON() as { model: string }).model).toBe('claude-sonnet-5-5');

  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await openMenu(page);
  await expect(page.getByText('Knowsis Web')).toBeVisible();
  await expect(page.getByLabel('Judge code')).toBeVisible();
  await send(page);
  expect(proxied).toHaveLength(1);
  expect(direct).toHaveLength(1);
  expect(direct[0]!.headers()['x-api-key']).toBe('sk-ant-e2e');
});

test('the Judge access box refuses a wrong code and signs in with the right one', async ({ page }) => {
  await fakeSite(page);
  await page.goto('#/connections');
  await page.getByLabel('Judge code').fill('pitch-2025');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('That judge code is not right.')).toBeVisible();

  await page.getByLabel('Judge code').fill('pitch-2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
});

test('hides the Judge access box where the site has no /api/session', async ({ page }) => {
  const checked = page.waitForResponse('**/api/session');
  await page.goto('#/connections');
  await checked;
  await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Judge access' })).toHaveCount(0);
});
