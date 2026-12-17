import { CHECK_VERSION } from '@knowsis/ai/catalog';
import { expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

// ai.ts keeps the Connections and choices in localStorage, which Node does not have.
const stored = new Map<string, string>([['synapse.connections', JSON.stringify({ chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } })]]);
vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
const { ai } = await import('./ai.ts');

it('never keeps the ChatGPT plan’s Connection or its models, which are read from the Companion again', async () => {
  expect(ai.connections).not.toHaveProperty('chatgpt');
  Object.assign(ai.connections, { openai: { apiKey: 'sk-test' }, chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } });
  Object.assign(ai.choices, { localModels: ['gemma3:12b'], planModels: ['gpt-6-luna'] });
  await nextTick();
  expect(JSON.parse(stored.get('synapse.connections')!)).toEqual({ openai: { apiKey: 'sk-test' } });
  const choices = JSON.parse(stored.get('synapse.ai')!) as Record<string, unknown>;
  expect(choices).toMatchObject({ localModels: ['gemma3:12b'] });
  expect(choices).not.toHaveProperty('planModels');
});

it('keeps what each model check saw, so a model is asked once, and hands it to the gateway, which sends a picture only to a model it saw read one', async () => {
  const { gateway } = await import('./ai.ts');
  const check = { reads: 'images' as const, on: '2026-12-15T09:00:00.000Z', v: CHECK_VERSION };
  ai.choices.checks = { 'local:llava:13b': check };
  await nextTick();
  expect(JSON.parse(stored.get('synapse.ai')!)).toMatchObject({ checks: { 'local:llava:13b': check } });
  Object.assign(ai.connections, { local: { baseURL: 'http://localhost:11434/v1' } });
  Object.assign(ai.choices, { preset: 'automatic', overrides: { vision: { provider: 'local', model: 'llava:13b' } } });
  const bodies: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/api/')) return new Response('{"models":[]}', { headers: { 'content-type': 'application/json' } });
    bodies.push(String(init?.body));
    return new Response(JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: '{"n":1}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }), { headers: { 'content-type': 'application/json' } });
  });
  const { z } = await import('zod');
  await (await gateway()).generate({ role: 'vision', task: 't', schema: z.object({ n: z.number() }), system: 's', content: [{ type: 'text', text: 'Page 1' }, { type: 'image', data: new Uint8Array([1]), mediaType: 'image/png', needed: true }] });
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toContain('image_url');
  vi.unstubAllGlobals();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
});

it('can write once a connected model fills the writer Role, which a model server that listed no model does not (#431)', async () => {
  const { canWrite } = await import('./ai.ts');
  const only = (connections: object, choices: Partial<typeof ai.choices> = {}) => {
    for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
    Object.assign(ai.connections, connections);
    Object.assign(ai.choices, { preset: 'automatic', overrides: {}, localModels: [], planModels: [], checks: {}, ...choices });
    return canWrite.value;
  };
  const LOCAL = { local: { baseURL: 'http://localhost:11434/v1' } };
  const PLAN = { chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } };
  expect(only({})).toBe(false);
  // A named Preset names a writer, and nothing is connected to run it.
  expect(only({}, { preset: 'balanced' })).toBe(false);
  // Saved before its test, which found no model server.
  expect(only(LOCAL)).toBe(false);
  expect(only(LOCAL, { localModels: ['gpt-oss:20b'] })).toBe(true);
  expect(only(PLAN, { planModels: ['a-model-of-tomorrow'] })).toBe(false);
  // Its model check, kept in this browser, saw it write.
  const wrote = { 'chatgpt:a-model-of-tomorrow': { reads: 'text' as const, on: '2026-12-15T09:00:00.000Z', v: CHECK_VERSION } };
  expect(only(PLAN, { planModels: ['a-model-of-tomorrow'], checks: wrote })).toBe(true);
  expect(only(PLAN, { planModels: ['gpt-6-luna'] })).toBe(true);
  // A key is a Connection whatever its last test said, as Home's Ready and the sidebar read it.
  expect(only({ anthropic: { apiKey: 'sk-ant-test' } })).toBe(true);
});

it('names the local models the Roles use that the model server did not list, so neither Home nor the question says ready (#420)', async () => {
  const { missing, stuck, unlisted } = await import('./ai.ts');
  for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
  ai.connections.local = { baseURL: 'http://localhost:11434/v1' };
  // The Fully local Preset, and a server that lists only a model the Preset does not use.
  Object.assign(ai.choices, { preset: 'local', overrides: {}, localModels: ['llama3.2:1b'], planModels: [] });
  // The server is connected and every Role a handout calls names a model, so these two alone would say Ready.
  expect(missing.value).toEqual([]);
  expect(stuck.value).toEqual([]);
  // The Preset has no fallbacks, so a handout would stop at its first Stage.
  expect(unlisted.value).toEqual(['gpt-oss:20b', 'gemma4:12b']);

  // Only the coder's model is still to download. A handout calls no coder, so nothing stops one.
  ai.choices.localModels = ['llama3.2:1b', 'gpt-oss:20b', 'gemma4:12b'];
  expect(unlisted.value).toEqual([]);
  // A Role a handout calls, moved to a model the server does not list, stops one again.
  ai.choices.overrides = { verifier: { provider: 'local', model: 'not-on-the-server:1b' } };
  expect(unlisted.value).toEqual(['not-on-the-server:1b']);
});

it('gives the transcriber to the Knowsis App while it answers, where no connected model watches a link (#61)', async () => {
  const { appTranscribes, roles } = await import('./ai.ts');
  const { local } = await import('./companion.ts');
  const transcriber = (connections: object, { app, preset = 'automatic' }: { app: boolean; preset?: string }) => {
    for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
    Object.assign(ai.connections, connections);
    Object.assign(ai.choices, { preset, overrides: {}, localModels: [], planModels: ['gpt-6-luna'] });
    if (app) local.version = '0.1.2';
    else delete local.version;
    return { choice: roles.value.transcriber, app: appTranscribes.value };
  };
  const PLAN = { chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } };
  const WHISPER = { provider: 'companion', model: 'whisper-large-v3' };
  // A ChatGPT plan cannot hear audio, so the App's own speech-to-text transcribes.
  expect(transcriber(PLAN, { app: true })).toEqual({ choice: WHISPER, app: true });
  expect(transcriber({ anthropic: { apiKey: 'sk-ant-test' } }, { app: true })).toEqual({ choice: WHISPER, app: true });
  // No App, no transcriber.
  expect(transcriber({ anthropic: { apiKey: 'sk-ant-test' } }, { app: false })).toEqual({ choice: undefined, app: false });
  // A Gemini key still watches the link, App or not.
  expect(transcriber({ google: { apiKey: 'AIza-test' } }, { app: true })).toEqual({ choice: { provider: 'google', model: 'gemini-4-hydrogen' }, app: false });
  // A named Preset keeps its own transcriber; the Fully local Preset's is the App's, which transcribes only while it answers.
  expect(transcriber(PLAN, { app: true, preset: 'balanced' })).toEqual({ choice: { provider: 'google', model: 'gemini-4-hydrogen' }, app: false });
  expect(transcriber({}, { app: false, preset: 'local' })).toEqual({ choice: WHISPER, app: false });
  expect(transcriber({}, { app: true, preset: 'local' })).toEqual({ choice: WHISPER, app: true });
});

it('lets Automatic’s own Roles move to their Connection’s next models, and not a Role picked by hand, a named Preset or Knowsis’s Claude', async () => {
  const { spares } = await import('./ai.ts');
  const { hosted } = await import('./hosted.ts');
  for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
  ai.connections.chatgpt = { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' };
  Object.assign(ai.choices, { preset: 'automatic', overrides: {}, localModels: [], planModels: ['gpt-6.2-sol', 'gpt-6-luna'], main: undefined });
  const luna = [{ provider: 'chatgpt', model: 'gpt-6-luna' }];
  expect(spares.value).toMatchObject({ writer: luna, verifier: luna });

  ai.choices.overrides = { writer: { provider: 'chatgpt', model: 'gpt-6.2-sol' } };
  expect(spares.value.writer).toBeUndefined();
  expect(spares.value.verifier).toEqual(luna);

  ai.choices.preset = 'openai';
  expect(spares.value).toEqual({});
  ai.choices.preset = 'automatic';
  hosted.state = 'on';
  expect(spares.value).toEqual({});
  hosted.state = 'off';
});

it('runs every Role on Knowsis’s Claude, as a plan of its own, and ignores a saved own key, a named Preset and picks, which stay saved', async () => {
  const { anyConnection, gateway, missing, preset, roles, spares } = await import('./ai.ts');
  const { hosted } = await import('./hosted.ts');
  const { local } = await import('./companion.ts');
  delete local.version;
  for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
  Object.assign(ai.connections, { openai: { apiKey: 'sk-openai-own' } });
  Object.assign(ai.choices, { preset: 'best', overrides: { writer: { provider: 'openai', model: 'gpt-e2e' } }, localModels: [], planModels: [], main: 'openai' });
  hosted.state = 'off';
  expect(missing.value).toEqual(['Anthropic', 'Google Gemini']);

  hosted.state = 'on';
  expect(preset.value).toMatchObject({ id: 'knowsis-claude', name: 'Knowsis’s Claude', use: 'Every Role runs on Claude through Knowsis’s account.' });
  expect(roles.value.writer).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
  // Every Role the plan fills is Claude; no transcriber while the Knowsis App does not answer.
  expect(new Set(Object.values(roles.value).map((c) => c.provider))).toEqual(new Set(['anthropic']));
  expect(roles.value.transcriber).toBeUndefined();
  expect(missing.value).toEqual([]);
  expect(spares.value).toEqual({});
  expect(anyConnection.value).toBe(true);

  // While the Knowsis App answers, it transcribes beside the website.
  local.version = '0.1.2';
  expect(roles.value.transcriber).toEqual({ provider: 'companion', model: 'whisper-large-v3' });
  expect(missing.value).toEqual([]);
  delete local.version;

  // The request goes to Knowsis's function, never to OpenAI with the person's key.
  vi.stubGlobal('location', { origin: 'https://knowsis.vercel.app' });
  const seen: Array<{ url: string; model: unknown }> = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), model: (JSON.parse(String(init?.body)) as { model: unknown }).model });
    return Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: '{"n":1}' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
  });
  const { z } = await import('zod');
  await (await gateway()).generate({ role: 'writer', task: 't', schema: z.object({ n: z.number() }), system: 's', content: [{ type: 'text', text: 'Page 1' }] });
  expect(seen).toEqual([{ url: 'https://knowsis.vercel.app/api/anthropic/messages', model: 'claude-sonnet-5-5' }]);
  vi.unstubAllGlobals();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });

  // Off the website's Claude, what the person saved is theirs again.
  hosted.state = 'off';
  expect(preset.value.id).toBe('best');
  expect(ai.connections.openai).toEqual({ apiKey: 'sk-openai-own' });
  expect(ai.choices.overrides.writer).toEqual({ provider: 'openai', model: 'gpt-e2e' });
});

it('runs Knowsis’s Claude on the website whenever the site answers, with or without a Connection of the person’s own', async () => {
  const { knowsisClaudeRuns } = await import('./ai.ts');
  const { hosted } = await import('./hosted.ts');
  for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
  for (const state of ['checking', 'off'] as const) {
    hosted.state = state;
    expect(knowsisClaudeRuns.value, state).toBe(false);
  }
  hosted.state = 'on';
  expect(knowsisClaudeRuns.value).toBe(true);
  Object.assign(ai.connections, { openai: { apiKey: 'sk-openai-own' }, chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } });
  expect(knowsisClaudeRuns.value).toBe(true);
  hosted.state = 'off';
  expect(knowsisClaudeRuns.value).toBe(false);
});

it('runs Automatic on the main provider the person chose, falls back to the first connected way when it is gone, and keeps the choice', async () => {
  const { automatic, roles } = await import('./ai.ts');
  const { local } = await import('./companion.ts');
  delete local.version;
  for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
  Object.assign(ai.connections, { anthropic: { apiKey: 'sk-ant-test' }, google: { apiKey: 'AIza-test' } });
  Object.assign(ai.choices, { preset: 'automatic', overrides: {}, localModels: [], planModels: [], main: undefined });
  const writer = () => roles.value.writer?.provider;

  // Nothing chosen: the first of Automatic's own order, and both ways to choose from.
  expect(writer()).toBe('anthropic');
  expect(automatic.value).toMatchObject({ main: 'anthropic', mains: ['anthropic', 'google'] });

  ai.choices.main = 'google';
  expect(writer()).toBe('google');
  expect(automatic.value.main).toBe('google');
  await nextTick();
  expect(JSON.parse(stored.get('synapse.ai')!)).toMatchObject({ main: 'google' });

  // The chosen way is removed: Automatic runs on the one left, and the stored choice is not touched.
  delete ai.connections.google;
  expect(writer()).toBe('anthropic');
  expect(automatic.value).toMatchObject({ main: 'anthropic', mains: ['anthropic'] });
  expect(ai.choices.main).toBe('google');
  // Connected again, the stored choice applies again.
  ai.connections.google = { apiKey: 'AIza-test' };
  expect(writer()).toBe('google');

  // A named Preset has its own models, whoever is main.
  ai.choices.preset = 'budget';
  const budget = { ...roles.value };
  ai.choices.main = 'anthropic';
  expect(roles.value).toEqual(budget);
});

it('drops a stored model check it cannot read, such as one an earlier version kept by the day, and keeps every other choice, hand picks included', async () => {
  const picked = { writer: { provider: 'local', model: 'phi4:14b' } };
  const kept = { 'local:phi4:14b': { reads: 'text', on: '2026-12-15T09:00:00.000Z', v: CHECK_VERSION } };
  stored.set('synapse.ai', JSON.stringify({ preset: 'automatic', main: 'local', localModels: ['llava:13b'], overrides: picked, checks: { ...kept, 'local:llava:13b': { reads: 'images', on: '2026-12-15', v: 1 } } }));
  vi.resetModules();
  const { ai: loaded } = await import('./ai.ts');
  expect(loaded.choices).toMatchObject({ main: 'local', localModels: ['llava:13b'], overrides: picked });
  expect(loaded.choices.checks).toEqual(kept);
});

it('counts a stored check of another version for nothing, even one that says it read images', async () => {
  const llava = (v: number) => ({ 'local:llava:13b': { reads: 'images', on: '2026-12-15T09:00:00.000Z', v } });
  stored.set('synapse.connections', JSON.stringify({ local: { baseURL: 'http://localhost:11434/v1' } }));
  // Version 1 asked about fewer pictures, so what it saw is asked again.
  for (const [v, vision] of [[1, undefined], [CHECK_VERSION, { provider: 'local', model: 'llava:13b' }]] as const) {
    stored.set('synapse.ai', JSON.stringify({ preset: 'automatic', localModels: ['llava:13b'], checks: llava(v) }));
    vi.resetModules();
    const { automatic } = await import('./ai.ts');
    expect(automatic.value.roles.vision, `v${v}`).toEqual(vision);
  }
});
