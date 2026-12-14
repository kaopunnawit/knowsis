import { expect } from '@playwright/test';
import { CORS, openAdvanced, test } from './fixtures.ts';

const KEY = 'sk-ant-e2e-test-Z9Y8';

test('adds an Anthropic key, tests it and keeps the key out of URLs and the console', async ({ page }) => {
  const printed: string[] = [];
  page.on('console', (message) => printed.push(message.text()));
  const keySentTo = new Set<string>();
  page.on('request', (request) => {
    expect(request.url()).not.toContain(KEY);
    if (Object.values(request.headers()).some((v) => v.includes(KEY))) keySentTo.add(new URL(request.url()).host);
  });
  await page.route('https://api.anthropic.com/**', (route) =>
    route.fulfill({
      json: {
        id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', stop_details: null,
        usage: { input_tokens: 9, output_tokens: 1 },
      },
      headers: { 'access-control-allow-origin': '*' },
    }),
  );

  await page.goto('#/connections');
  await openAdvanced(page);
  await expect(page.getByRole('heading', { name: 'AI connections' })).toBeVisible();
  const anthropic = page.locator('.row', { hasText: 'Anthropic' });
  await anthropic.getByRole('button', { name: 'Add key' }).click();
  await anthropic.getByLabel('Anthropic API key').fill(KEY);
  await anthropic.getByRole('button', { name: 'Save and test' }).click();

  await expect(anthropic.getByText('Connected')).toBeVisible();
  await expect(anthropic.getByText(/claude-haiku-5-5 answered in/)).toBeVisible();
  await expect(anthropic.getByText('····Z9Y8')).toBeVisible();
  expect([...keySentTo]).toEqual(['api.anthropic.com']);
  expect(printed.join('\n')).not.toContain(KEY);
  expect(page.url()).not.toContain(KEY);
});

test('a key removed while its test runs stays not connected when the test answers (#430)', async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((go) => (answer = go));
  await page.route('https://api.anthropic.com/**', async (route) => {
    await held;
    await route.fulfill({
      json: {
        id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', stop_details: null,
        usage: { input_tokens: 9, output_tokens: 1 },
      },
      headers: CORS,
    });
  });
  await page.goto('#/connections');
  await openAdvanced(page);
  const anthropic = page.locator('.row', { hasText: 'Anthropic' });
  await anthropic.getByRole('button', { name: 'Add key' }).click();
  await anthropic.getByLabel('Anthropic API key').fill(KEY);
  await anthropic.getByRole('button', { name: 'Save and test' }).click();
  await expect(anthropic.getByText('Testing…')).toBeVisible();
  await anthropic.getByRole('button', { name: 'Remove key' }).click();

  const answered = page.waitForResponse('https://api.anthropic.com/**');
  answer();
  await answered;
  await page.waitForTimeout(500);
  await expect(anthropic.getByText('Not connected')).toBeVisible();
  await expect(anthropic.getByText(/answered in/)).toBeHidden();
  await expect(anthropic.getByRole('button', { name: 'Add key' })).toBeVisible();
});

test('shows the Roles of each Preset and warns when writer and verifier share a family', async ({ page }) => {
  await page.goto('#/connections');
  await openAdvanced(page);
  await page.getByRole('button', { name: 'Balanced' }).click();
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(page.getByLabel('Verifier model')).toHaveValue('google|gemini-4-hydrogen');
  await expect(page.getByText('Other family')).toBeVisible();

  await page.getByLabel('Verifier model').selectOption('anthropic|claude-opus-5-5');
  await expect(page.getByText('Same family as the writer', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Checks use the same family as the writer' })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Verifier model')).toHaveValue('anthropic|claude-opus-5-5');
  await page.getByRole('button', { name: 'Balanced' }).click();
  await expect(page.getByText('Other family')).toBeVisible();
});

test('says a local server is not running in plain language', async ({ page }) => {
  await page.route('http://localhost:11434/**', (route) => route.abort('connectionrefused'));
  await page.goto('#/connections');
  await openAdvanced(page);
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText(/No model server answered at that address/)).toBeVisible();
  // The card then says what this computer still needs: Ollama, the Fully local Preset's models and Ollama's settings.
  await expect(page.getByRole('link', { name: 'Download Ollama' })).toHaveAttribute('href', 'https://ollama.com/download');
  await expect(page.getByText('ollama pull gpt-oss:20b')).toBeVisible();
  // Ollama's slider on Windows and macOS, the setting itself elsewhere.
  await expect(page.getByText(/Context length to 32k|OLLAMA_CONTEXT_LENGTH=32768/)).toBeVisible();
});

test('says a local server that refuses this page is running, and how to let the page in', async ({ page }) => {
  // Ollama answers 403 to a page whose address OLLAMA_ORIGINS does not name.
  await page.route('http://localhost:11434/**', (route) => route.fulfill({ status: 403 }));
  await page.goto('#/connections');
  await openAdvanced(page);
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText(/is running at that address, but it does not let this page talk to it/)).toBeVisible();
  await expect(page.getByText(new RegExp(`OLLAMA_ORIGINS.*${new URL(page.url()).origin}`))).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download Ollama' })).toHaveCount(0);
  await expect(page.getByText(/ollama pull/)).toHaveCount(0);
  // The commands wrap inside the card, also at a phone's width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

// A person with no terminal: Ollama answers, and Knowsis asks it for the models it lacks.
test('downloads the models Ollama lacks from the card, shows it working, and tests again', async ({ page }) => {
  const CORS = { 'access-control-allow-origin': '*' };
  let have = ['gpt-oss:20b'];
  const asked: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  await page.route('http://localhost:11434/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/v1/models') return route.fulfill({ json: { data: have.map((id) => ({ id })) }, headers: CORS });
    if (pathname === '/api/ps') return route.fulfill({ json: { models: [{ name: 'gpt-oss:20b', context_length: 32_768 }] }, headers: CORS });
    if (pathname === '/api/pull') {
      const { model } = route.request().postDataJSON() as { model: string };
      asked.push(model);
      if (asked.length === 1) await held;
      have = [...have, model];
      const lines = [{ status: 'pulling a', digest: `sha256:${model}`, total: 8e9, completed: 8e9 }, { status: 'success' }];
      return route.fulfill({ body: lines.map((l) => `${JSON.stringify(l)}\n`).join(''), headers: { ...CORS, 'content-type': 'application/x-ndjson' } });
    }
    const reply = { id: 'c1', object: 'chat.completion', created: 1, model: 'gpt-oss:20b', choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    return route.fulfill({ json: reply, headers: CORS });
  });
  await page.goto('#/connections');
  await openAdvanced(page);
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('The Fully local Preset uses models this server does not have.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Download all 2 in Knowsis' }).click();

  // While Ollama works on the first, the card says which, and that one more follows, beside a light that blinks.
  const status = page.locator('.pulling');
  await expect(status).toHaveText('Asking Ollama for gemma4:12b…, then 1 more');
  await expect(status.locator('.pulse')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download all 2 in Knowsis' })).toBeDisabled();
  release();

  // Once both are in, the card tests again by itself and has nothing left to ask for.
  await expect(page.getByText(/gpt-oss:20b answered in [\d.]+ s; 3 models found/)).toBeVisible();
  expect(asked).toEqual(['gemma4:12b', 'qwen3.6:27b']);
  await expect(status).toHaveCount(0);
  await expect(page.getByText(/ollama pull/)).toHaveCount(0);
});

test('fits the screen without sideways scrolling, with Advanced closed and open', async ({ page }) => {
  await page.goto('#/connections');
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
  await openAdvanced(page);
  await expect(page.getByRole('heading', { name: 'Providers' })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test('names the specialty profile that new handouts are made with', async ({ page }) => {
  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'Specialty profile' })).toBeVisible();
  const picker = page.getByRole('combobox', { name: 'Specialty profile' });
  await expect(picker).toHaveValue('mdcu-medicine');
  await expect(picker.locator('option', { hasText: 'MDCU medicine' })).toHaveCount(1);
});

test('a stored profile whose file was removed shows MDCU medicine, the profile new handouts use', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('knowsis.profile', 'removed-profile'));
  await page.goto('#/connections');
  await expect(page.getByRole('combobox', { name: 'Specialty profile' })).toHaveValue('mdcu-medicine');
});
