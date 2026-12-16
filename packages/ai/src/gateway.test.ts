import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { automaticRoles } from './automatic.ts';
import { CHECK_VERSION, type Connections, type ModelCheck, type ModelChoice, PRESETS, type Roles, type Spares, familyOf, listCost, verifierFamily } from './catalog.ts';
import { type Answer, GatewayError, OpenedPage, createGateway, explain, openedPages, widenContext } from './gateway.ts';
import { type ConnectionTest, localSetup, testConnection } from './probe.ts';
import { pullModel } from './pull.ts';
import { recordedGateway } from './recorded.ts';

type Seen = { url: string; headers: Record<string, string>; body: unknown };
type Reply = { status?: number; json: unknown; headers?: Record<string, string> } | 'network-error';

function fakeFetch(reply: (request: Seen) => Reply) {
  const seen: Seen[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const request = { url, headers, body };
    seen.push(request);
    const answer = reply(request);
    if (answer === 'network-error') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(answer.json), {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json', ...answer.headers },
    });
  };
  return { fetch: fetch as typeof globalThis.fetch, seen };
}

const json = (value: unknown) => JSON.stringify(value);
const claude = (text: string, extra: object = {}) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text }],
  stop_reason: 'end_turn',
  stop_details: null,
  usage: { input_tokens: 10, output_tokens: 5 },
  ...extra,
});
const claudeRefusal = {
  ...claude(''),
  content: [],
  stop_reason: 'refusal',
  stop_details: { type: 'refusal', category: 'bio', explanation: 'Declined.' },
};
const gemini = (text: string) => ({
  candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
  modelVersion: 'gemini-4-carbon',
});
const geminiRefusal = {
  candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'SAFETY' }],
  usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 0, totalTokenCount: 10 },
  modelVersion: 'gemini-4-carbon',
};
const openaiResponse = (text: string) => ({
  id: 'resp_1',
  object: 'response',
  created_at: 1,
  status: 'completed',
  model: 'gpt-6-luna',
  output: [{ type: 'message', id: 'm1', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
});
const chatCompletion = (text: string, model: string, promptTokens = 500) => ({
  id: 'c1',
  object: 'chat.completion',
  created: 1,
  model,
  choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  usage: { prompt_tokens: promptTokens, completion_tokens: 1, total_tokens: promptTokens + 1 },
});

/** Gemini's 429: the same words for every limit, with the limit and the wait in `details`. */
const geminiLimit = (per: 'Minute' | 'Day', value = '10') => ({
  error: {
    code: 429,
    message: `You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: ${value}`,
    status: 'RESOURCE_EXHAUSTED',
    details: [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: `GenerateRequestsPer${per}PerProjectPerModel-FreeTier`, quotaValue: value }] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '31s' },
    ],
  },
});

const KEYS = {
  anthropic: 'sk-ant-test-AAAA1111',
  google: 'AIza-test-BBBB2222',
  openai: 'sk-proj-test-CCCC3333',
  openrouter: 'sk-or-test-DDDD4444',
};
const connections: Connections = {
  anthropic: { apiKey: KEYS.anthropic },
  google: { apiKey: KEYS.google },
  openai: { apiKey: KEYS.openai },
  openrouter: { apiKey: KEYS.openrouter },
  local: { baseURL: 'http://localhost:11434/v1' },
};
const best = PRESETS.find((p) => p.id === 'best')!;
const Topic = z.object({ title: z.string(), slides: z.array(z.string()) });
const request = { role: 'writer' as const, task: 'test', schema: Topic, system: 'Plan the topic.', content: [{ type: 'text' as const, text: 'Slides 1–3' }] };
const topic = { title: 'Heme synthesis', slides: ['1', '2', '3'] };

afterEach(() => vi.restoreAllMocks());

describe('Presets', () => {
  it('every Preset fills every Role with a catalogued model', () => {
    const roles = ['planner', 'writer', 'verifier', 'transcriber', 'vision', 'coder', 'fast'];
    for (const preset of PRESETS) {
      expect(Object.keys(preset.roles).sort()).toEqual([...roles].sort());
      for (const choice of [...Object.values(preset.roles), ...Object.values(preset.fallbacks)]) {
        expect(familyOf(choice), `${preset.id}: ${choice.model}`).not.toBe('unknown');
      }
    }
  });

  it('pairs the writer and verifier from different families in every built-in Preset', () => {
    for (const preset of PRESETS) expect(verifierFamily(preset.roles), preset.id).toBe('other');
  });

  it('says the verifier is of the same or another family only when both Roles are filled and both families are known', () => {
    const claude = { provider: 'anthropic', model: 'claude-sonnet-5-5' } as const;
    const gemini = { provider: 'google', model: 'gemini-4-hydrogen' } as const;
    const odd = { provider: 'local', model: 'mystery:1b' } as const;
    expect(verifierFamily({ writer: claude, verifier: { provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' } })).toBe('same');
    expect(verifierFamily({ writer: claude, verifier: gemini })).toBe('other');
    expect(verifierFamily({ writer: claude })).toBe('unknown');
    expect(verifierFamily({ verifier: gemini })).toBe('unknown');
    expect(verifierFamily({})).toBe('unknown');
    expect(verifierFamily({ writer: odd, verifier: { provider: 'local', model: 'riddle:2b' } })).toBe('unknown');
    expect(verifierFamily({ writer: claude, verifier: odd })).toBe('unknown');
    expect(verifierFamily({ writer: odd, verifier: gemini })).toBe('unknown');
  });

  it('says the very same model on both Roles is of the same family, whatever family that is', () => {
    const odd = { provider: 'local', model: 'mystery:1b' } as const;
    expect(verifierFamily({ writer: odd, verifier: { ...odd } })).toBe('same');
  });

  // ADR 0004, 15 Dec: a name is a guess, and a check from another family is never claimed on a guess.
  it('gives a model id it has never seen no family, except on the plan, which serves only OpenAI’s', () => {
    expect(familyOf({ provider: 'local', model: 'qwen3.7:14b' })).toBe('unknown');
    expect(familyOf({ provider: 'openrouter', model: 'google/gemma-5-9b-it' })).toBe('unknown');
    expect(familyOf({ provider: 'local', model: 'gpt-oss:120b' })).toBe('unknown');
    expect(familyOf({ provider: 'chatgpt', model: 'gpt-7-nova' })).toBe('gpt');
    const qwen = { provider: 'local', model: 'qwen3.6:27b' } as const;
    expect(verifierFamily({ writer: qwen, verifier: { provider: 'local', model: 'llava:13b' } })).toBe('unknown');
  });
});

describe('a Role nothing fills', () => {
  const Topic = z.object({ title: z.string() });
  const ask = (role: 'writer' | 'transcriber' | 'verifier' | 'vision') => ({ role, task: 'test', schema: Topic, system: 's', content: [{ type: 'text' as const, text: 'x' }] });
  const { fetch, seen } = fakeFetch(() => ({ json: claude('{"title":"Heme"}') }));
  const gateway = createGateway({ connections: { anthropic: { apiKey: 'sk-ant-test' } }, roles: { writer: { provider: 'anthropic', model: 'claude-sonnet-5-5' } }, fetch });

  it('still serves a Role that is filled', async () => {
    expect((await gateway.generate(ask('writer'))).data).toEqual({ title: 'Heme' });
  });

  it('says in a plain sentence which Role is empty and what to connect, and sends nothing', async () => {
    const before = seen.length;
    const error = await gateway.generate(ask('transcriber')).catch((e) => e);
    expect(error).toBeInstanceOf(GatewayError);
    expect(error.problem).toBe('no-role');
    // Only Gemini models watch a YouTube link, and none runs on a local server, so there is no other model to pick.
    expect(error.message).toBe('Nothing you connected can transcribe a Lecture link yet. In AI connections, add a Google Gemini key.');
    expect(seen.length).toBe(before);
  });

  it('asks for any one key, or a local model that reads images, when nothing can check claims or read page images', async () => {
    for (const [role, does] of [['verifier', 'check claims'], ['vision', 'read page images']] as const) {
      const error = await gateway.generate(ask(role)).catch((e) => e);
      expect(error.message).toBe(`Nothing you connected can ${does} yet. In AI connections, add an AI key or a local model that reads images, or pick a ${role} model.`);
    }
  });

  it('will not browse for a Role that is empty, and sends nothing', async () => {
    const before = seen.length;
    const error = await gateway.browse!({ role: 'verifier', task: 'test', system: 's', content: [{ type: 'text', text: 'x' }] }).catch((e) => e);
    expect(error).toBeInstanceOf(GatewayError);
    expect(error.problem).toBe('no-role');
    expect(seen.length).toBe(before);
  });
});

describe('gateway', () => {
  it('answers with the Role’s model, its effort and server-side fallback switched on', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
    const gateway = createGateway({ connections, roles: best.roles, fetch });

    const answer = await gateway.generate(request);

    expect(answer.data).toEqual(topic);
    expect(answer.model).toEqual(best.roles.writer);
    expect(answer.fellBack).toBeUndefined();
    const body = seen[0]!.body as { model: string; fallbacks: string; output_config: { effort: string } };
    expect(body.model).toBe('claude-opus-5-5');
    expect(body.output_config.effort).toBe('high');
    expect(body.fallbacks).toBe('default');
    expect(seen[0]!.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
  });

  it('reports a server-side fallback that answered in the same call', async () => {
    const usage = {
      input_tokens: 10,
      output_tokens: 5,
      iterations: [
        { type: 'message', model: 'claude-opus-5-5', input_tokens: 10, output_tokens: 0 },
        { type: 'fallback_message', model: 'claude-opus-5', input_tokens: 10, output_tokens: 5 },
      ],
    };
    const { fetch } = fakeFetch(() => ({ json: claude(json(topic), { model: 'claude-opus-5', usage }) }));
    const answer = await createGateway({ connections, roles: best.roles, fetch }).generate(request);

    expect(answer.model).toEqual({ provider: 'anthropic', model: 'claude-opus-5' });
    expect(answer.fellBack).toEqual({ from: best.roles.writer, by: 'provider' });
  });

  it('retries a refused request on the Role’s fallback model and says so', async () => {
    const { fetch, seen } = fakeFetch((req) =>
      req.url.includes('anthropic') ? { json: claudeRefusal } : { json: gemini(json(topic)) },
    );
    const gateway = createGateway({ connections, roles: best.roles, fallbacks: best.fallbacks, fetch });

    const answer = await gateway.generate(request);

    expect(answer.data).toEqual(topic);
    expect(answer.model).toEqual(best.fallbacks.writer);
    expect(answer.fellBack).toEqual({ from: best.roles.writer, by: 'knowsis' });
    expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.anthropic.com', 'generativelanguage.googleapis.com']);
  });

  it.each(['planner', 'writer', 'verifier'] as const)('does not ask the %s model again when it is also the Role’s fallback, and reports the refusal', async (role) => {
    // With Claude and Gemini keys, a person picks Gemini by hand, and Automatic's fallback for the Role is that same Gemini model.
    const picked = { provider: 'google', model: 'gemini-4-carbon' } as const;
    const { fetch, seen } = fakeFetch(() => ({ json: geminiRefusal }));
    const gateway = createGateway({ connections, roles: { ...best.roles, [role]: picked }, fallbacks: { ...best.fallbacks, [role]: picked }, fetch });

    await expect(gateway.generate({ ...request, role })).rejects.toMatchObject({ problem: 'refused', provider: 'google' });
    expect(seen).toHaveLength(1);
  });

  it('does not ask the same model again at another effort, since a refusal does not depend on effort', async () => {
    const picked = { provider: 'google', model: 'gemini-4-carbon' } as const;
    const { fetch, seen } = fakeFetch(() => ({ json: geminiRefusal }));
    const gateway = createGateway({ connections, roles: { ...best.roles, writer: { ...picked, effort: 'high' } }, fallbacks: { ...best.fallbacks, writer: { ...picked, effort: 'low' } }, fetch });

    await expect(gateway.generate(request)).rejects.toMatchObject({ problem: 'refused', provider: 'google' });
    expect(seen).toHaveLength(1);
  });

  it('fails with a refused error when the Role has no fallback', async () => {
    const { fetch } = fakeFetch(() => ({ json: claudeRefusal }));
    const gateway = createGateway({ connections, roles: best.roles, fetch });
    await expect(gateway.generate(request)).rejects.toMatchObject({ problem: 'refused' });
  });

  describe('a request that must not be answered by some families (ADR 0004)', () => {
    const verify = { ...request, role: 'verifier' as const };

    it('sends the same requests as before when no model it would ask is of those families', async () => {
      const sent = async (req: typeof request & { avoid?: string[] }) => {
        const { fetch, seen } = fakeFetch((r) => (r.url.includes('anthropic') ? { json: claudeRefusal } : { json: gemini(json(topic)) }));
        const answer = await createGateway({ connections, roles: best.roles, fallbacks: best.fallbacks, fetch }).generate(req);
        return { answer, seen };
      };
      const before = await sent(request);
      const after = await sent({ ...request, avoid: ['gpt'] });
      expect(after.seen).toEqual(before.seen);
      expect(after.answer).toEqual(before.answer);
      expect(before.seen.map((s) => new URL(s.url).host)).toEqual(['api.anthropic.com', 'generativelanguage.googleapis.com']);
    });

    it('refuses a Role nothing fills before it looks for another family, and sends nothing', async () => {
      const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
      const roles: Partial<Roles> = { planner: best.roles.planner, writer: best.roles.writer };
      const error = await createGateway({ connections, roles, fallbacks: best.fallbacks, fetch }).generate({ ...verify, avoid: ['gemini'] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(GatewayError);
      expect((error as GatewayError).problem).toBe('no-role');
      expect(seen).toEqual([]);
    });

    it('skips the verifier of that family and asks the writer, which is no fallback', async () => {
      const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
      const answer = await createGateway({ connections, roles: best.roles, fallbacks: best.fallbacks, fetch }).generate({ ...verify, avoid: ['gemini'] });
      expect(answer.model).toEqual(best.roles.writer);
      expect(answer.fellBack).toBeUndefined();
      expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.anthropic.com']);
    });

    it('asks the next model of another family when that one declines, never one of the avoided family', async () => {
      const roles: Roles = { ...best.roles, planner: { provider: 'openai', model: 'gpt-6.2-sol' } };
      const { fetch, seen } = fakeFetch((r) => (r.url.includes('anthropic') ? { json: claudeRefusal } : { json: openaiResponse(json(topic)) }));
      const answer = await createGateway({ connections, roles, fallbacks: best.fallbacks, fetch }).generate({ ...verify, avoid: ['gemini'] });
      expect(answer.model).toEqual(roles.planner);
      expect(answer.fellBack).toEqual({ from: best.roles.writer, by: 'knowsis' });
      expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.anthropic.com', 'api.openai.com']);
    });

    it('fails with refused when the one model of another family declines, and asks it only once', async () => {
      const { fetch, seen } = fakeFetch((r) => (r.url.includes('anthropic') ? { json: claudeRefusal } : { json: gemini(json(topic)) }));
      const gateway = createGateway({ connections, roles: best.roles, fallbacks: best.fallbacks, fetch });
      await expect(gateway.generate({ ...verify, avoid: ['gemini'] })).rejects.toMatchObject({ problem: 'refused' });
      expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.anthropic.com']);
    });

    it('fails with same-family, sending nothing, when every model of the Preset is of those families', async () => {
      const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
      const gateway = createGateway({ connections, roles: best.roles, fallbacks: best.fallbacks, fetch });
      const error = await gateway.generate({ ...verify, avoid: ['gemini', 'claude'] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(GatewayError);
      expect(error).toMatchObject({ problem: 'same-family', provider: 'google' });
      expect(seen).toHaveLength(0);
    });
  });

  it('asks once more when an answer does not fit the schema, then explains', async () => {
    const replies = [claude('{"title": "Heme"}'), claude(json(topic))];
    const { fetch } = fakeFetch(() => ({ json: replies.shift() ?? claude('not json') }));
    const gateway = createGateway({ connections, roles: best.roles, fetch });
    const answer = await gateway.generate(request);
    expect(answer.data).toEqual(topic);
    // Both asks were billed, so the answer counts both.
    expect(answer.usage).toEqual({ input: 20, output: 10 });
    await expect(gateway.generate(request)).rejects.toMatchObject({ problem: 'bad-output', usage: { input: 20, output: 10 } });
  });

  it('asks for a key when the Role’s provider is not connected', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
    const gateway = createGateway({ connections: {}, roles: best.roles, fetch });
    const error = await gateway.generate(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GatewayError);
    expect(error).toMatchObject({ problem: 'missing-key', provider: 'anthropic' });
    expect(seen).toHaveLength(0);
  });
});

describe('a model that fails in a way another model of its Connection may get past', () => {
  const PLAN = 'http://127.0.0.1:8780/chatgpt/v1';
  const planned: Connections = { ...connections, chatgpt: { baseURL: PLAN } };
  const sol = { provider: 'chatgpt', model: 'gpt-6.2-sol', effort: 'high' } as const;
  const luna = { provider: 'chatgpt', model: 'gpt-6-luna' } as const;
  const astra = { provider: 'chatgpt', model: 'gpt-6.2-astra' } as const;
  const wrongShape = openaiResponse('{"title":');
  const modelOf = (s: Seen) => (s.body as { model: string }).model;
  // A Claude key is connected too, and is the writer's fallback for a refusal: no failure here may reach it.
  const plan = (spares: Partial<Record<'writer' | 'verifier', ModelChoice[]>>, fetch: typeof globalThis.fetch) =>
    createGateway({ connections: planned, roles: { writer: sol }, fallbacks: { writer: best.roles.writer }, spares, fetch });

  it('asks the next model of the same plan after the Role’s model answers in the wrong shape twice, says so before it asks, and names the model that answered', async () => {
    const heard: string[] = [];
    const { fetch, seen } = fakeFetch((s) => {
      heard.push(`asked ${modelOf(s)}`);
      return { json: modelOf(s) === 'gpt-6.2-sol' ? wrongShape : openaiResponse(json(topic)) };
    });
    const answer = await plan({ writer: [luna] }, fetch).generate({ ...request, moving: (note) => heard.push(note) });

    const note = 'GPT-6.2 Sol · high effort did not give a usable answer, so Knowsis asked GPT-6 Luna.';
    expect(answer).toMatchObject({ data: topic, model: luna, moved: { own: sol, role: 'writer', left: [{ from: sol, note, usage: { input: 10, output: 2 } }] } });
    expect(heard).toEqual(['asked gpt-6.2-sol', 'asked gpt-6.2-sol', note, 'asked gpt-6-luna']);
    expect(seen.every((s) => s.url.startsWith(PLAN))).toBe(true);
  });

  it('stops with an error that names every model it tried when each of them fails, and asks no other Connection', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: wrongShape }));
    const error = await plan({ writer: [luna, astra] }, fetch).generate(request).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(GatewayError);
    expect(error).toMatchObject({
      problem: 'bad-output',
      provider: 'chatgpt',
      message: 'Knowsis tried GPT-6.2 Sol · high effort, GPT-6 Luna and GPT-6.2 Astra for this step. None of them gave a usable answer. Try again later, or connect another AI in AI connections.',
    });
    expect(seen.map(modelOf)).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6.2-astra']);
    expect(seen.every((s) => s.url.startsWith(PLAN))).toBe(true);
  });

  /** Sends `n` writer requests through one gateway, one run, and names the models each request asked, in order. */
  async function requests(n: number, spares: Spares, fails: (model: string, request: number) => boolean) {
    let at = 0;
    const asked: string[][] = [];
    const heard: string[] = [];
    const answers: Array<Answer<unknown> | undefined> = [];
    const { fetch } = fakeFetch((s) => {
      asked[at]!.push(modelOf(s));
      return { json: fails(modelOf(s), at) ? wrongShape : openaiResponse(json(topic)) };
    });
    const run = plan(spares, fetch);
    for (at = 0; at < n; at++) {
      asked.push([]);
      answers.push(await run.generate({ ...request, moving: (note) => heard.push(note) }).catch(() => undefined));
    }
    return { asked, heard, answers };
  }
  const SOL = 'gpt-6.2-sol';
  const LUNA = 'gpt-6-luna';
  const ASTRA = 'gpt-6.2-astra';

  it('starts the next request at the Role’s own model again after it failed once, since a wrong shape is usually a one-off', async () => {
    const { asked } = await requests(3, { writer: [luna, astra] }, (model, at) => model === SOL && at === 0);

    expect(asked).toEqual([[SOL, SOL, LUNA], [SOL], [SOL]]);
  });

  it('starts the run’s later requests at the next model once the Role’s own failed in two of them, says each move once, and starts a new run at the Role’s own model', async () => {
    const { asked, heard, answers } = await requests(4, { writer: [luna, astra] }, (model) => model === SOL);

    expect(asked).toEqual([[SOL, SOL, LUNA], [SOL, SOL, LUNA], [LUNA], [LUNA]]);
    expect(heard).toEqual([
      'GPT-6.2 Sol · high effort did not give a usable answer, so Knowsis asked GPT-6 Luna.',
      'GPT-6.2 Sol · high effort did not give a usable answer again, so Knowsis asked GPT-6 Luna.',
    ]);
    // Each answer names the model that wrote it in place of the Role's own.
    expect(answers.map((a) => [a?.model, a?.moved?.own, a?.moved?.left.length])).toEqual([[luna, sol, 1], [luna, sol, 1], [luna, sol, 0], [luna, sol, 0]]);
    expect((await requests(1, { writer: [luna, astra] }, (model) => model === SOL)).asked).toEqual([[SOL, SOL, LUNA]]);
  });

  it('asks the model the run moved to first again after it failed once', async () => {
    // GPT-6 Luna fails the third request only, where GPT-6.2 Astra answers.
    const { asked } = await requests(4, { writer: [luna, astra] }, (model, at) => model === SOL || (model === LUNA && at === 2));

    expect(asked.slice(2)).toEqual([[LUNA, LUNA, 'gpt-6.2-astra'], [LUNA]]);
  });

  it('leaves a model only for the Role it failed: the check still starts at the model the writing left', async () => {
    const { fetch, seen } = fakeFetch((s) => ({ json: modelOf(s) === SOL && (s.body as { instructions?: string }).instructions === 'Plan the topic.' ? wrongShape : openaiResponse(json(topic)) }));
    const run = createGateway({ connections: planned, roles: { writer: sol, verifier: sol }, spares: { writer: [luna], verifier: [luna] }, fetch });
    for (const _ of [1, 2]) await run.generate(request);
    seen.length = 0;
    await run.generate({ ...request, role: 'verifier', system: 'Check the claims.' });

    expect(seen.map(modelOf)).toEqual([SOL]);
  });

  it('asks the Role’s own model first again once the model the run moved to has failed in two requests too', async () => {
    // GPT-6.2 Sol fails the first two requests; GPT-6 Luna fails the next two, where GPT-6.2 Sol, asked last, answers.
    const { asked } = await requests(5, { writer: [luna] }, (model, at) => (model === SOL) === at < 2);

    expect(asked).toEqual([[SOL, SOL, LUNA], [SOL, SOL, LUNA], [LUNA, LUNA, SOL], [LUNA, LUNA, SOL], [SOL]]);
  });

  it('keeps asking a model that always fails last, once every model has been left, so it is not asked twice in every request', async () => {
    // GPT-6.2 Sol always fails; GPT-6 Luna and GPT-6.2 Astra each fail two requests on the way. Without the ranking, the order falls back to Sol first.
    const { asked } = await requests(30, { writer: [luna, astra] }, (model, at) => model === SOL || (model === LUNA && (at === 2 || at === 3)) || (model === ASTRA && (at === 4 || at === 5)));
    const solAsks = asked.flat().filter((model) => model === SOL).length;

    expect(asked.slice(6).every((models) => models.length === 1 && models[0] !== SOL)).toBe(true);
    // Three requests ask it, twice each: the two it opens, and the one where both others failed too.
    expect(solAsks).toBe(6);
  });

  it('leaves the next models it was given as they were, so the next run asks the same ones', async () => {
    const spares = { writer: [luna, astra] };
    const { fetch, seen } = fakeFetch(() => ({ json: wrongShape }));
    for (const _ of [1, 2]) await plan(spares, fetch).generate(request).catch(() => undefined);

    const each = ['gpt-6.2-sol', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6.2-astra'];
    expect(seen.map(modelOf)).toEqual([...each, ...each]);
    expect(spares).toEqual({ writer: [luna, astra] });
  });

  describe('a failure another model of the Connection would meet too', () => {
    afterEach(() => void vi.useRealTimers());
    it.each([
      [429, 'rate-limit', { error: { message: 'Rate limit reached for requests.', type: 'requests', code: 'rate_limit_exceeded' } }],
      [503, 'provider-down', { error: { message: 'The server is overloaded.', type: 'server_error' } }],
    ] as const)('such as HTTP %i, never moves (%s)', async (status, problem, body) => {
      vi.useFakeTimers();
      const own = { provider: 'openai', model: 'gpt-6.2-sol' } as const;
      const { fetch, seen } = fakeFetch(() => ({ status, json: body }));
      const outcome = createGateway({ connections, roles: { writer: own }, spares: { writer: [{ provider: 'openai', model: 'gpt-6-luna' }] }, fetch }).generate(request).catch((e: unknown) => e);
      await vi.runAllTimersAsync();

      expect(await outcome).toMatchObject({ problem });
      expect(new Set(seen.map(modelOf))).toEqual(new Set(['gpt-6.2-sol']));
    });
  });

  it('asks at most two models after the Role’s own, so a step that fails on every model is at most six asks', async () => {
    const google = (model: string) => ({ provider: 'google', model }) as const;
    const { fetch, seen } = fakeFetch(() => ({ json: gemini('{"title":') }));
    const spares = { writer: ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'].map(google) };
    const error = await createGateway({ connections, roles: { writer: google('gemini-4-neon') }, spares, fetch }).generate(request).catch((e: unknown) => e);

    expect(seen.map((s) => /models\/([^:]+):/.exec(s.url)![1])).toEqual(['gemini-4-neon', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-hydrogen']);
    expect(error).toMatchObject({ problem: 'bad-output', message: expect.stringMatching(/^Knowsis tried Gemini 4 Neon, Gemini 4 Carbon and Gemini 4 Hydrogen for this step/) });
  });

  it('keeps the words of a failure that is not the model’s when the next model meets it', async () => {
    const { fetch } = fakeFetch((s) => (modelOf(s) === 'gpt-6.2-sol' ? { json: wrongShape } : { status: 429, json: { detail: 'Your ChatGPT plan has reached its usage limit.' } }));
    const error = await plan({ writer: [luna] }, fetch).generate(request).catch((e: unknown) => e);

    expect(error).toMatchObject({ problem: 'no-credit', message: 'Knowsis tried GPT-6.2 Sol · high effort and GPT-6 Luna for this step. Your ChatGPT plan has reached its usage limit.' });
  });

  it('asks only the Role’s model when the Role has no next model, as one picked by hand has none, and fails as before', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: wrongShape }));
    const error = await plan({ verifier: [luna] }, fetch).generate(request).catch((e: unknown) => e);

    expect(error).toMatchObject({ problem: 'bad-output', message: 'GPT-6.2 Sol · high effort returned an answer in the wrong shape twice. Try again, or pick another model for this Role.' });
    expect(seen.map(modelOf)).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol']);
  });

  it('asks the next model of the same key when the key has no model of that name', async () => {
    const own = { provider: 'openai', model: 'gpt-6.2-astra' } as const;
    const next = { provider: 'openai', model: 'gpt-6-luna' } as const;
    const { fetch, seen } = fakeFetch((s) =>
      modelOf(s) === own.model ? { status: 404, json: { error: { message: 'The model does not exist.', type: 'invalid_request_error', code: 'model_not_found' } } } : { json: openaiResponse(json(topic)) },
    );
    const run = createGateway({ connections, roles: { writer: own }, spares: { writer: [next] }, fetch });
    const answer = await run.generate(request);

    expect(answer).toMatchObject({ model: next, moved: { own, left: [{ from: own, note: 'GPT-6.2 Astra was not found, so Knowsis asked GPT-6 Luna.' }] } });
    expect(answer.moved!.left[0]!.usage).toBeUndefined();
    expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.openai.com', 'api.openai.com']);
    // A model the key does not have is left for the rest of the run at once.
    seen.length = 0;
    expect(await run.generate(request)).toMatchObject({ model: next, moved: { own, left: [] } });
    expect(seen.map(modelOf)).toEqual(['gpt-6-luna']);
  });

  it('says to pick another model or connect another AI, not to try again later, when no model of the step was found', async () => {
    const { fetch } = fakeFetch(() => ({ status: 404, json: { error: { message: 'The model does not exist.', type: 'invalid_request_error', code: 'model_not_found' } } }));
    const error = await createGateway({ connections, roles: { writer: { provider: 'openai', model: 'gpt-6.2-astra' } }, spares: { writer: [{ provider: 'openai', model: 'gpt-6-luna' }] }, fetch }).generate(request).catch((e: unknown) => e);

    expect(error).toMatchObject({ problem: 'no-model', message: 'Knowsis tried GPT-6.2 Astra and GPT-6 Luna for this step. None of them was found. In AI connections, pick another model for this Role, or connect another AI.' });
  });

  it('names every model it tried, and carries what each cost, when the last one declines and its fallback fails too', async () => {
    const { fetch } = fakeFetch((s) => (s.url.includes('anthropic') ? { json: claude('{"title":') } : modelOf(s) === 'gpt-6-luna' ? { json: { ...openaiResponse(''), status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [], usage: { input_tokens: 5, output_tokens: 0, total_tokens: 5 } } } : { json: wrongShape }));
    const error = await plan({ writer: [luna] }, fetch).generate(request).catch((e: unknown) => e);

    expect(error).toMatchObject({
      problem: 'bad-output',
      message: 'Knowsis tried GPT-6.2 Sol · high effort, GPT-6 Luna and Claude Opus 5.5 · high effort for this step. One declined this request, and the rest did not give a usable answer. Try again later, or connect another AI in AI connections.',
    });
    expect((error as GatewayError).asked).toMatchObject({ own: sol, role: 'writer', left: [{ from: sol, usage: { input: 10, output: 2 } }, { from: luna, usage: { input: 5, output: 0 } }, { from: best.roles.writer, usage: { input: 20, output: 10 } }] });
  });

  describe('ADR 0004 with the Roles in use: on OpenRouter, where Automatic checks GPT the writing of Claude', () => {
    const automatic = automaticRoles(new Set(['openrouter']));
    const router = (model: string) => ({ provider: 'openrouter', model }) as const;
    /** The Roles and next models a person's run gets after picking `picked` by hand, as `ai.ts` builds them, with `failing` answering in the wrong shape. */
    function run(picked: Partial<Roles>, failing: string) {
      const { fetch, seen } = fakeFetch((s) => ({ json: chatCompletion(modelOf(s) === failing ? '{"title":' : json(topic), modelOf(s)) }));
      const spares = Object.fromEntries(Object.entries(automatic.spares).filter(([role]) => !(role in picked)));
      return { gateway: createGateway({ connections, roles: { ...automatic.roles, ...picked }, spares, fetch }), seen };
    }

    it.each([
      ['writer', { writer: router('google/gemini-4-hydrogen') }],
      ['planner', { planner: router('google/gemini-4-hydrogen') }],
    ] as const)('never moves a check to the family of a %s picked by hand, and stops with its own model’s error', async (_, picked) => {
      const { gateway, seen } = run(picked, 'openai/gpt-6.2-sol');
      const error = await gateway.generate({ ...request, role: 'verifier' }).catch((e: unknown) => e);

      expect(error).toMatchObject({ problem: 'bad-output', message: 'GPT-6.2 Sol via OpenRouter returned an answer in the wrong shape twice. Try again, or pick another model for this Role.' });
      expect(seen.map(modelOf)).toEqual(['openai/gpt-6.2-sol', 'openai/gpt-6.2-sol']);
    });

    it.each([
      ['OpenRouter, a writer', ['openrouter'], 'openrouter', { writer: router('google/gemini-4-hydrogen') }, 'GPT-6.2 Sol via OpenRouter'],
      ['OpenRouter, a planner', ['openrouter'], 'openrouter', { planner: router('google/gemini-4-hydrogen') }, 'GPT-6.2 Sol via OpenRouter'],
      ['Claude and Google keys, a writer', ['anthropic', 'google'], 'anthropic', { writer: { provider: 'google', model: 'gemini-4-hydrogen' } }, 'Claude Sonnet 5.5'],
    ] as const)('stops with the refusal, asking no refusal fallback, when that is the model of a hand-picked writer or planner (%s)', async (_, keys, main, picked, name) => {
      const auto = automaticRoles(new Set(keys), { main });
      const roles = { ...auto.roles, ...picked };
      const spares = Object.fromEntries(Object.entries(auto.spares).filter(([role]) => !(role in picked)));
      const { fetch, seen } = fakeFetch((s) => {
        const refuses = modelOf(s) === auto.roles.verifier!.model;
        return { json: s.url.includes('anthropic') ? (refuses ? claudeRefusal : claude(json(topic))) : s.url.includes('googleapis') ? gemini(json(topic)) : refuses ? { ...chatCompletion('', modelOf(s)), choices: [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'content_filter' }] } : chatCompletion(json(topic), modelOf(s)) };
      });
      const error = await createGateway({ connections, roles, fallbacks: auto.fallbacks, spares, fetch }).generate({ ...request, role: 'verifier' }).catch((e: unknown) => e);

      expect(error).toMatchObject({ problem: 'refused', message: `${name} declined this request.` });
      expect(seen).toHaveLength(1);
    });

    it('moves the writing to the family of the check in use last, a check picked by hand included', async () => {
      const own = run({}, 'anthropic/claude-sonnet-5.5');
      expect((await own.gateway.generate(request)).model).toEqual(router('google/gemini-4-hydrogen'));

      const picked = run({ verifier: router('google/gemini-4-hydrogen') }, 'anthropic/claude-sonnet-5.5');
      expect((await picked.gateway.generate(request)).model).toEqual(router('openai/gpt-6.2-sol'));
    });
  });

  it('does not move on a failure that is the person’s to fix, such as a key the provider refuses', async () => {
    const { fetch, seen } = fakeFetch(() => ({ status: 401, json: { error: { message: 'Incorrect API key provided.', type: 'invalid_request_error' } } }));
    const own = { provider: 'openai', model: 'gpt-6.2-astra' } as const;
    const error = await createGateway({ connections, roles: { writer: own }, spares: { writer: [{ provider: 'openai', model: 'gpt-6-luna' }] }, fetch }).generate(request).catch((e: unknown) => e);

    expect(error).toMatchObject({ problem: 'bad-key', provider: 'openai' });
    expect(seen).toHaveLength(1);
  });

  it('answers a refusal with the Role’s fallback of another family, as before, never with a next model of the same family', async () => {
    const { fetch, seen } = fakeFetch((s) => (s.url.includes('anthropic') ? { json: claudeRefusal } : { json: gemini(json(topic)) }));
    const haiku = { provider: 'anthropic', model: 'claude-haiku-5-5' } as const;
    const answer = await createGateway({ connections, roles: best.roles, fallbacks: best.fallbacks, spares: { writer: [haiku] }, fetch }).generate(request);

    expect(answer).toMatchObject({ model: best.fallbacks.writer, fellBack: { from: best.roles.writer, by: 'knowsis' } });
    expect(answer.moved).toBeUndefined();
    expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.anthropic.com', 'generativelanguage.googleapis.com']);
  });

  // ADR 0004 (15 Dec): a check makes a cross-family claim only between families Knowsis knows, and a move never loses one.
  it('moves a check of a family not known to differ from the writer’s to the next model, which loses no claim, but never moves a check of a family known to differ to a family Knowsis does not know', async () => {
    const images = { reads: 'images', on: '2026-12-15', v: CHECK_VERSION } as const;
    const checks = { 'local:l-text': { ...images, reads: 'text' as const }, 'local:l-images': images, 'local:l-images2': images, 'local:llava:13b': images };
    const local = (model: string) => ({ provider: 'local', model }) as const;
    const { fetch, seen } = fakeFetch((s) => (s.body ? { json: chatCompletion(['l-images', 'gemma4:12b'].includes(modelOf(s)) ? '{"title":' : json(topic), modelOf(s)) } : { json: { models: [] } }));
    const asked = () => seen.filter((s) => s.url.endsWith('/chat/completions')).map(modelOf);
    const verify = { ...request, role: 'verifier' as const };
    const unknown = createGateway({ connections, roles: { writer: local('l-text'), verifier: local('l-images') }, spares: { verifier: [local('l-images2')] }, checks, fetch });
    expect((await unknown.generate(verify)).model).toEqual(local('l-images2'));

    const known = createGateway({ connections, roles: { writer: local('gpt-oss:20b'), verifier: local('gemma4:12b') }, spares: { verifier: [local('llava:13b')] }, checks, fetch });
    await expect(known.generate(verify)).rejects.toMatchObject({ problem: 'bad-output' });
    expect(asked()).toEqual(['l-images', 'l-images', 'l-images2', 'gemma4:12b', 'gemma4:12b']);
  });

  const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5-5' } as const;
  it('a check asked to avoid one family still never moves to the family of a writer it does not share', async () => {
    const { fetch, seen } = fakeFetch((s) => ({ json: s.url.includes('anthropic') ? claude(json(topic)) : openaiResponse('{"title":') }));
    const astra = { provider: 'openai', model: 'gpt-6.2-astra' } as const;
    const gateway = createGateway({ connections, roles: { writer: sonnet, verifier: astra }, spares: { verifier: [{ provider: 'anthropic', model: 'claude-haiku-5-5' }] }, fetch });
    await expect(gateway.generate({ ...request, role: 'verifier', avoid: ['gemini'] })).rejects.toMatchObject({ problem: 'bad-output' });
    expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.openai.com', 'api.openai.com']);
  });

  it('a check asked to avoid a family never goes to a model of a family Knowsis does not know, which may be that one', async () => {
    const { fetch, seen } = fakeFetch((s) => ({ json: chatCompletion(json(topic), 'llava:13b') }));
    const checks = { 'local:llava:13b': { reads: 'images', on: '2026-12-15', v: CHECK_VERSION } as const };
    const gateway = createGateway({ connections, roles: { writer: sonnet, verifier: { provider: 'local', model: 'llava:13b' } }, checks, fetch });
    await expect(gateway.generate({ ...request, role: 'verifier', avoid: ['claude'] })).rejects.toMatchObject({ problem: 'same-family' });
    expect(seen).toEqual([]);
  });
});

describe('web tools', () => {
  const fetched = (url: string, title: string | null, source: object) => [
    { type: 'server_tool_use', id: `srv_${url}`, name: 'web_fetch', input: { url } },
    { type: 'web_fetch_tool_result', tool_use_id: `srv_${url}`, content: { type: 'web_fetch_result', url, retrieved_at: '2026-12-06T00:00:00Z', content: { type: 'document', title, source } } },
  ];
  const text = (data: string) => ({ type: 'text', media_type: 'text/plain', data });
  const browse = { role: 'writer' as const, task: 'test.browse', system: 'Open sources.', content: [{ type: 'text' as const, text: 'Acute limb ischemia' }] };

  it('gives an Anthropic writer search and fetch, and answers only the pages fetch returned text for', async () => {
    const blocks = [
      ...fetched('https://example.org/review', 'ALI review', text('Absent pulse follows arterial occlusion.')),
      ...fetched('https://example.org/review', 'ALI review', text('A repeat fetch.')),
      ...fetched('https://example.org/guideline.pdf', 'Guideline', { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' }),
      { type: 'web_fetch_tool_result', tool_use_id: 'srv_x', content: { type: 'web_fetch_tool_result_error', error_code: 'url_not_accessible' } },
      { type: 'text', text: 'See also https://typed-by-the-model.example/page.' },
    ];
    const { fetch, seen } = fakeFetch(() => ({ json: claude('', { content: blocks }) }));
    const answer = await createGateway({ connections, roles: best.roles, fetch }).browse!(browse);

    expect(answer.data).toEqual([{ url: 'https://example.org/review', title: 'ALI review', text: 'Absent pulse follows arterial occlusion.' }]);
    const body = seen[0]!.body as { tools: Array<{ type: string; name: string }> };
    expect(body.tools.map((t) => t.type)).toEqual(['web_search_20250305', 'web_fetch_20250910']);
    expect(seen[0]!.headers['anthropic-beta']).toContain('web-fetch-2025-09-10');
  });

  it('gives a writer from a provider whose tools return no page text nothing to cite, and makes no request', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: gemini('x') }));
    const roles: Roles = { ...best.roles, writer: { provider: 'google', model: 'gemini-4-carbon' } };
    expect((await createGateway({ connections, roles, fetch }).browse!(browse)).data).toEqual([]);
    expect(seen).toHaveLength(0);
  });

  it('replays recorded pages and rejects a recording that is not a page', async () => {
    const page = { url: 'https://example.org/review', title: 'ALI review', text: 'Absent pulse.' };
    const gateway = recordedGateway({ 'test.browse': [[page], [{ url: 'not a url' }]] });
    expect((await gateway.browse(browse)).data).toEqual([page]);
    await expect(gateway.browse(browse)).rejects.toThrow();
    expect(gateway.browsed).toHaveLength(2);
  });

  it('rejects non-http(s) URLs in OpenedPage, browse, and recordedGateway', async () => {
    const badUrls = [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.org/doc.txt',
    ];
    for (const url of badUrls) {
      expect(OpenedPage.safeParse({ url, title: 'Bad', text: 'Body' }).success, url).toBe(false);
      await expect(recordedGateway({ 'test.browse': [[{ url, title: 'Bad', text: 'Body' }]] }).browse(browse), url).rejects.toThrow();
    }
    const blocks = [
      ...badUrls.flatMap((url) => fetched(url, 'Bad', text('Body'))),
      ...fetched('https://example.org/ok', 'Valid HTTPS', text('HTTPS body')),
      ...fetched('http://example.org/http-ok', 'Valid HTTP', text('HTTP body')),
    ];
    const { fetch } = fakeFetch(() => ({ json: claude('', { content: blocks }) }));
    const answer = await createGateway({ connections, roles: best.roles, fetch }).browse!(browse);
    expect(answer.data).toEqual([
      { url: 'https://example.org/ok', title: 'Valid HTTPS', text: 'HTTPS body' },
      { url: 'http://example.org/http-ok', title: 'Valid HTTP', text: 'HTTP body' },
    ]);
  });

  it('drops whitespace-only fetched text', async () => {
    expect(OpenedPage.safeParse({ url: 'https://example.org/ws', title: 'Blank', text: '   \n\t  ' }).success).toBe(false);
    await expect(
      recordedGateway({ 'test.browse': [[{ url: 'https://example.org/ws', title: 'Blank', text: '   \n\t  ' }]] }).browse(browse),
    ).rejects.toThrow();

    const blocks = [
      ...fetched('https://example.org/ws', 'Whitespace', text('   \n\t  ')),
      ...fetched('https://example.org/ok', 'Valid', text('  Kept formatting.\n')),
    ];
    const { fetch } = fakeFetch(() => ({ json: claude('', { content: blocks }) }));
    const answer = await createGateway({ connections, roles: best.roles, fetch }).browse!(browse);
    expect(answer.data).toEqual([{ url: 'https://example.org/ok', title: 'Valid', text: '  Kept formatting.\n' }]);
  });

  it('falls back to the URL when fetched title is empty or blank', async () => {
    const blocks = [
      ...fetched('https://example.org/empty-title', '', text('Has text')),
      ...fetched('https://example.org/blank-title', '   ', text('Has text 2')),
      ...fetched('https://example.org/null-title', null, text('Has text 3')),
    ];
    const { fetch } = fakeFetch(() => ({ json: claude('', { content: blocks }) }));
    const answer = await createGateway({ connections, roles: best.roles, fetch }).browse!(browse);
    expect(answer.data).toEqual([
      { url: 'https://example.org/empty-title', title: 'https://example.org/empty-title', text: 'Has text' },
      { url: 'https://example.org/blank-title', title: 'https://example.org/blank-title', text: 'Has text 2' },
      { url: 'https://example.org/null-title', title: 'https://example.org/null-title', text: 'Has text 3' },
    ]);
  });

  it('ignores malformed or nullish tool outputs without throwing', () => {
    const pages = openedPages([
      { type: 'tool-result', toolName: 'web_fetch', output: null },
      { type: 'tool-result', toolName: 'web_fetch', output: undefined },
      { type: 'tool-result', toolName: 'web_fetch', output: { type: 'web_fetch_result' } },
      { type: 'tool-result', toolName: 'web_fetch', output: { type: 'web_fetch_result', content: null } },
      { type: 'tool-result', toolName: 'web_fetch', output: { type: 'web_fetch_result', content: { source: null } } },
      { type: 'tool-result', toolName: 'web_fetch', output: { type: 'web_fetch_result', url: 'https://example.org/ok', content: { title: 42, source: { type: 'text', data: 'Body' } } } },
    ]);
    expect(pages).toEqual([{ url: 'https://example.org/ok', title: 'https://example.org/ok', text: 'Body' }]);
  });
});

describe('PDF input', () => {
  const pdf = {
    type: 'pdf' as const,
    data: new Uint8Array([37, 80, 68, 70]),
    name: 'heme.pdf',
    pages: [
      { page: 1, text: 'Heme metabolism', image: new Uint8Array([1, 2, 3]) },
      { page: 2, text: 'ALA synthase is rate limiting', image: new Uint8Array([4, 5, 6]) },
    ],
  };
  const ask = { ...request, role: 'planner' as const, content: [pdf] };
  const localRoles = (planner: string): Roles => ({ ...best.roles, planner: { provider: 'local', model: planner } });
  const contentOf = (body: unknown) =>
    (body as { messages: Array<{ role: string; content: unknown }> }).messages.find((m) => m.role === 'user')!.content as Array<{ type: string; text?: string }>;

  it('sends the PDF file to a model that reads PDFs', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
    await createGateway({ connections, roles: best.roles, fetch }).generate(ask);
    const sent = (seen[0]!.body as { messages: Array<{ content: Array<{ type: string }> }> }).messages[0]!.content;
    expect(sent.map((p) => p.type)).toEqual(['document']);
  });

  it('sends page text and page images to a local model that sees images', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: chatCompletion(json(topic), 'gemma4:12b') }));
    await createGateway({ connections, roles: localRoles('gemma4:12b'), fetch }).generate(ask);
    const parts = contentOf(seen[0]!.body);
    expect(parts.map((p) => p.type)).toEqual(['text', 'image_url', 'text', 'image_url']);
    expect(parts[2]!.text).toContain('ALA synthase is rate limiting');
  });

  it('sends page text only to a local model without vision', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: chatCompletion(json(topic), 'gpt-oss:20b') }));
    await createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch }).generate(ask);
    const parts = contentOf(seen[0]!.body);
    expect(parts.map((p) => p.type)).toEqual(['text', 'text']);
  });

  it('leaves a page image out for a model that reads none, and stops a request that needs its image', async () => {
    const { fetch, seen: all } = fakeFetch(() => ({ json: chatCompletion(json(topic), 'gpt-oss:20b') }));
    const chats = () => all.filter((r) => r.url.endsWith('/chat/completions'));
    const picture = { type: 'image' as const, data: new Uint8Array([1]), mediaType: 'image/jpeg' as const };
    const text = { type: 'text' as const, text: 'PDF page 1. Text layer: Heme' };
    const gateway = createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch });
    await gateway.generate({ ...ask, content: [text, picture] });
    expect(contentOf(chats()[0]!.body)).toBe(text.text);
    await expect(gateway.generate({ ...ask, content: [text, { ...picture, needed: true }] })).rejects.toThrow('gpt-oss 20B cannot read images. Pick a model that can for this Role.');
    expect(chats()).toHaveLength(1);

    // A model the catalog does not know reads none until its check saw it name a picture's colours. Picked by hand with no
    // check, what helps is checking it; once its check saw it write but miss the picture, another model.
    const unknown = createGateway({ connections, roles: localRoles('qwen9-vl:8b'), fetch });
    await unknown.generate({ ...ask, content: [text, picture] });
    expect(contentOf(chats()[1]!.body)).toBe(text.text);
    await expect(unknown.generate({ ...ask, content: [text, { ...picture, needed: true }] })).rejects.toThrow(
      'Knowsis has not seen qwen9-vl:8b read an image, and this step needs one. In AI connections, choose Check this model beside its Role so Knowsis can see whether it reads images, or pick a model that reads images for this Role.',
    );
    const textOnly = createGateway({ connections, roles: localRoles('qwen9-vl:8b'), checks: { 'local:qwen9-vl:8b': { reads: 'text', on: '2026-12-15', v: CHECK_VERSION } }, fetch });
    await expect(textOnly.generate({ ...ask, content: [text, { ...picture, needed: true }] })).rejects.toThrow(
      'Knowsis has not seen qwen9-vl:8b read an image, and this step needs one. Pick a model that reads images for this Role in AI connections.',
    );
    expect(chats()).toHaveLength(2);
  });

  it('stops a scanned PDF, which has no text, at a model that cannot see its pages', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: chatCompletion(json(topic), 'gpt-oss:20b') }));
    const scan = { ...pdf, pages: pdf.pages.map((p) => ({ ...p, text: ' ' })) };
    await expect(createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch }).generate({ ...ask, content: [scan] })).rejects.toThrow('is scanned, with no text, and gpt-oss 20B cannot read images');
    expect(seen).toEqual([]);
    await createGateway({ connections, roles: localRoles('gemma4:12b'), fetch }).generate({ ...ask, content: [scan] });
  });

  // The owner's rule (ADR 0004, 15 Dec): a model is trusted with pictures only once Knowsis saw it name a picture's
  // colours, never on a guess, whatever its server says of it.
  const shown = (reads: ModelCheck['reads'], v = CHECK_VERSION): ModelCheck => ({ reads, on: '2026-12-15', v });
  it.each([
    ['no check', undefined, false],
    ['a check of an older version that saw a picture read', shown('images', CHECK_VERSION - 1), false],
    ['a check that saw no answer', shown('nothing'), false],
    ['a check that saw it write', shown('text'), false],
    ['a check that saw it name a picture’s colours', shown('images'), true],
  ] as const)('a model the catalog does not know, with %s: page pictures only after its check saw it read one, and Ollama is not asked', async (_n, check, sees) => {
    const { fetch, seen } = fakeFetch((r) => (r.url.endsWith('/api/show') ? { json: { capabilities: ['completion', 'vision'] } } : { json: chatCompletion(json(topic), 'qwen2.5vl:7b') }));
    const chats = () => seen.filter((r) => r.url.endsWith('/chat/completions'));
    const gateway = createGateway({ connections, roles: localRoles('qwen2.5vl:7b'), checks: check ? { 'local:qwen2.5vl:7b': check } : {}, fetch });
    const picture = { type: 'image' as const, data: new Uint8Array([1]), mediaType: 'image/jpeg' as const };
    const scan = { ...pdf, pages: pdf.pages.map((p) => ({ ...p, text: '' })) };
    await gateway.generate(ask);
    await gateway.generate({ ...ask, content: [{ type: 'text', text: 'Heme' }, picture] });
    // One text part goes as a plain string.
    const types = (body: unknown) => [contentOf(body)].flat().map((p) => (typeof p === 'string' ? 'text' : p.type));
    expect(chats().map((r) => types(r.body))).toEqual(sees ? [['text', 'image_url', 'text', 'image_url'], ['text', 'image_url']] : [['text', 'text'], ['text']]);
    for (const needs of [[scan], [{ ...picture, needed: true as const }]]) {
      if (sees) await gateway.generate({ ...ask, content: needs });
      else await expect(gateway.generate({ ...ask, content: needs })).rejects.toMatchObject({ problem: 'unknown', message: expect.stringMatching(/^(heme\.pdf is scanned, with no text, and )?Knowsis has not seen qwen2\.5vl:7b read an image/) });
    }
    expect(chats()).toHaveLength(sees ? 4 : 2);
    expect(seen.filter((r) => r.url.endsWith('/api/show'))).toEqual([]);
  });

  it('asks for the local server first when a Role names a local model and none is set', async () => {
    const { fetch } = fakeFetch(() => ({ json: chatCompletion(json(topic), 'local') }));
    await expect(createGateway({ connections: { ...connections, local: undefined }, roles: localRoles('qwen2.5vl:7b'), fetch }).generate(ask)).rejects.toMatchObject({ problem: 'missing-key' });
  });

  // Ollama keeps half its context and a few tokens of a one-part prompt it cut: measured as 2,051 of 4,096 and 8,195 of
  // 16,384. Of a prompt in many parts it drops whole early parts until the rest fits: 16,285 of 16,384 kept of 18,257.
  // A whole prompt can be as long. Asked not to cut (`truncate: false`), Ollama refuses only a prompt longer than its context.
  const exceeds = { status: 400, json: { error: 'request (17010 tokens) exceeds the available context size (16384 tokens), try increasing it' } };
  const ollama = (context: number, tokens: number, read: 'cut' | 'whole', text = json(topic), version = '0.40.21') => {
    const { fetch, seen } = fakeFetch((r) =>
      r.url.endsWith('/api/ps')
        ? { json: { models: [{ name: 'gpt-oss:20b', context_length: context }] } }
        : r.url.endsWith('/api/version')
          ? { json: { version } }
          : r.url.endsWith('/api/chat')
            ? read === 'cut' ? exceeds : { json: { done: true } }
            : { json: chatCompletion(text, 'gpt-oss:20b', tokens) },
    );
    const asked = () => seen.filter((r) => r.url.endsWith('/api/chat')).map((r) => r.body);
    return { asked, done: createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch }).generate(ask) };
  };
  it.each([
    [4096, 2051, 'cut', 'OLLAMA_CONTEXT_LENGTH=32768'],
    [16_384, 8195, 'cut', 'OLLAMA_CONTEXT_LENGTH=32768'],
    [16_384, 16_285, 'cut', 'OLLAMA_CONTEXT_LENGTH=32768'],
    [32_768, 16_387, 'cut', 'OLLAMA_CONTEXT_LENGTH=65536'],
    [16_384, 8195, 'whole', ''],
    [16_384, 12_000, 'whole', ''],
    [32_768, 8195, 'whole', ''],
  ] as const)('asks Ollama its context, %i tokens: a prompt Ollama read as %i tokens was %s', async (context, tokens, read, widen) => {
    if (read === 'whole') return expect((await ollama(context, tokens, read).done).data).toEqual(topic);
    const first = ollama(context, tokens, read);
    await expect(first.done).rejects.toMatchObject({ problem: 'small-context', message: expect.stringContaining(widen) });
    // Each part as its own message, as Ollama's OpenAI endpoint sends them, so a whole prompt comes from its cache.
    expect(first.asked()).toMatchObject([{ model: 'gpt-oss:20b', truncate: false, messages: [{ role: 'system' }, { role: 'user', content: expect.stringContaining('PDF page 1') }, { role: 'user', content: expect.stringContaining('PDF page 2') }] }]);
    // An answer that also came out in the wrong shape blames the context, not the model.
    await expect(ollama(context, tokens, read, '{"title":').done).rejects.toMatchObject({ problem: 'small-context' });
  });

  it('asks Ollama once per request, and an Ollama too old to say is stopped only at half its context', async () => {
    const twice = ollama(16_384, 9000, 'whole', '{"title":');
    await expect(twice.done).rejects.toMatchObject({ problem: 'bad-output' });
    expect(twice.asked()).toHaveLength(1);
    const old = (tokens: number) => ollama(16_384, tokens, 'whole', json(topic), '0.12.0');
    await expect(old(8195).done).rejects.toMatchObject({ problem: 'small-context' });
    const above = old(9000);
    expect((await above.done).data).toEqual(topic);
    expect(above.asked()).toEqual([]);
  });

  // Measured on Ollama 0.40.21 at its default context of 4,096: the inventory Stage's request for ten slide pictures
  // reads whole as 2,825 tokens, but Ollama kept 1,480 of them, well under half its context, and said nothing.
  it.each([
    [2825, 'cut'],
    [1480, 'whole'],
  ] as const)('asks Ollama about a prompt with pictures under half its context: read whole as %i tokens, the request was %s', async (whole, read) => {
    const { fetch } = fakeFetch((r) =>
      r.url.endsWith('/api/ps')
        ? { json: { models: [{ name: 'gemma4:12b', context_length: 4096 }] } }
        : r.url.endsWith('/api/version')
          ? { json: { version: '0.40.21' } }
          : r.url.endsWith('/api/chat')
            ? { json: { done: true, prompt_eval_count: whole } }
            : { json: chatCompletion(json(topic), 'gemma4:12b', 1480) },
    );
    const done = createGateway({ connections, roles: localRoles('gemma4:12b'), fetch }).generate(ask);
    if (read === 'whole') return expect((await done).data).toEqual(topic);
    await expect(done).rejects.toMatchObject({ problem: 'small-context', message: expect.stringContaining('OLLAMA_CONTEXT_LENGTH=32768') });
  });

  it('stops asking Ollama when the request is cancelled', async () => {
    const controller = new AbortController();
    const { fetch: base } = fakeFetch((r) => (r.url.endsWith('/api/ps') ? { json: { models: [{ name: 'gpt-oss:20b', context_length: 16_384 }] } } : r.url.endsWith('/api/version') ? { json: { version: '0.40.21' } } : { json: chatCompletion(json(topic), 'gpt-oss:20b', 9000) }));
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/chat')) {
        controller.abort();
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      return base(input, init);
    }) as typeof globalThis.fetch;
    const done = createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch }).generate({ ...ask, signal: controller.signal });
    await expect(done).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('stops waiting for Ollama to say its context when the request is cancelled (#416)', async () => {
    const controller = new AbortController();
    const asked: string[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      asked.push(url.pathname);
      init?.signal?.throwIfAborted();
      if (url.pathname !== '/api/ps') return new Response(json(chatCompletion(json(topic), 'gpt-oss:20b', 9000)), { headers: { 'content-type': 'application/json' } });
      // A busy Ollama that does not answer; the person cancels the request while the gateway waits for it.
      queueMicrotask(() => controller.abort());
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    }) as typeof globalThis.fetch;
    const done = createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch }).generate({ ...ask, signal: controller.signal }).catch((e: unknown) => e);
    const outcome = await Promise.race([done, new Promise((resolve) => setTimeout(() => resolve('still waiting a second after the cancel'), 1000))]);
    expect(outcome).toMatchObject({ name: 'AbortError' });
    expect(asked).toEqual(['/v1/chat/completions', '/api/ps']);
  });

  // Ollama loads a model's weights once and lists them in /api/ps under the name they were first loaded by. Another tag
  // of the same weights shares that entry's manifest digest in /api/tags. Shapes from Ollama's API docs.
  it.each(['gemma3:latest', 'my-gemma'])('finds the context of a model Ollama loaded under another name: %s', async (model) => {
    const gemma = '8648f39daa8fbf5b18c7b4e6a8fb4990c692751d49917417b8842ca5758e7ffc';
    const llama = 'a80c4f17acd55265feec403c7aef86be0c25983ab279d83f3bcd3abbcb5b8b72';
    const details = (family: string) => ({ parent_model: '', format: 'gguf', family, families: [family], parameter_size: '4.3B', quantization_level: 'Q4_K_M' });
    const listed = (name: string, digest: string) => ({ name, model: name, modified_at: '2026-12-01T08:06:48.639712648+07:00', size: 3_338_801_804, digest, details: details(name.split(':')[0]!) });
    const running = (name: string, digest: string, context_length: number) => ({ ...listed(name, digest), expires_at: '2026-12-08T14:38:31.83753+07:00', size_vram: 3_338_801_804, context_length });
    const { fetch } = fakeFetch((r) =>
      r.url.endsWith('/api/ps')
        ? { json: { models: [running('llama3.2:latest', llama, 32_768), running('gemma3:4b', gemma, 4096)] } }
        : r.url.endsWith('/api/tags')
          ? { json: { models: [listed('llama3.2:latest', llama), listed('gemma3:4b', gemma), listed('gemma3:latest', gemma), listed('my-gemma:latest', gemma)] } }
          : r.url.endsWith('/api/version')
            ? { json: { version: '0.40.21' } }
            : r.url.endsWith('/api/chat')
              ? exceeds
              : { json: chatCompletion(json(topic), model, 2051) },
    );
    await expect(createGateway({ connections, roles: localRoles(model), fetch }).generate(ask)).rejects.toMatchObject({ problem: 'small-context', message: expect.stringContaining('OLLAMA_CONTEXT_LENGTH=32768') });
  });

  it.each([
    ['English', 'Heme synthesis starts in the mitochondria. '.repeat(100)],
    ['Thai', 'การสังเคราะห์ฮีมเริ่มต้นในไมโทคอนเดรีย'.repeat(100)],
  ])('refuses the answer of a local server that read only part of a long %s prompt', async (_, text) => {
    const reply = (tokens: number) => createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch: fakeFetch(() => ({ json: chatCompletion(json(topic), 'gpt-oss:20b', tokens) })).fetch }).generate({ ...ask, content: [{ type: 'text', text }] });
    await expect(reply(200)).rejects.toMatchObject({ problem: 'small-context', message: expect.stringContaining('OLLAMA_CONTEXT_LENGTH=32768') });
    expect((await reply(2000)).data).toEqual(topic);
  });

  it('passes on why a local server refused', async () => {
    const { fetch } = fakeFetch(() => ({ status: 404, json: { error: { message: 'model "gpt-oss:20b" not found, try pulling it first', type: 'not_found_error' } } }));
    await expect(createGateway({ connections, roles: localRoles('gpt-oss:20b'), fetch }).generate(ask)).rejects.toMatchObject({
      problem: 'no-model',
      message: 'The model server on your computer refused gpt-oss:20b: model "gpt-oss:20b" not found, try pulling it first',
    });
  });
});

describe('video input', () => {
  it('sends a YouTube window to Gemini as audio only, and refuses a model that cannot watch video', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: gemini(json(topic)) }));
    const roles: Roles = { ...best.roles, transcriber: { provider: 'google', model: 'gemini-4-hydrogen' } };
    const ask = { ...request, role: 'transcriber' as const, content: [{ type: 'video' as const, url: 'https://www.youtube.com/watch?v=QYNaUkXtS-E', start: 900, end: 1800, audioOnly: true }] };
    await createGateway({ connections, roles, fetch }).generate(ask);
    const part = (seen[0]!.body as { contents: Array<{ parts: Array<Record<string, unknown>> }> }).contents[0]!.parts[0]!;
    expect(part).toMatchObject({
      fileData: { fileUri: 'https://www.youtube.com/watch?v=QYNaUkXtS-E' },
      videoMetadata: { startOffset: '900s', endOffset: '1800s', contentLayers: ['AUDIO'] },
    });
    const claude = createGateway({ connections, roles: { ...roles, transcriber: best.roles.writer }, fetch });
    await expect(claude.generate(ask)).rejects.toThrow(/cannot watch YouTube videos/);
  });
});

describe('a rate limit', () => {
  afterEach(() => void vi.useRealTimers());
  const roles: Roles = { ...best.roles, writer: { provider: 'google', model: 'gemini-4-hydrogen' } };
  /** Sends one request, letting every wait run at once, and counts the calls the provider saw. */
  const run = async (reply: (n: number) => Reply) => {
    vi.useFakeTimers();
    const started = Date.now();
    const { fetch, seen } = fakeFetch(() => reply(seen.length));
    const outcome = createGateway({ connections, roles, fetch }).generate({ ...request, role: 'writer' }).then((a) => a.data, (e: GatewayError) => e);
    await vi.runAllTimersAsync();
    return { outcome: await outcome, calls: seen.length, seconds: (Date.now() - started) / 1000 };
  };

  it('per minute is waited out as long as Gemini says, and the answer comes', async () => {
    const { outcome, calls, seconds } = await run((n) => (n <= 3 ? { status: 429, json: geminiLimit('Minute') } : { json: gemini(json(topic)) }));
    expect(outcome).toEqual(topic);
    expect(calls).toBe(4);
    expect(seconds).toBeGreaterThanOrEqual(32);
  });

  it('per minute that never lifts stops after a few waits, and never says the account is empty', async () => {
    const { outcome } = await run(() => ({ status: 429, json: geminiLimit('Minute') }));
    expect(outcome).toMatchObject({ problem: 'rate-limit', message: 'Google Gemini is limiting requests right now. Wait a minute and try again.' });
  });

  it('per day stops without waiting', async () => {
    const { outcome, seconds } = await run(() => ({ status: 429, json: geminiLimit('Day') }));
    expect(outcome).toMatchObject({ problem: 'no-credit' });
    expect(seconds).toBeLessThan(30);
  });

  it('per minute ends its wait when the request is cancelled, and sends nothing more (#416)', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const { fetch: answer, seen } = fakeFetch(() => ({ status: 429, json: geminiLimit('Minute') }));
    // As a browser's fetch: a cancelled request is never sent.
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      return answer(input, init);
    }) as typeof globalThis.fetch;
    let settled = Number.NaN;
    const outcome = createGateway({ connections, roles, fetch })
      .generate({ ...request, role: 'writer', signal: controller.signal })
      .then(() => undefined, (e: unknown) => e)
      .finally(() => void (settled = Date.now()));
    // The AI SDK's own three tries, 2 s and 4 s apart; then the gateway waits out Gemini's 31 s.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toHaveLength(3);
    const cancelled = Date.now();
    controller.abort();
    await vi.runAllTimersAsync();
    // The same error as before, when it came at the end of the wait: a Job's halting reads its signal, not this error.
    expect(await outcome).toMatchObject({ name: 'GatewayError', problem: 'offline' });
    expect(settled - cancelled).toBe(0);
    expect(seen).toHaveLength(3);
  });
});

describe('connection test', () => {
  it('reports which model answered', async () => {
    const { fetch } = fakeFetch(() => ({ json: claude('OK', { model: 'claude-haiku-5-5' }) }));
    const result = await testConnection('anthropic', connections, { fetch });
    expect(result).toMatchObject({ ok: true, model: 'claude-haiku-5-5' });
  });

  it('lists local models and answers with the preferred one', async () => {
    const { fetch } = fakeFetch((req) =>
      req.url.endsWith('/models')
        ? { json: { data: [{ id: 'gemma4:12b' }, { id: 'gpt-oss:20b' }] } }
        : { json: chatCompletion('OK', 'gpt-oss:20b') },
    );
    const result = await testConnection('local', connections, { fetch, prefer: 'gpt-oss:20b' });
    expect(result).toMatchObject({ ok: true, model: 'gpt-oss:20b', models: ['gemma4:12b', 'gpt-oss:20b'] });
  });

  it.each([
    ['anthropic', 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'bad-key'],
    ['anthropic', 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'no-credit'],
    ['google', 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, 'bad-key'],
    ['openai', 429, { error: { message: 'You exceeded your current quota.', type: 'insufficient_quota', code: 'insufficient_quota' } }, 'no-credit'],
    ['openai', 429, { error: { message: 'Rate limit reached for requests.', type: 'requests', code: 'rate_limit_exceeded' } }, 'rate-limit'],
    ['google', 429, geminiLimit('Minute'), 'rate-limit'],
    ['google', 429, geminiLimit('Minute', '0'), 'no-credit'],
    ['google', 429, geminiLimit('Day'), 'no-credit'],
    ['google', 429, { error: { code: 429, message: 'Your project has exceeded its monthly spending cap.', status: 'RESOURCE_EXHAUSTED' } }, 'no-credit'],
    ['openai', 429, { error: { message: 'Your account is not active, please check your billing details on our website.', type: 'billing_not_active', code: 'billing_not_active' } }, 'no-credit'],
    ['openai', 429, { error: { message: 'Rate limit reached on requests per day (RPD): Limit 200.', type: 'requests', code: 'rate_limit_exceeded' } }, 'no-credit'],
    ['openrouter', 429, { error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } }, 'no-credit'],
    ['openrouter', 402, { error: { code: 402, message: 'Insufficient credits' } }, 'no-credit'],
    ['anthropic', 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'provider-down'],
  ] as const)('explains %s HTTP %i in plain language (%s)', async (provider, status, body, problem) => {
    const { fetch } = fakeFetch(() => ({ status, json: body }));
    const result = await testConnection(provider, connections, { fetch });
    expect(result).toMatchObject({ ok: false, problem });
  });

  it.each([[4096, false], [32_768, true]])('checks how much Ollama reads at a time: %i tokens', async (context, ok) => {
    const { fetch } = fakeFetch((req) =>
      req.url === 'http://localhost:11434/api/ps'
        ? { json: { models: [{ name: 'gpt-oss:20b', context_length: context }] } }
        : req.url.endsWith('/models')
          ? { json: { data: [{ id: 'gpt-oss:20b' }] } }
          : { json: chatCompletion('OK', 'gpt-oss:20b') },
    );
    // The models come back either way, so they can be picked once the context is widened.
    expect(await testConnection('local', connections, { fetch })).toMatchObject({ ok, models: ['gpt-oss:20b'], ...(ok ? {} : { problem: 'small-context', message: expect.stringContaining('reads only 4,096 tokens') }) });
  });

  it('says the local server is not running when nothing answers', async () => {
    const { fetch } = fakeFetch(() => 'network-error');
    const result = await testConnection('local', connections, { fetch });
    expect(result).toMatchObject({ ok: false, problem: 'not-running' });
  });

  it('says a running local server has no models', async () => {
    const { fetch } = fakeFetch(() => ({ json: { data: [] } }));
    const result = await testConnection('local', connections, { fetch });
    expect(result).toMatchObject({ ok: false, problem: 'no-model' });
  });

  // A browser reports a refused page as a failed request; only a request that asks to read nothing gets through.
  it('says a local server that is up refuses this page, when only a request that reads nothing is answered', async () => {
    const fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
      if (init?.mode !== 'no-cors') throw new TypeError('Failed to fetch');
      return new Response(null);
    }) as typeof globalThis.fetch;
    const result = await testConnection('local', connections, { fetch });
    expect(result).toMatchObject({ ok: false, problem: 'not-allowed', message: expect.stringContaining('does not let this page talk to it') });
  });

  it('says a local server refuses this page when it answers 403', async () => {
    const { fetch } = fakeFetch(() => ({ status: 403, json: {} }));
    expect(await testConnection('local', connections, { fetch })).toMatchObject({ ok: false, problem: 'not-allowed' });
  });

  // An address without /v1 gets Ollama's 404: setting OLLAMA_ORIGINS would never fix that.
  it.each([[404, {}], [500, {}], [200, { hello: 'world' }]])('does not call an HTTP %i answer without a model list a refusal', async (status, json) => {
    const { fetch } = fakeFetch(() => ({ status, json }));
    const result = await testConnection('local', connections, { fetch });
    expect(result).toMatchObject({ ok: false, problem: 'unknown', message: expect.stringContaining(`HTTP ${status}`) });
    expect(localSetup(result, { origin: 'https://knowsis.vercel.app', system: 'windows' })).toEqual([]);
  });

  it('keeps the models a local server listed when its answer then fails', async () => {
    const { fetch } = fakeFetch((req) => (req.url.endsWith('/models') ? { json: { data: [{ id: 'gpt-oss:20b' }] } } : { status: 500, json: { error: { message: 'boom' } } }));
    expect(await testConnection('local', connections, { fetch })).toMatchObject({ ok: false, models: ['gpt-oss:20b'] });
  });
});

describe('what a computer still needs for local models', () => {
  const web = { origin: 'https://knowsis.vercel.app', system: 'windows' } as const;
  const failed = (problem: string, extra: object = {}) => ({ ok: false, problem, message: '', ...extra }) as ConnectionTest;
  const PULLS = ['ollama pull gpt-oss:20b', 'ollama pull gemma4:12b', 'ollama pull qwen3.6:27b'];

  it('lists Ollama, every model of the Fully local Preset and both settings when nothing answers, with no terminal on Windows', () => {
    const steps = localSetup(failed('not-running'), web);
    expect(steps.map((s) => s.commands)).toEqual([[], PULLS, ['OLLAMA_ORIGINS', 'https://knowsis.vercel.app'], []]);
    expect(steps[0]!.link?.href).toBe('https://ollama.com/download');
    // Ollama's first window asks to sign in and lists other apps; a person stuck there is told to close it.
    expect(steps[0]!.text).toContain('need neither, so close the window');
    expect(steps[1]!.text).toContain('gpt-oss:20b (planner, writer)');
    // Nothing answered yet, so the models are named but not offered for download.
    expect(steps[1]!.pull).toBeUndefined();
    expect(steps[2]!.text).toContain('Edit environment variables for your account');
    expect(steps[3]!.text).toBe('Give Ollama room for a whole lecture: in Ollama, open Settings and set Context length to 32k.');
  });

  it('speaks of Ollama\'s window only where its desktop app opens one, on Windows and Mac', () => {
    const first = (system: 'windows' | 'mac' | 'linux' | 'other') => localSetup(failed('not-running'), { ...web, system })[0]!;
    expect(first('mac').text).toContain('need neither, so close the window');
    for (const system of ['linux', 'other'] as const) {
      expect(first(system).text).toBe('Install Ollama and start it.');
      expect(first(system).link?.href).toBe('https://ollama.com/download');
    }
  });

  it('does not ask a page on this computer to be allowed: Ollama answers it already', () => {
    const last = localSetup(failed('not-running'), { ...web, origin: 'http://localhost:5173' }).at(-1)!;
    expect(last.commands).toEqual([]);
    expect(last.text).toMatch(/^Give Ollama room.*32k\.$/);
  });

  it('does not ask for Ollama again when the server listed its models before failing, and offers to download the rest', () => {
    const steps = localSetup(failed('not-running', { models: ['gpt-oss:20b', 'gemma4:12b'] }), web);
    expect(steps.map((s) => [s.commands, s.pull])).toEqual([[['ollama pull qwen3.6:27b'], ['qwen3.6:27b']]]);
  });

  it('names the settings without a command on a phone, where Ollama does not run', () => {
    expect(localSetup(failed('not-allowed'), { ...web, system: 'other' })[0]!.commands).toEqual(['OLLAMA_ORIGINS=https://knowsis.vercel.app', 'OLLAMA_CONTEXT_LENGTH=32768']);
  });

  it('asks only for the settings, with this page\'s address, when the server refuses the page', () => {
    expect(localSetup(failed('not-allowed'), { ...web, origin: 'http://localhost:5173' }).map((s) => s.commands)).toEqual([['OLLAMA_ORIGINS', 'http://localhost:5173'], []]);
  });

  it('names only the models the server lacks, and nothing once it has them all', () => {
    const ok = (models: string[]) => ({ ok: true, model: models[0]!, ms: 1, models }) as ConnectionTest;
    expect(localSetup(ok(['gpt-oss:20b', 'qwen3.6:27b']), web).map((s) => [s.commands, s.pull])).toEqual([[['ollama pull gemma4:12b'], ['gemma4:12b']]]);
    expect(localSetup(ok(['gpt-oss:20b', 'gemma4:12b', 'qwen3.6:27b', 'phi4:14b']), web)).toEqual([]);
    expect(localSetup(failed('no-model'), web).map((s) => s.pull)).toEqual([['gpt-oss:20b', 'gemma4:12b', 'qwen3.6:27b']]);
  });

  it('asks for the same wider context the test\'s message names, a step of Ollama\'s slider', () => {
    const small = failed('small-context', { context: 20_000, models: ['gpt-oss:20b', 'gemma4:12b', 'qwen3.6:27b'] });
    expect(localSetup(small, web).map((s) => s.text)).toEqual(['Give Ollama room for a whole lecture: in Ollama, open Settings and set Context length to 64k.']);
    expect(localSetup(small, { ...web, system: 'linux' })[0]!.commands).toContain('Environment="OLLAMA_CONTEXT_LENGTH=65536"');
  });

  it('writes the settings the way each system takes them', () => {
    expect(localSetup(failed('not-allowed'), { ...web, system: 'mac' }).map((s) => s.commands)).toEqual([['launchctl setenv OLLAMA_ORIGINS "https://knowsis.vercel.app"'], []]);
    expect(localSetup(failed('not-allowed'), { ...web, system: 'linux' })[0]!.commands).toEqual([
      'sudo systemctl edit ollama.service',
      '[Service]',
      'Environment="OLLAMA_ORIGINS=https://knowsis.vercel.app"',
      'Environment="OLLAMA_CONTEXT_LENGTH=32768"',
      'sudo systemctl daemon-reload && sudo systemctl restart ollama',
    ]);
  });

  it('lists nothing for a failure these steps would not fix', () => {
    expect(localSetup(failed('bad-output'), web)).toEqual([]);
  });
});

describe('downloading a model through Ollama', () => {
  // Ollama's own lines, cut wherever the network cuts them.
  const stream = (chunks: string[], status = 200) =>
    (async () => new Response(new ReadableStream({ start: (c) => (chunks.forEach((x) => c.enqueue(new TextEncoder().encode(x))), c.close()) }), { status })) as unknown as typeof fetch;
  const line = (event: object) => `${JSON.stringify(event)}\n`;

  it('counts the bytes of every layer, from lines cut anywhere, and resolves once Ollama says it is ready', async () => {
    const all = [
      line({ status: 'pulling manifest' }),
      line({ status: 'pulling a', digest: 'sha256:a', total: 1000, completed: 400 }),
      line({ status: 'pulling b', digest: 'sha256:b', total: 500, completed: 100 }),
      line({ status: 'pulling a', digest: 'sha256:a', total: 1000, completed: 1000 }),
      line({ status: 'verifying sha256 digest' }),
      line({ status: 'success' }),
    ].join('');
    const seen: Array<[number, number]> = [];
    await pullModel('http://localhost:11434/v1', 'gemma4:12b', (done, total) => seen.push([done, total]), stream([all.slice(0, 37), all.slice(37, 150), all.slice(150)]));
    expect(seen).toEqual([[400, 1000], [500, 1500], [1100, 1500]]);
  });

  it('asks Ollama itself, at the root of the address, for the named model', async () => {
    const { fetch, seen } = fakeFetch(() => ({ json: { status: 'success' } }));
    await pullModel('http://localhost:11434/v1', 'gpt-oss:20b', () => undefined, fetch);
    expect(seen.map((r) => [r.url, r.body])).toEqual([['http://localhost:11434/api/pull', { model: 'gpt-oss:20b' }]]);
  });

  it('rejects with Ollama\'s own words, and when the download stops before Ollama says it is ready', async () => {
    await expect(pullModel('http://localhost:11434/v1', 'nope:1b', () => undefined, stream([line({ error: 'pull model manifest: file does not exist' })], 500))).rejects.toThrow(
      'Ollama did not download nope:1b: pull model manifest: file does not exist',
    );
    await expect(pullModel('http://localhost:11434/v1', 'gpt-oss:20b', () => undefined, stream([line({ status: 'pulling manifest' }), line({ error: 'max retries exceeded' })]))).rejects.toThrow(
      'Ollama did not download gpt-oss:20b: max retries exceeded',
    );
    await expect(pullModel('http://localhost:11434/v1', 'gpt-oss:20b', () => undefined, stream([line({ status: 'pulling a', digest: 'sha256:a', total: 9, completed: 1 })]))).rejects.toThrow(
      'stopped before Ollama said it was ready',
    );
  });

  it('says so in plain words when the connection to Ollama breaks partway through', async () => {
    const lines = [line({ status: 'pulling a', digest: 'sha256:a', total: 9, completed: 1 })];
    // Ollama quits after one line, and the read fails with the browser's own words.
    const broken = (async () =>
      new Response(
        new ReadableStream({
          pull: async (c) => {
            const next = lines.shift();
            if (next) return c.enqueue(new TextEncoder().encode(next));
            await new Promise((r) => setTimeout(r, 0));
            throw new TypeError('network error');
          },
        }),
      )) as unknown as typeof fetch;
    const seen: Array<[number, number]> = [];
    await expect(pullModel('http://localhost:11434/v1', 'gpt-oss:20b', (done, total) => seen.push([done, total]), broken)).rejects.toThrow(
      'The download of gpt-oss:20b stopped: Knowsis lost its connection to Ollama. Check that Ollama is still running, then press Download to try again.',
    );
    expect(seen).toEqual([[1, 9]]);
  });
});

describe('downloading from a server that is not Ollama', () => {
  const answer = (body: string, status: number) => (async () => new Response(body, { status })) as unknown as typeof fetch;
  it.each([
    ['Ollama without /api/pull', '404 page not found', 404],
    ['an HTML error page', '<html><body>Bad gateway</body></html>', 502],
    ['llama.cpp', JSON.stringify({ error: { code: 404, message: 'File Not Found' } }), 404],
    ['a server of its own shape', JSON.stringify({ detail: 'Not Found' }), 404],
    ['a server of its own shape that answers 200', JSON.stringify({ detail: 'x' }), 200],
    ['a line of JSON that is null', 'null', 200],
    ['a line of JSON that is a number', '42', 200],
    ['LM Studio, which answers 200 with an error of its own', JSON.stringify({ error: 'Unexpected endpoint or method. (POST /api/pull)' }), 200],
  ])('says the server did not answer as Ollama does: %s', async (_, body, status) => {
    await expect(pullModel('http://localhost:1234/v1', 'gpt-oss:20b', () => undefined, answer(body, status))).rejects.toThrow(`did not answer as Ollama does (HTTP ${status})`);
  });

  it('says Ollama could not be reached when nothing answers', async () => {
    const { fetch } = fakeFetch(() => 'network-error');
    await expect(pullModel('http://localhost:11434/v1', 'gpt-oss:20b', () => undefined, fetch)).rejects.toThrow('could not reach Ollama to download gpt-oss:20b');
  });
});

describe('a context wider than Ollama\'s slider goes', () => {
  it('names the slider\'s own step while it has one, and the setting alone past its last', () => {
    expect(widenContext(4096)).toContain('set Context length to 32k, or set OLLAMA_CONTEXT_LENGTH=32768');
    expect(widenContext(131_072)).toContain('set Context length to 256k, or set OLLAMA_CONTEXT_LENGTH=262144');
    expect(widenContext(131_073)).toBe('For Ollama, set OLLAMA_CONTEXT_LENGTH=262146 and start it again; then try again.');
    // On Windows the steps then fall back to the setting itself.
    const huge = { ok: false, problem: 'small-context', message: '', context: 200_000, models: ['gpt-oss:20b', 'gemma4:12b', 'qwen3.6:27b'] } as ConnectionTest;
    expect(localSetup(huge, { origin: 'https://knowsis.vercel.app', system: 'windows' }).map((s) => s.commands)).toEqual([['setx OLLAMA_CONTEXT_LENGTH "400000"']]);
  });
});

describe('keys', () => {
  it('sends each key only to its own provider, in a header, and never prints it', async () => {
    const printed: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(args.map(String).join(' ')));
    }
    const { fetch, seen } = fakeFetch((req) => {
      const host = new URL(req.url).host;
      if (host === 'api.anthropic.com') return { status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } };
      if (host === 'generativelanguage.googleapis.com') return { json: gemini('OK') };
      if (host === 'api.openai.com') return { json: openaiResponse('OK') };
      if (req.url.endsWith('/models')) return { json: { data: [{ id: 'gpt-oss:20b' }] } };
      return { json: chatCompletion('OK', 'gpt-oss:20b') };
    });

    const results = [];
    for (const provider of ['anthropic', 'google', 'openai', 'openrouter', 'local'] as const) {
      results.push(await testConnection(provider, connections, { fetch }));
    }
    await createGateway({ connections, roles: best.roles, fetch }).generate(request).catch(() => undefined);

    const home = { anthropic: 'api.anthropic.com', google: 'generativelanguage.googleapis.com', openai: 'api.openai.com', openrouter: 'openrouter.ai' };
    for (const [provider, key] of Object.entries(KEYS)) {
      for (const s of seen) {
        expect(s.url).not.toContain(key);
        expect(JSON.stringify(s.body ?? '')).not.toContain(key);
        const carriesKey = Object.values(s.headers).some((value) => value.includes(key));
        expect(carriesKey, `${provider} key sent to ${s.url}`).toBe(new URL(s.url).host === home[provider as keyof typeof home]);
      }
      expect(printed.join('\n')).not.toContain(key);
      expect(JSON.stringify(results)).not.toContain(key);
    }
    expect(seen.length).toBeGreaterThanOrEqual(6);
  });
});

describe('own keys', () => {
  // Recorded on main before Knowsis’s Claude existed: a person's own-key request must not change by a byte.
  it('sends the same Anthropic and Gemini requests, byte for byte, straight to each provider', async () => {
    const sent: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const { 'user-agent': _version, ...headers } = Object.fromEntries(new Headers(init?.headers).entries());
      sent.push({ url, headers, body: init?.body });
      return Response.json(url.includes('anthropic') ? claude(json(topic)) : gemini(json(topic)));
    }) as typeof globalThis.fetch;
    const balanced = PRESETS.find((p) => p.id === 'balanced')!;
    const gateway = createGateway({ connections, roles: balanced.roles, fetch });

    await gateway.generate(request);
    await gateway.generate({ ...request, role: 'verifier' });

    expect(sent).toMatchInlineSnapshot(`
      [
        {
          "body": "{"model":"claude-sonnet-5-5","max_tokens":32000,"output_config":{"format":{"type":"json_schema","schema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{"title":{"type":"string"},"slides":{"type":"array","items":{"type":"string"}}},"additionalProperties":false,"required":["title","slides"]}}},"fallbacks":"default","system":[{"type":"text","text":"Plan the topic."}],"messages":[{"role":"user","content":[{"type":"text","text":"Slides 1–3"}]}]}",
          "headers": {
            "anthropic-beta": "server-side-fallback-2026-07-01",
            "anthropic-dangerous-direct-browser-access": "true",
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
            "x-api-key": "sk-ant-test-AAAA1111",
          },
          "url": "https://api.anthropic.com/v1/messages",
        },
        {
          "body": "{"generationConfig":{"maxOutputTokens":32000,"responseMimeType":"application/json","responseJsonSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","required":["title","slides"],"properties":{"title":{"type":"string"},"slides":{"type":"array","items":{"type":"string"}}},"additionalProperties":false}},"contents":[{"role":"user","parts":[{"text":"Slides 1–3"}]}],"systemInstruction":{"parts":[{"text":"Plan the topic."}]}}",
          "headers": {
            "content-type": "application/json",
            "x-goog-api-key": "AIza-test-BBBB2222",
          },
          "url": "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent",
        },
      ]
    `);
  });
});

describe('Knowsis’s Claude', () => {
  const hosted: Connections = { anthropic: { hosted: true } };
  const sonnet = { provider: 'anthropic' as const, model: 'claude-sonnet-5-5' };
  const roles = { writer: sonnet, verifier: { provider: 'anthropic' as const, model: 'claude-haiku-5-5' } };
  afterEach(() => vi.unstubAllGlobals());

  it('sends each request to Knowsis’s own proxy with no key and no browser-access header', async () => {
    vi.stubGlobal('location', { origin: 'https://knowsis.vercel.app' });
    const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
    const gateway = createGateway({ connections: hosted, roles, fetch });

    await gateway.generate(request);
    await gateway.generate({ ...request, role: 'verifier' });

    expect(seen.map((s) => s.url)).toEqual(['https://knowsis.vercel.app/api/anthropic/messages', 'https://knowsis.vercel.app/api/anthropic/messages']);
    expect(seen.map((s) => (s.body as { model: string }).model)).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
    for (const s of seen) {
      expect(s.headers['anthropic-dangerous-direct-browser-access']).toBeUndefined();
      expect(Object.values(s.headers).join(' ')).not.toMatch(/sk-ant/);
    }
    expect(seen[0]!.headers['anthropic-version']).toBe('2023-06-01');
  });

  it('stops a request too large for the proxy before sending it, and says to try a sample or a smaller PDF', async () => {
    vi.stubGlobal('location', { origin: 'https://knowsis.vercel.app' });
    const { fetch, seen } = fakeFetch(() => ({ json: claude(json(topic)) }));
    const pdf = { type: 'pdf' as const, data: new Uint8Array(3_400_000), name: 'lecture.pdf', pages: [] };

    const error = await createGateway({ connections: hosted, roles, fetch })
      .generate({ ...request, content: [pdf] })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ problem: 'too-large', provider: 'anthropic', message: expect.stringContaining('over about 4 MB') });
    expect(String((error as Error).message)).toContain('sample or a smaller PDF');
    expect(String((error as Error).message)).not.toMatch(/judge|key/i);
    expect(seen).toHaveLength(0);
  });

  it.each([401, 402, 403])('does not tell a person to add a key when Knowsis’s own account is refused with %i', async (status) => {
    vi.stubGlobal('location', { origin: 'https://knowsis.vercel.app' });
    const { fetch, seen } = fakeFetch(() => ({ status, json: { error: { message: 'invalid x-api-key' } } }));
    const error = await createGateway({ connections: hosted, roles, fetch }).generate(request).catch((e: unknown) => e);
    expect(seen).toHaveLength(1);
    expect(error).toMatchObject({ problem: 'no-credit', provider: 'anthropic', message: 'Knowsis’s Claude cannot take requests right now. Try again later.' });
  });

  describe('a 429', () => {
    afterEach(() => void vi.useRealTimers());
    const spendLimit = { type: 'error', error: { type: 'rate_limit_error', message: 'You have reached your specified workspace API usage limits.', details: { error_code: 'enforced_spend_limit_reached' } } };
    const ordinary = { type: 'error', error: { type: 'rate_limit_error', message: 'This request would exceed your rate limit.' } };
    /** One request on Knowsis's Claude, with every retry's wait run at once. */
    const ask = async (fetch: typeof globalThis.fetch) => {
      vi.stubGlobal('location', { origin: 'https://knowsis.vercel.app' });
      vi.useFakeTimers();
      const outcome = createGateway({ connections: hosted, roles, fetch }).generate(request).then((a) => a.data, (e: unknown) => e);
      await vi.runAllTimersAsync();
      return outcome;
    };

    it('that says the Console spend limit is reached is not retried, and says the spending limit', async () => {
      const { fetch, seen } = fakeFetch(() => ({ status: 429, json: spendLimit }));
      const outcome = await ask(fetch);
      expect(seen).toHaveLength(1);
      expect(outcome).toMatchObject({ problem: 'no-credit', provider: 'anthropic', message: 'Knowsis’s Claude has reached its spending limit for now. Try again later.' });
    });

    it('with a retry-after is still waited out, and the answer comes', async () => {
      const { fetch, seen } = fakeFetch((s) => (seen.length === 1 ? { status: 429, json: ordinary, headers: { 'retry-after': '2' } } : { json: claude(json(topic)) }));
      expect(await ask(fetch)).toEqual(topic);
      expect(seen).toHaveLength(2);
    });

    it('whose body is not JSON is not the spending limit', async () => {
      let sent = 0;
      const fetch = (async () => (sent++, new Response('Too Many Requests', { status: 429, headers: { 'content-type': 'text/plain' } }))) as typeof globalThis.fetch;
      expect(await ask(fetch)).toMatchObject({ problem: 'rate-limit' });
      expect(sent).toBe(3);
    });
  });
});

describe('the ChatGPT plan', () => {
  afterEach(() => void vi.useRealTimers());
  const PLAN = 'http://127.0.0.1:8780/chatgpt/v1';
  const luna = { provider: 'chatgpt' as const, model: 'gpt-6-luna' };
  const planned: Connections = { ...connections, chatgpt: { baseURL: PLAN } };
  /** One request for the writer on the plan, with every retry's wait run at once. */
  const ask = async (reply: () => Reply, withPlan: Connections = planned, writer: ModelChoice = luna) => {
    vi.useFakeTimers();
    const { fetch, seen } = fakeFetch(reply);
    const outcome = createGateway({ connections: withPlan, roles: { writer }, fetch }).generate(request).then((a) => a, (e: GatewayError) => e);
    await vi.runAllTimersAsync();
    return { outcome: await outcome, seen };
  };

  it('sends the Role to the Companion as a Responses request that OpenAI does not store, with no key of the person\u2019s', async () => {
    const { outcome, seen } = await ask(() => ({ json: openaiResponse(json(topic)) }));
    expect(outcome).toMatchObject({ data: topic });
    expect(seen.map((s) => s.url)).toEqual([`${PLAN}/responses`]);
    expect(seen[0]!.body).toMatchObject({ model: 'gpt-6-luna', store: false });
    // OpenAI refuses a system item in a plan request's input, so the system text is the request's `instructions`.
    const body = seen[0]!.body as { instructions: string; input: Array<{ role: string }> };
    expect(body.instructions).toBe(request.system);
    expect(body.input.map((item) => item.role)).toEqual(['user']);
    // The Companion adds the person's token; the Studio holds none, and an OpenAI key beside the plan stays out of it.
    expect(seen[0]!.headers.authorization).toBe('Bearer chatgpt-plan');
    for (const key of Object.values(KEYS)) expect(JSON.stringify(seen)).not.toContain(key);
  });

  it('sends the Role\u2019s reasoning effort with the plan request', async () => {
    const { seen } = await ask(() => ({ json: openaiResponse(json(topic)) }), planned, { ...luna, effort: 'high' });
    expect(seen[0]!.body).toMatchObject({ reasoning: { effort: 'high' } });
  });

  it('counts a plan model as OpenAI\u2019s family, whatever its id, and never prices it', () => {
    expect(familyOf(luna)).toBe(familyOf({ provider: 'openai', model: 'gpt-6-luna' }));
    expect(familyOf({ provider: 'chatgpt', model: 'a-model-of-tomorrow' })).toBe('gpt');
    expect(verifierFamily({ writer: { provider: 'openai', model: 'gpt-6.2-sol' }, verifier: luna })).toBe('same');
    expect(verifierFamily({ writer: best.roles.writer, verifier: luna })).toBe('other');
    expect(listCost([{ model: 'chatgpt:gpt-6-luna', tokens: { input: 1e6, output: 1e6 } }])).toEqual({ usd: 0, unpriced: [] });
  });

  it('asks for the sign-in when a Role names the plan and nobody is signed in', async () => {
    const { outcome, seen } = await ask(() => ({ json: openaiResponse(json(topic)) }), connections);
    expect(outcome).toMatchObject({ problem: 'missing-key', provider: 'chatgpt', message: 'Sign in with ChatGPT in AI connections to use GPT-6 Luna.' });
    expect(seen).toHaveLength(0);
  });

  it.each([
    [401, 'Sign in with ChatGPT again in AI connections.', 'missing-key'],
    [403, 'This sign-in does not allow plan usage.', 'bad-key'],
    [429, 'Your ChatGPT plan has reached its usage limit. See https://chatgpt.com/settings/usage.', 'no-credit'],
    [502, 'OpenAI could not be reached. Try again in a few minutes.', 'provider-down'],
    [503, 'The ChatGPT sign-in could not be renewed for now. Try again.', 'provider-down'],
    [504, 'OpenAI\u2019s answer took more than 30 minutes, so the Companion stopped it. Try again.', 'provider-down'],
    [413, 'This request is larger than 64 MB, the most the Companion sends to OpenAI.', 'too-large'],
    [400, 'The input must be a list.', 'unknown'],
  ] as const)('keeps the Companion\u2019s sentence for HTTP %i, and sends the request once', async (status, detail, problem) => {
    const { outcome, seen } = await ask(() => ({ status, json: { detail, error: { message: detail, type: 'chatgpt_plan', code: null, param: null } } }));
    expect(outcome).toMatchObject({ problem, provider: 'chatgpt', message: detail });
    // Each retry would spend the plan again, and could hold a Job for another of the Companion's 30-minute deadlines.
    expect(seen).toHaveLength(1);
  });

  it('says so when the Companion has no such route or model, and when it does not answer', async () => {
    expect((await ask(() => ({ status: 404, json: { detail: 'Not Found' } }))).outcome).toMatchObject({ problem: 'no-model', message: expect.stringContaining('update the Knowsis App') });
    expect((await ask(() => 'network-error')).outcome).toMatchObject({ problem: 'not-running', message: expect.stringContaining('Start the Knowsis App') });
  });

  it('says the Knowsis App returned an answer Knowsis could not read, not that it did not answer', async () => {
    const unread = { problem: 'bad-output', provider: 'chatgpt', message: expect.stringContaining('The Knowsis App returned an answer Knowsis could not read') };
    expect((await ask(() => ({ json: 'not a response' }))).outcome).toMatchObject(unread);
    expect(explain(new TypeError("Cannot read properties of undefined (reading 'output')"), luna)).toMatchObject(unread);
  });

  it('says a cancelled plan request was cancelled, not that the internet is down', async () => {
    const controller = new AbortController();
    const fetch = (async () => {
      controller.abort();
      throw new DOMException('The operation was aborted.', 'AbortError');
    }) as typeof globalThis.fetch;
    const error = await createGateway({ connections: planned, roles: { writer: luna }, fetch }).generate({ ...request, signal: controller.signal }).catch((e: unknown) => e);
    const cancelled = { name: 'GatewayError', problem: 'unknown', provider: 'chatgpt', message: 'The request to the ChatGPT plan was cancelled before it finished.' };
    expect(error).toMatchObject(cancelled);
    expect(explain(new DOMException('The operation was aborted.', 'AbortError'), luna)).toMatchObject(cancelled);
  });

  // OpenAI's answer to a plan request that hit its output limit: the Companion sends no max_output_tokens, so it is the plan's own.
  const cut = { ...openaiResponse('{"title":"Heme synth'), status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } };

  it('asks once when the plan cuts an answer for length, since a second ask is cut at the same place', async () => {
    const { outcome, seen } = await ask(() => ({ json: cut }));
    expect(seen).toHaveLength(1);
    expect(outcome).toMatchObject({ problem: 'bad-output', provider: 'chatgpt', message: expect.stringContaining('ran out of room') });
    expect((outcome as GatewayError).message).not.toContain('twice');
  });

  it('says the plan ran out of room when the answer is cut while the model is still thinking, with no text at all', async () => {
    for (const output of [[], [{ id: 'rs_1', type: 'reasoning', summary: [] }]]) {
      const { outcome, seen } = await ask(() => ({ json: { ...cut, output } }));
      expect(seen).toHaveLength(1);
      expect(outcome).toMatchObject({ name: 'GatewayError', problem: 'bad-output', provider: 'chatgpt', message: 'GPT-6 Luna ran out of room before it finished its answer. Try a smaller request, or pick another model for this Role.' });
    }
  });

  it('still asks the plan once more for an answer in the wrong shape that was not cut', async () => {
    const { outcome, seen } = await ask(() => ({ json: openaiResponse('{"title":') }));
    expect(seen).toHaveLength(2);
    expect(outcome).toMatchObject({ problem: 'bad-output', provider: 'chatgpt', message: expect.stringContaining('wrong shape twice') });
  });

  it('still asks a key’s model once more after a length cut, since its thinking may fit the next time', async () => {
    const { outcome, seen } = await ask(() => ({ json: cut }), connections, { provider: 'openai', model: 'gpt-6-luna' });
    expect(seen).toHaveLength(2);
    expect(outcome).toMatchObject({ problem: 'bad-output', provider: 'openai', message: expect.stringContaining('wrong shape twice. It ran out of room') });
  });
});

describe('recorded gateway', () => {
  it('replays recorded replies in order and records each request', async () => {
    const gateway = recordedGateway({ test: [topic, { title: 'Porphyrias', slides: ['4'] }] });
    expect((await gateway.generate(request)).data).toEqual(topic);
    expect((await gateway.generate(request)).data.title).toBe('Porphyrias');
    expect(gateway.calls).toHaveLength(2);
    await expect(gateway.generate(request)).rejects.toThrow(/No recorded reply/);
  });

  it('rejects a recording that no longer matches the schema', async () => {
    const gateway = recordedGateway({ test: [{ title: 'Heme' }] });
    await expect(gateway.generate(request)).rejects.toThrow();
  });
});
