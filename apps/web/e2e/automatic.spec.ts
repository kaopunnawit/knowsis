import { type Page, expect } from '@playwright/test';
import { CORS, DECK, HEME_PLAN, anthropicRouter, claudeJson, deckPdf, geminiJson, geminiRouter, openAdvanced, test } from './fixtures.ts';

const SAME_FAMILY = 'Checks use the same family as the writer. A verifier from another family gives a stronger check.';
/** The Fact-check Stage's line when a Role is unfilled or a family is unknown. */
const NO_FAMILY = 'The verifier checks every claim blind';
const LOCAL = ['gpt-oss:20b', 'gemma4:12b', 'qwen3.6:27b'];

type Stored = { connections?: object; ai?: object };
/**
 * Starts a person with these Connections and choices, and no Knowsis App, whose Companion would fill the transcriber.
 * Set once, so a reload keeps what the screen saved.
 */
async function startWith(page: Page, { connections, ai }: Stored = {}) {
  await page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));
  await page.addInitScript(
    ([c, a]) => {
      if (c && !localStorage.getItem('synapse.connections')) localStorage.setItem('synapse.connections', c);
      if (a && !localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', a);
    },
    [connections && JSON.stringify(connections), ai && JSON.stringify(ai)] as const,
  );
}
const ANTHROPIC = { anthropic: { apiKey: 'sk-ant-e2e' } };
const GOOGLE = { google: { apiKey: 'AIza-e2e' } };
const presets = (page: Page) => page.getByRole('group', { name: 'Preset' }).getByRole('button');
const warning = (page: Page) => page.getByRole('status').filter({ hasText: 'same family as the writer' });
const status = (page: Page) => page.locator('.hero .status');
const sidebar = (page: Page) => page.locator('.side .model');

test('no key: Automatic is the first Preset and pressed, every Role says nothing is connected, and the home page asks for a key', async ({ page }) => {
  await startWith(page);
  await page.goto('#/connections');
  // With nothing connected, Advanced starts closed.
  await openAdvanced(page);
  await expect(presets(page).first()).toHaveText('Automatic');
  await expect(presets(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Writer model')).toHaveValue('');
  await expect(page.getByLabel('Writer model').locator('option:checked')).toHaveText('Nothing connected fills this Role');
  await expect(warning(page)).toHaveCount(0);
  await page.goto('#/');
  await expect(status(page)).toContainText('No AI is connected yet');
});

test('one key: one family writes and checks, with one warning, and the screens name the models', async ({ page }) => {
  await startWith(page, { connections: ANTHROPIC });
  await page.goto('#/connections');
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(page.getByLabel('Verifier model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(page.getByLabel('Transcriber model')).toHaveValue('');
  await expect(page.getByText('Same family as the writer', { exact: true })).toBeVisible();
  await expect(page.getByText(SAME_FAMILY)).toHaveCount(1);
  await expect(page.getByText('same model family')).toHaveCount(0);
  // The Roles heading says what a verifier from another family gives, and tells nobody what to do, so it does not contradict the badge and the warning under it.
  await expect(page.getByRole('region', { name: 'Roles' }).getByText(/model family/)).toHaveText('A verifier from another model family than the writer gives a stronger check');

  await page.goto('#/');
  await expect(status(page)).toContainText(
    /Ready\s*Claude Sonnet 5\.5 writes, Claude Sonnet 5\.5 checks\. No transcriber yet: a Lecture link needs a Google Gemini key, or the Knowsis App, which transcribes on this computer\./,
  );
  await expect(status(page)).not.toContainText('not connected');
  await expect(sidebar(page)).toContainText('Preset · Automatic');
  await expect(sidebar(page)).toContainText('Claude Sonnet 5.5 writes');
});

/** The Fact-check Stage's line on the screen of a stored handout none of whose Stages has run. */
async function factcheckLine(page: Page) {
  await page.goto('#/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.evaluate(async () => {
    const { saveJob } = await import(/* @vite-ignore */ '/knowsis/src/jobs.ts');
    const source = { id: 'h-258', name: 'heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] };
    await saveJob({ id: 'h-258', kind: 'handout', title: 'Heme', createdAt: '2026-12-07T10:00:00.000Z', done: [], source } as never);
  });
  await page.goto('#/handout?job=h-258');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heme');
  return page.locator('.steps li').filter({ hasText: 'Fact-check' }).locator('.d');
}

test('the Fact-check Stage of a handout says which family will check: the writer’s own with one key or two, another with one OpenRouter key', async ({ page, browser }) => {
  await startWith(page, { connections: ANTHROPIC });
  const one = await factcheckLine(page);
  await expect(one).toHaveText('A model from the writer’s own family checks every claim blind');

  const second = await (await browser.newContext()).newPage();
  await startWith(second, { connections: { ...ANTHROPIC, ...GOOGLE } });
  await expect(await factcheckLine(second)).toHaveText('A model from the writer’s own family checks every claim blind');
  await second.context().close();

  const third = await (await browser.newContext()).newPage();
  await startWith(third, { connections: { openrouter: { apiKey: 'sk-or-e2e' } } });
  await expect(await factcheckLine(third)).toHaveText('A model from another family checks every claim blind');
  await third.context().close();
});

test('two models of no known family: no screen names a family, and the warning says Knowsis does not know whether they differ', async ({ page }) => {
  await startWith(page, { connections: { local: { baseURL: 'http://localhost:11434/v1' } }, ai: { localModels: ['phi4:14b', 'mystery:1b'] } });
  await page.goto('#/connections');
  await page.getByLabel('Writer model').selectOption('local|phi4:14b');
  await page.getByLabel('Verifier model').selectOption('local|mystery:1b');
  await expect(page.getByLabel('Verifier model')).toHaveValue('local|mystery:1b');
  await expect(page.getByText('Other family', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Same family as the writer', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Family not known', { exact: true })).toHaveCount(1);
  await expect(warning(page)).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Knowsis does not know whether the verifier’s family differs from the writer’s.' })).toHaveCount(1);
  await expect(await factcheckLine(page)).toHaveText(NO_FAMILY);
});

test('one model of no known family on both Roles: the screens say the writer’s own family checks', async ({ page }) => {
  await startWith(page, { connections: { local: { baseURL: 'http://localhost:11434/v1' } }, ai: { localModels: ['phi4:14b'] } });
  await page.goto('#/connections');
  await page.getByLabel('Writer model').selectOption('local|phi4:14b');
  await page.getByLabel('Verifier model').selectOption('local|phi4:14b');
  await expect(page.getByLabel('Verifier model')).toHaveValue('local|phi4:14b');
  await expect(page.getByText('Other family', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Same family as the writer', { exact: true })).toHaveCount(1);
  await expect(warning(page)).toHaveCount(1);
  await expect(await factcheckLine(page)).toHaveText('A model from the writer’s own family checks every claim blind');
});

test('a writer but no verifier: the Fact-check Stage names no family', async ({ page }) => {
  await startWith(page, { connections: { local: { baseURL: 'http://localhost:11434/v1' } }, ai: { localModels: ['qwen3.6:27b'] } });
  await page.goto('#/connections');
  await expect(page.getByLabel('Writer model')).toHaveValue('local|qwen3.6:27b');
  await expect(page.getByLabel('Verifier model')).toHaveValue('');
  await expect(await factcheckLine(page)).toHaveText(NO_FAMILY);
});

test('two keys: Claude does every Role it can and Gemini only transcribes, with the warning, and a key added later stores no result', async ({ page }) => {
  await startWith(page, { connections: ANTHROPIC });
  await page.goto('#/connections');
  await expect(page.getByText(SAME_FAMILY)).toHaveCount(1);
  await page.evaluate(() => {
    localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } }));
  });
  await page.reload();
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(page.getByLabel('Verifier model')).toHaveValue('anthropic|claude-sonnet-5-5');
  await expect(page.getByLabel('Transcriber model')).toHaveValue('google|gemini-4-hydrogen');
  await expect(page.getByText('Other family', { exact: true })).toHaveCount(0);
  await expect(page.getByText(SAME_FAMILY)).toHaveCount(1);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('synapse.ai'))) ?? '{}')).not.toHaveProperty('roles');

  await page.goto('#/');
  await expect(status(page)).toContainText(/Ready\s*Claude Sonnet 5\.5 writes, Claude Sonnet 5\.5 checks\./);
  await expect(status(page)).not.toContainText('No transcriber');
});

test('a local server only: the models it lists write and check, and the transcriber is named as missing', async ({ page }) => {
  await startWith(page, { connections: { local: { baseURL: 'http://localhost:11434/v1' } }, ai: { localModels: LOCAL } });
  await page.goto('#/connections');
  await expect(page.getByLabel('Writer model')).toHaveValue('local|gpt-oss:20b');
  await expect(page.getByLabel('Verifier model')).toHaveValue('local|gemma4:12b');
  await expect(page.getByLabel('Transcriber model')).toHaveValue('');
  await expect(warning(page)).toHaveCount(0);
  await page.goto('#/');
  await expect(status(page)).toContainText(/Ready\s*gpt-oss 20B writes, Gemma 4 12B checks\. No transcriber yet/);
});

test('a local server that lists no known model: the home page names the Roles nothing fills', async ({ page }) => {
  await startWith(page, { connections: { local: { baseURL: 'http://localhost:11434/v1' } } });
  await page.goto('#/');
  await expect(status(page)).toContainText(/One more step\s*Nothing you connected can fill the planner, writer, verifier and vision\./);
  await expect(sidebar(page)).toContainText('Nothing connected can write yet');
});

test('a stored named Preset is kept, and behaves as before', async ({ page }) => {
  await startWith(page, { connections: ANTHROPIC, ai: { preset: 'best' } });
  await page.goto('#/connections');
  await expect(page.getByRole('button', { name: 'Best quality' })).toHaveAttribute('aria-pressed', 'true');
  await expect(presets(page).first()).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByLabel('Writer model')).toHaveValue('anthropic|claude-opus-5-5');
  await expect(page.getByLabel('Verifier model')).toHaveValue('google|gemini-4-carbon');
  await page.goto('#/');
  await expect(status(page)).toContainText('Your models run on Google Gemini, which is not connected.');
  await expect(sidebar(page)).toContainText('Preset · Best quality');
});

test('a per-Role pick applies on top of Automatic and survives a reload', async ({ page }) => {
  await startWith(page, { connections: { ...ANTHROPIC, ...GOOGLE } });
  await page.goto('#/connections');
  await page.getByLabel('Verifier model').selectOption('anthropic|claude-opus-5-5');
  await expect(page.getByText(SAME_FAMILY)).toHaveCount(1);
  await page.reload();
  await expect(page.getByLabel('Verifier model')).toHaveValue('anthropic|claude-opus-5-5');
  await expect(presets(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/1 role changed from Automatic/)).toBeVisible();
});

test('a Job that needs a Role nothing fills says which Role and what to connect, before sending anything', async ({ page }) => {
  await startWith(page, { connections: ANTHROPIC });
  await page.route('https://www.youtube.com/oembed**', (route) => route.fulfill({ json: { title: 'CVS EP.1', author_name: 'Academic' }, headers: { 'access-control-allow-origin': '*' } }));
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `window.YT = { Player: function (el, opts) {
  this.seekTo = function () {}; this.playVideo = function () {}; this.getDuration = function () { return 1500; }; this.destroy = function () {};
  var self = this; setTimeout(function () { opts.events.onReady({ target: self }); }, 0);
} };
window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();`,
  }));
  const sent: string[] = [];
  await page.route('https://api.anthropic.com/**', (route) => (sent.push(route.request().url()), route.abort()));
  await page.goto('#/lecture');
  // Before Start, the screen names both ways to transcribe, with how to get the App.
  await expect(page.locator('form p', { hasText: 'Google Gemini key' })).toContainText(
    'To transcribe a lecture, add a Google Gemini key in AI connections, or use the Knowsis™ App, which transcribes on this computer.',
  );
  await expect(page.locator('form p', { hasText: 'Google Gemini key' }).getByRole('link')).toHaveAttribute('href', /KnowsisApp\.exe$|companion\/README\.md$/);
  await page.getByLabel('YouTube link').fill('https://youtu.be/QYNaUkXtS-E');
  await page.getByRole('button', { name: 'Check link' }).click();
  await page.getByRole('button', { name: 'Start: transcribe and analyse' }).click();
  await expect(page.getByText('Nothing you connected can transcribe a Lecture link yet. In AI connections, add a Google Gemini key.')).toBeVisible();
  expect(sent).toEqual([]);
  // Nothing was transcribed, and no model would have, so the header does not say it was.
  await expect(page.locator('.head .lede')).toContainText('Thai with English terms');
  await expect(page.locator('.head .lede')).not.toContainText('transcribed');
});

test('two keys: a plan Claude declines goes to Gemini, Automatic’s fallback, the log says so, and the handout goes on', async ({ page, browser }) => {
  await startWith(page, { connections: { ...ANTHROPIC, ...GOOGLE } });
  const PLANNING = 'planning a follow-along lecture handout';
  const claude = anthropicRouter();
  const gemini = geminiRouter(DECK);
  // On Automatic, Claude also reads the slide numbers.
  await page.route('https://api.anthropic.com/**', (route) => {
    const raw = route.request().postData() ?? '';
    if (raw.includes(PLANNING)) return route.fulfill({ json: { ...claudeJson(null), content: [{ type: 'text', text: '' }], stop_reason: 'refusal' }, headers: CORS });
    if (!raw.includes('You read printed slide numbers')) return claude(route);
    const pages = [...raw.matchAll(/PDF page (\d+):/g)].map(([, n]) => ({ page: Number(n), printed: DECK[Number(n) - 1]!.printed }));
    return route.fulfill({ json: claudeJson({ pages }), headers: CORS });
  });
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    (route.request().postData() ?? '').includes(PLANNING) ? route.fulfill({ json: geminiJson(HEME_PLAN), headers: CORS }) : gemini(route),
  );
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  const log = await page.evaluate(async () => (await (await import(/* @vite-ignore */ '/knowsis/src/jobs.ts')).listJobs())[0].log.map((e: { message: string }) => e.message));
  expect(log).toContain('Claude Sonnet 5.5 declined; Knowsis retried it on Gemini 4 Neon.');
});

/** OpenAI's reply to a plan request, as the Companion passes it on. */
const planSays = (data: unknown) => ({
  id: 'resp_1', object: 'response', created_at: 1, status: 'completed', model: 'm',
  output: [{ type: 'message', id: 'm1', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: typeof data === 'string' ? data : JSON.stringify(data), annotations: [] }] }],
  usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
});

test('the ChatGPT plan: when GPT-6.2 Sol answers pages in the wrong shape, GPT-6 Luna writes them, the run says so, leaves GPT-6.2 Sol after its second failure, the handout finishes and names it, and the Claude key is never asked', async ({ page, browser }) => {
  await startWith(page, { connections: ANTHROPIC });
  const claudeAsked: string[] = [];
  await page.route('https://api.anthropic.com/**', (route) => (claudeAsked.push(route.request().url()), route.abort()));
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    if (pathname === '/health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' });
    if (pathname === '/chatgpt') return json({ signedIn: true, email: 'student@example.com', planUsage: true });
    if (pathname === '/chatgpt/v1/models') return json({ models: [{ slug: 'gpt-6.2-sol', visibility: 'list' }, { slug: 'gpt-6-luna', visibility: 'list' }] });
    return json({ gpus: [], auto: null, whisperCpp: [] });
  });
  // The plan's models answer as the Claude router does for these slides, but GPT-6.2 Sol's pages stop short of their shape,
  // and GPT-6 Luna's first page waits until the screen has said it moved.
  const writer = anthropicRouter();
  let solWrote = 0;
  let release!: () => void;
  const said = new Promise<void>((resolve) => (release = resolve));
  await page.route('http://127.0.0.1:8780/chatgpt/v1/responses', async (route) => {
    const body = route.request().postDataJSON() as { model: string; instructions: string; input: Array<{ content: Array<{ text?: string }> }> };
    const texts = body.input.flatMap((i) => i.content.flatMap((c) => (c.text ? [c.text] : [])));
    const all = [body.instructions, ...texts].join('\n');
    const say = (data: unknown) => route.fulfill({ json: planSays(data), headers: CORS });
    if (all.includes('You read printed slide numbers')) return say({ pages: [...all.matchAll(/^PDF page (\d+):$/gm)].map(([, n]) => ({ page: Number(n), printed: DECK[Number(n) - 1]!.printed })) });
    if (all.includes('Return one verdict for every claim')) return say({ verdicts: [...all.matchAll(/^- claim ([\w.-]+)/gm)].map(([, claim]) => ({ claim, verdict: 'supported', rationale: 'The cited page states it.', quote: null, fix: null })) });
    if (all.includes('Write the page for topic') && body.model === 'gpt-6.2-sol') return (solWrote++, say('{"sections":'));
    if (all.includes('Write the page for topic')) await said;
    return writer({ request: () => route.request(), fulfill: ({ json }: { json: { content: Array<{ text: string }> } }) => say(JSON.parse(json.content[0]!.text)) } as never);
  });

  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.getByRole('heading', { name: 'GPT-6.2 Sol · high effort did not give a usable answer, so Knowsis asked GPT-6 Luna.' })).toBeVisible({ timeout: 60_000 });
  release();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  // The three pages, the summary and the hooks: GPT-6.2 Sol fails the first two pages, so the run's later writer requests start at GPT-6 Luna.
  await expect(page.locator('.lede').filter({ hasText: 'claims checked' })).toContainText('GPT-6 Luna answered 5 writing requests for GPT-6.2 Sol');
  expect(solWrote).toBe(4);
  const log = await page.evaluate(async () => (await (await import(/* @vite-ignore */ '/knowsis/src/jobs.ts')).listJobs())[0].log as Array<{ kind: string; unit?: string; model?: string }>);
  expect(log.filter((e) => e.kind === 'call' && e.unit?.startsWith('t')).map((e) => e.model)).toEqual(['chatgpt:gpt-6-luna', 'chatgpt:gpt-6-luna', 'chatgpt:gpt-6-luna']);
  expect(claudeAsked).toEqual([]);
});

/**
 * Answers the handout's requests from their text, as the plan's models would: slide numbers, Verdicts, the plan and the
 * pages. `pictures` hears, for each request, its model and whether it carried a picture.
 */
function handoutAnswers(all: string): unknown {
  if (all.includes('You read printed slide numbers')) return { pages: [...all.matchAll(/^PDF page (\d+):$/gm)].map(([, n]) => ({ page: Number(n), printed: DECK[Number(n) - 1]!.printed })) };
  if (all.includes('Return one verdict for every claim')) return { verdicts: [...all.matchAll(/^- claim ([\w.-]+)/gm)].map(([, claim]) => ({ claim, verdict: 'supported', rationale: 'The cited page states it.', quote: null, fix: null })) };
  return undefined;
}
async function planWithOne(page: Page, model: string | string[], pictures: Array<{ model: string; picture: boolean }>) {
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    if (pathname === '/health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' });
    if (pathname === '/chatgpt') return json({ signedIn: true, email: 'student@example.com', planUsage: true });
    if (pathname === '/chatgpt/v1/models') return json({ models: [model].flat().map((slug) => ({ slug, visibility: 'list' })) });
    return json({ gpus: [], auto: null, whisperCpp: [] });
  });
  const writer = anthropicRouter();
  await page.route('http://127.0.0.1:8780/chatgpt/v1/responses', async (route) => {
    const raw = route.request().postData() ?? '';
    const body = JSON.parse(raw) as { model: string; instructions: string; input: Array<{ content: Array<{ text?: string }> }> };
    pictures.push({ model: body.model, picture: raw.includes('"input_image"') });
    const all = [body.instructions, ...body.input.flatMap((i) => i.content.flatMap((c) => (c.text ? [c.text] : [])))].join('\n');
    const say = (data: unknown) => route.fulfill({ json: planSays(data), headers: CORS });
    const known = handoutAnswers(all);
    if (known) return say(known);
    return writer({ request: () => route.request(), fulfill: ({ json }: { json: { content: Array<{ text: string }> } }) => say(JSON.parse(json.content[0]!.text)) } as never);
  });
}
const checked = (model: string, reads: 'text' | 'images') => ({ checks: { [`chatgpt:${model}`]: { reads, on: '2026-12-15', v: 1 } } });

test('a plan that lists only a model the catalog does not know, whose model check saw it name a picture’s colours: that model makes the whole handout, pictures included, and the handout names it', async ({ page, browser }) => {
  await startWith(page, { ai: checked('gpt-7-nova', 'images') });
  const sent: Array<{ model: string; picture: boolean }> = [];
  await planWithOne(page, 'gpt-7-nova', sent);
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  expect(new Set(sent.map((s) => s.model))).toEqual(new Set(['gpt-7-nova']));
  expect(sent.some((s) => s.picture)).toBe(true);
  const log = await page.evaluate(async () => (await (await import(/* @vite-ignore */ '/knowsis/src/jobs.ts')).listJobs())[0].log as Array<{ kind: string; model?: string }>);
  expect(new Set(log.filter((e) => e.kind === 'call').map((e) => e.model))).toEqual(new Set(['chatgpt:gpt-7-nova']));
});

test('a plan that lists a model its check saw only write before one it saw read a picture: the one that reads pictures makes the whole handout, pictures included', async ({ page, browser }) => {
  await startWith(page, { ai: { checks: { ...checked('gpt-7-mini', 'text').checks, ...checked('gpt-7-nova', 'images').checks } } });
  const sent: Array<{ model: string; picture: boolean }> = [];
  await planWithOne(page, ['gpt-7-mini', 'gpt-7-nova'], sent);
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  await expect(page.locator('.step.done')).toHaveCount(6, { timeout: 60_000 });
  expect(new Set(sent.map((s) => s.model))).toEqual(new Set(['gpt-7-nova']));
  expect(sent.some((s) => s.picture)).toBe(true);
});

test('a plan whose only model the check saw write, but not read a picture, and a Claude key: the plan model plans and writes from the page text and is sent no picture, Claude reads the slides, and a page that is only a picture stops with why', async ({ page, browser }) => {
  await startWith(page, { connections: ANTHROPIC, ai: checked('gpt-7-mini', 'text') });
  const sent: Array<{ model: string; picture: boolean }> = [];
  await planWithOne(page, 'gpt-7-mini', sent);
  const claude: string[] = [];
  const writer = anthropicRouter();
  await page.route('https://api.anthropic.com/**', async (route) => {
    const raw = route.request().postData() ?? '';
    const body = JSON.parse(raw) as { system?: Array<{ text: string }> | string; messages: Array<{ content: Array<{ text?: string }> | string }> };
    const all = [JSON.stringify(body.system ?? ''), ...body.messages.flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.flatMap((c) => (c.text ? [c.text] : []))))].join('\n');
    const known = handoutAnswers(all);
    claude.push(known ? 'reads or checks' : 'writes');
    return known ? route.fulfill({ json: claudeJson(known), headers: CORS }) : writer(route);
  });
  await page.goto('#/connections');
  await openAdvanced(page);
  await expect(page.getByLabel('Writer model')).toHaveValue('chatgpt|gpt-7-mini');
  await expect(page.getByLabel('Verifier model')).toHaveValue(/^anthropic\|/);
  await expect(page.getByLabel('Vision model')).toHaveValue(/^anthropic\|/);
  await page.goto('#/handout');
  await page.getByLabel('Lecture PDF', { exact: true }).setInputFiles({ name: 'heme_metabolism_2026.pdf', mimeType: 'application/pdf', buffer: await deckPdf(browser) });
  await page.getByRole('button', { name: 'Start the handout' }).click();
  // The deck has a page with no text, so writing its topic needs the page's picture.
  await expect(page.getByRole('alert')).toHaveText('Knowsis has not seen gpt-7-mini read an image, and this step needs one. Pick a model that reads images for this Role in AI connections.', { timeout: 60_000 });
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.filter((s) => s.picture)).toEqual([]);
  expect(claude).toContain('reads or checks');
  expect(claude).not.toContain('writes');
});

test('a local server with no known model: Playground says the coder needs a model, and Send stays off', async ({ page }) => {
  await startWith(page, { connections: { local: { baseURL: 'http://localhost:11434/v1' } } });
  await page.goto('#/playground');
  await expect(page.getByText('The coder needs a model.')).toHaveText('The coder needs a model. In AI connections, connect an AI or pick a model for the Coder.');
  await page.getByLabel('Describe the site or the change').fill('A quiz');
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
});

test('a ChatGPT plan whose models Knowsis does not know: Playground does not tell the person to add a key, since a plan is connected', async ({ page }) => {
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    if (pathname === '/health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' });
    if (pathname === '/chatgpt') return json({ signedIn: true, email: 'student@example.com', planUsage: true });
    if (pathname === '/chatgpt/v1/models') return json({ models: [{ slug: 'a-model-of-tomorrow' }] });
    return json({ gpus: [], auto: null, whisperCpp: [] });
  });
  await page.goto('#/playground');
  await expect(page.getByText('The coder needs a model.')).toHaveText('The coder needs a model. In AI connections, connect an AI or pick a model for the Coder.');
  await expect(page.getByText('Add a key or a local model')).toHaveCount(0);
});

test('the ChatGPT plan and a Claude key: the plan writes and checks, with the warning, and the transcriber is the App’s', async ({ page }) => {
  await startWith(page, { connections: ANTHROPIC });
  // Routes added later answer first: a Companion signed in to a plan that lists GPT-6 Luna.
  await page.route('http://127.0.0.1:8780/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    if (pathname === '/health') return json({ ok: true, name: 'knowsis-companion', version: '0.1.3', runMode: 'Knowsis App' });
    if (pathname === '/chatgpt') return json({ signedIn: true, email: 'student@example.com', planUsage: true });
    if (pathname === '/chatgpt/v1/models') return json({ models: [{ slug: 'gpt-6-luna', display_name: 'GPT-6 Luna', visibility: 'list' }] });
    return json({ gpus: [], auto: null, whisperCpp: [] });
  });
  await page.goto('#/connections');
  for (const role of ['Planner', 'Writer', 'Verifier'] as const) await expect(page.getByLabel(`${role} model`)).toHaveValue('chatgpt|gpt-6-luna');
  await expect(page.getByLabel('Transcriber model').locator('option:checked')).toHaveText('Whisper large-v3');
  await expect(page.getByText('Same family as the writer', { exact: true })).toBeVisible();
  await expect(page.getByText(SAME_FAMILY)).toHaveCount(1);
});
