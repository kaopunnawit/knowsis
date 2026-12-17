import { type Page, expect } from '@playwright/test';
import { CORS, openAdvanced, pictureHalves, planSays, test } from './fixtures.ts';

interface Plan { signedIn: boolean; email: string | null; planUsage: boolean }
const OUT: Plan = { signedIn: false, email: null, planUsage: false };
const IN: Plan = { signedIn: true, email: 'student@example.com', planUsage: true };

/**
 * A Companion whose ChatGPT sign-in the test steers by changing `plan`. It answers what the real one does
 * (companion/README.md, "Sign in with ChatGPT"): the Studio never gets an address, a code or a token.
 */
async function companion(page: Page, plan: Plan, answers: { revoked?: boolean; notStarted?: string; models?: unknown[] } = {}) {
  const calls: string[] = [];
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const call = `${route.request().method()} ${pathname}`;
    calls.push(call);
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: CORS });
    if (call === 'GET /health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' });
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
  return calls;
}

const card = (page: Page) => page.getByRole('region', { name: 'Sign in with ChatGPT' });
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('synapse.connections') ?? '{}') as Record<string, unknown>);

test('the ChatGPT card waits for the Knowsis App when no Companion answers', async ({ page }) => {
  await page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
  await page.goto('#/connections');
  await expect(card(page).getByText('The sign-in happens in the Knowsis App, which you download and open.')).toBeVisible();
  await expect(card(page).getByText('Not connected', { exact: true })).toBeVisible();
  await expect(card(page).getByText('Local only')).toHaveCount(0);
  await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
  // The way to get it is on the card, for whatever system the browser is on (app-download.spec.ts checks each).
  await expect(card(page).locator('a.btn')).toHaveAttribute('href', /KnowsisApp\.exe$|companion\/README\.md$/);
});

test('Continue with ChatGPT has the Companion open the sign-in, and the card turns signed in when the Companion says so', async ({ page }) => {
  const plan = { ...OUT };
  const calls = await companion(page, plan);
  await page.goto('#/connections');
  await expect(card(page).getByText('Not connected')).toBeVisible();
  await expect(card(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveCount(0);
  await card(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();

  await expect(card(page).getByText('Waiting for sign-in…')).toBeVisible();
  await expect(card(page).getByRole('status')).toHaveText('Finish signing in on OpenAI’s page, which the Knowsis App opened in your browser.');
  await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
  expect(calls.filter((c) => c === 'POST /chatgpt/sign-in')).toHaveLength(1);
  expect(await saved(page)).not.toHaveProperty('chatgpt');

  Object.assign(plan, IN);
  await expect(card(page).getByText('Signed in as student@example.com')).toBeVisible();
  await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Sign out of ChatGPT', exact: true })).toHaveText('Sign out');
  await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toHaveCount(0);
  // The plan's own list fills the Role pickers. Neither it nor the Connection is stored: both are read from the Companion again.
  await expect(page.getByLabel('Writer model').locator('optgroup[label="ChatGPT plan"] option')).toHaveText(['GPT-6 Luna', 'a-model-of-tomorrow']);
  await expect(page.getByLabel('Writer model')).toHaveValue('chatgpt|gpt-6-luna');
  expect(await saved(page)).not.toHaveProperty('chatgpt');
  expect(await page.evaluate(() => localStorage.getItem('synapse.ai') ?? '')).not.toContain('gpt-6-luna');
});

test('a sign-in that does not allow plan usage is shown as one no Role can use', async ({ page }) => {
  await companion(page, { ...IN, planUsage: false });
  await page.goto('#/connections');
  await expect(card(page).getByText('Signed in as student@example.com')).toBeVisible();
  await expect(card(page).getByText('No plan usage')).toBeVisible();
  await expect(card(page).getByRole('status')).toContainText('does not allow plan usage, so no Role can use it');
  await expect(card(page).getByRole('button', { name: 'Sign out of ChatGPT' })).toBeVisible();
  expect(await saved(page)).not.toHaveProperty('chatgpt');
});

test('Home, for a person whose only AI is a plan of models Knowsis has not checked, says to check them', async ({ page }) => {
  await companion(page, { ...IN }, { models: [{ slug: 'a-model-of-tomorrow', visibility: 'list' }] });
  await page.goto('#/');
  await expect(page.locator('p.status')).toContainText('Nothing you connected can fill the planner, writer, verifier and vision. Check your plan’s models, connect another AI or test your local model.');
});

/** A plan model behind the Knowsis App: it says "ready" when asked, and names the colours of the picture it is sent. */
async function answersTheCheck(page: Page, asked: string[]) {
  await page.route('http://127.0.0.1:8780/chatgpt/v1/responses', (route) => {
    const body = route.request().postDataJSON() as { model: string; store: boolean; input: Array<{ content: Array<{ type: string; image_url?: string }> }> };
    const image = body.input.flatMap((i) => i.content).find((p) => p.type === 'input_image')?.image_url;
    asked.push(`${body.model} ${image ? 'picture' : 'word'} store=${body.store}`);
    return route.fulfill({ json: planSays(image ? `Left: ${pictureHalves(image)[0]}. Right: ${pictureHalves(image)[1]}.` : 'ready'), headers: CORS });
  });
}

test('a plan read on opening, whose models Knowsis has not checked, asks nothing by itself: it says to check them, and still does for a model a Role names, until that Role’s own Check this model checks that model alone', async ({ page }) => {
  const calls = await companion(page, { ...IN }, { models: [{ slug: 'a-model-of-tomorrow', display_name: 'A model of tomorrow', visibility: 'list' }, { slug: 'a-second-model', visibility: 'list' }] });
  await page.goto('#/connections');
  await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(card(page).getByRole('status')).toHaveText('Knowsis has not checked this plan’s models yet, so Automatic gives them no Role and none is sent a picture. Choose Check models to ask each of them a few tiny questions.');
  await expect(card(page).getByRole('button', { name: 'Check models' })).toBeEnabled();
  expect(calls).not.toContain('POST /chatgpt/v1/responses');
  await expect(page.getByLabel('Writer model')).toHaveValue('');
  await page.getByLabel('Writer model').selectOption('chatgpt|a-model-of-tomorrow');
  await page.getByLabel('Transcriber model').selectOption('chatgpt|a-model-of-tomorrow');
  await expect(card(page).getByRole('status')).toHaveText('Knowsis has not checked a-model-of-tomorrow yet, so it is sent no picture. Choose Check models to ask it a few tiny questions.');
  const row = (role: string) => page.locator('tr').filter({ has: page.getByText(role, { exact: true }) });
  // A check never makes a model a transcriber, so that Role offers none.
  await expect(row('Transcriber').getByRole('button', { name: 'Check this model' })).toHaveCount(0);
  const asked: string[] = [];
  await answersTheCheck(page, asked);
  await row('Writer').getByRole('button', { name: 'Check this model' }).click();
  await expect(page.getByText('a-model-of-tomorrow answered a test question and named the colours of four test pictures, so Knowsis will send it pages and pictures. Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply. That used 5 very small requests on your plan.').first()).toBeVisible();
  // That model alone, though the plan lists another no check has asked.
  expect(asked).toEqual(['a-model-of-tomorrow word store=false', ...Array(4).fill('a-model-of-tomorrow picture store=false')]);
  await expect(row('Writer').getByText(/^Checked by Knowsis on /)).toBeVisible();
  await expect(card(page).getByText('Knowsis has not checked a-model-of-tomorrow yet')).toHaveCount(0);
});

test.describe('in Bangkok at 01:30 on 16 Dec, while it is still 15 Dec in UTC', () => {
  test.use({ timezoneId: 'Asia/Bangkok' });
  test('signing in checks a plan model Knowsis does not know: it names the colours of pictures the browser drew, so it writes and checks, and the Roles table says Knowsis checked it on the person’s own day', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-16T01:30:00+07:00'));
    const plan = { ...OUT };
    await companion(page, plan, { models: [{ slug: 'gpt-7-nova', visibility: 'list' }] });
    const asked: string[] = [];
    await answersTheCheck(page, asked);
    await page.goto('#/connections');
    await card(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
    Object.assign(plan, IN);
    await expect(card(page).getByText('Checking 1 model…').or(card(page).getByText('gpt-7-nova answered'))).toBeVisible();
    await expect(card(page).getByText('gpt-7-nova answered a test question and named the colours of four test pictures, so Knowsis will send it pages and pictures. Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply. That used 5 very small requests on your plan.')).toBeVisible();
    expect(asked).toEqual(['gpt-7-nova word store=false', ...Array(4).fill('gpt-7-nova picture store=false')]);
    await openAdvanced(page);
    await expect(page.getByLabel('Writer model')).toHaveValue('chatgpt|gpt-7-nova');
    await expect(page.getByLabel('Verifier model')).toHaveValue('chatgpt|gpt-7-nova');
    await expect(page.locator('tr').filter({ has: page.getByText('Writer', { exact: true }) }).getByText('Checked by Knowsis on 16 Dec')).toBeVisible();
    // Kept, so a reload asks nothing again; Check models asks again.
    await page.reload();
    await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
    await openAdvanced(page);
    await expect(page.getByLabel('Writer model')).toHaveValue('chatgpt|gpt-7-nova');
    expect(asked).toHaveLength(5);
    await card(page).getByRole('button', { name: 'Check models' }).click();
    await expect(card(page).getByText(/^gpt-7-nova answered a test question/)).toBeVisible();
    expect(asked).toHaveLength(10);
  });
});

test('a plan model that answers the word but not the picture writes and is sent no picture; the card says why, and the verifier and vision stay empty', async ({ page }) => {
  const plan = { ...OUT };
  await companion(page, plan, { models: [{ slug: 'gpt-7-mini', visibility: 'list' }] });
  await page.route('http://127.0.0.1:8780/chatgpt/v1/responses', (route) => {
    const raw = route.request().postData() ?? '';
    return route.fulfill({ json: planSays(raw.includes('input_image') ? 'I cannot see images.' : 'ready'), headers: CORS });
  });
  await page.goto('#/connections');
  await card(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  Object.assign(plan, IN);
  await expect(card(page).getByText('gpt-7-mini can write, but did not name the colours of a test picture, so Knowsis sends it no images. Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply. That used 2 very small requests on your plan.')).toBeVisible();
  await openAdvanced(page);
  await expect(page.getByLabel('Writer model')).toHaveValue('chatgpt|gpt-7-mini');
  await expect(page.getByLabel('Verifier model')).toHaveValue('');
  await expect(page.getByLabel('Vision model')).toHaveValue('');
});

test('Sign out says when OpenAI did not confirm, and offers the sign-in again', async ({ page }) => {
  const calls = await companion(page, { ...IN }, { revoked: false });
  await page.goto('#/connections');
  await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
  await card(page).getByRole('button', { name: 'Sign out of ChatGPT' }).click();

  await expect(card(page).getByText('Not connected')).toBeVisible();
  await expect(card(page).getByRole('status')).toHaveText('Signed out on this computer. OpenAI did not confirm that it ended the sign-in on its side.');
  await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  expect(calls).toContain('POST /chatgpt/sign-out');
  await expect.poll(async () => await saved(page)).not.toHaveProperty('chatgpt');
});

const ANALYSIS = {
  title: 'CVS EP.1 สรีรวิทยา',
  overview: 'ติว excitability ของ cardiac muscle',
  topics: [{ start: '00:00:00', end: '00:25:00', title: 'Intro', summary: 'แนะนำ', subtopics: [] }],
  youtube: { intro: 'ติว CVS', chapters: [{ time: '00:00:00', title: 'Intro' }], hashtags: [] },
  issues: [],
  summary: [],
  quiz: [],
};
const planReply = (data: unknown) => ({
  id: 'resp_1', object: 'response', created_at: 1, status: 'completed', model: 'gpt-6-luna',
  output: [{ type: 'message', id: 'm1', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(data), annotations: [] }] }],
  usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
});

test('with only the ChatGPT plan, the Knowsis App transcribes a pasted link on this computer and the plan’s model analyses its text (#61)', async ({ page }) => {
  await companion(page, { ...IN });
  // Routes added later answer first: the App's speech-to-text and the plan's model, each keeping what it was sent.
  const fetched: string[] = [];
  const asked: string[] = [];
  await page.route('http://127.0.0.1:8780/transcribe**', (route) => {
    if (route.request().method() === 'POST') return (fetched.push(route.request().postData() ?? ''), route.fulfill({ json: { id: 'job1' }, headers: CORS }));
    return route.fulfill({ json: { status: 'done', progress: 1, message: 'Done', title: 'CVS EP.1 Physiology', durationSec: 1500, segments: [{ start: 0, end: 5, text: 'สวัสดีครับ วันนี้ติว CVS' }] }, headers: CORS });
  });
  await page.route('http://127.0.0.1:8780/chatgpt/v1/responses', (route) => (asked.push(route.request().postData() ?? ''), route.fulfill({ json: planReply(ANALYSIS), headers: CORS })));

  await page.goto('#/');
  await expect(page.locator('.hero .status')).toContainText(/Ready\s*GPT-6 Luna writes, GPT-6 Luna checks\. The Knowsis App transcribes a lecture on this computer\./);
  await expect(page.locator('.hero .status')).not.toContainText('Gemini');
  await page.goto('#/connections');
  await expect(page.getByLabel('Transcriber model').locator('option:checked')).toHaveText('Whisper large-v3');

  await page.goto('#/lecture');
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  // No model here watches a link, so the screen offers no check for one, nor a start that would stop at it.
  await expect(page.getByRole('button', { name: 'Check link' })).toHaveCount(0);
  await expect(page.getByText('The Knowsis™ App fetches the link above and transcribes it on this computer')).toBeVisible();
  await expect(page.getByText('or a YouTube video, public or one you can watch while signed in.')).toBeVisible();
  // Enter in the field asks for no check either, so it never leads to the start that needs a model to watch the link.
  await page.getByLabel('YouTube link').press('Enter');
  await expect(page.getByRole('button', { name: 'Start: transcribe and analyse' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Start: fetch and transcribe on this computer' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CVS EP.1 สรีรวิทยา', { timeout: 30_000 });
  await expect(page.getByText('CVS EP.1 Physiology · 25:00 · transcribed on this computer by the Companion')).toBeVisible();
  expect(fetched).toHaveLength(1);
  expect(fetched[0]).toContain('https://youtu.be/QYNaUkXtS-E');
  // The plan's model was sent the transcript's text, never the audio or the video.
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('สวัสดีครับ วันนี้ติว CVS');
  expect(asked[0]).not.toMatch(/input_file|input_audio/);
});

test('a sign-in the Companion did not start shows the Companion’s own sentence, and keeps waiting', async ({ page }) => {
  await companion(page, { ...OUT }, { notStarted: 'A ChatGPT sign-in is already open in the browser. Finish it there, or try again in half a minute.' });
  await page.goto('#/connections');
  await card(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect(card(page).getByRole('status')).toHaveText('A ChatGPT sign-in is already open in the browser. Finish it there, or try again in half a minute.');
  await expect(card(page).getByText('Waiting for sign-in…')).toBeVisible();
});
