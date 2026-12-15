import { type Page, expect } from '@playwright/test';
import { CORS, connect, deckPdf, test } from './fixtures.ts';

// A Knowsis App older than the first one that answers a ChatGPT plan's request (0.1.3, #449) is said to be too old, on
// the ChatGPT card and in the question of how to connect an AI, with the download. Its plan fills no Role. Transcribing on
// this computer needs no newer App, so it is not blocked.

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
test.use({ userAgent: MAC });

const card = (page: Page) => page.getByRole('region', { name: 'Sign in with ChatGPT' });
const status = (page: Page) => page.locator('.hero .status');
const CAUSE = (version: string) => `The Knowsis App on this computer is version ${version}, and making material on a ChatGPT plan needs 0.1.3 or newer.`;
const SAYS = (version: string) =>
  `${CAUSE(version)} Quit the Knowsis App and remove any older copy of it from this computer, so the new one is the one that opens. Download it for Mac and open it. Then reload this page.`;
const QUESTION = 'How do you want to connect an AI?';

/** A Knowsis App at `version` with a person signed in on a plan that allows plan usage, which also transcribes. */
async function app(page: Page, version: string) {
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const call = `${route.request().method()} ${new URL(route.request().url()).pathname}`;
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    if (call === 'GET /health') return json({ ok: true, name: 'knowsis-companion', version, runMode: 'Knowsis App' });
    if (call === 'GET /capabilities') return json({ gpus: [], auto: 'faster-whisper-cpu', whisperCpp: [] });
    if (call === 'GET /chatgpt') return json({ signedIn: true, email: 'student@example.com', planUsage: true });
    if (call === 'GET /chatgpt/v1/models') return json({ models: [{ slug: 'gpt-6-luna' }] });
    if (call === 'POST /transcribe') return json({ id: 'job1' });
    if (call === 'GET /transcribe/job1') return json({ status: 'done', progress: 1, message: 'Done', title: 'CVS EP.1', durationSec: 60, segments: [{ start: 0, end: 5, text: 'สวัสดีครับ' }] });
    return route.fulfill({ status: 404, json: { detail: 'Not Found' }, headers: CORS });
  });
}

test('an App too old for the plan is said so on the card, with the download, and the plan fills no Role', async ({ page }) => {
  await app(page, '0.1.2');
  await page.goto('#/connections');
  await expect(card(page).getByText(SAYS('0.1.2'))).toBeVisible();
  await expect(card(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveAttribute('href', /KnowsisApp-mac\.dmg$/);
  await expect(card(page).getByText('To let macOS open Knowsis App:')).toBeVisible();
  await expect(card(page).getByText('Not connected', { exact: true })).toBeVisible();
  await expect(card(page).getByText('Signed in as')).toHaveCount(0);
  await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
  await expect(page.getByLabel('Writer model')).toHaveValue('');
  // What every screen already says when nothing can write, with the cause.
  await page.goto('#/');
  await expect(status(page)).toContainText('No AI is connected yet.');
  await expect(status(page)).toContainText(CAUSE('0.1.2'));
  await expect(page.getByRole('complementary', { name: 'Knowsis' })).toContainText('No AI connected yet');
  await expect(page.getByRole('complementary', { name: 'Knowsis' })).toContainText(CAUSE('0.1.2'));
});

test('the question of how to connect an AI says it too, so a person is not sent to sign in on an App that cannot answer', async ({ page }) => {
  await app(page, '0.1.2');
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  const dialog = page.getByRole('dialog', { name: 'How do you want to connect an AI?' });
  await dialog.getByRole('button', { name: /Sign in with ChatGPT/ }).click();
  await expect(dialog.getByText(SAYS('0.1.2'))).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Download the Knowsis App' })).toHaveAttribute('href', /KnowsisApp-mac\.dmg$/);
  await expect(dialog.getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
});

test('the question of how to connect an AI names the old App in its list of ways, before one is chosen', async ({ page }) => {
  await app(page, '0.1.2');
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  const dialog = page.getByRole('dialog', { name: QUESTION });
  await expect(dialog.getByRole('button', { name: /Sign in with ChatGPT/ })).toContainText(CAUSE('0.1.2'));
  await expect(dialog.getByRole('button', { name: /An API key/ })).not.toContainText('needs 0.1.3');
});

test('pressing Start with nothing but the plan names the old App beside what to connect', async ({ page, browser }) => {
  await app(page, '0.1.2');
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing you connected can read page images yet.' })).toContainText(`${CAUSE('0.1.2')} Update it in AI connections.`);
});

test('with a key connected too, the screens say nothing of the old App, as the key can write', async ({ page }) => {
  await app(page, '0.1.2');
  await connect(page);
  await page.goto('#/');
  await expect(status(page)).toContainText('Ready');
  await expect(status(page)).not.toContainText('needs 0.1.3');
  await expect(page.getByRole('complementary', { name: 'Knowsis' })).not.toContainText('needs 0.1.3');
  await expect(page.getByRole('dialog', { name: QUESTION })).toHaveCount(0);
});

test('a Role pinned to a plan model names the old App on Home and in the run, though the person is signed in', async ({ page, browser }) => {
  await app(page, '0.1.2');
  const plan = { provider: 'chatgpt', model: 'gpt-6-luna' };
  await page.addInitScript((pinned) => {
    localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' } }));
    localStorage.setItem('synapse.ai', JSON.stringify({ overrides: { planner: pinned, writer: pinned, verifier: pinned, vision: pinned } }));
  }, plan);
  await page.goto('#/');
  await expect(status(page)).toContainText('Your models run on ChatGPT plan, which is not connected.');
  await expect(status(page)).toContainText(CAUSE('0.1.2'));
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('alert').filter({ hasText: CAUSE('0.1.2') })).toContainText('Update it in AI connections.');
  await expect(page.getByRole('alert').filter({ hasText: CAUSE('0.1.2') })).not.toContainText('Sign in with ChatGPT');
});

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
for (const [system, userAgent, says] of [
  ['Windows', WINDOWS, 'Download it for Windows and open it. The first time, Windows asks before it runs: choose More info, then Run anyway. Then reload this page.'],
  ['Linux', LINUX, 'Run the Companion from source. There is no download for this computer, only for Windows and for Macs with Apple silicon. companion/README.md says how to run the Companion from source. Then reload this page.'],
] as const) {
  test.describe(system, () => {
    test.use({ userAgent });
    test(`the message to a ${system} person says what that computer asks, before the reload`, async ({ page }) => {
      await app(page, '0.1.2');
      await page.goto('#/connections');
      await expect(card(page).getByText(`${CAUSE('0.1.2')} Quit the Knowsis App and remove any older copy of it from this computer, so the new one is the one that opens. ${says}`)).toBeVisible();
    });
  });
}

for (const version of ['0.1.3', '0.1.10', '0.2.0']) {
  test(`an App at ${version} is as it was: the plan is connected and fills the Roles`, async ({ page }) => {
    await app(page, version);
    await page.goto('#/connections');
    await expect(card(page).getByText('Signed in as student@example.com')).toBeVisible();
    await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
    await expect(card(page).getByText('needs 0.1.3 or newer')).toHaveCount(0);
    await expect(page.getByLabel('Writer model')).toHaveValue('chatgpt|gpt-6-luna');
    await page.goto('#/');
    await expect(status(page)).toContainText('GPT-6 Luna writes, GPT-6 Luna checks.');
  });
}

test('an App too old for the plan still transcribes a lecture file on this computer', async ({ page }) => {
  await app(page, '0.1.2');
  await page.goto('#/lecture');
  await expect(page.getByText('The Companion 0.1.2 runs Whisper')).toBeVisible();
  await page.getByLabel('Lecture file', { exact: true }).setInputFiles({ name: 'CVS EP.1.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a real video') });
  await page.getByRole('button', { name: 'Start: transcribe on this computer' }).click();
  await expect(page.getByText('transcribed on this computer by the Companion')).toBeVisible({ timeout: 20_000 });
});
