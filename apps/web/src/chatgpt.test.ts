import { CHECK_VERSION, type CheckFound, type ModelCheck } from '@knowsis/ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ai.ts keeps the Connections and choices in localStorage, which Node does not have. Set outright, since the tests unstub their globals.
vi.hoisted(() => Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {} } }));

const { checkModel } = vi.hoisted(() => ({ checkModel: vi.fn<(choice: { model: string }) => Promise<CheckFound>>() }));
/** What a check of a model that read `reads` returns. */
const checked = (reads: ModelCheck['reads']): CheckFound => ({ check: { reads, on: '2026-12-15T09:00:00.000Z', v: CHECK_VERSION }, asked: { nothing: 1, text: 2, images: 5 }[reads], drawn: true });
vi.mock('@knowsis/ai', async (actual) => ({ ...(await actual<typeof import('@knowsis/ai')>()), checkModel }));

import { ai, automatic, canWrite, roles, stuck } from './ai.ts';
import { plan, readPlan, signInPlan, signOutPlan, unplacedNote } from './chatgpt.ts';
import { local } from './companion.ts';

const OUT = { signedIn: false, email: null, planUsage: false };
const IN = { signedIn: true, email: 'student@example.com', planUsage: true };
/** What the Companion answers, by "METHOD path"; a missing entry is a Companion that is not running. */
let companion: Record<string, { status?: number; json: unknown }>;
let calls: string[];

beforeEach(() => {
  vi.useFakeTimers();
  companion = { 'GET /chatgpt': { json: OUT }, 'POST /chatgpt/sign-in': { json: { started: true } }, 'GET /chatgpt/v1/models': { json: { models: [{ slug: 'gpt-6-luna', display_name: 'GPT-6 Luna', visibility: 'list' }] } } };
  calls = [];
  Object.assign(plan, { state: 'out', email: null, usable: false, note: undefined });
  for (const provider of Object.keys(ai.connections)) delete ai.connections[provider as keyof typeof ai.connections];
  ai.choices.planModels = [];
  ai.choices.checks = {};
  delete ai.choices.main;
  checkModel.mockReset();
  checkModel.mockResolvedValue(checked('nothing'));
  delete local.version;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${url.replace('http://127.0.0.1:8780', '')}`;
    calls.push(call);
    const answer = companion[call];
    if (!answer) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(answer.json), { status: answer.status ?? 200 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the ChatGPT sign-in', () => {
  it('asks the Companion to open the sign-in once, then asks who is signed in until somebody is', async () => {
    const done = signInPlan();
    await vi.advanceTimersByTimeAsync(4500);
    expect(plan).toMatchObject({ state: 'waiting', note: expect.stringContaining('Finish signing in') });
    expect(ai.connections).toEqual({});
    companion['GET /chatgpt'] = { json: IN };
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(plan).toMatchObject({ state: 'in', email: 'student@example.com', usable: true, note: undefined });
    expect(ai.connections).toEqual({ chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } });
    expect(ai.choices.planModels).toEqual(['gpt-6-luna']);
    expect(calls.filter((c) => c === 'POST /chatgpt/sign-in')).toHaveLength(1);
  });

  it('makes the plan the main provider once the sign-in is done, and only when it allows plan usage', async () => {
    ai.choices.main = 'google';
    const done = signInPlan();
    await vi.advanceTimersByTimeAsync(2500);
    // Still waiting: nothing is chosen yet.
    expect(ai.choices.main).toBe('google');
    companion['GET /chatgpt'] = { json: { ...IN, planUsage: false } };
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(plan).toMatchObject({ state: 'in', usable: false });
    expect(ai.choices.main).toBe('google');

    companion['GET /chatgpt'] = { json: OUT };
    await readPlan();
    const again = signInPlan();
    companion['GET /chatgpt'] = { json: IN };
    await vi.advanceTimersByTimeAsync(2000);
    await again;
    expect(plan).toMatchObject({ state: 'in', usable: true });
    expect(ai.choices.main).toBe('chatgpt');
  });

  it('checks a signed-in plan’s models Knowsis does not know, and leaves the main provider alone when no check saw one write', async () => {
    Object.assign(ai.connections, { anthropic: { apiKey: 'sk-ant-test' }, google: { apiKey: 'AIza-test' } });
    ai.choices.main = 'google';
    companion['GET /chatgpt'] = { json: IN };
    companion['GET /chatgpt/v1/models'] = { json: { models: [{ slug: 'a-model-of-tomorrow' }] } };
    const done = signInPlan();
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(plan).toMatchObject({ state: 'in', usable: true });
    expect(ai.choices.planModels).toEqual(['a-model-of-tomorrow']);
    expect(checkModel.mock.calls.map(([c]) => c.model)).toEqual(['a-model-of-tomorrow']);
    expect(ai.choices.main).toBe('google');
  });

  it('makes the plan the main provider once a check saw a model Knowsis does not know write, and gives it the Roles its check showed', async () => {
    Object.assign(ai.connections, { anthropic: { apiKey: 'sk-ant-test' } });
    ai.choices.main = 'anthropic';
    checkModel.mockResolvedValue(checked('images'));
    companion['GET /chatgpt'] = { json: IN };
    companion['GET /chatgpt/v1/models'] = { json: { models: [{ slug: 'gpt-7-nova' }, { slug: 'gpt-6-luna' }] } };
    const done = signInPlan();
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    // GPT-6 Luna is the catalog's, so only the other is asked.
    expect(checkModel.mock.calls.map(([c]) => c.model)).toEqual(['gpt-7-nova']);
    expect(ai.choices.checks).toEqual({ 'chatgpt:gpt-7-nova': checked('images').check });
    expect(ai.choices.main).toBe('chatgpt');
    expect(automatic.value.spares.verifier).toEqual([{ provider: 'chatgpt', model: 'gpt-7-nova' }]);
  });

  it('makes a plan that lists only models Knowsis does not know the main provider after its check, which is what lets one write', async () => {
    Object.assign(ai.connections, { anthropic: { apiKey: 'sk-ant-test' } });
    ai.choices.main = 'anthropic';
    checkModel.mockResolvedValue(checked('text'));
    companion['GET /chatgpt'] = { json: IN };
    companion['GET /chatgpt/v1/models'] = { json: { models: [{ slug: 'gpt-7-nova' }] } };
    const done = signInPlan();
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(ai.choices.main).toBe('chatgpt');
    expect(automatic.value.roles.writer).toEqual({ provider: 'chatgpt', model: 'gpt-7-nova' });
  });

  it('asks no model anything when the plan is only read, as the screen does each time it opens', async () => {
    companion['GET /chatgpt'] = { json: IN };
    companion['GET /chatgpt/v1/models'] = { json: { models: [{ slug: 'gpt-7-nova' }] } };
    await readPlan();
    expect(checkModel).not.toHaveBeenCalled();
  });

  it('leaves the main provider alone when the plan is only read, as the screen does each time it opens', async () => {
    ai.choices.main = 'google';
    companion['GET /chatgpt'] = { json: IN };
    await readPlan();
    expect(plan).toMatchObject({ state: 'in', usable: true });
    expect(ai.choices.main).toBe('google');
  });

  it('keeps asking when the Companion says a sign-in is already open in the browser, and shows its sentence', async () => {
    companion['POST /chatgpt/sign-in'] = { json: { started: false, detail: 'A ChatGPT sign-in is already open in the browser. Finish it there, or try again in half a minute.' } };
    const done = signInPlan();
    await vi.advanceTimersByTimeAsync(2500);
    expect(plan).toMatchObject({ state: 'waiting', note: 'A ChatGPT sign-in is already open in the browser. Finish it there, or try again in half a minute.' });
    // OpenAI's own list shape is read too.
    companion['GET /chatgpt/v1/models'] = { json: { data: [{ id: 'gpt-6.2-sol' }, { name: 'no id' }] } };
    companion['GET /chatgpt'] = { json: IN };
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(plan).toMatchObject({ state: 'in', usable: true, note: undefined });
    expect(ai.choices.planModels).toEqual(['gpt-6.2-sol']);
  });

  it('stops asking after three minutes and says the sign-in was not finished', async () => {
    const done = signInPlan();
    await vi.advanceTimersByTimeAsync(200_000);
    await done;
    expect(plan).toMatchObject({ state: 'out', note: 'The sign-in was not finished in time. Choose Continue with ChatGPT to try again.' });
    const asked = calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(asked);
  });

  it('shows the Companion’s own sentence when it refuses, and a plain one when it does not answer', async () => {
    companion['POST /chatgpt/sign-in'] = { status: 503, json: { detail: 'The Knowsis App could not open a browser on this computer.' } };
    await signInPlan();
    expect(plan).toMatchObject({ state: 'out', note: 'The Knowsis App could not open a browser on this computer.' });
    delete companion['POST /chatgpt/sign-in'];
    await signInPlan();
    expect(plan).toMatchObject({ state: 'out', note: 'The Knowsis App did not answer. Check that it is still running.' });
  });

  it('keeps asking when the Companion misses an answer or two, and stops at the third in a row', async () => {
    const done = signInPlan();
    delete companion['GET /chatgpt'];
    await vi.advanceTimersByTimeAsync(4500);
    expect(plan).toMatchObject({ state: 'waiting' });
    companion['GET /chatgpt'] = { json: IN };
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(plan).toMatchObject({ state: 'in', usable: true });

    companion['GET /chatgpt'] = { json: OUT };
    await readPlan();
    const failing = signInPlan();
    delete companion['GET /chatgpt'];
    await vi.advanceTimersByTimeAsync(6500);
    await failing;
    expect(plan).toMatchObject({ state: 'out', note: 'The Knowsis App did not answer. Check that it is still running.' });
    const asked = calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toHaveLength(asked);
  });

  it('connects the plan only while the sign-in allows plan usage, and says when the plan lists no model', async () => {
    ai.connections = { chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } };
    ai.choices.planModels = ['gpt-6-luna'];
    companion['GET /chatgpt'] = { json: { ...IN, planUsage: false } };
    await readPlan();
    expect(plan).toMatchObject({ state: 'in', usable: false, note: expect.stringContaining('does not allow plan usage') });
    expect(ai.connections).toEqual({});
    expect(ai.choices.planModels).toEqual([]);

    companion['GET /chatgpt'] = { json: IN };
    companion['GET /chatgpt/v1/models'] = { status: 404, json: { detail: 'Not Found' } };
    await readPlan();
    expect(plan).toMatchObject({ state: 'in', usable: true, note: expect.stringContaining('listed no models') });
    expect(ai.connections).toHaveProperty('chatgpt');
    expect(ai.choices.planModels).toEqual([]);
  });

  it('signs out, forgets the Connection and says when OpenAI did not confirm', async () => {
    companion['GET /chatgpt'] = { json: IN };
    await readPlan();
    companion['POST /chatgpt/sign-out'] = { json: { signedIn: false, revoked: false } };
    companion['GET /chatgpt'] = { json: OUT };
    await signOutPlan();
    expect(plan).toMatchObject({ state: 'out', usable: false, note: 'Signed out on this computer. OpenAI did not confirm that it ended the sign-in on its side.' });
    expect(ai.connections).toEqual({});
    expect(ai.choices.planModels).toEqual([]);

    companion['GET /chatgpt'] = { json: IN };
    await readPlan();
    companion['POST /chatgpt/sign-out'] = { json: { signedIn: false, revoked: true } };
    companion['GET /chatgpt'] = { json: OUT };
    await signOutPlan();
    expect(plan).toMatchObject({ state: 'out', note: undefined });
  });

  it('reads each model of the plan’s list once, by its id or its slug', async () => {
    companion['GET /chatgpt'] = { json: IN };
    companion['GET /chatgpt/v1/models'] = {
      json: { models: [{ slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' }, { id: 'gpt-6-luna' }, { slug: 'gpt-6-luna' }, { display_name: 'No id' }, { id: 7 }] },
    };
    await readPlan();
    expect(ai.choices.planModels).toEqual(['gpt-6.2-sol', 'gpt-6-luna']);
    expect(plan.note).toBeUndefined();
  });

  it('keeps the list it had when the list cannot be read just now', async () => {
    companion['GET /chatgpt'] = { json: IN };
    await readPlan();
    companion['GET /chatgpt/v1/models'] = { status: 429, json: { detail: 'OpenAI is limiting requests for now. Try again in a moment.' } };
    await readPlan();
    expect(ai.choices.planModels).toEqual(['gpt-6-luna']);
    expect(plan.note).toContain('could not be read just now');
    expect(plan.note).not.toContain('Update the Knowsis App');
  });

  it('forgets the plan and its models when the Companion no longer answers', async () => {
    companion['GET /chatgpt'] = { json: IN };
    await readPlan();
    delete companion['GET /chatgpt'];
    await expect(readPlan()).rejects.toThrow('did not answer');
    expect(ai.connections).toEqual({});
    expect(ai.choices.planModels).toEqual([]);
    expect(plan).toMatchObject({ state: 'out', usable: false });
  });
});

describe('a Knowsis App too old for the plan', () => {
  it('does not connect the plan, so Automatic fills no Role from it and a handout is stopped, while the App still transcribes', async () => {
    companion['GET /chatgpt'] = { json: IN };
    local.version = '0.1.2';
    expect(await readPlan()).toBe(false);
    expect(plan).toMatchObject({ state: 'out', email: null, usable: false });
    expect(ai.connections).toEqual({});
    expect(ai.choices.planModels).toEqual([]);
    expect(canWrite.value).toBe(false);
    expect(stuck.value).toEqual(['planner', 'writer', 'verifier', 'vision']);
    expect(roles.value.transcriber).toEqual({ provider: 'companion', model: 'whisper-large-v3' });
    expect(calls).toEqual([]);
  });

  it('connects the plan as before once the App is 0.1.3 or newer, 0.1.10 included', async () => {
    companion['GET /chatgpt'] = { json: IN };
    for (const version of ['0.1.3', '0.1.10', '0.2.0']) {
      local.version = '0.1.2';
      await readPlan();
      expect(canWrite.value).toBe(false);
      local.version = version;
      expect(await readPlan()).toBe(true);
      expect(plan).toMatchObject({ state: 'in', usable: true });
      expect(canWrite.value).toBe(true);
      expect(roles.value.writer?.provider).toBe('chatgpt');
    }
  });

  it('drops a plan connected before the App was seen to be old', async () => {
    companion['GET /chatgpt'] = { json: IN };
    local.version = '0.1.3';
    await readPlan();
    expect(ai.connections).toHaveProperty('chatgpt');
    local.version = '0.1.2';
    await readPlan();
    expect(ai.connections).toEqual({});
    expect(canWrite.value).toBe(false);
  });
});

describe('a plan that fills no Role', () => {
  const tomorrow = { provider: 'chatgpt' as const, model: 'a-model-of-tomorrow' };
  const claude = { provider: 'anthropic' as const, model: 'claude-sonnet-5-5' };

  it('says to check the plan’s models when Automatic fills none with the plan and no Role names one, and in the question over the card, to close it first', () => {
    Object.assign(plan, { state: 'in', usable: true });
    ai.choices.planModels = ['a-model-of-tomorrow'];
    expect(unplacedNote({})).toBe('Knowsis has not checked this plan’s models yet, so Automatic gives them no Role and none is sent a picture. Choose Check models to ask each of them a few tiny questions.');
    ai.choices.checks = { 'chatgpt:a-model-of-tomorrow': checked('nothing').check };
    expect(unplacedNote({})).toBe('None of this plan’s models answered Knowsis’s check, so Automatic gives them no Role. Choose Check models to ask them again, or connect another AI.');
    expect(unplacedNote({}, true)).toBe('None of this plan’s models answered Knowsis’s check, so Automatic gives them no Role. Close this and choose Check models to ask them again, or connect another AI.');
    ai.choices.checks = {};
    // Another Connection filling the Roles does not make the plan used.
    expect(unplacedNote({ writer: claude })).toBe(unplacedNote({}));
  });

  it('still says to check a plan model a Role picked by hand while no check has asked it, of that model only, and nothing once its check has', () => {
    Object.assign(plan, { state: 'in', usable: true });
    // A model the catalog knows gets Roles and pictures from Automatic, so the note speaks of the hand pick alone.
    ai.choices.planModels = ['gpt-6-luna', 'a-model-of-tomorrow'];
    expect(unplacedNote({ writer: claude, verifier: tomorrow })).toBe('Knowsis has not checked a-model-of-tomorrow yet, so it is sent no picture. Choose Check models to ask it a few tiny questions.');
    ai.choices.checks = { 'chatgpt:a-model-of-tomorrow': checked('text').check };
    expect(unplacedNote({ writer: claude, verifier: tomorrow })).toBeUndefined();
  });

  it('says nothing when Automatic can fill a Role with the plan, or when no Role can use it', () => {
    Object.assign(plan, { state: 'in', usable: true });
    ai.choices.planModels = ['a-model-of-tomorrow', 'gpt-6-luna'];
    expect(unplacedNote({})).toBeUndefined();
    // An empty list and a sign-in without plan usage have notes of their own.
    ai.choices.planModels = [];
    expect(unplacedNote({})).toBeUndefined();
    ai.choices.planModels = ['a-model-of-tomorrow'];
    plan.usable = false;
    expect(unplacedNote({})).toBeUndefined();
  });
});
