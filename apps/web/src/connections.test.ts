import type { ConnectionTest } from '@knowsis/ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { testConnection, pullModel } = vi.hoisted(() => ({
  testConnection: vi.fn<(...args: unknown[]) => Promise<ConnectionTest>>(),
  pullModel: vi.fn<(...args: unknown[]) => Promise<void>>(),
}));
vi.mock('@knowsis/ai', async (actual) => ({ ...(await actual<typeof import('@knowsis/ai')>()), testConnection }));
vi.mock('@knowsis/ai/pull', () => ({ pullModel }));
// ai.ts reads localStorage, which Node does not have. Its Connections, choices and Automatic are the real ones; only the Roles are set by the tests.
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
vi.mock('./ai.ts', async (original) => {
  const { ref } = await import('vue');
  return { ...(await original<typeof import('./ai.ts')>()), roles: ref({}) };
});
vi.stubGlobal('location', { origin: 'http://localhost:5173' });

const { ai, roles } = (await import('./ai.ts')) as unknown as {
  ai: { connections: Record<string, unknown>; choices: { localModels: string[]; main?: string } };
  roles: { value: Record<string, { provider: string; model: string }> };
};
const { automatic } = await import('./ai.ts');
const { connected, drafts, editing, remove, report, save, saveLocal, setup, status, test, tests } = await import('./connections.ts');
const { pullAll, pulls } = await import('./pulls.ts');

beforeEach(() => {
  testConnection.mockReset();
  for (const key of Object.keys(ai.connections)) delete ai.connections[key];
  for (const key of Object.keys(tests)) delete tests[key as keyof typeof tests];
  ai.choices.localModels = [];
  delete ai.choices.main;
  roles.value = {};
});

describe('a key', () => {
  it('is saved as a Connection without its spaces, leaves the draft and the open form empty, and is tested', async () => {
    let answer = (_: ConnectionTest) => {};
    testConnection.mockReturnValueOnce(new Promise((go) => (answer = go)));
    drafts.anthropic = '  sk-ant-unit  ';
    editing.value = 'anthropic';
    const saving = save('anthropic');
    expect(ai.connections.anthropic).toEqual({ apiKey: 'sk-ant-unit' });
    expect(drafts.anthropic).toBe('');
    expect(editing.value).toBeNull();
    expect(status('anthropic')).toEqual({ cls: 'tag', text: 'Testing…' });
    expect(report('anthropic')).toBeUndefined();
    answer({ ok: true, model: 'claude-haiku-5-5', ms: 1234 });
    await saving;
    expect(testConnection).toHaveBeenCalledWith('anthropic', { anthropic: { apiKey: 'sk-ant-unit' } }, {});
    expect(status('anthropic')).toEqual({ cls: 'v v-ok', text: 'Connected' });
    expect(report('anthropic')).toBe('claude-haiku-5-5 answered in 1.2 s');
  });

  it('that is only spaces saves nothing and tests nothing', async () => {
    drafts.openai = '   ';
    await save('openai');
    expect(ai.connections).toEqual({});
    expect(testConnection).not.toHaveBeenCalled();
    expect(status('openai')).toEqual({ cls: 'tag', text: 'Not connected' });
  });

  it('its provider refuses says so in the provider’s own sentence, and removing it forgets the test', async () => {
    testConnection.mockResolvedValueOnce({ ok: false, problem: 'bad-key', message: 'Anthropic did not accept this key.' });
    drafts.anthropic = 'sk-ant-wrong';
    await save('anthropic');
    expect(status('anthropic')).toEqual({ cls: 'v v-bad', text: 'Not working' });
    expect(report('anthropic')).toBe('Anthropic did not accept this key.');
    remove('anthropic');
    expect(ai.connections).toEqual({});
    expect(status('anthropic')).toEqual({ cls: 'tag', text: 'Not connected' });
  });

  it('removed while its test runs stays not connected when that test answers', async () => {
    let answer = (_: ConnectionTest) => {};
    testConnection.mockReturnValueOnce(new Promise((go) => (answer = go)));
    drafts.anthropic = 'sk-ant-gone';
    const saving = save('anthropic');
    remove('anthropic');
    answer({ ok: true, model: 'claude-haiku-5-5', ms: 900 });
    await saving;
    expect(connected('anthropic')).toBe(false);
    expect(status('anthropic')).toEqual({ cls: 'tag', text: 'Not connected' });
    expect(report('anthropic')).toBeUndefined();
  });

  it('replaced by another key while its test runs is described only by the new key’s test', async () => {
    let first = (_: ConnectionTest) => {};
    let second = (_: ConnectionTest) => {};
    testConnection.mockReturnValueOnce(new Promise((go) => (first = go))).mockReturnValueOnce(new Promise((go) => (second = go)));
    drafts.anthropic = 'sk-ant-old';
    const old = save('anthropic');
    remove('anthropic');
    drafts.anthropic = 'sk-ant-new';
    const replacing = save('anthropic');
    first({ ok: true, model: 'claude-haiku-5-5', ms: 900 });
    await old;
    expect(status('anthropic')).toEqual({ cls: 'tag', text: 'Testing…' });
    expect(report('anthropic')).toBeUndefined();
    second({ ok: false, problem: 'bad-key', message: 'Anthropic did not accept this key.' });
    await replacing;
    expect(status('anthropic')).toEqual({ cls: 'v v-bad', text: 'Not working' });
    expect(report('anthropic')).toBe('Anthropic did not accept this key.');
  });
});

describe('a local model server', () => {
  it('at an address that is not a web address is not saved, and the line says so', async () => {
    drafts.local = 'localhost 11434';
    await saveLocal();
    expect(ai.connections.local).toBeUndefined();
    expect(testConnection).not.toHaveBeenCalled();
    expect(report('local')).toBe('That address is not a web address. Try http://localhost:11434/v1');
  });

  it('is saved without trailing slashes, tested with the model a Role names, and its listed models are kept', async () => {
    roles.value = { writer: { provider: 'local', model: 'gemma3:12b' } };
    testConnection.mockResolvedValueOnce({ ok: true, model: 'gemma3:12b', ms: 500, models: ['gemma3:12b', 'qwen3.6:27b'] });
    drafts.local = ' http://localhost:11434/v1// ';
    await saveLocal();
    expect(testConnection).toHaveBeenCalledWith('local', { local: { baseURL: 'http://localhost:11434/v1' } }, { prefer: 'gemma3:12b' });
    expect(ai.choices.localModels).toEqual(['gemma3:12b', 'qwen3.6:27b']);
    expect(report('local')).toBe('gemma3:12b answered in 0.5 s; 2 models found');
    // A server that works but lacks the Fully local Preset's models is offered them, not told it failed.
    expect(setup.value?.title).toBe('The Fully local Preset uses models this server does not have. With Ollama:');
  });

  it('that does not answer is told what this computer still needs', async () => {
    testConnection.mockResolvedValueOnce({ ok: false, problem: 'not-running', message: 'No model server answered at that address.' });
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(setup.value?.title).toBe('What this computer still needs, with Ollama:');
    expect(setup.value?.steps[0]?.link?.href).toBe('https://ollama.com/download');
  });

  it('given a new address, or forgotten, while its test runs is not described by that test', async () => {
    let first = (_: ConnectionTest) => {};
    let second = (_: ConnectionTest) => {};
    testConnection.mockReturnValueOnce(new Promise((go) => (first = go))).mockReturnValueOnce(new Promise((go) => (second = go)));
    drafts.local = 'http://localhost:11434/v1';
    const old = saveLocal();
    drafts.local = 'http://localhost:1234/v1';
    const moved = saveLocal();
    first({ ok: true, model: 'gemma3:12b', ms: 500, models: ['gemma3:12b'] });
    await old;
    expect(status('local')).toEqual({ cls: 'tag', text: 'Testing…' });
    expect(ai.choices.localModels).toEqual([]);
    remove('local');
    second({ ok: true, model: 'qwen3.6:27b', ms: 700, models: ['qwen3.6:27b'] });
    await moved;
    expect(status('local')).toEqual({ cls: 'tag', text: 'Not connected' });
    expect(report('local')).toBeUndefined();
    expect(setup.value).toBeUndefined();
    expect(ai.choices.localModels).toEqual([]);
  });

  it('keeps why a download failed through the test that follows it, until the person saves or forgets the server', async () => {
    const why = 'Ollama did not download nope:1b: pull model manifest: file does not exist';
    // A download that fails, and the test of the Connection that runs by itself once it ends.
    const failed = async () => {
      pullModel.mockRejectedValueOnce(new Error(why));
      const calls = testConnection.mock.calls.length;
      await pullAll(['nope:1b']);
      await vi.waitFor(() => {
        expect(testConnection).toHaveBeenCalledTimes(calls + 1);
        expect(tests.local).toMatchObject({ ok: true });
      });
    };
    ai.connections.local = { baseURL: 'http://localhost:11434/v1' };
    testConnection.mockResolvedValue({ ok: true, model: 'gpt-oss:20b', ms: 1, models: ['gpt-oss:20b'] });
    await failed();
    expect(pulls.error).toBe(why);
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(pulls.error).toBeUndefined();
    await failed();
    expect(pulls.error).toBe(why);
    remove('local');
    expect(pulls.error).toBeUndefined();
  });
});

describe('the main provider, which Automatic runs on', () => {
  const ok = { ok: true, model: 'any-model', ms: 100 } as const;
  const refused = { ok: false, problem: 'bad-key', message: 'That provider did not accept this key.' } as const;

  it('is the last Connection that passed its test: a key, then another key, then a model server', async () => {
    testConnection.mockResolvedValue({ ...ok, models: ['gpt-oss:20b'] });
    drafts.anthropic = 'sk-ant-unit';
    await save('anthropic');
    expect(ai.choices.main).toBe('anthropic');
    drafts.google = 'AIza-unit';
    await save('google');
    expect(ai.choices.main).toBe('google');
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(ai.choices.main).toBe('local');
  });

  it('is not changed by a key that fails its test, a server that does not answer, or an address that is no address', async () => {
    ai.choices.main = 'anthropic';
    testConnection.mockResolvedValueOnce(refused);
    drafts.google = 'AIza-wrong';
    await save('google');
    testConnection.mockResolvedValueOnce({ ok: false, problem: 'not-running', message: 'No model server answered at that address.' });
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    drafts.local = 'localhost 11434';
    await saveLocal();
    expect(ai.choices.main).toBe('anthropic');
  });

  it('is not taken by a key that is removed while its test runs', async () => {
    let answer = (_: ConnectionTest) => {};
    testConnection.mockReturnValueOnce(new Promise((go) => (answer = go)));
    drafts.google = 'AIza-gone';
    const saving = save('google');
    remove('google');
    answer(ok);
    await saving;
    expect(ai.choices.main).toBeUndefined();
  });

  it('is not taken by a key that is replaced while its test runs, until the new key passes its own', async () => {
    let first = (_: ConnectionTest) => {};
    let second = (_: ConnectionTest) => {};
    testConnection.mockReturnValueOnce(new Promise((go) => (first = go))).mockReturnValueOnce(new Promise((go) => (second = go)));
    drafts.google = 'AIza-old';
    const old = save('google');
    drafts.google = 'AIza-new';
    const replacing = save('google');
    first(ok);
    await old;
    expect(ai.choices.main).toBeUndefined();
    second(ok);
    await replacing;
    expect(ai.choices.main).toBe('google');
  });

  it('is taken by a model server that lists only a model Knowsis does not know, which writes, while a key keeps the verifier', async () => {
    Object.assign(ai.connections, { anthropic: { apiKey: 'sk-ant-unit' }, google: { apiKey: 'AIza-unit' } });
    ai.choices.main = 'google';
    testConnection.mockResolvedValueOnce({ ...ok, models: ['a-model-of-tomorrow'] });
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(status('local')).toMatchObject({ text: 'Connected' });
    expect(ai.choices.main).toBe('local');
    expect(automatic.value.roles.writer).toEqual({ provider: 'local', model: 'a-model-of-tomorrow' });
    expect(automatic.value.roles.verifier?.provider).not.toBe('local');
  });

  it('is taken by a key that failed its test and passes a later one, and by a model server that does so once it has the models', async () => {
    Object.assign(ai.connections, { anthropic: { apiKey: 'sk-ant-unit' } });
    testConnection.mockResolvedValueOnce(refused);
    drafts.google = 'AIza-unit';
    await save('google');
    expect(ai.choices.main).toBeUndefined();
    testConnection.mockResolvedValueOnce(ok);
    await test('google');
    expect(ai.choices.main).toBe('google');
    expect(automatic.value.roles.writer?.provider).toBe('google');

    testConnection.mockResolvedValueOnce({ ok: false, problem: 'no-model', message: 'The server is running but has no models yet. Download one, then test again.' });
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(ai.choices.main).toBe('google');
    testConnection.mockResolvedValueOnce({ ...ok, models: ['gpt-oss:20b'] });
    await test('local');
    expect(ai.choices.main).toBe('local');
  });

  it('is not taken when a key that passed is tested again, or a key saved before this tab was opened is tested for the first time', async () => {
    testConnection.mockResolvedValue(ok);
    drafts.google = 'AIza-unit';
    await save('google');
    ai.choices.main = 'anthropic';
    await test('google');
    expect(ai.choices.main).toBe('anthropic');

    ai.connections.openai = { apiKey: 'sk-unit' };
    await test('openai');
    expect(ai.choices.main).toBe('anthropic');
  });

  it('stays what it was when a Connection is removed, and when a saved one is tested again', async () => {
    testConnection.mockResolvedValue(ok);
    drafts.anthropic = 'sk-ant-unit';
    await save('anthropic');
    drafts.google = 'AIza-unit';
    await save('google');
    ai.choices.main = 'anthropic';
    // The person's own pick holds while a saved key is tested, which the Test button and a finished download do.
    await test('google');
    expect(ai.choices.main).toBe('anthropic');
    remove('anthropic');
    expect(ai.choices.main).toBe('anthropic');
  });
});
