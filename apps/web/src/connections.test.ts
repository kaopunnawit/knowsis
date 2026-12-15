import { CHECK_VERSION, type CheckFound, type ConnectionTest, type ModelCheck } from '@knowsis/ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { testConnection, pullModel, checkModel } = vi.hoisted(() => ({
  testConnection: vi.fn<(...args: unknown[]) => Promise<ConnectionTest>>(),
  pullModel: vi.fn<(...args: unknown[]) => Promise<void>>(),
  checkModel: vi.fn<(choice: { provider: string; model: string }, connections: unknown, options: { before?: ModelCheck }) => Promise<CheckFound>>(),
}));
vi.mock('@knowsis/ai', async (actual) => ({ ...(await actual<typeof import('@knowsis/ai')>()), testConnection, checkModel }));
vi.mock('@knowsis/ai/pull', () => ({ pullModel }));
// ai.ts reads localStorage, which Node does not have. Its Connections, choices and Automatic are the real ones; only the Roles are set by the tests.
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
vi.mock('./ai.ts', async (original) => {
  const { ref } = await import('vue');
  return { ...(await original<typeof import('./ai.ts')>()), roles: ref({}) };
});
vi.stubGlobal('location', { origin: 'http://localhost:5173' });

const { ai, roles } = (await import('./ai.ts')) as unknown as {
  ai: { connections: Record<string, unknown>; choices: { localModels: string[]; main?: string; checks: Record<string, ModelCheck> } };
  roles: { value: Record<string, { provider: string; model: string }> };
};
const { automatic } = await import('./ai.ts');
const { checkModels, connected, drafts, editing, found, remove, report, save, saveLocal, setup, status, test, tests } = await import('./connections.ts');
const { pullAll, pulls } = await import('./pulls.ts');

/** What a check of a model that read `reads` returns: a question for no answer, two for text, five for pictures. */
const checked = (reads: ModelCheck['reads'], on = '2026-12-15T09:00:00.000Z', late?: number): CheckFound => ({ check: { reads, on, ...(late ? { late } : {}), v: CHECK_VERSION }, asked: { nothing: 1, text: 2, images: 5 }[reads], drawn: true });

beforeEach(() => {
  testConnection.mockReset();
  checkModel.mockReset();
  // A model no fake answers: what a check of one sees.
  checkModel.mockResolvedValue(checked('nothing'));
  ai.choices.checks = {};
  for (const key of Object.keys(found)) delete found[key as keyof typeof found];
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

  it('is not taken by a model server that lists no model Knowsis knows, since Automatic cannot run on it and every Role would move to another way', async () => {
    Object.assign(ai.connections, { anthropic: { apiKey: 'sk-ant-unit' }, google: { apiKey: 'AIza-unit' } });
    ai.choices.main = 'google';
    testConnection.mockResolvedValueOnce({ ...ok, models: ['a-model-of-tomorrow'] });
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(status('local')).toMatchObject({ text: 'Connected' });
    expect(ai.choices.main).toBe('google');
    expect(automatic.value.roles.writer?.provider).toBe('google');
  });

  it('is not taken by a model server that lists only an embedding model, which its check saw answer nothing: a Gemini key keeps every Role', async () => {
    Object.assign(ai.connections, { google: { apiKey: 'AIza-unit' } });
    ai.choices.main = 'google';
    const before = JSON.stringify(automatic.value.roles);
    testConnection.mockResolvedValueOnce({ ...ok, models: ['nomic-embed-text:latest'] });
    checkModel.mockResolvedValueOnce(checked('nothing'));
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(checkModel).toHaveBeenCalledTimes(1);
    expect(ai.choices.main).toBe('google');
    expect(JSON.stringify(automatic.value.roles)).toBe(before);
    expect(found.local?.said).toBe('nomic-embed-text:latest did not answer a one-word question, so Automatic gives it no Role. That used 1 very small request on your model server.');
  });

  it('is taken by a model server whose models Knowsis does not know once a check saw one write, and its Roles follow what each check saw', async () => {
    Object.assign(ai.connections, { google: { apiKey: 'AIza-unit' } });
    ai.choices.main = 'google';
    testConnection.mockResolvedValueOnce({ ...ok, models: ['nomic-embed-text:latest', 'llama3.2:3b', 'llava:13b'] });
    const reads = { 'nomic-embed-text:latest': 'nothing', 'llama3.2:3b': 'text', 'llava:13b': 'images' } as const;
    let first = () => {};
    const held = new Promise<void>((go) => (first = go));
    checkModel.mockImplementation(async ({ model }) => (model === 'nomic-embed-text:latest' && (await held), checked(reads[model as keyof typeof reads])));
    drafts.local = 'http://localhost:11434/v1';
    const saving = saveLocal();
    await vi.waitFor(() => expect(found.local?.said).toBe('Checking 3 models… This can take several minutes on a slow model server.'));
    // Connected while the check runs; Automatic does not run on it yet.
    expect(status('local')).toMatchObject({ text: 'Connected' });
    expect(ai.choices.main).toBe('google');
    first();
    await saving;
    expect(checkModel.mock.calls.map(([c]) => c.model)).toEqual(['nomic-embed-text:latest', 'llama3.2:3b', 'llava:13b']);
    expect(found.local?.said).toBe(
      'nomic-embed-text:latest did not answer a one-word question, so Automatic gives it no Role. llama3.2:3b can write, but did not name the colours of a test picture, so Knowsis sends it no images. llava:13b answered a test question and named the colours of four test pictures, so Knowsis will send it pages and pictures. Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply. That used 8 very small requests on your model server.',
    );
    expect(ai.choices.checks['local:llava:13b']).toEqual(checked('images').check);
    expect(ai.choices.main).toBe('local');
    expect(automatic.value.roles).toMatchObject({ writer: { provider: 'local', model: 'llava:13b' }, verifier: { provider: 'local', model: 'llava:13b' }, vision: { provider: 'local', model: 'llava:13b' } });
  });

  it('asks a server’s models once: a test that follows a download asks only models with no check, and Save and test asks again', async () => {
    testConnection.mockResolvedValue({ ...ok, models: ['llama3.2:3b'] });
    checkModel.mockResolvedValue(checked('text'));
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    await test('local');
    expect(checkModel).toHaveBeenCalledTimes(1);
    testConnection.mockResolvedValue({ ...ok, models: ['llama3.2:3b', 'phi4:14b', 'gpt-oss:20b'] });
    await test('local');
    // The new model only; gpt-oss is the catalog's, so it needs no check.
    expect(checkModel.mock.calls.map(([c]) => c.model)).toEqual(['llama3.2:3b', 'phi4:14b']);
    await saveLocal();
    expect(checkModel.mock.calls.map(([c]) => c.model)).toEqual(['llama3.2:3b', 'phi4:14b', 'llama3.2:3b', 'phi4:14b']);
  });

  it('asks six models at most in a round, those never asked first, then the one asked longest ago, so repeated rounds walk the list, and says how many were left', async () => {
    const models = Array.from({ length: 12 }, (_, i) => `model-${i}:7b`);
    testConnection.mockResolvedValue({ ...ok, models });
    let second = 0;
    checkModel.mockImplementation(async () => checked('text', new Date(Date.UTC(2026, 11, 15, 9, 0, second++)).toISOString()));
    drafts.local = 'http://localhost:11434/v1';
    const asked = () => checkModel.mock.calls.splice(0).map(([c]) => c.model);
    await saveLocal();
    expect(asked()).toEqual(models.slice(0, 6));
    expect(found.local?.said).toMatch(/That used 12 very small requests on your model server\. 6 more were not asked this time\. Choose Save and test to ask them\.$/);
    for (const round of [models.slice(6), models.slice(0, 6), models.slice(6)]) {
      await saveLocal();
      expect(asked()).toEqual(round);
      expect(found.local?.said).toMatch(/6 more were not asked this time\. Choose Save and test to ask them\.$/);
    }
  });

  it('keeps a question that got no answer in time apart from a wrong answer, says so, and asks that model first in the next round', async () => {
    testConnection.mockResolvedValue({ ...ok, models: ['big:70b', 'small:1b'] });
    checkModel.mockImplementation(async ({ model }) => (model === 'big:70b' ? checked('nothing', undefined, 1) : checked('text')));
    drafts.local = 'http://localhost:11434/v1';
    await saveLocal();
    expect(found.local?.said).toBe(
      'big:70b did not answer a one-word question in time, so Automatic gives it no Role. Knowsis will ask it first next time. small:1b can write, but did not name the colours of a test picture, so Knowsis sends it no images. Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply. That used 3 very small requests on your model server.',
    );
    checkModel.mockClear();
    // A test after a download asks only models with no answer yet: the one that ran out of time.
    await test('local');
    expect(checkModel.mock.calls.map(([c]) => c.model)).toEqual(['big:70b']);
  });

  it('lets a model that did not answer in time twice in a row wait its turn, so six that never answer do not hold the rest of the list back, and the card says so', async () => {
    const models = Array.from({ length: 9 }, (_, i) => `m${i}:7b`);
    const slow = new Set(models.slice(0, 6));
    testConnection.mockResolvedValue({ ...ok, models });
    let second = 0;
    checkModel.mockImplementation(async ({ model }) => checked(slow.has(model) ? 'nothing' : 'text', new Date(Date.UTC(2026, 11, 15, 9, 0, second++)).toISOString(), slow.has(model) ? 1 : undefined));
    drafts.local = 'http://localhost:11434/v1';
    const asked = () => checkModel.mock.calls.splice(0).map(([c]) => c.model.slice(0, 2));
    const rounds: string[][] = [];
    for (let press = 0; press < 4; press++) {
      await saveLocal();
      rounds.push(asked());
      expect(found.local?.said).toMatch(/3 more were not asked this time\. Choose Save and test to ask them\.$/);
    }
    expect(rounds).toEqual([
      ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'],
      ['m6', 'm7', 'm8', 'm0', 'm1', 'm2'],
      ['m3', 'm4', 'm5', 'm6', 'm7', 'm8'],
      ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'],
    ]);
    expect(ai.choices.checks['local:m0:7b']?.late).toBe(3);
    expect(found.local?.said).toContain('m0:7b did not answer a one-word question in time again, so Automatic gives it no Role. Knowsis will ask it again when its turn comes.');
  });

  it('checks one model a Role picked by hand when asked to, and nothing else', async () => {
    ai.choices.localModels = ['a:1b', 'llava:13b'];
    ai.connections.local = { baseURL: 'http://localhost:11434/v1' };
    checkModel.mockResolvedValue(checked('images'));
    await checkModels('local', true, ['llava:13b']);
    expect(checkModel.mock.calls.map(([c]) => c.model)).toEqual(['llava:13b']);
    expect(found.local?.said).toBe('llava:13b answered a test question and named the colours of four test pictures, so Knowsis will send it pages and pictures. Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply. That used 5 very small requests on your model server.');
    // Forget takes what the check found off the card with the server.
    remove('local');
    expect(found.local).toBeUndefined();
  });

  it('joins a round already running, and asks nothing more once the server is forgotten', async () => {
    ai.choices.localModels = ['a:1b', 'b:1b'];
    ai.connections.local = { baseURL: 'http://localhost:11434/v1' };
    let answer = (_: CheckFound) => {};
    checkModel.mockReturnValueOnce(new Promise((go) => (answer = go)));
    const first = checkModels('local');
    expect(checkModels('local')).toBe(first);
    remove('local');
    answer(checked('text'));
    await first;
    expect(checkModel).toHaveBeenCalledTimes(1);
    // What it found leaves the card with the server.
    expect(found.local).toBeUndefined();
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
