import { writeFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { CORS, SIGNED_OUT, connect, openMenu, test } from './fixtures.ts';

// The dialog that asks which of three ways to connect an AI (#399). It uses the screen's own sign-in, key and local
// model parts, so every request here is answered by a fake, as in chatgpt.spec.ts and connections.spec.ts.

const QUESTION = 'How do you want to connect an AI?';
const dialog = (page: Page) => page.getByRole('dialog', { name: QUESTION });

const HEALTH = { ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' };
const CAPABILITIES = { gpus: [], auto: null, whisperCpp: [] };
/** A Companion whose ChatGPT sign-in the test steers by changing `plan`, as chatgpt.spec.ts does. */
async function companion(page: Page, plan: { signedIn: boolean; email: string | null; planUsage: boolean }, models: unknown[] = [{ slug: 'gpt-6-luna' }]) {
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const call = `${route.request().method()} ${new URL(route.request().url()).pathname}`;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: CORS });
    if (call === 'GET /health') return json(HEALTH);
    if (call === 'GET /capabilities') return json(CAPABILITIES);
    if (call === 'GET /chatgpt') return json(plan);
    if (call === 'POST /chatgpt/sign-in') return json({ started: true });
    if (call === 'GET /chatgpt/v1/models') return json({ models });
    return json({ detail: 'Not Found' }, 404);
  });
}
const noCompanion = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));

const CLAUDE_OK = {
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
  content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', stop_details: null,
  usage: { input_tokens: 9, output_tokens: 1 },
};
/** Opens the dialog from the screen's button and takes the key way with an Anthropic key. */
async function addKey(page: Page, key = 'sk-ant-e2e-dialog') {
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^An API key/ }).click();
  await dialog(page).getByLabel('Provider').selectOption('anthropic');
  await expect(dialog(page).getByRole('button', { name: 'Save and test' })).toBeDisabled();
  await dialog(page).getByLabel('Anthropic API key').fill(key);
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
}

test('with no AI connected, Connect an AI on Home asks which of three ways, ChatGPT first, and Escape gives the keyboard back', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/');
  await page.locator('.hero .status').getByRole('link', { name: 'Connect an AI' }).click();

  await expect(dialog(page)).toBeVisible();
  // The question opens once: the address loses what asked for it, so a reload asks nothing.
  await expect(page).toHaveURL(/#\/connections$/);
  await expect(dialog(page).locator('.way b')).toHaveText(['Sign in with ChatGPT', 'An API key', 'Models on your computer']);
  await expect(dialog(page).locator('.way .meta')).toHaveText([
    'For most people. Uses your paid ChatGPT plan from OpenAI, such as Plus or Pro. It is your plan, not an API key. The sign-in happens in the Knowsis App, which you download and open.',
    'For people with an API key from Anthropic, Google, OpenAI or OpenRouter.',
    'For private or offline work. Needs a powerful computer, and making material can take a long time.',
  ]);
  await expect(dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  // The link that asked is gone with Home, so the keyboard goes to the heading of the screen the question was over.
  await expect(page.getByRole('heading', { name: 'AI connections', level: 1 })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'AI connections' })).toBeVisible();
  await expect(dialog(page)).toBeHidden();
});

test('the key way says a key is apart from a chat plan, saves and tests the key, and says the AI is connected', async ({ page }) => {
  await noCompanion(page);
  // The test is held until the dialog has shown that it runs.
  let answer = () => {};
  const held = new Promise<void>((go) => (answer = go));
  await page.route('https://api.anthropic.com/**', async (route) => (await held, route.fulfill({ json: CLAUDE_OK, headers: CORS })));
  await page.goto('#/connections');
  await expect(dialog(page)).toBeHidden();
  const opener = page.getByRole('button', { name: 'Choose how to connect' });
  await opener.click();
  await dialog(page).getByRole('button', { name: /^An API key/ }).click();

  await expect(dialog(page)).toContainText('A Claude Pro or Google AI Pro plan does not include an API key: a key is made in the provider’s developer console and billed apart from the plan.');
  await dialog(page).getByLabel('Provider').selectOption('anthropic');
  await expect(dialog(page).getByRole('link', { name: 'Get a key' })).toHaveAttribute('href', 'https://console.anthropic.com/settings/keys');
  // Nothing to save until a key is typed.
  await expect(dialog(page).getByRole('button', { name: 'Save and test' })).toBeDisabled();
  await dialog(page).getByLabel('Anthropic API key').fill('sk-ant-e2e-dialog');
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();

  await expect(dialog(page).getByRole('status')).toHaveText('Testing…');
  await expect(dialog(page).getByRole('button', { name: 'Save and test' })).toBeDisabled();
  answer();
  await expect(dialog(page).getByText(/claude-haiku-5-5 answered in/)).toBeVisible();
  await expect(dialog(page).locator('.done')).toHaveText('Connected. Knowsis can make a handout now.');
  // The same Connection the Providers list shows: the dialog keeps no key of its own.
  await expect(page.locator('.row', { hasText: 'Anthropic' }).getByText('····alog')).toBeAttached();
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(opener).toBeFocused();
});

test('a key its provider refuses says so in the dialog, and the dialog does not say connected', async ({ page }) => {
  await noCompanion(page);
  await page.route('https://api.anthropic.com/**', (route) =>
    route.fulfill({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, headers: CORS }),
  );
  await addKey(page);
  await expect(dialog(page).getByRole('status')).toContainText('Anthropic did not accept this key.');
  await expect(dialog(page).locator('.done')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Back' }).click();
  await expect(dialog(page).getByRole('button', { name: /^An API key/ })).toBeFocused();
});

test('a key that works while the chosen Preset still names another provider says which one is missing', async ({ page }) => {
  await noCompanion(page);
  await page.addInitScript(() => localStorage.getItem('synapse.ai') ?? localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'balanced' })));
  await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: CLAUDE_OK, headers: CORS }));
  await addKey(page);
  await expect(dialog(page).locator('.done')).toHaveText('Connected, but your Roles also run on Google Gemini, which is not connected. Close this and connect it, or pick another Preset.');
});

test('a model server that lacks the Fully local Preset’s models connects, but neither the dialog nor Home says a handout can be made (#420)', async ({ page }) => {
  await noCompanion(page);
  await page.addInitScript(() => localStorage.getItem('synapse.ai') ?? localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'local' })));
  // The server lists one model, which the Preset does not use, and that model answers the connection test.
  await page.route('http://localhost:11434/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/v1/models') return route.fulfill({ json: { data: [{ id: 'llama3.2:1b' }] }, headers: CORS });
    if (pathname === '/api/ps') return route.fulfill({ json: { models: [{ name: 'llama3.2:1b', context_length: 32_768 }] }, headers: CORS });
    const reply = { id: 'c1', object: 'chat.completion', created: 1, model: 'llama3.2:1b', choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    return route.fulfill({ json: reply, headers: CORS });
  });
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Models on your computer/ }).click();
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).getByText(/llama3\.2:1b answered in/)).toBeVisible();
  // The download steps are listed once, and the done line names the ones a handout calls: the coder's is the Playground's.
  await expect(dialog(page).locator('code')).toHaveText(['ollama pull gpt-oss:20b', 'ollama pull gemma4:12b', 'ollama pull qwen3.6:27b']);
  await expect(dialog(page).locator('.done')).toHaveText('Connected, but your Roles use gpt-oss:20b and gemma4:12b, which your local model server did not list. Download them, or close this and pick another Preset.');

  await page.goto('#/');
  const status = page.locator('.hero .status');
  await expect(status).toContainText(/One more step\s*Your Roles use gpt-oss:20b and gemma4:12b, which your local model server did not list at its last test\. Test it again, download them or pick another Preset\./);
  await expect(status).not.toContainText('Ready');
  await expect(page.locator('.hero .try')).toHaveCount(0);
});

test('the local way says what it needs before the person commits, and says when no model server answers', async ({ page }) => {
  await noCompanion(page);
  await page.route('http://localhost:11434/**', (route) => route.abort('connectionrefused'));
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  const localWay = dialog(page).getByRole('button', { name: /^Models on your computer/ });
  await expect(localWay).toContainText('Needs a powerful computer, and making material can take a long time.');
  // The local test goes from this page to the model server; the Knowsis App is not needed for it.
  await expect(localWay).not.toContainText('Knowsis App');
  await localWay.click();

  // Nothing is assumed installed: the steps follow a failed test.
  await expect(dialog(page)).toContainText('Press Save and test to look for a model server on this computer, such as Ollama or LM Studio. If something is missing, the steps to set it up follow.');
  await expect(dialog(page)).toContainText('Ollama’s address is http://localhost:11434/v1. For LM Studio, paste LM Studio’s own address.');
  await expect(dialog(page).getByLabel('Model server address')).toHaveValue('http://localhost:11434/v1');
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).getByRole('status')).toContainText('No model server answered at that address');
  // The same steps as the card (#402): Ollama, the Fully local Preset's models and Ollama's settings.
  await expect(dialog(page).getByRole('link', { name: 'Download Ollama' })).toHaveAttribute('href', 'https://ollama.com/download');
  await expect(dialog(page).getByText('ollama pull gpt-oss:20b')).toBeVisible();
  // Ollama's slider on Windows and macOS, the setting itself elsewhere.
  await expect(dialog(page).getByText(/Context length to 32k|OLLAMA_CONTEXT_LENGTH=32768/)).toBeVisible();
  await expect(dialog(page)).toContainText('Then press Save and test again.');
  await expect(dialog(page).locator('.done')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Back' }).click();
  await expect(dialog(page).locator('.way')).toHaveCount(3);
  // The keyboard is back on the way it left.
  await expect(localWay).toBeFocused();
});

test('the local way shows how to let this page in when the model server refuses it', async ({ page }) => {
  await noCompanion(page);
  // Ollama answers 403 to a page whose address OLLAMA_ORIGINS does not name.
  await page.route('http://localhost:11434/**', (route) => route.fulfill({ status: 403 }));
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Models on your computer/ }).click();
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).getByText(/is running at that address, but it does not let this page talk to it/)).toBeVisible();
  await expect(dialog(page).getByText(new RegExp(`OLLAMA_ORIGINS.*${new URL(page.url()).origin}`))).toBeVisible();
  await expect(dialog(page).getByRole('link', { name: 'Download Ollama' })).toHaveCount(0);
});

test('the local way never calls the address in the field Ollama’s, even one Forget left there (#420)', async ({ page }) => {
  await noCompanion(page);
  // LM Studio's address, saved as the local Connection.
  await page.addInitScript(() => localStorage.getItem('synapse.connections') ?? localStorage.setItem('synapse.connections', JSON.stringify({ local: { baseURL: 'http://localhost:1234/v1' } })));
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Forget' }).click();
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Models on your computer/ }).click();
  // Forget drops the Connection, not what the field holds.
  await expect(dialog(page).getByLabel('Model server address')).toHaveValue('http://localhost:1234/v1');
  await expect(dialog(page)).toContainText('Ollama’s address is http://localhost:11434/v1. For LM Studio, paste LM Studio’s own address.');
  await expect(dialog(page)).not.toContainText('filled in is Ollama’s');
});

test('the ChatGPT way offers the Knowsis App when no Companion answers', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await expect(dialog(page)).toContainText('The ChatGPT sign-in happens in the Knowsis App, which shows Knowsis Studio in a window of its own.');
  await expect(dialog(page).locator('a.btn')).toHaveAttribute('href', /KnowsisApp\.exe$|companion\/README\.md$/);
  await expect(dialog(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
  await expect(dialog(page)).not.toContainText('reload');

  // The person starts the Knowsis App and comes back to the page: the dialog asks again, with no reload.
  await page.unroute('http://127.0.0.1:8780/**');
  await companion(page, { signedIn: false, email: null, planUsage: false });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(dialog(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  await expect(dialog(page)).not.toContainText('The Knowsis App is not running');
});

test('the ChatGPT way signs in through the Companion and ends connected, storing nothing about the plan', async ({ page }) => {
  const plan = { signedIn: false, email: null as string | null, planUsage: false };
  await companion(page, plan);
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await dialog(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('Finish signing in on OpenAI’s page, which the Knowsis App opened in your browser.');

  Object.assign(plan, { signedIn: true, email: 'student@example.com', planUsage: true });
  await expect(dialog(page).locator('.done')).toContainText(/^Connected/);
  // Whatever the key, nothing in this browser's storage holds the plan's models or the account.
  const kept = await page.evaluate(() => [localStorage, sessionStorage].flatMap((store) => Object.keys(store).map((key) => `${key} ${store.getItem(key)}`)).join('\n'));
  expect(kept).not.toMatch(/gpt-6-luna|student@example\.com|chatgpt\/v1/);
});

test('a plan whose models Knowsis has not checked ends connected, and says to close the question and check them', async ({ page }) => {
  await companion(page, { signedIn: true, email: 'student@example.com', planUsage: true }, [{ slug: 'a-model-of-tomorrow' }]);
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await expect(dialog(page).locator('.done')).toHaveText(/^Connected, but nothing you connected can fill the planner, writer, .*vision yet\. Close this and pick a model in the Roles table, or connect another AI\.$/);
  await expect(dialog(page).getByRole('status').first()).toHaveText('Knowsis has not checked this plan’s models yet, so Automatic gives them no Role and none is sent a picture. Close this and choose Check models to ask each of them a few tiny questions.');
});

test('a ChatGPT sign-in without plan usage says so in the dialog, and offers to sign out', async ({ page }) => {
  await companion(page, { signedIn: true, email: 'student@example.com', planUsage: false });
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await expect(dialog(page).getByRole('status')).toContainText('does not allow plan usage, so no Role can use it');
  await expect(dialog(page).getByRole('button', { name: 'Sign out of ChatGPT' })).toBeVisible();
  await expect(dialog(page).locator('.done')).toHaveCount(0);
});

test('a person with a Connection is not stopped by the question on the way to AI connections', async ({ page }) => {
  await connect(page);
  await noCompanion(page);
  await page.goto('#/');
  await openMenu(page);
  await page.getByRole('complementary', { name: 'Knowsis' }).getByRole('link', { name: 'AI connections' }).click();
  await expect(page.getByRole('heading', { name: 'AI connections' })).toBeVisible();
  await page.goto('#/connections?connect');
  await expect(page).toHaveURL(/#\/connections$/);
  await expect(dialog(page)).toBeHidden();
});

test('on this website the AI is Knowsis’s Claude, so the question is not asked', async ({ page }) => {
  await noCompanion(page);
  await page.route('**/api/hosted', (route) => route.fulfill({ json: { provider: 'anthropic' } }));
  await page.goto('#/connections?connect');
  await expect(page.locator('#hosted-h')).toBeVisible();
  await expect(page).toHaveURL(/#\/connections$/);
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Choose how to connect' })).toHaveCount(0);
});

test('the Guide’s and the Playground’s links to AI connections ask the question when nothing is connected', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/guide');
  await page.getByRole('region', { name: 'Start here' }).getByRole('link', { name: 'Open AI connections', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await page.goto('#/playground');
  await page.locator('.inset').getByRole('link', { name: 'AI connections' }).click();
  await expect(dialog(page)).toBeVisible();
});

test('on AI connections itself, the sidebar’s link asks the question without a second history entry', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/connections');
  await expect(page.getByRole('heading', { name: 'AI connections' })).toBeVisible();
  const before = await page.evaluate(() => history.length);
  await openMenu(page);
  await page.getByRole('complementary', { name: 'Knowsis' }).getByRole('link', { name: 'AI connections' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/connections$/);
  expect(await page.evaluate(() => history.length)).toBe(before);
});

// #411: with no AI connected, the question opens by itself on every screen but Home and For MDCU.
const WARNING = 'Knowsis cannot make new material without an AI';
const warning = (page: Page) => page.getByRole('dialog', { name: WARNING });
const side = (page: Page) => page.getByRole('complementary', { name: 'Knowsis' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** Notes where the address was each time the question opened in this page, from the first paint on. */
async function recordQuestions(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript((question) => {
    if (window !== window.top) return;
    const opened: string[] = [];
    Object.assign(window, { 'questions opened': opened });
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target as Element;
        if (r.oldValue === null && el.hasAttribute('open') && el.textContent?.includes(question)) opened.push(location.hash);
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['open'], attributeOldValue: true });
  }, QUESTION);
  return () => page.evaluate(() => (window as unknown as Record<string, string[]>)['questions opened']!);
}

/** Waits until the site has said whether Claude runs on Knowsis's account and the Companion has answered or not. */
const settled = (page: Page) =>
  expect.poll(() => page.evaluate(async () => {
    const { hosted } = await import(/* @vite-ignore */ '/knowsis/src/hosted.ts');
    const { local } = await import(/* @vite-ignore */ '/knowsis/src/companion.ts');
    return hosted.state !== 'checking' && local.checked;
  })).toBe(true);

/** Whether App.vue has the question asked. It decides as the screen changes, before the new screen is drawn. */
const askingNow = (page: Page) => page.evaluate(async () => (await import(/* @vite-ignore */ '/knowsis/src/ai.ts')).asking.value as boolean);

/** When, in ms since 1970, the screen's heading first said `text` and the question first opened in this page. */
async function timeQuestion(page: Page, text: string): Promise<() => Promise<{ heading: number; question: number }>> {
  await page.addInitScript(({ question, text }) => {
    if (window !== window.top) return;
    const at: Record<string, number> = {};
    Object.assign(window, { 'question times': at });
    const now = () => performance.timeOrigin + performance.now();
    new MutationObserver(() => {
      if (!at.heading && document.querySelector('main h1')?.textContent?.includes(text)) at.heading = now();
      if (!at.question && [...document.querySelectorAll('dialog[open]')].some((d) => d.textContent?.includes(question))) at.question = now();
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['open'] });
  }, { question: QUESTION, text });
  return () => page.evaluate(() => (window as unknown as Record<string, { heading: number; question: number }>)['question times']!);
}

test('after looking around, ?connect on any screen asks, the screen’s button opens the same one question, and closing asks nothing more', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/library?connect');
  await expect(dialog(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/library$/);
  await page.keyboard.press('Escape');
  // This tab has chosen to look around already, so no warning follows.
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(heading(page)).toHaveText('Library');
  await expect(heading(page)).toBeFocused();

  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('dialog', { hasText: QUESTION })).toHaveCount(1);
});

test.describe('a tab that has not chosen to look around', () => {
  test.use({ lookedAround: false });

  test('Home and For MDCU never ask nor load the question; the next screen asks on arrival, keyboard on its first way', async ({ page }) => {
    await noCompanion(page);
    const asked = await recordQuestions(page);
    const loaded: string[] = [];
    page.on('request', (request) => request.url().includes('ConnectDialog') && loaded.push(request.url()));
    await page.goto('#/');
    await expect(heading(page)).toHaveText('What do you want to make today?');
    await settled(page);
    await page.goto('#/gallery');
    await expect(page).toHaveURL(/#\/mdcu$/);
    await expect(heading(page)).toHaveText('For MDCU');
    await openMenu(page);
    await side(page).getByRole('link', { name: 'Home', exact: true }).click();
    await expect(heading(page)).toHaveText('What do you want to make today?');
    await openMenu(page);
    await side(page).getByRole('link', { name: 'For MDCU' }).click();
    await expect(heading(page)).toHaveText('For MDCU');
    expect(await asked()).toEqual([]);
    expect(loaded).toEqual([]);

    await openMenu(page);
    await side(page).getByRole('link', { name: 'Peer Tutoring Studio' }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ })).toBeFocused();
    expect(await asked()).toEqual(['#/tutoring']);
    expect(loaded).not.toEqual([]);
  });

  test('a screen asks on arrival by a typed address, and again after a reload', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/library');
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ })).toBeFocused();
    await page.reload();
    await expect(heading(page)).toHaveText('Library');
    await expect(dialog(page)).toBeVisible();
  });

  test('leaving the screen closes the question with no warning, and coming back to it asks again', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/lecture');
    await expect(dialog(page)).toBeVisible();
    await page.goto('#/');
    await expect(heading(page)).toHaveText('What do you want to make today?');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/#\/lecture$/);
    await expect(dialog(page)).toBeVisible();
  });

  test('arriving with ?connect asks twice over, and one question opens', async ({ page }) => {
    await noCompanion(page);
    const asked = await recordQuestions(page);
    await page.goto('#/connections?connect');
    await expect(page).toHaveURL(/#\/connections$/);
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    // Opened once, whether arriving or ?connect asked first.
    expect(await asked()).toHaveLength(1);
  });

  test('closing the question warns; the warning goes back to the question; Escape on the warning is looking around', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/lecture');
    const firstWay = dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ });
    await expect(firstWay).toBeFocused();
    await dialog(page).getByRole('button', { name: 'Not now' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(warning(page)).toBeVisible();
    await expect(warning(page).locator('p')).toHaveText([
      'A handout, a deck, a case, a spot test, a Playground app, and a lecture’s chapters, summary and quiz each need an AI connection.',
      'You can still read the Guide, open the examples on Examples, and open the finished material on For MDCU. To connect one later, choose AI connections in the sidebar, or under the Menu button on a phone.',
    ]);
    await expect(warning(page).getByRole('button')).toHaveText(['Connect an AI', 'Look around without an AI']);
    await expect(warning(page).getByRole('button', { name: 'Connect an AI' })).toBeFocused();

    await warning(page).getByRole('button', { name: 'Connect an AI' }).click();
    await expect(warning(page)).toBeHidden();
    await expect(dialog(page)).toBeVisible();
    await expect(firstWay).toBeFocused();

    // Escape on the question warns as Not now does.
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(warning(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(heading(page)).toBeFocused();
    // One plain flag for this tab, nothing about a plan or a key. The router keeps its scroll places there too.
    const kept = Object.entries(await page.evaluate(() => ({ ...sessionStorage }))).filter(([key]) => !key.startsWith('vue-router:'));
    expect(Object.fromEntries(kept)).toEqual({ 'knowsis.lookAround': 'true' });
  });

  test('looking around ends the asking in this tab, after a reload too; the sidebar still asks; a new tab asks again', async ({ page, context }) => {
    await noCompanion(page);
    const asked = await recordQuestions(page);
    await page.goto('#/handout');
    await dialog(page).getByRole('button', { name: 'Not now' }).click();
    await warning(page).getByRole('button', { name: 'Look around without an AI' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(heading(page)).toBeFocused();

    await openMenu(page);
    await side(page).getByRole('link', { name: 'Peer Tutoring Studio' }).click();
    await expect(heading(page)).toHaveText('Deck builder');
    await page.goto('#/library');
    await expect(heading(page)).toHaveText('Library');
    await openMenu(page);
    await side(page).getByRole('link', { name: 'AI connections' }).click();
    await expect(dialog(page)).toBeVisible();
    expect(await asked()).toEqual(['#/handout', '#/connections']);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    await page.reload();
    await expect(heading(page)).toHaveText('AI connections');
    await openMenu(page);
    await side(page).getByRole('link', { name: 'AI connections' }).click();
    await expect(dialog(page)).toBeVisible();
    // The reload asked nothing: the only question since is the sidebar's.
    expect(await asked()).toEqual(['#/connections']);

    // The choice is this tab's: another tab asks again.
    const tab = await context.newPage();
    await noCompanion(tab);
    await tab.goto('#/library');
    await expect(dialog(tab)).toBeVisible();
  });

  test('connecting closes the question with no warning, it does not come back, and AI connections shows the same test', async ({ page }) => {
    await noCompanion(page);
    const asked = await recordQuestions(page);
    await page.route('https://api.anthropic.com/**', (route) => route.fulfill({ json: CLAUDE_OK, headers: CORS }));
    await page.goto('#/lecture');
    await dialog(page).getByRole('button', { name: /^An API key/ }).click();
    await dialog(page).getByLabel('Provider').selectOption('anthropic');
    await dialog(page).getByLabel('Anthropic API key').fill('sk-ant-e2e-gate');
    await dialog(page).getByRole('button', { name: 'Save and test' }).click();
    await expect(dialog(page).locator('.done')).toHaveText('Connected. Knowsis can make a handout now.');
    await dialog(page).getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(warning(page)).toHaveCount(0);
    await expect(heading(page)).toBeFocused();

    await openMenu(page);
    await side(page).getByRole('link', { name: 'Peer Tutoring Studio' }).click();
    await expect(heading(page)).toHaveText('Deck builder');
    await openMenu(page);
    await side(page).getByRole('link', { name: 'AI connections' }).click();
    await expect(heading(page)).toHaveText('AI connections');
    const anthropic = page.locator('.row', { hasText: 'Anthropic' });
    await expect(anthropic.getByText(/claude-haiku-5-5 answered in/)).toBeVisible();
    await expect(anthropic.getByText('Connected')).toBeVisible();
    expect(await asked()).toEqual(['#/lecture']);
  });

  test('a person on the website is never asked, not even before the site has said Claude runs on Knowsis’s account', async ({ page }) => {
    await noCompanion(page);
    const asked = await recordQuestions(page);
    let answer = () => {};
    const held = new Promise<void>((go) => (answer = go));
    await page.route('**/api/hosted', async (route) => (await held, route.fulfill({ json: { provider: 'anthropic' } })));
    await page.goto('#/lecture');
    // The Lecture screen says no Companion answered, so only the site's answer is missing.
    await expect(page.getByText(/is transcribed on this computer by the/)).toBeVisible();
    answer();
    await expect(side(page).getByText('Preset · Knowsis’s Claude')).toBeAttached();
    await openMenu(page);
    await side(page).getByRole('link', { name: 'Peer Tutoring Studio' }).click();
    await expect(heading(page)).toHaveText('Deck builder');
    await page.goto('#/library');
    await expect(heading(page)).toHaveText('Library');
    expect(await asked()).toEqual([]);
  });

  // #431: the question asks while nothing connected can write, waits only for what it needs, knows Home and For MDCU by
  // name, and its warning says where AI connections is on a phone.
  test('a model server that did not answer is no AI: closing warns, and the next screen and a new tab ask again', async ({ page, context }) => {
    await noCompanion(page);
    await page.route('http://localhost:11434/**', (route) => route.abort('connectionrefused'));
    await page.goto('#/handout');
    await dialog(page).getByRole('button', { name: /^Models on your computer/ }).click();
    await dialog(page).getByRole('button', { name: 'Save and test' }).click();
    await expect(dialog(page).getByRole('status')).toContainText('No model server answered at that address');
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(warning(page)).toBeVisible();
    await expect(side(page).getByText('Nothing connected can write yet')).toBeAttached();
    await warning(page).getByRole('button', { name: 'Connect an AI' }).click();
    await expect(dialog(page)).toBeVisible();

    // Leaving for Home closes the question, and is not looking around, so the next screen asks.
    await page.goto('#/');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.goto('#/library');
    await expect(heading(page)).toHaveText('Library');
    await expect(dialog(page)).toBeVisible();
    // The address is kept as a Connection, and a new tab asks too.
    const tab = await context.newPage();
    await noCompanion(tab);
    await tab.goto('#/lecture');
    await expect(dialog(tab)).toBeVisible();
    await expect(side(tab).getByText('Nothing connected can write yet')).toBeAttached();
  });

  test('a ChatGPT plan whose models Knowsis does not know fills no writer, so the question asks', async ({ page }) => {
    await companion(page, { signedIn: true, email: 'student@example.com', planUsage: true }, [{ slug: 'a-model-of-tomorrow' }]);
    await page.goto('#/library');
    await expect(dialog(page)).toBeVisible();
    await expect(side(page).getByText('Nothing connected can write yet')).toBeAttached();
    // The question's done line says so too, and its button closes rather than says Done, since closing warns.
    await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
    await expect(dialog(page).locator('.done')).toHaveText(/^Connected, but nothing you connected can fill the planner, writer, .*vision yet\./);
    await expect(dialog(page).getByRole('button', { name: 'Done' })).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(warning(page)).toBeVisible();
    await warning(page).getByRole('button', { name: 'Look around without an AI' }).click();
    // Home is not Ready either.
    await page.goto('#/');
    await expect(page.locator('.hero .status')).toContainText('One more step');
  });

  test('a ChatGPT plan whose models fill the writer is never asked', async ({ page }) => {
    await companion(page, { signedIn: true, email: 'student@example.com', planUsage: true });
    const asked = await recordQuestions(page);
    await page.goto('#/library');
    await expect(side(page).getByText(/ writes$/)).toBeAttached();
    await openMenu(page);
    await side(page).getByRole('link', { name: 'Peer Tutoring Studio' }).click();
    await expect(heading(page)).toHaveText('Deck builder');
    expect(await askingNow(page)).toBe(false);
    expect(await asked()).toEqual([]);
  });

  test('a stored key is never asked', async ({ page }) => {
    await connect(page);
    await noCompanion(page);
    const asked = await recordQuestions(page);
    await page.goto('#/library');
    await expect(heading(page)).toHaveText('Library');
    await settled(page);
    await openMenu(page);
    await side(page).getByRole('link', { name: 'Peer Tutoring Studio' }).click();
    await expect(heading(page)).toHaveText('Deck builder');
    expect(await askingNow(page)).toBe(false);
    expect(await asked()).toEqual([]);
  });

  test('the question waits for the Knowsis App’s health and plan, not for what this computer can transcribe with', async ({ page }) => {
    const times = await timeQuestion(page, 'Deck builder');
    const answered: Record<string, number> = {};
    await page.route('http://127.0.0.1:8780/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      // The Knowsis App has just started: its first answer about this computer's video card took 4.3 s.
      if (path === '/capabilities') await new Promise((done) => setTimeout(done, 4300));
      await route.fulfill({ json: path === '/health' ? HEALTH : path === '/chatgpt' ? SIGNED_OUT : CAPABILITIES, headers: CORS });
      answered[path] ??= Date.now();
    });
    await page.goto('#/tutoring');
    await expect(dialog(page)).toBeVisible();
    await expect.poll(() => answered['/capabilities'], { timeout: 20_000 }).toBeDefined();
    const at = await times();
    // In ms from the screen's heading, the health check's answer and the capabilities' answer to the question opening.
    const waits = { afterHeading: at.question - at.heading, afterHealth: at.question - answered['/health']!, afterCapabilities: at.question - answered['/capabilities']! };
    // Kept in the test's output folder, which CI uploads as the screen-test-traces artifact.
    writeFileSync(test.info().outputPath('waits.json'), JSON.stringify(waits));
    expect(waits.afterCapabilities, JSON.stringify(waits)).toBeLessThan(0);
  });

  test('keys still being typed into the screen when the question opens choose no way', async ({ page }) => {
    // The plan is the last thing the question waits for here, and it is read once the person has begun typing.
    let answer = () => {};
    const held = new Promise<void>((go) => (answer = go));
    await page.route('http://127.0.0.1:8780/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/chatgpt') await held;
      return route.fulfill({ json: path === '/health' ? HEALTH : path === '/chatgpt' ? SIGNED_OUT : CAPABILITIES, headers: CORS });
    });
    await page.goto('#/tutoring');
    const field = page.getByLabel('Course or block');
    await field.click();
    await page.keyboard.type('Heme', { delay: 300 });
    answer();
    await expect(dialog(page)).toBeVisible();
    // At 300 ms a key, the rest is typed before the person has seen the question.
    await page.keyboard.type(' metabolism I', { delay: 300 });
    await page.keyboard.press('Enter');
    await expect(dialog(page).locator('.way')).toHaveCount(3);
    await expect(warning(page)).toBeHidden();
    await expect(field).toHaveValue('Heme');
    // The keyboard is on the question's heading, and Tab takes it to the first way.
    await expect(dialog(page).getByRole('heading', { name: QUESTION })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ })).toBeFocused();
  });

  test('Home and For MDCU never ask, by any address that shows them', async ({ page }) => {
    await noCompanion(page);
    const asked = await recordQuestions(page);
    await page.goto('#/');
    await settled(page);
    // From Home each time, so the heading changes only once the router has the new address.
    for (const address of ['#/mdcu/', '#/MDCU', '#/Gallery/']) {
      await page.goto(address);
      await expect(heading(page)).toHaveText('For MDCU');
      expect(await askingNow(page), address).toBe(false);
      await page.goto('#/');
      await expect(heading(page)).toHaveText('What do you want to make today?');
    }
    expect(await asked()).toEqual([]);
    await page.goto('#/library');
    await expect(dialog(page)).toBeVisible();
  });

  test('the warning says where AI connections is, under the Menu button on a phone, and it is there', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/handout');
    await dialog(page).getByRole('button', { name: 'Not now' }).click();
    await expect(warning(page)).toContainText('To connect one later, choose AI connections in the sidebar, or under the Menu button on a phone.');
    await warning(page).getByRole('button', { name: 'Look around without an AI' }).click();
    const link = side(page).getByRole('link', { name: 'AI connections' });
    const menu = page.getByRole('button', { name: 'Menu' });
    if (page.viewportSize()!.width < 820) {
      await expect(link).toBeHidden();
      await menu.click();
    } else await expect(menu).toBeHidden();
    await link.click();
    await expect(dialog(page)).toBeVisible();
  });
});
