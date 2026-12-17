import { type Page, expect } from '@playwright/test';
import { CORS, advanced, claudeJson, geminiJson, openAdvanced, pictureHalves, test } from './fixtures.ts';

// Automatic runs on one way of connecting an AI, the main one (ADR 0004). A way that passes its test becomes the main
// one, and Advanced shows which one it is and lets the person change it. Every request here is answered by a fake.

const SAME_FAMILY = 'Checks use the same family as the writer. A verifier from another family gives a stronger check.';
const ROLES = ['Planner', 'Writer', 'Verifier', 'Transcriber', 'Vision', 'Coder', 'Fast'] as const;
const IN = { signedIn: true, email: 'student@example.com', planUsage: true };

/** A Companion signed in to a ChatGPT plan that lists `models`. */
async function companion(page: Page, models: unknown[] = [{ slug: 'gpt-6-luna' }]) {
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const call = `${route.request().method()} ${new URL(route.request().url()).pathname}`;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: CORS });
    if (call === 'GET /health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' });
    if (call === 'GET /capabilities') return json({ gpus: [], auto: null, whisperCpp: [] });
    if (call === 'GET /chatgpt') return json(IN);
    if (call === 'GET /chatgpt/v1/models') return json({ models });
    return json({ detail: 'Not Found' }, 404);
  });
}
const noCompanion = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
const geminiAnswers = (page: Page) => page.route('https://generativelanguage.googleapis.com/**', (route) => route.fulfill({ json: geminiJson('OK'), headers: CORS }));

/** Starts a person with these saved Connections and choices, once, so a reload keeps what the screen saved. */
async function startWith(page: Page, { connections, ai }: { connections?: object; ai?: object }) {
  await page.addInitScript(
    ([c, a]) => {
      if (c && !localStorage.getItem('synapse.connections')) localStorage.setItem('synapse.connections', c);
      if (a && !localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', a);
    },
    [connections && JSON.stringify(connections), ai && JSON.stringify(ai)] as const,
  );
}
const KEYS = { anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } };

const picker = (page: Page) => page.getByLabel('Automatic runs on');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'How do you want to connect an AI?' });
/** The model each Role shows, as "provider|model". */
const shown = (page: Page) => Promise.all(ROLES.map((role) => page.getByLabel(`${role} model`).inputValue()));

test('with the plan signed in, a Gemini key added in the question moves every Role Gemini can fill to Gemini, and the picker moves them back', async ({ page }) => {
  await companion(page);
  await geminiAnswers(page);
  await page.goto('#/connections');
  await expect(page.getByRole('region', { name: 'Sign in with ChatGPT' }).getByText('Connected', { exact: true })).toBeVisible();
  await openAdvanced(page);
  // One way is connected, so there is nothing to choose between.
  await expect(picker(page)).toHaveCount(0);
  for (const role of ['Planner', 'Writer', 'Verifier', 'Vision', 'Coder', 'Fast']) await expect(page.getByLabel(`${role} model`)).toHaveValue('chatgpt|gpt-6-luna');

  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^An API key/ }).click();
  await dialog(page).getByLabel('Provider').selectOption('google');
  await dialog(page).getByLabel('Google Gemini API key').fill('AIza-e2e-dialog');
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).locator('.done')).toHaveText('Connected. Automatic now runs on Google Gemini. Change it under Advanced in AI connections.');
  await dialog(page).getByRole('button', { name: 'Done' }).click();

  // Gemini hears audio, so it transcribes too. The plan is still connected, and Automatic keeps to Gemini.
  await expect(picker(page)).toHaveValue('google');
  await expect(picker(page).locator('option')).toHaveText(['ChatGPT plan', 'Google Gemini']);
  expect((await shown(page)).every((value) => value.startsWith('google|'))).toBe(true);
  await expect(page.getByLabel('Transcriber model')).toHaveValue('google|gemini-4-hydrogen');

  await picker(page).selectOption('chatgpt');
  for (const role of ['Planner', 'Writer', 'Verifier', 'Vision', 'Coder', 'Fast']) await expect(page.getByLabel(`${role} model`)).toHaveValue('chatgpt|gpt-6-luna');
  // The plan cannot hear audio, and the Gemini key can: the one Role the plan cannot fill stays where the rule puts it.
  await expect(page.getByLabel('Transcriber model')).toHaveValue('google|gemini-4-hydrogen');
});

const claudeAnswers = (page: Page) => page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: claudeJson('OK'), headers: CORS }));
const CHANGE_IT = 'Change it under Advanced in AI connections.';

test('a person on the plan who adds a Claude key in the question is told Automatic now runs on it', async ({ page }) => {
  await companion(page);
  await claudeAnswers(page);
  await page.goto('#/connections');
  await expect(page.getByRole('region', { name: 'Sign in with ChatGPT' }).getByText('Connected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^An API key/ }).click();
  await dialog(page).getByLabel('Anthropic API key').fill('sk-ant-e2e-dialog');
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).locator('.done')).toHaveText(`Connected. Automatic now runs on Anthropic. ${CHANGE_IT}`);
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await openAdvanced(page);
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(picker(page)).toHaveValue('anthropic');
});

test('a person with a Claude key who connects a model server that lists a model Knowsis does not know is not moved, and Roles stay on the main provider', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: KEYS, ai: { main: 'google' } });
  await page.route('http://localhost:11434/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/v1/models') return route.fulfill({ json: { data: [{ id: 'a-model-of-tomorrow' }] }, headers: CORS });
    if (pathname === '/api/ps') return route.fulfill({ json: { models: [{ name: 'a-model-of-tomorrow', context_length: 32_768 }] }, headers: CORS });
    const reply = { id: 'c1', object: 'chat.completion', created: 1, model: 'a-model-of-tomorrow', choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    return route.fulfill({ json: reply, headers: CORS });
  });
  await page.goto('#/connections');
  await expect(page.getByLabel('Writer model')).toHaveValue('google|gemini-4-neon');
  const before = await shown(page);
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.locator('.row', { hasText: 'Models on your computer' }).getByText('Connected', { exact: true })).toBeVisible();
  expect(await shown(page)).toEqual(before);
  await expect(picker(page)).toHaveValue('google');
  await page.reload();
  expect(await shown(page)).toEqual(before);
});

test('a person with a Gemini key who connects a model server of models Knowsis does not know: Save and test checks each, the one that reads the picture takes the Roles, the embedding model none, and the server becomes the main way', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: { google: KEYS.google }, ai: { main: 'google' } });
  const asked: string[] = [];
  await page.route('http://localhost:11434/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: CORS });
    if (pathname === '/v1/models') return json({ data: [{ id: 'llava:13b' }, { id: 'nomic-embed-text:latest' }] });
    if (pathname === '/api/ps') return json({ models: [{ name: 'llava:13b', context_length: 32_768 }] });
    if (pathname.startsWith('/api/')) return json({ models: [] });
    const body = route.request().postDataJSON() as { model: string; messages: Array<{ content: string | Array<{ type: string; image_url?: { url: string } }> }> };
    // Ollama's own answer for a model that cannot chat (server/routes.go).
    if (body.model === 'nomic-embed-text:latest') return (asked.push(body.model), json({ error: { message: '"nomic-embed-text:latest" does not support chat', type: 'invalid_request_error', param: null, code: null } }, 400));
    const parts = body.messages.flatMap((m) => (typeof m.content === 'string' ? [] : m.content));
    const image = parts.find((p) => p.type === 'image_url')?.image_url?.url;
    asked.push(`${body.model} ${image ? 'picture' : 'text'}`);
    const said = image ? pictureHalves(image).join(' and ') : JSON.stringify(body).includes('ready') ? 'ready' : 'OK';
    return json({ id: 'c1', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: said }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });
  await page.goto('#/connections');
  await expect(page.getByLabel('Writer model')).toHaveValue('google|gemini-4-neon');
  await page.getByRole('button', { name: 'Save and test' }).click();
  const row = page.locator('.row', { hasText: 'Models on your computer' });
  await expect(
    row.getByText('llava:13b answered a test question and named the colours of four test pictures, so Knowsis will send it pages and pictures. nomic-embed-text:latest did not answer a one-word question, so Automatic gives it no Role. Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply. That used 6 very small requests on your model server.'),
  ).toBeVisible();
  // The connection test, then the check: five questions to llava, one to the embedding model.
  expect(asked).toEqual(['llava:13b text', 'llava:13b text', ...Array(4).fill('llava:13b picture'), 'nomic-embed-text:latest']);
  await expect(picker(page)).toHaveValue('local');
  for (const role of ['Writer', 'Verifier', 'Vision'] as const) await expect(page.getByLabel(`${role} model`)).toHaveValue('local|llava:13b');
  await page.reload();
  await expect(page.getByLabel('Writer model')).toHaveValue('local|llava:13b');
});

test('a Gemini key that is refused and then passes a later Test becomes the one Automatic runs on, and AI connections says so beside the keys', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: { anthropic: KEYS.anthropic } });
  let valid = false;
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    valid
      ? route.fulfill({ json: geminiJson('OK'), headers: CORS })
      : route.fulfill({ status: 400, json: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, headers: CORS }),
  );
  await page.goto('#/connections');
  const gemini = page.locator('.row', { hasText: 'Google Gemini' });
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(page.getByLabel('Automatic runs on')).toHaveCount(0);
  await gemini.getByRole('button', { name: 'Add key' }).click();
  await page.getByLabel('Google Gemini API key').fill('AIza-e2e-typo');
  await gemini.getByRole('button', { name: 'Save and test' }).click();
  await expect(gemini.getByText('Not working', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');

  valid = true;
  await gemini.getByRole('button', { name: 'Test' }).click();
  await expect(gemini.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Writer model')).toHaveValue('google|gemini-4-neon');
  await expect(picker(page)).toHaveValue('google');
  await expect(page.getByRole('region', { name: 'Providers' })).toContainText('Automatic runs on Google Gemini.');

  // Pressing Test on a key that already passed changes nothing, whichever way the person has set Automatic.
  await picker(page).selectOption('anthropic');
  await gemini.getByRole('button', { name: 'Test' }).click();
  await expect(gemini.getByText(/answered in/)).toBeVisible();
  await expect(picker(page)).toHaveValue('anthropic');
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
});

test('the person’s choice survives a reload', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: KEYS });
  await page.goto('#/connections');
  await expect(picker(page)).toHaveValue('anthropic');
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await picker(page).selectOption('google');
  await expect(page.getByLabel('Writer model')).toHaveValue('google|gemini-4-neon');
  await page.reload();
  await expect(picker(page)).toHaveValue('google');
  await expect(page.getByLabel('Writer model')).toHaveValue('google|gemini-4-neon');
  await page.goto('#/');
  await expect(page.locator('.hero .status')).toContainText('Gemini 4 Neon writes');
});

test('the picker is not there with one key and no plan', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: { anthropic: KEYS.anthropic } });
  await page.goto('#/connections');
  await expect(page.getByLabel('Writer model')).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
});

test('the picker is not there when the plan beside a key cannot write, since the key is the only way Automatic can run on', async ({ page }) => {
  await companion(page, [{ slug: 'a-model-of-tomorrow' }]);
  await startWith(page, { connections: { anthropic: KEYS.anthropic } });
  await page.goto('#/connections');
  await expect(page.getByRole('region', { name: 'Sign in with ChatGPT' }).getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(picker(page)).toHaveCount(0);
});

test('a named Preset ignores the picker and says so, and a Role picked by hand stays put', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: KEYS });
  await page.goto('#/connections');
  const hint = page.getByRole('region', { name: 'Preset' }).locator('.main-pick');
  await expect(hint).not.toContainText('Only the Automatic Preset');

  // A hand-picked Role holds when the picker moves, and the others follow the picker.
  await page.getByLabel('Verifier model').selectOption('google|gemini-4-carbon');
  await picker(page).selectOption('google');
  await expect(page.getByLabel('Writer model')).toHaveValue('google|gemini-4-neon');
  await expect(page.getByLabel('Verifier model')).toHaveValue('google|gemini-4-carbon');

  await page.getByRole('group', { name: 'Preset' }).getByRole('button', { name: 'Balanced' }).click();
  await expect(hint).toContainText('Only the Automatic Preset uses this. The Balanced Preset has its own models.');
  const balanced = await shown(page);
  await picker(page).selectOption('anthropic');
  expect(await shown(page)).toEqual(balanced);

  await page.getByRole('group', { name: 'Preset' }).getByRole('button', { name: 'Automatic' }).click();
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(hint).not.toContainText('Only the Automatic Preset');
});

test('a person with one key who closes Advanced still reads the same-family sentence, once, just above Advanced and not on the ChatGPT card', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: { anthropic: KEYS.anthropic } });
  await page.goto('#/connections');
  // Advanced opens by itself for a key, and its Roles hold the sentence then.
  await expect(advanced(page)).toHaveAttribute('open', '');
  await expect(page.getByText(SAME_FAMILY).locator('visible=true')).toHaveCount(1);
  await expect(advanced(page).getByText(SAME_FAMILY)).toBeVisible();

  await advanced(page).locator('summary').click();
  await expect(advanced(page)).not.toHaveAttribute('open');
  await expect(page.getByText(SAME_FAMILY).locator('visible=true')).toHaveCount(1);
  await expect(advanced(page).getByText(SAME_FAMILY)).toBeHidden();
  await expect(advanced(page).locator('xpath=preceding-sibling::*[1]')).toHaveText(SAME_FAMILY);
  await expect(page.getByRole('region', { name: 'Sign in with ChatGPT' }).getByText(SAME_FAMILY)).toHaveCount(0);
});

test('a person with one OpenRouter key reads no same-family sentence, Advanced open or closed', async ({ page }) => {
  await noCompanion(page);
  await startWith(page, { connections: { openrouter: { apiKey: 'sk-or-e2e' } } });
  await page.goto('#/connections');
  await expect(page.getByLabel('Verifier model')).toHaveValue('openrouter|openai/gpt-6.2-sol');
  await advanced(page).locator('summary').click();
  await expect(page.getByText(SAME_FAMILY)).toHaveCount(0);
});
