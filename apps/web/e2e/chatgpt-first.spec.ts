import { type Page, expect } from '@playwright/test';
import { CORS, SIGNED_OUT, advanced, openAdvanced, test } from './fixtures.ts';

// AI connections for the common person, who has a ChatGPT plan and nothing else: one recommended way, with API keys,
// local models, Presets and Roles folded under Advanced until something there is their own. Every request is answered
// by a fake, as in chatgpt.spec.ts and connect-dialog.spec.ts.

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const QUESTION = 'How do you want to connect an AI?';
const WAY = 'For most people. Uses your paid ChatGPT plan from OpenAI, such as Plus or Pro. It is your plan, not an API key. The sign-in happens in the Knowsis App, which you download and open.';
const STEPS_FOR = 'To let macOS open Knowsis App:';
const SUMMARY = 'Advanced: API keys, local models, Presets and Roles';

const dialog = (page: Page) => page.getByRole('dialog', { name: QUESTION });
const card = (page: Page) => page.getByRole('region', { name: 'Sign in with ChatGPT' });
const noCompanion = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));

interface Plan { signedIn: boolean; email: string | null; planUsage: boolean }
interface Answers { signIn?: 'refused'; revoked?: boolean }
/** A Companion that answers as the real one does for the plan's sign-in and its models. `models` null is a list the Companion cannot read. */
async function companion(page: Page, plan: Plan, models: unknown[] | null = [{ slug: 'gpt-6-luna' }], answers: Answers = {}) {
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const call = `${route.request().method()} ${new URL(route.request().url()).pathname}`;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: CORS });
    if (call === 'GET /health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' });
    if (call === 'GET /capabilities') return json({ gpus: [], auto: null, whisperCpp: [] });
    if (call === 'GET /chatgpt') return json(plan);
    if (call === 'POST /chatgpt/sign-in') return answers.signIn === 'refused' ? route.abort('connectionrefused') : json({ started: true });
    if (call === 'POST /chatgpt/sign-out') return (Object.assign(plan, SIGNED_OUT), json({ signedIn: false, revoked: answers.revoked ?? true }));
    if (call === 'GET /chatgpt/v1/models') return models ? json({ models }) : json({ detail: 'The list is not ready.' }, 502);
    return json({ detail: 'Not Found' }, 404);
  });
}
const IN: Plan = { signedIn: true, email: 'student@example.com', planUsage: true };

/** A design-system colour as the browser computes it, so a test names the token and not its value. */
const colour = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('i');
    probe.style.color = `var(--${name})`;
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, token);

/** Starts a person with these saved Connections and choices. */
async function startWith(page: Page, stored: { connections?: object; ai?: object }) {
  await page.addInitScript(
    ([connections, ai]) => {
      if (connections) localStorage.setItem('synapse.connections', connections);
      if (ai) localStorage.setItem('synapse.ai', ai);
    },
    [stored.connections && JSON.stringify(stored.connections), stored.ai && JSON.stringify(stored.ai)] as const,
  );
}

test('the question asks Sign in with ChatGPT first, marked Recommended and in the accent, and marks no other way', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  const ways = dialog(page).locator('.way');
  await expect(ways.locator('b')).toHaveText(['Sign in with ChatGPT', 'An API key', 'Models on your computer']);
  await expect(ways.first().locator('.meta')).toHaveText(WAY);
  await expect(ways.first().getByText('Recommended', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('Recommended')).toHaveCount(1);
  // The highlight is the design system's accent and its tint, and no other way has it. A pointer resting on a way changes its border.
  await page.mouse.move(0, 0);
  await expect(ways.first()).toHaveCSS('border-top-color', await colour(page, 'accent'));
  await expect(ways.first()).toHaveCSS('background-color', await colour(page, 'accent-soft'));
  for (const plain of [1, 2]) {
    await expect(ways.nth(plain)).not.toHaveCSS('border-top-color', await colour(page, 'accent'));
    await expect(ways.nth(plain)).toHaveCSS('background-color', await colour(page, 'sheet'));
  }
});

test.describe('a first-time person on a Mac with no Knowsis App', () => {
  test.use({ userAgent: MAC });

  test('sees the ChatGPT card first, the steps to open the App at reading size, and Advanced closed', async ({ page }) => {
    await noCompanion(page);
    await page.goto('#/connections');
    await expect(card(page).getByRole('heading', { name: /^Sign in with ChatGPT/ })).toBeVisible();
    await expect(card(page).getByText('Recommended', { exact: true })).toBeVisible();
    await expect(card(page)).toContainText(WAY);
    await expect(card(page).getByRole('link', { name: 'Download the Knowsis App' })).toBeVisible();

    // The first-open steps are a numbered list under a bold line that says what they are for, in the page's own text.
    const steps = card(page).getByRole('listitem');
    await expect(steps).toContainText([/Applications folder/, /System Settings/, /Privacy & Security/, /Open Anyway/, /Touch ID/]);
    const lead = card(page).locator('b', { hasText: STEPS_FOR });
    await expect(lead).toBeVisible();
    expect((await lead.boundingBox())!.y).toBeLessThan((await steps.first().boundingBox())!.y);
    await expect(steps.first()).toHaveCSS('font-size', await page.evaluate(() => getComputedStyle(document.body).fontSize));
    await expect(steps.first()).toHaveCSS('color', await colour(page, 'ink'));

    // The card comes before the specialty profile and Advanced, which is closed.
    const top = async (locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!.y;
    const profile = page.getByRole('heading', { name: 'Specialty profile' });
    expect(await top(card(page))).toBeLessThan(await top(profile));
    expect(await top(profile)).toBeLessThan(await top(advanced(page)));
    await expect(advanced(page)).not.toHaveAttribute('open');
    await expect(advanced(page).locator('summary')).toHaveText(SUMMARY);
    for (const name of ['Preset', 'Roles', 'Providers']) await expect(page.getByRole('heading', { name, exact: true })).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Publishing' })).toBeVisible();
  });

  test('is not given the steps once the App answers', async ({ page }) => {
    await companion(page, SIGNED_OUT);
    await page.goto('#/connections');
    await expect(card(page).getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
    await expect(card(page).getByRole('listitem')).toHaveCount(0);
    await expect(card(page).getByText(STEPS_FOR)).toHaveCount(0);
    await expect(card(page).getByRole('link', { name: 'Download the Knowsis App' })).toHaveCount(0);
  });
});

test('a person with only the ChatGPT plan finds it connected, Advanced closed, and the weaker check said just above Advanced in plain small text', async ({ page }) => {
  await companion(page, { ...IN });
  await page.goto('#/connections');
  await expect(card(page)).toContainText('Signed in as student@example.com');
  await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Sign out of ChatGPT' })).toBeVisible();
  await expect(advanced(page)).not.toHaveAttribute('open');

  // One plan is one family, so the writer and the checker are the same. Under Advanced, the Roles keep their tag and their
  // inset, which holds the sentence (@knowsis/ai's SAME_FAMILY_WARNING, whatever its words are): above Advanced says that sentence too.
  await openAdvanced(page);
  await expect(page.getByText('Same family as the writer', { exact: true })).toBeVisible();
  const inset = page.getByRole('region', { name: 'Roles' }).getByRole('status');
  const sentence = ((await inset.textContent()) ?? '').trim();
  expect(sentence).not.toBe('');
  // Open, Advanced says it in the inset, so it is not said again above it, and never on the card.
  await expect(page.getByText(sentence).locator('visible=true')).toHaveCount(1);
  await expect(card(page).getByText(sentence)).toHaveCount(0);
  await advanced(page).locator('summary').click();
  await expect(advanced(page)).not.toHaveAttribute('open');

  // With Advanced closed it is said directly above Advanced, calmly: ordinary small text, not an inset and not a warning colour.
  const note = advanced(page).locator('xpath=preceding-sibling::*[1]');
  await expect(note).toHaveText(sentence);
  await expect(card(page).getByText(sentence)).toHaveCount(0);
  await expect(note).toHaveCSS('font-size', '13.5px');
  await expect(note).toHaveCSS('color', await colour(page, 'ink-2'));
  await expect(inset).toBeHidden();
  await expect(page.getByText(sentence).locator('visible=true')).toHaveCount(1);
});

test('Continue with ChatGPT on the card leaves Advanced closed while it waits and once the plan is signed in', async ({ page }) => {
  const plan = { ...SIGNED_OUT };
  await companion(page, plan);
  await page.goto('#/connections');
  await card(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect(card(page).getByText('Waiting for sign-in…')).toBeVisible();
  await expect(card(page).getByRole('status')).toContainText('Finish signing in');
  await expect(advanced(page)).not.toHaveAttribute('open');

  Object.assign(plan, IN);
  await expect(card(page).getByText('Signed in as student@example.com')).toBeVisible({ timeout: 10_000 });
  await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(advanced(page)).not.toHaveAttribute('open');
});

test('Continue with ChatGPT in the question leaves Advanced closed while it waits, once signed in and after Done', async ({ page }) => {
  const plan = { ...SIGNED_OUT };
  await companion(page, plan);
  await page.goto('#/connections');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^Sign in with ChatGPT/ }).click();
  await dialog(page).getByRole('button', { name: 'Continue with ChatGPT' }).click();
  await expect(dialog(page).getByRole('status')).toContainText('Finish signing in');
  await expect(advanced(page)).not.toHaveAttribute('open');

  Object.assign(plan, IN);
  await expect(dialog(page).locator('.done')).toBeVisible({ timeout: 10_000 });
  await expect(advanced(page)).not.toHaveAttribute('open');
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(advanced(page)).not.toHaveAttribute('open');
});

// A note about the plan or the App is the card's to say. Only a note that points at the Roles table (the one above) opens Advanced.
const NOTES: Array<{ what: string; plan: Plan; models?: unknown[] | null; answers?: Answers; act?: 'Continue with ChatGPT' | 'Sign out of ChatGPT'; says: string }> = [
  { what: 'the sign-in does not allow plan usage', plan: { ...IN, planUsage: false }, says: 'does not allow plan usage' },
  { what: 'the plan’s models could not be read', plan: { ...IN }, models: null, says: 'could not be read just now' },
  { what: 'the App does not answer a sign-in', plan: { ...SIGNED_OUT }, answers: { signIn: 'refused' }, act: 'Continue with ChatGPT', says: 'The Knowsis App did not answer' },
  { what: 'OpenAI did not confirm a sign-out', plan: { ...IN }, answers: { revoked: false }, act: 'Sign out of ChatGPT', says: 'did not confirm' },
];
for (const note of NOTES) {
  test(`Advanced stays closed when ${note.what}`, async ({ page }) => {
    await companion(page, note.plan, note.models, note.answers);
    await page.goto('#/connections');
    if (note.act) await card(page).getByRole('button', { name: note.act }).click();
    await expect(card(page).getByRole('status')).toContainText(note.says);
    await expect(advanced(page)).not.toHaveAttribute('open');
  });
}

test('a plan and a verifier of another family picked by hand: the card says nothing of a same family', async ({ page }) => {
  await companion(page, { ...IN });
  await page.goto('#/connections');
  await openAdvanced(page);
  await page.getByLabel('Verifier model').selectOption('anthropic|claude-sonnet-5-5');
  await expect(page.getByText('Other family', { exact: true })).toBeVisible();
  await advanced(page).locator('summary').click();
  await expect(advanced(page)).not.toHaveAttribute('open');
  await expect(card(page).getByText('Connected', { exact: true })).toBeVisible();
  await expect(card(page).locator('.meta')).toHaveText('Signed in as student@example.com');
  await expect(page.getByText(/same family as the writer/i)).toHaveCount(0);
});

test('Home says a model checks the claims, since with only the plan the same model writes and checks', async ({ page }) => {
  await companion(page, { ...IN });
  await page.goto('#/');
  await expect(page.locator('.hero .status')).toContainText(/Ready\s*GPT-6 Luna writes, GPT-6 Luna checks/);
  await expect(page.locator('.hero .lede')).toContainText('a model checks it');
  await expect(page.locator('.hero .lede')).not.toContainText('second AI');
});

const OWN: Array<[string, { connections?: object; ai?: object }]> = [
  ['an API key is saved', { connections: { anthropic: { apiKey: 'sk-ant-e2e' } } }],
  ['a local model server is saved', { connections: { local: { baseURL: 'http://localhost:11434/v1' } } }],
  ['a Preset other than Automatic is chosen', { ai: { preset: 'balanced' } }],
  ['a Role was changed', { ai: { overrides: { writer: { provider: 'anthropic', model: 'claude-sonnet-5-5' } } } }],
];
for (const [what, stored] of OWN) {
  test(`Advanced starts open when ${what}`, async ({ page }) => {
    await noCompanion(page);
    await startWith(page, stored);
    await page.goto('#/connections');
    await expect(advanced(page)).toHaveAttribute('open', '');
    await expect(page.getByRole('heading', { name: 'Providers', exact: true })).toBeVisible();
    await expect(page.getByLabel('Writer model')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sign in with ChatGPT' })).toBeVisible();
  });
}

test('Advanced opens by itself when a note points at the Roles table', async ({ page }) => {
  await companion(page, { ...IN }, [{ slug: 'a-model-of-tomorrow' }]);
  await page.goto('#/connections');
  await expect(card(page).getByRole('status')).toContainText('pick one of its models for each Role');
  await expect(advanced(page)).toHaveAttribute('open', '');
  await expect(page.getByLabel('Writer model')).toBeVisible();
});

test('a key saved in the question opens Advanced behind it, and removing the only key does not close it under the person', async ({ page }) => {
  await noCompanion(page);
  await page.route('https://api.anthropic.com/**', (route) =>
    route.fulfill({
      json: {
        id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', stop_details: null,
        usage: { input_tokens: 9, output_tokens: 1 },
      },
      headers: CORS,
    }),
  );
  await page.goto('#/connections');
  await expect(advanced(page)).not.toHaveAttribute('open');
  await page.getByRole('button', { name: 'Choose how to connect' }).click();
  await dialog(page).getByRole('button', { name: /^An API key/ }).click();
  await dialog(page).getByLabel('Anthropic API key').fill('sk-ant-e2e-first');
  await dialog(page).getByRole('button', { name: 'Save and test' }).click();
  await expect(dialog(page).locator('.done')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(advanced(page)).toHaveAttribute('open', '');

  await page.getByRole('button', { name: 'Remove key' }).click();
  await expect(page.getByRole('button', { name: 'Add key' })).toHaveCount(4);
  await expect(advanced(page)).toHaveAttribute('open', '');
});

test('Advanced is a summary that the keyboard reaches next after the specialty profile, and opens and closes with Enter and Space', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/connections');
  await page.getByRole('combobox', { name: 'Specialty profile' }).focus();
  await page.keyboard.press('Tab');
  await expect(advanced(page).locator('summary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(advanced(page)).toHaveAttribute('open', '');
  await expect(page.getByRole('heading', { name: 'Providers', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(advanced(page)).not.toHaveAttribute('open');
});

test('the headings of AI connections step down one level at a time, closed or open', async ({ page }) => {
  await noCompanion(page);
  await page.goto('#/connections');
  await expect(card(page)).toBeVisible();
  for (const open of [false, true]) {
    if (open) await openAdvanced(page);
    const levels = await page.locator('main h1, main h2, main h3, main h4').evaluateAll((all) => all.map((h) => Number(h.tagName[1])));
    expect(levels[0]).toBe(1);
    levels.forEach((level, i) => expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1));
  }
});
