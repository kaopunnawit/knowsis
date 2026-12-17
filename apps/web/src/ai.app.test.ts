import { expect, it, vi } from 'vitest';
import { z } from 'zod';

// The Knowsis App's Studio is built with --mode app (companion.ts IN_APP), so this file loads its modules as the App does.
vi.stubEnv('MODE', 'app');
const stored = new Map<string, string>();
// The App's Studio asks its own address, which is where the Companion serves it.
const stubBrowser = () => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:8780' });
};
stubBrowser();
const { ai, anyConnection, gateway, knowsisClaudeRuns, missing, preset, roles } = await import('./ai.ts');
const { hosted } = await import('./hosted.ts');
const { local } = await import('./companion.ts');
const { HOW, START, shown } = await import('./how.ts');

const PLAN = { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' };
const LOCAL = { baseURL: 'http://localhost:11434/v1' };
const connectOnly = (connections: object) => {
  for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
  Object.assign(ai.connections, connections);
  Object.assign(ai.choices, { preset: 'automatic', overrides: {}, localModels: [], planModels: ['gpt-6.2-sol', 'gpt-6-luna'], main: undefined });
};

it('runs Knowsis’s Claude in the App only while the site answers and the person has connected no AI of their own', () => {
  delete local.version;
  connectOnly({});
  for (const state of ['checking', 'off'] as const) {
    hosted.state = state;
    expect(knowsisClaudeRuns.value, state).toBe(false);
  }

  hosted.state = 'on';
  expect(knowsisClaudeRuns.value).toBe(true);
  expect(preset.value).toMatchObject({ id: 'knowsis-claude', name: 'Knowsis’s Claude' });
  expect(roles.value.writer).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
  expect(anyConnection.value).toBe(true);
  expect(missing.value).toEqual([]);

  // The Companion transcribes while it answers; it is no Connection, so Claude still writes.
  local.version = '0.1.3';
  expect(knowsisClaudeRuns.value).toBe(true);
  expect(roles.value.transcriber).toEqual({ provider: 'companion', model: 'whisper-large-v3' });
  expect(roles.value.writer?.provider).toBe('anthropic');
  delete local.version;
});

it.each([
  ['a key', { openai: { apiKey: 'sk-openai-own' } }, 'openai'],
  ['the ChatGPT plan', { chatgpt: PLAN }, 'chatgpt'],
  ['a model server', { local: LOCAL }, 'local'],
])('stops at once when the person connects %s, and their own AI writes as it did before', (_what, connection, writer) => {
  hosted.state = 'on';
  connectOnly({});
  Object.assign(ai.choices, { localModels: ['gpt-oss:20b'] });
  expect(knowsisClaudeRuns.value).toBe(true);

  Object.assign(ai.connections, connection);
  expect(knowsisClaudeRuns.value).toBe(false);
  expect(preset.value).toMatchObject({ id: 'automatic', name: 'Automatic' });
  expect(roles.value.writer?.provider).toBe(writer);

  // And a named Preset and a pick of their own apply again, which Knowsis’s Claude ignores.
  Object.assign(ai.choices, { preset: 'best', overrides: { fast: { provider: writer, model: 'a-model-of-theirs' } } });
  expect(preset.value.id).toBe('best');
  expect(roles.value.fast).toEqual({ provider: writer, model: 'a-model-of-theirs' });
  expect(missing.value).toContain('Anthropic');

  for (const provider of Object.keys(connection)) delete ai.connections[provider as keyof typeof ai.connections];
  expect(knowsisClaudeRuns.value).toBe(true);
  expect(preset.value.id).toBe('knowsis-claude');
  expect(roles.value.fast).toEqual({ provider: 'anthropic', model: 'claude-haiku-5-5' });
});

it('sends a model request through the Companion to Knowsis’s Claude while it runs, and to the person’s own provider once they have one', async () => {
  hosted.state = 'on';
  const seen: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    seen.push(String(input));
    return Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: '{"n":1}' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
  });
  const write = async () => (await gateway()).generate({ role: 'writer', task: 't', schema: z.object({ n: z.number() }), system: 's', content: [{ type: 'text', text: 'Page 1' }] });

  connectOnly({});
  await write();
  connectOnly({ anthropic: { apiKey: 'sk-ant-own' } });
  await write();
  vi.unstubAllGlobals();
  stubBrowser();
  expect(seen).toEqual(['http://127.0.0.1:8780/api/anthropic/messages', 'https://api.anthropic.com/v1/messages']);
});

it('says on Knowsis’s Claude that there is nothing to connect until the person has their own AI, and then says what it said before', () => {
  hosted.state = 'on';
  connectOnly({});
  expect(shown(START[0]!)).toMatchObject({ title: 'Nothing to connect' });
  expect(shown(HOW.handout[0]!).text).not.toMatch(/connection/i);

  connectOnly({ chatgpt: PLAN });
  expect(shown(START[0]!)).toEqual(START[0]);
  expect(HOW.handout.map(shown)).toEqual(HOW.handout);
});
