import { type Locator, type Page, expect } from '@playwright/test';
import { CORS, claudeJson, connect } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// Pictures of connecting an AI on the live Knowsis Studio: the question, keys, Presets and Roles, local models, the
// Knowsis App with ChatGPT, and judge mode. Every model, local server, Companion and site call is answered here with a
// recorded reply (e2e/connections.spec.ts, connect-dialog.spec.ts, automatic.spec.ts, chatgpt.spec.ts, judge.spec.ts);
// the harness refuses any model request that is not.

const QUESTION = 'How do you want to connect an AI?';
const dialog = (page: Page) => page.getByRole('dialog', { name: QUESTION });
const warning = (page: Page) => page.getByRole('dialog', { name: 'Knowsis cannot make new material without an AI' });
const status = (page: Page) => page.locator('.hero .status');
const presets = (page: Page) => page.getByRole('group', { name: 'Preset' }).getByRole('button');
const row = (page: Page, name: string) => page.locator('.row', { hasText: name });
const chatgpt = (page: Page) => row(page, 'ChatGPT Plus or Pro');
const local = (page: Page) => row(page, 'Models on your computer');

/** Fake keys: nothing is ever sent with them, and a test of a key is answered by the capture. */
const ANTHROPIC = { anthropic: { apiKey: 'sk-ant-e2e' } };
const GOOGLE = { google: { apiKey: 'AIza-e2e' } };
const OPENAI = { openai: { apiKey: 'sk-e2e' } };
const OLLAMA = { local: { baseURL: 'http://localhost:11434/v1' } };

type Stored = { connections?: object; ai?: object };
/** Starts a person with these Connections and choices, set once so a reload keeps what the screen saved. */
async function startWith(page: Page, { connections, ai }: Stored = {}) {
  await page.addInitScript(
    ([c, a]) => {
      if (c && !localStorage.getItem('synapse.connections')) localStorage.setItem('synapse.connections', c);
      if (a && !localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', a);
    },
    [connections && JSON.stringify(connections), ai && JSON.stringify(ai)] as const,
  );
}

/** Brings an element to the top of the window, so a picture of the window shows it and what follows. */
async function bring(target: Locator, block: ScrollLogicalPosition = 'start') {
  await target.evaluate((el, at) => el.scrollIntoView({ block: at, behavior: 'instant' }), block);
  await target.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
const presetBox = (page: Page) => page.locator('section[aria-labelledby="preset-h"]');
const providers = (page: Page) => page.locator('#prov-h');

/** A window tall enough for the Preset buttons and the whole Roles table at once, or for a long dialog; the page is back at its top. */
async function tall(page: Page, height = 1080) {
  await page.setViewportSize({ width: 1280, height });
  await page.evaluate(() => scrollTo(0, 0));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
const wide = (page: Page) => page.setViewportSize({ width: 1280, height: 720 });

/** The site has no /api/session (as on GitHub Pages), so the Judge access box is left out of a picture that is not about it. */
const noJudge = (page: Page) => page.route('**/api/session', (route) => route.fulfill({ status: 404, json: {} }));

const noApp = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));

const CLAUDE_OK = {
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
  content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', stop_details: null,
  usage: { input_tokens: 9, output_tokens: 1 },
};
const CLAUDE_REFUSED = { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } };

/** Holds a recorded reply until `release()`, so a picture can show the test that is running. */
function hold() {
  let release = () => {};
  const held = new Promise<void>((go) => (release = go));
  return { held, release };
}

const KEY = 'sk-ant-e2e-pitch-Z9Y8';

// The presenter's own computer is a Mac, so a picture that names a system names that one; the Windows and Linux ones say so.
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
test.use({ userAgent: MAC });

// --- 1. Connecting an AI: the question -------------------------------------------------------------------------------

test.describe('a first visit', () => {
  test.use({ lookedAround: false });

  test('asks how to connect an AI, one way at a time, and ends with the key connected', async ({ page }) => {
    await noApp(page);
    const answer = hold();
    await page.route('https://api.anthropic.com/**', async (route) => (await answer.held, route.fulfill({ json: CLAUDE_OK, headers: CORS })));
    await page.goto('#/handout');
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).locator('.way b')).toHaveText(['Sign in with ChatGPT', 'Models on your computer', 'An API key']);
    await shot(page, 'connections/01-first-visit-question');

    // Not now: the question closes, and the Studio says what cannot be made without an AI, with a way back.
    await dialog(page).getByRole('button', { name: 'Not now' }).click();
    await expect(warning(page)).toBeVisible();
    await expect(warning(page).getByRole('button', { name: 'Connect an AI' })).toBeFocused();
    await shot(page, 'connections/02-first-visit-warning');
    await warning(page).getByRole('button', { name: 'Connect an AI' }).click();

    // The key way: a plan is not a key, a key is made in the provider's console.
    await dialog(page).getByRole('button', { name: /^An API key/ }).click();
    await expect(dialog(page)).toContainText('A Claude Pro or Google AI Pro plan does not include an API key');
    await dialog(page).getByLabel('Provider').selectOption('anthropic');
    await expect(dialog(page).getByRole('link', { name: 'Get a key' })).toHaveAttribute('href', 'https://console.anthropic.com/settings/keys');
    await expect(dialog(page).getByRole('button', { name: 'Save and test' })).toBeDisabled();
    await shot(page, 'connections/03-way-key');

    await dialog(page).getByLabel('Anthropic API key').fill(KEY);
    await shot(page, 'connections/04-way-key-typed');
    await dialog(page).getByRole('button', { name: 'Save and test' }).click();
    await expect(dialog(page).getByRole('status')).toHaveText('Testing…');
    await shot(page, 'connections/05-key-testing');

    answer.release();
    await expect(dialog(page).getByText(/claude-haiku-5-5 answered in/)).toBeVisible();
    await expect(dialog(page).locator('.done')).toHaveText('Connected. Knowsis can make a handout now.');
    await shot(page, 'connections/06-key-connected');
    await dialog(page).getByRole('button', { name: 'Done' }).click();
    await expect(dialog(page)).toBeHidden();
    // The Studio now knows an AI: the sidebar names the Preset and the models, and Home says what to do next.
    await expect(page.locator('.side .model')).toContainText('Preset · Automatic');
    await bring(page.locator('.side .model'), 'end');
    await shot(page, 'connections/07-sidebar-names-the-models', { of: page.locator('.side .model') });
  });

  test('says when a key is refused, and when it works but the Preset also needs another provider', async ({ page }) => {
    await noApp(page);
    await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ status: 401, json: CLAUDE_REFUSED, headers: CORS }));
    await page.goto('#/connections');
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: /^An API key/ }).click();
    await dialog(page).getByLabel('Provider').selectOption('anthropic');
    await dialog(page).getByLabel('Anthropic API key').fill('sk-ant-e2e-wrong');
    await dialog(page).getByRole('button', { name: 'Save and test' }).click();
    await expect(dialog(page).getByRole('status')).toContainText('Anthropic did not accept this key.');
    await expect(dialog(page).locator('.done')).toHaveCount(0);
    await shot(page, 'connections/08-key-refused');
  });

  test('a key that works while the chosen Preset names another provider says which one is missing', async ({ page }) => {
    await noApp(page);
    await startWith(page, { ai: { preset: 'balanced' } });
    await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: CLAUDE_OK, headers: CORS }));
    await page.goto('#/connections');
    await dialog(page).getByRole('button', { name: /^An API key/ }).click();
    await dialog(page).getByLabel('Provider').selectOption('anthropic');
    await dialog(page).getByLabel('Anthropic API key').fill('sk-ant-e2e-balanced');
    await dialog(page).getByRole('button', { name: 'Save and test' }).click();
    await expect(dialog(page).locator('.done')).toHaveText('Connected, but your Roles also run on Google Gemini, which is not connected. Close this and connect it, or pick another Preset.');
    await shot(page, 'connections/09-key-connected-other-provider-missing');
  });
});

// --- 2. The AI connections screen: keys ------------------------------------------------------------------------------

test('AI connections with no AI: every Role says nothing is connected', async ({ page }) => {
  await noApp(page);
  await startWith(page);
  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'AI connections' })).toBeVisible();
  await expect(presets(page).first()).toHaveText('Automatic');
  await expect(presets(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Writer model').locator('option:checked')).toHaveText('Nothing connected fills this Role');
  await shot(page, 'connections/10-page-no-ai');
  await shot(page, 'connections/11-page-no-ai-whole-page', { fullPage: true });
  await bring(page.locator('.side .model'), 'end');
  await shot(page, 'connections/29-sidebar-no-ai', { of: page.locator('.side .model') });
});

test('a key is added on the screen, tested, and kept out of every address and the console', async ({ page }) => {
  await noApp(page);
  const printed: string[] = [];
  page.on('console', (message) => printed.push(message.text()));
  const keySentTo = new Set<string>();
  page.on('request', (request) => {
    expect(request.url()).not.toContain(KEY);
    if (Object.values(request.headers()).some((v) => v.includes(KEY))) keySentTo.add(new URL(request.url()).host);
  });
  const answer = hold();
  await page.route('https://api.anthropic.com/**', async (route) => (await answer.held, route.fulfill({ json: CLAUDE_OK, headers: CORS })));
  await page.goto('#/connections');
  const anthropic = row(page, 'Anthropic');
  await anthropic.getByRole('button', { name: 'Add key' }).click();
  await anthropic.getByLabel('Anthropic API key').fill(KEY);
  await bring(providers(page));
  await shot(page, 'connections/12-page-add-key');

  await anthropic.getByRole('button', { name: 'Save and test' }).click();
  await expect(anthropic.getByText('Testing…')).toBeVisible();
  await shot(page, 'connections/13-page-key-testing');

  answer.release();
  await expect(anthropic.getByText('Connected')).toBeVisible();
  await expect(anthropic.getByText(/claude-haiku-5-5 answered in/)).toBeVisible();
  await expect(anthropic.getByText('····Z9Y8')).toBeVisible();
  await shot(page, 'connections/14-page-key-connected');

  // Only the provider ever heard the key; the address and the console never held it.
  expect([...keySentTo]).toEqual(['api.anthropic.com']);
  expect(printed.join('\n')).not.toContain(KEY);
  expect(page.url()).not.toContain(KEY);
  await bring(page.locator('#where-h'), 'center');
  await shot(page, 'connections/15-keys-stay-on-this-device', { of: page.locator('section[aria-labelledby="where-h"]') });
});

test('a key the provider refuses is said plainly on the screen', async ({ page }) => {
  await noApp(page);
  await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ status: 401, json: CLAUDE_REFUSED, headers: CORS }));
  await page.goto('#/connections');
  const anthropic = row(page, 'Anthropic');
  await anthropic.getByRole('button', { name: 'Add key' }).click();
  await anthropic.getByLabel('Anthropic API key').fill('sk-ant-e2e-wrong');
  await anthropic.getByRole('button', { name: 'Save and test' }).click();
  await expect(anthropic.getByText('Not working')).toBeVisible();
  await expect(anthropic.getByRole('status')).toContainText('Anthropic did not accept this key.');
  await bring(providers(page));
  await shot(page, 'connections/16-page-key-refused');
});

// --- 3. Presets and Roles --------------------------------------------------------------------------------------------

test('each Preset fills the Roles its own way, and the verifier is meant to be another family', async ({ page }) => {
  await noApp(page);
  await startWith(page, { connections: { ...ANTHROPIC, ...GOOGLE, ...OPENAI, ...OLLAMA }, ai: { preset: 'balanced', localModels: ['gpt-oss:20b', 'gemma4:12b', 'qwen3.6:27b'] } });
  await noJudge(page);
  await page.goto('#/connections');
  await expect(presets(page)).toHaveText(['Automatic', 'Best quality', 'Balanced', 'Budget', 'OpenAI', 'Fully local']);
  const table = [
    ['Automatic', 'automatic', 'Fills each Role from the AI you connected.', 17, 'anthropic|claude-opus-5-5'],
    ['Best quality', 'best-quality', 'Handouts and decks you publish', 18, 'anthropic|claude-opus-5-5'],
    ['Balanced', 'balanced', 'Everyday study material', 19, 'anthropic|claude-sonnet-5-5'],
    ['Budget', 'budget', 'Drafts and large batches', 20, 'anthropic|claude-haiku-5-5'],
    ['OpenAI', 'openai', 'People with an OpenAI key', 21, 'openai|gpt-6.2-sol'],
    ['Fully local', 'fully-local', 'Private or offline work on your own computer', 22, 'local|gpt-oss:20b'],
  ] as const;
  for (const [name, slug, use, n, writer] of table) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(presetBox(page).locator('.section-h .muted')).toHaveText(use);
    if (name !== 'Automatic') await expect(page.getByLabel('Writer model')).toHaveValue(writer);
    await tall(page);
    await shot(page, `connections/${n}-preset-${slug}`);
  }
  // Balanced writes with Claude and checks with Gemini: the verifier row says so.
  await page.getByRole('button', { name: 'Balanced' }).click();
  await expect(page.getByLabel('Verifier model')).toHaveValue('google|gemini-4-hydrogen');
  await expect(page.getByText('Other family')).toBeVisible();
  await shot(page, 'connections/23-roles-other-family', { of: page.locator('tr', { hasText: 'Verifier' }) });
});

test('a Role overridden, and the warning when writer and verifier share a model family', async ({ page }) => {
  await noApp(page);
  await startWith(page, { connections: { ...ANTHROPIC, ...GOOGLE }, ai: { preset: 'balanced' } });
  await noJudge(page);
  await page.goto('#/connections');
  await page.getByLabel('Verifier model').selectOption('anthropic|claude-opus-5-5');
  await expect(page.getByText('Same family as the writer', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Checks use the same family as the writer' })).toBeVisible();
  await expect(page.getByText(/1 role changed from Balanced/)).toBeVisible();
  await tall(page);
  await shot(page, 'connections/24-warning-same-family');
  await shot(page, 'connections/25-warning-same-family-closeup', { of: page.locator('tr', { hasText: 'Verifier' }) });
  await shot(page, 'connections/26-role-overridden', { of: presetBox(page) });

  // It lasts: the choice is kept in this browser, and the Preset's own button gives the Preset back.
  await page.reload();
  await expect(page.getByLabel('Verifier model')).toHaveValue('anthropic|claude-opus-5-5');
  await page.getByRole('button', { name: 'Balanced' }).click();
  await expect(page.getByText('Other family')).toBeVisible();
});

test('the specialty profile new handouts are made with', async ({ page }) => {
  await noApp(page);
  await page.goto('#/connections');
  const picker = page.getByRole('combobox', { name: 'Specialty profile' });
  await expect(picker).toHaveValue('mdcu-medicine');
  await expect(picker.locator('option', { hasText: 'MDCU medicine' })).toHaveCount(1);
  await bring(page.locator('#profile-h'), 'center');
  await shot(page, 'connections/27-specialty-profile', { of: page.locator('section[aria-labelledby="profile-h"]') });
});

test('the Skill Pack for people with a Claude Pro or Google AI Pro plan', async ({ page }) => {
  await noApp(page);
  await page.goto('#/connections');
  await expect(page.getByRole('link', { name: 'Get the Skill Pack' })).toHaveAttribute('href', 'https://github.com/KAOPUNnawit/knowsis-skills');
  await bring(page.locator('#pack-h'), 'center');
  await shot(page, 'connections/28-skill-pack-note', { of: page.locator('.notes') });
});

// --- 4. Models on your computer --------------------------------------------------------------------------------------

/** Ollama's `/v1/models`, `/api/ps` and chat answers for a server holding `have`, as e2e/connections.spec.ts answers them. */
async function ollama(page: Page, have: string[]) {
  await page.route('http://localhost:11434/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/v1/models') return route.fulfill({ json: { data: have.map((id) => ({ id })) }, headers: CORS });
    if (pathname === '/api/ps') return route.fulfill({ json: { models: [{ name: have[0], context_length: 32_768 }] }, headers: CORS });
    const reply = { id: 'c1', object: 'chat.completion', created: 1, model: have[0], choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    return route.fulfill({ json: reply, headers: CORS });
  });
}

test('a model server that is not running says what this computer needs, in the question and on the screen', async ({ page }) => {
  await noApp(page);
  await page.route('http://localhost:11434/**', (route) => route.abort('connectionrefused'));
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  const way = dialog(page).getByRole('button', { name: /^Models on your computer/ });
  await expect(way).toContainText('Needs a powerful computer, and making material can take a long time.');
  await way.click();
  await expect(dialog(page).getByLabel('Model server address')).toHaveValue('http://localhost:11434/v1');
  await shot(page, 'local-models/01-question-local-step');

  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).getByRole('status')).toContainText('No model server answered at that address');
  await expect(dialog(page).getByRole('link', { name: 'Download Ollama' })).toHaveAttribute('href', 'https://ollama.com/download');
  await expect(dialog(page).getByText('ollama pull gpt-oss:20b')).toBeVisible();
  await expect(dialog(page).getByText(/Context length to 32k|OLLAMA_CONTEXT_LENGTH=32768/)).toBeVisible();
  await tall(page, 1200);
  await shot(page, 'local-models/02-question-not-running');
  await wide(page);

  // The card on AI connections shows the same steps.
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(local(page).getByText(/No model server answered at that address/)).toBeVisible();
  await bring(local(page), 'center');
  await shot(page, 'local-models/03-card-not-running');
});

test('a model server that refuses this page is running, and the card says how to let the page in', async ({ page }) => {
  await noApp(page);
  // Ollama answers 403 to a page whose address OLLAMA_ORIGINS does not name.
  await page.route('http://localhost:11434/**', (route) => route.fulfill({ status: 403 }));
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Models on your computer/ }).click();
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).getByText(/is running at that address, but it does not let this page talk to it/)).toBeVisible();
  await expect(dialog(page).getByText(new RegExp(`OLLAMA_ORIGINS.*${new URL(page.url()).origin}`))).toBeVisible();
  await expect(dialog(page).getByRole('link', { name: 'Download Ollama' })).toHaveCount(0);
  await tall(page, 900);
  await shot(page, 'local-models/04-question-refuses-this-page');
  await wide(page);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await bring(local(page), 'center');
  await shot(page, 'local-models/05-card-refuses-this-page');
});

test('a server that lacks the Fully local Preset’s models: download them from the card, watch it work, and the models are listed', async ({ page }) => {
  await noApp(page);
  await startWith(page, { ai: { preset: 'local' } });
  await noJudge(page);
  const have = ['gpt-oss:20b'];
  await ollama(page, have);
  // Ollama sends a line of JSON for each step, and a line for each layer with its bytes so far. This page answers the
  // download itself, line by line, so the bar can be shown part-way. Sizes are the placeholders of e2e/connections.spec.ts.
  await page.addInitScript(() => {
    const real = window.fetch;
    const open: Record<string, ReadableStreamDefaultController<Uint8Array>> = {};
    Object.assign(window, { pulled: open });
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin !== 'http://localhost:11434' || url.pathname !== '/api/pull') return real(input, init);
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      const body = new ReadableStream<Uint8Array>({ start: (controller) => void (open[model] = controller) });
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/x-ndjson', 'access-control-allow-origin': '*' } }));
    };
  });
  const say = (model: string, line: object) =>
    page.evaluate(([m, l]) => (window as unknown as { pulled: Record<string, ReadableStreamDefaultController<Uint8Array>> }).pulled[m as string]!.enqueue(new TextEncoder().encode(`${JSON.stringify(l)}\n`)), [model, line] as const);
  const finish = async (model: string) => {
    have.push(model);
    await say(model, { status: 'success' });
    await page.evaluate((m) => (window as unknown as { pulled: Record<string, ReadableStreamDefaultController<Uint8Array>> }).pulled[m]!.close(), model);
  };
  const layer = (model: string, completed: number) => say(model, { status: 'pulling layer', digest: `sha256:${model}`, total: 8e9, completed });

  await page.goto('#/connections');
  await local(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(local(page).getByText('The Fully local Preset uses models this server does not have.', { exact: false })).toBeVisible();
  await expect(local(page).getByText('ollama pull gemma4:12b')).toBeVisible();
  await expect(local(page).getByText('ollama pull qwen3.6:27b')).toBeVisible();
  await bring(local(page), 'center');
  await shot(page, 'local-models/06-card-lacks-models');

  await local(page).getByRole('button', { name: 'Download all 2 in Knowsis' }).click();
  const pulling = page.locator('.pulling');
  await expect(pulling).toHaveText('Asking Ollama for gemma4:12b…, then 1 more');
  await expect(pulling.locator('.pulse')).toBeVisible();
  await expect(local(page).getByRole('button', { name: 'Download all 2 in Knowsis' })).toBeDisabled();
  await bring(local(page), 'center');
  await shot(page, 'local-models/07-download-asking');

  await page.waitForFunction(() => 'gemma4:12b' in (window as unknown as { pulled: object }).pulled);
  await say('gemma4:12b', { status: 'pulling manifest' });
  await layer('gemma4:12b', 2.4e9);
  await expect(pulling).toHaveText('Downloading gemma4:12b: 2.4 of 8.0 GB, then 1 more');
  await shot(page, 'local-models/08-download-first-model-part-way');

  await finish('gemma4:12b');
  await page.waitForFunction(() => 'qwen3.6:27b' in (window as unknown as { pulled: object }).pulled);
  await layer('qwen3.6:27b', 3.2e9);
  await expect(pulling).toHaveText('Downloading qwen3.6:27b: 3.2 of 8.0 GB');
  await shot(page, 'local-models/09-download-last-model');

  await finish('qwen3.6:27b');
  // Both are in, so the card tests the server again by itself and has nothing left to ask for.
  await expect(local(page).getByText(/gpt-oss:20b answered in [\d.]+ s; 3 models found/)).toBeVisible();
  await expect(pulling).toHaveCount(0);
  await expect(page.getByText(/ollama pull/)).toHaveCount(0);
  await expect(local(page).getByText('Connected', { exact: true })).toBeVisible();
  await shot(page, 'local-models/10-models-listed-connected');
  await bring(presetBox(page));
  await tall(page);
  await shot(page, 'local-models/11-roles-on-local-models');
  await wide(page);

  // The same Home as a key gives, on the Fully local Preset.
  await page.goto('#/');
  await expect(status(page)).toContainText(/Ready\s*gpt-oss 20B writes, Gemma 4 12B checks\./);
  await expect(page.locator('.hero .try')).toBeVisible();
  await shot(page, 'home/15-ready-fully-local');
});

test('a server that lists only a model the Preset does not use connects, and the question says which models are missing', async ({ page }) => {
  await noApp(page);
  await startWith(page, { ai: { preset: 'local' } });
  await ollama(page, ['llama3.2:1b']);
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Models on your computer/ }).click();
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).getByText(/llama3\.2:1b answered in/)).toBeVisible();
  await expect(dialog(page).locator('code')).toHaveText(['ollama pull gpt-oss:20b', 'ollama pull gemma4:12b', 'ollama pull qwen3.6:27b']);
  await expect(dialog(page).locator('.done')).toHaveText('Connected, but your Roles use gpt-oss:20b and gemma4:12b, which your local model server did not list. Download them, or close this and pick another Preset.');
  await tall(page, 1200);
  await shot(page, 'local-models/12-question-connected-models-missing');
  await wide(page);

  // Home does not say Ready: the Roles use models the server did not list, so no sample is offered.
  await page.goto('#/');
  await expect(status(page)).toContainText(/One more step\s*Your Roles use gpt-oss:20b and gemma4:12b, which your local model server did not list at its last test\./);
  await expect(page.locator('.hero .try')).toHaveCount(0);
  await shot(page, 'home/06-status-one-more-step-local-models-missing');
});

// --- 5. The Knowsis App and ChatGPT ----------------------------------------------------------------------------------

const RELEASE = 'https://github.com/kaopunnawit/knowsis/releases/latest/download';

interface Plan { signedIn: boolean; email: string | null; planUsage: boolean }
const OUT: Plan = { signedIn: false, email: null, planUsage: false };
const IN: Plan = { signedIn: true, email: 'student@example.com', planUsage: true };

/** A Knowsis App whose ChatGPT sign-in the capture steers by changing `plan`, answering as the real one does (chatgpt.spec.ts). The Studio never gets an address, a code or a token. */
async function companion(page: Page, plan: Plan, answers: { revoked?: boolean; notStarted?: string; models?: unknown[] } = {}) {
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const call = `${route.request().method()} ${pathname}`;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: CORS });
    if (call === 'GET /health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.0', runMode: 'Knowsis App' });
    if (call === 'GET /capabilities') return json({ gpus: [], auto: null, whisperCpp: [] });
    if (call === 'GET /chatgpt') return json(plan);
    if (call === 'POST /chatgpt/sign-in') return json(answers.notStarted ? { started: false, detail: answers.notStarted } : { started: true });
    if (call === 'POST /chatgpt/sign-out') {
      Object.assign(plan, OUT);
      return json({ signedIn: false, revoked: answers.revoked ?? true });
    }
    // OpenAI's entries, which the Companion passes on, name a model by `slug`.
    if (call === 'GET /chatgpt/v1/models') return json({ models: answers.models ?? [{ slug: 'gpt-6-luna', display_name: 'GPT-6 Luna', visibility: 'list' }, { id: 'a-model-of-tomorrow' }] });
    return json({ detail: 'Not Found' }, 404);
  });
}

test.describe('a Mac visitor', () => {
  test.use({ userAgent: MAC });

  test('with no Knowsis App is offered the .dmg and the Mac steps', async ({ page }) => {
    await noApp(page);
    await page.goto('#/connections');
    await expect(chatgpt(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveAttribute('href', `${RELEASE}/KnowsisApp-mac.dmg`);
    await expect(chatgpt(page)).toContainText('Download it for Mac and open it, then reload this page.');
    await expect(chatgpt(page)).toContainText('Chrome, Edge or Firefox, not from Safari yet');
    await expect(chatgpt(page)).toContainText('Open Anyway');
    await expect(chatgpt(page)).not.toContainText('Windows');
    await bring(chatgpt(page), 'center');
    await shot(page, 'knowsis-app/01-row-no-app-mac');

    // The question's ChatGPT way offers the same download, and notices the App when the person comes back.
    await bring(page.getByRole('heading', { name: 'AI connections' }), 'start');
    await page.getByRole('button', { name: 'Choose how to connect' }).click();
    await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
    await expect(dialog(page)).toContainText('The Knowsis App is not running on this computer.');
    await expect(dialog(page).locator('a.btn')).toHaveAttribute('href', `${RELEASE}/KnowsisApp-mac.dmg`);
    await expect(dialog(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
    await shot(page, 'knowsis-app/04-question-no-app-mac');
  });
});

test.describe('a Windows visitor', () => {
  test.use({ userAgent: WINDOWS });

  test('with no Knowsis App is offered the .exe and the Windows steps', async ({ page }) => {
    await noApp(page);
    await page.goto('#/connections');
    await expect(chatgpt(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveAttribute('href', `${RELEASE}/KnowsisApp.exe`);
    await expect(chatgpt(page)).toContainText('Download it for Windows and open it, then reload this page.');
    await expect(chatgpt(page)).toContainText('choose More info, then Run anyway');
    await expect(chatgpt(page)).not.toContainText('macOS');
    await bring(chatgpt(page), 'center');
    await shot(page, 'knowsis-app/02-row-no-app-windows');
  });
});

test.describe('a Linux visitor', () => {
  test.use({ userAgent: LINUX });

  test('with no Knowsis App is sent to the Companion from source, with no file to download', async ({ page }) => {
    await noApp(page);
    await page.goto('#/connections');
    await expect(chatgpt(page).getByRole('link', { name: 'Run the Companion from source' })).toHaveAttribute('href', 'https://github.com/kaopunnawit/knowsis/blob/main/companion/README.md');
    await expect(chatgpt(page)).toContainText('There is no download for this computer');
    await bring(chatgpt(page), 'center');
    await shot(page, 'knowsis-app/03-row-no-app-linux');
  });
});

test('with the Knowsis App running: Continue with ChatGPT, the sign-in, the plan’s models and sign-out', async ({ page }) => {
  const plan = { ...OUT };
  await noJudge(page);
  await companion(page, plan);
  await page.goto('#/connections');
  await expect(chatgpt(page).getByText('Not connected')).toBeVisible();
  await expect(chatgpt(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveCount(0);
  await expect(chatgpt(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  // The sidebar now says the Knowsis App is there.
  await expect(page.locator('.side .mode')).toHaveText(/App · Companion 0\.1\.0$/);
  await bring(chatgpt(page), 'center');
  await shot(page, 'knowsis-app/05-row-app-running');

  await chatgpt(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect(chatgpt(page).getByText('Waiting for sign-in…')).toBeVisible();
  await expect(chatgpt(page).getByRole('status')).toHaveText('Finish signing in on OpenAI’s page, which the Knowsis App opened in your browser.');
  await expect(chatgpt(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
  await shot(page, 'knowsis-app/06-sign-in-waiting');

  Object.assign(plan, IN);
  await expect(chatgpt(page).getByText('Signed in as student@example.com')).toBeVisible({ timeout: 10_000 });
  await expect(chatgpt(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(chatgpt(page).getByRole('button', { name: 'Sign out of ChatGPT', exact: true })).toHaveText('Sign out');
  await expect(page.getByLabel('Writer model')).toHaveValue('chatgpt|gpt-6-luna');
  await expect(page.getByLabel('Writer model').locator('optgroup[label="ChatGPT plan"] option')).toHaveText(['GPT-6 Luna', 'a-model-of-tomorrow']);
  await bring(chatgpt(page), 'center');
  await shot(page, 'knowsis-app/07-signed-in');
  await tall(page);
  await shot(page, 'knowsis-app/08-roles-filled-by-the-plan');
  await wide(page);

  // Home, with the plan's model writing.
  await page.goto('#/');
  await expect(status(page)).toContainText(/Ready\s*GPT-6 Luna writes/);
  await shot(page, 'home/16-ready-chatgpt-plan');

  await page.goto('#/connections');
  await expect(chatgpt(page).getByText('Connected', { exact: true })).toBeVisible();
  await bring(chatgpt(page), 'center');
  await chatgpt(page).getByRole('button', { name: 'Sign out of ChatGPT' }).click();
  await expect(chatgpt(page).getByText('Not connected')).toBeVisible();
  await expect(chatgpt(page).getByRole('status')).toHaveCount(0);
  await shot(page, 'knowsis-app/09-signed-out');
});

test('the question’s ChatGPT way signs in through the Knowsis App and ends connected', async ({ page }) => {
  const plan = { ...OUT };
  await companion(page, plan);
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await expect(dialog(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  await shot(page, 'knowsis-app/10-question-chatgpt-ready');
  await dialog(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('Finish signing in on OpenAI’s page, which the Knowsis App opened in your browser.');
  await shot(page, 'knowsis-app/11-question-chatgpt-waiting');
  Object.assign(plan, IN);
  await expect(dialog(page).locator('.done')).toContainText(/^Connected/, { timeout: 10_000 });
  await shot(page, 'knowsis-app/12-question-chatgpt-connected');
});

test('a plan whose models Knowsis does not know says to pick one for each Role', async ({ page }) => {
  await noJudge(page);
  await companion(page, { ...IN }, { models: [{ slug: 'a-model-of-tomorrow', display_name: 'A model of tomorrow', visibility: 'list' }] });
  await page.goto('#/connections');
  await expect(chatgpt(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(chatgpt(page).getByRole('status')).toHaveText('Knowsis does not know this plan’s models yet, so Automatic gives them no Role. To use the plan, pick one of its models for each Role above.');
  await expect(page.getByLabel('Writer model')).toHaveValue('');
  await bring(chatgpt(page), 'center');
  await shot(page, 'knowsis-app/13-plan-models-not-known');
  await page.getByLabel('Writer model').selectOption('chatgpt|a-model-of-tomorrow');
  await expect(chatgpt(page).getByRole('status')).toHaveCount(0);
  await tall(page);
  await shot(page, 'knowsis-app/14-plan-model-picked-for-the-writer');
});

test('a sign-in with no plan usage, sign-out OpenAI did not confirm, and a sign-in the App did not start', async ({ page }) => {
  await companion(page, { ...IN, planUsage: false });
  await page.goto('#/connections');
  await expect(chatgpt(page).getByText('No plan usage')).toBeVisible();
  await expect(chatgpt(page).getByRole('status')).toContainText('does not allow plan usage, so no Role can use it');
  await bring(chatgpt(page), 'center');
  await shot(page, 'knowsis-app/15-no-plan-usage');

  const second = await page.context().newPage();
  await companion(second, { ...IN }, { revoked: false });
  await second.goto('#/connections');
  await expect(chatgpt(second).getByText('Connected', { exact: true })).toBeVisible();
  await chatgpt(second).getByRole('button', { name: 'Sign out of ChatGPT' }).click();
  await expect(chatgpt(second).getByRole('status')).toHaveText('Signed out on this computer. OpenAI did not confirm that it ended the sign-in on its side.');
  await bring(chatgpt(second), 'center');
  await shot(second, 'knowsis-app/16-sign-out-not-confirmed');

  const third = await page.context().newPage();
  await companion(third, { ...OUT }, { notStarted: 'A ChatGPT sign-in is already open in the browser. Finish it there, or try again in half a minute.' });
  await third.goto('#/connections');
  await chatgpt(third).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect(chatgpt(third).getByRole('status')).toHaveText('A ChatGPT sign-in is already open in the browser. Finish it there, or try again in half a minute.');
  await bring(chatgpt(third), 'center');
  await shot(third, 'knowsis-app/17-sign-in-not-started');
});

// --- 6. Judge mode ---------------------------------------------------------------------------------------------------

/** The site's /api/session, answered here: a judge code is never sent to the real site, and the code below is made up. */
async function fakeSession(page: Page) {
  let signedIn = false;
  await page.route('**/api/session', (route) => {
    const method = route.request().method();
    if (method === 'DELETE') return (signedIn = false), route.fulfill({ status: 204 });
    if (method === 'POST') signedIn = (route.request().postDataJSON() as { code: string }).code === 'demo-judge-code';
    return signedIn ? route.fulfill({ json: { role: 'judge' } }) : route.fulfill({ status: 401, json: { error: 'That judge code is not right.' } });
  });
}

test('a judge signs in with a code, every Role runs on Knowsis’s account, and sign-out brings back the person’s own keys', async ({ page }) => {
  await noApp(page);
  await connect(page);
  await fakeSession(page);
  await page.goto('#/connections');
  const box = page.locator('section[aria-labelledby="judge-h"]');
  await expect(box.getByText('Have a judge code?')).toBeVisible();
  await shot(page, 'judge-mode/01-judge-access-box');

  await box.getByLabel('Judge code').fill('not-the-code');
  await box.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(box.getByText('That judge code is not right.')).toBeVisible();
  await shot(page, 'judge-mode/02-wrong-code');

  await box.getByLabel('Judge code').fill('demo-judge-code');
  await box.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(box.getByText('Signed in', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Balanced' })).toBeDisabled();
  await expect(page.getByLabel('Writer model')).toBeDisabled();
  await shot(page, 'judge-mode/03-signed-in');
  await tall(page, 1240);
  await shot(page, 'judge-mode/04-every-role-on-knowsis-account');
  await wide(page);
  await expect(page.locator('.side .mode')).toHaveText('Judge mode: AI runs on Knowsis’s account');
  await shot(page, 'judge-mode/05-sidebar-judge-mode', { of: page.locator('.side .model') });

  await page.goto('#/');
  await expect(status(page)).toContainText(/Judge mode\s*The AI runs on Knowsis’s account\. Tap a sample to watch a handout build\./);
  await expect(page.locator('.hero .try .btn')).toHaveCount(3);
  await shot(page, 'judge-mode/06-home-judge-mode');

  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Judge code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Balanced' })).toBeEnabled();
  await expect(page.locator('.side .mode')).toHaveText('Knowsis Web');
  await shot(page, 'judge-mode/07-signed-out-own-keys-back');
});

test('a judge link signs in and takes the code out of the address', async ({ page }) => {
  await noApp(page);
  await fakeSession(page);
  await page.goto('?judge=demo-judge-code#/connections');
  await expect(page.getByRole('status').filter({ hasText: 'Judge mode: AI runs on Knowsis’s account' })).toBeVisible();
  expect(page.url()).not.toContain('demo-judge-code');
  await shot(page, 'judge-mode/08-judge-link-signed-in');
});
