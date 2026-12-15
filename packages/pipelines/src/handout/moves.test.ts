import { type Connections, type ProviderId, type Roles, automaticRoles, createGateway } from '@knowsis/ai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { jobNumbers } from '../spent.ts';
import { HandoutJob, logAnswers, newHandoutJob, runHandout } from './job.ts';
import { decideNumbering } from './numbering.ts';
import type { TopicPage } from './pages.ts';
import type { TopicPlan } from './plan.ts';
import type { LectureSource } from './source.ts';

// A whole handout run on one Connection, through the real gateway and Automatic's Roles, where the writer's model fails
// in a way another model of that Connection may get past.

const source: LectureSource = {
  id: 'src', name: 'heme.pdf', pageCount: 4,
  pages: ['Heme metabolism', 'AIP: PBG deaminase deficiency', 'Lead inhibits ALA dehydratase and ferrochelatase', 'References'].map((text, i) => ({ page: i + 1, text, landscape: true })),
};
const plan: TopicPlan = { lecture: null, topics: [{ title: 'The porphyrias', from: 2, to: 3 }], skipped: [{ page: 1, reason: 'Title' }, { page: 4, reason: 'References' }] };
const page: TopicPage = {
  sections: [{ heading: 'Porphyrias', bullets: [{ text: 'Deficiency of [[⟨PBG deaminase⟩]] → acute intermittent porphyria.', contrast: null, pages: [2] }] }],
  mnemonic: null,
  lookalike: null,
  usmle: null,
  diagram: null,
  checks: [{ stem: 'Which enzyme does lead inhibit?', options: null, answer: 'ALA dehydratase', explanation: 'Page 3.', pages: [3] }],
  acKey: [],
};
const summary = { pages: [{ title: 'Summary', sections: page.sections, quiz: [page.checks[0]!, page.checks[0]!] }] };
const toWrite = (): HandoutJob => ({
  ...newHandoutJob('job', source),
  done: ['inventory', 'plan', 'papers'],
  numbering: decideNumbering(4, new Map([[1, null], [2, '2'], [3, '3'], [4, '4']])),
  plan,
  pages: [null],
});
/** Each request's own data: Verdicts on the Claims a check was sent, a summary, or a topic page. */
const reply = (body: string) => {
  if (!body.includes('You check')) return body.includes('Write the Summary pages') ? summary : page;
  const ids = [...body.matchAll(/claim ([\w.-]+)/g)].map((m) => m[1]!);
  return { verdicts: ids.map((claim) => ({ claim, verdict: 'supported', rationale: 'The page states it.', quote: null, fix: null })) };
};
const writing = (body: string) => body.includes('Write the page for topic');

const PLAN = 'http://127.0.0.1:8780/chatgpt/v1';
/** The ChatGPT plan's answer, as the Companion passes OpenAI's Responses reply on. */
const planSays = (text: string) => ({
  id: 'resp_1', object: 'response', created_at: 1, status: 'completed', model: 'm',
  output: [{ type: 'message', id: 'm1', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
});
/** OpenRouter's answer, an OpenAI chat completion. */
const routerSays = (text: string) => ({
  id: 'c1', object: 'chat.completion', created: 1, model: 'm',
  choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
});

/** OpenRouter's answer when its model declines the request. */
const routerDeclines = { ...routerSays(''), choices: [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'content_filter' }] };

/** Claude's answer, as the Anthropic API sends it. */
const claudeSays = (text: string) => ({ id: 'm1', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 5, output_tokens: 1 } });
/** The plan's answer when its model declines the request. */
const planDeclines = { id: 'resp_1', object: 'response', created_at: 1, status: 'incomplete', incomplete_details: { reason: 'content_filter' }, model: 'm', output: [], usage: { input_tokens: 5, output_tokens: 0, total_tokens: 5 } };

/**
 * Runs the handout's last three Stages on Automatic for these Connections. `fails` says which requests a model answers
 * in the wrong shape, and `declines` which it refuses; `heard` is the run's line, each request and each note it shows in
 * the order they happen.
 */
function run(connections: Connections, options: { planModels?: string[]; pick?: Partial<Roles>; fails: (model: string, body: string) => boolean; declines?: (model: string, body: string) => boolean }) {
  const connected = new Set(Object.keys(connections) as ProviderId[]);
  const automatic = automaticRoles(connected, { planModels: options.planModels ?? [] });
  // A Role picked by hand has no next models, as `ai.ts` builds them.
  const picked = options.pick ?? {};
  const spares = Object.fromEntries(Object.entries(automatic.spares).filter(([role]) => !(role in picked)));
  const heard: string[] = [];
  let saved = toWrite();
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = String(init?.body);
    const model = (JSON.parse(body) as { model: string }).model;
    heard.push(`${new URL(url).host} ${model}`);
    const text = options.fails(model, body) ? '{"sections":' : JSON.stringify(reply(body));
    const says = url.startsWith(PLAN) ? (options.declines?.(model, body) ? planDeclines : planSays(text)) : url.includes('anthropic') ? claudeSays(text) : options.declines?.(model, body) ? routerDeclines : routerSays(text);
    return new Response(JSON.stringify(says), { headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  const gateway = createGateway({ connections, roles: { ...automatic.roles, ...picked }, fallbacks: automatic.fallbacks, spares, fetch });
  const measure = async () => ({ overflow: [], diagramErrors: [] });
  const done = runHandout(toWrite(), { gateway, pdf: async () => new Uint8Array(), image: async () => new Uint8Array([1]), save: async (job) => void (saved = job), measure, progress: (text) => heard.push(text) });
  return { heard, done, saved: () => saved };
}

const PLAN_AND_CLAUDE: Connections = { chatgpt: { baseURL: PLAN }, anthropic: { apiKey: 'sk-ant-test' } };
const MOVED = 'GPT-6.2 Sol · high effort did not give a usable answer, so Knowsis asked GPT-6 Luna.';

describe('a Stage whose model fails in a way another model of its Connection may get past', () => {
  it('on a ChatGPT plan, finishes a page GPT-6.2 Sol answers in the wrong shape twice with GPT-6 Luna, says so at once, names both in the Job, and still checks every Claim', async () => {
    const { heard, done } = run(PLAN_AND_CLAUDE, { planModels: ['gpt-6.2-sol', 'gpt-6-luna'], fails: (model, body) => model === 'gpt-6.2-sol' && writing(body) });
    const job = await done;

    expect(job.done).toEqual(['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck']);
    // The run's line says so before GPT-6 Luna is asked, and the Claude key beside the plan is never asked.
    // Once GPT-6 Luna has answered, the line is the Stage's own again.
    expect(heard.slice(0, 5)).toEqual(['127.0.0.1:8780 gpt-6.2-sol', '127.0.0.1:8780 gpt-6.2-sol', MOVED, '127.0.0.1:8780 gpt-6-luna', '']);
    expect(heard.filter((h) => h.startsWith('api.anthropic.com'))).toEqual([]);
    // The log names the move and the model that wrote the page.
    expect(job.log.filter((e) => e.unit === 't1').map((e) => [e.kind, e.message])).toEqual([
      ['fallback', MOVED],
      ['call', 'GPT-6 Luna answered'],
    ]);
    // One wrong shape is no reason to leave GPT-6.2 Sol: the summary, the writer's next request in this run, starts there again, and it answers.
    expect(heard.filter((h) => h === MOVED)).toHaveLength(1);
    expect(job.log.filter((e) => e.unit === 'sum').map((e) => [e.kind, e.model, e.from])).toEqual([['call', 'chatgpt:gpt-6.2-sol', undefined]]);
    expect(jobNumbers(job).stoodIn).toEqual([{ from: 'chatgpt:gpt-6.2-sol', to: 'chatgpt:gpt-6-luna', times: { writer: 1 } }]);
    // The move kept the writer's family, so the plan's verifier checks every Claim as it would have.
    expect(job.verdicts.length).toBeGreaterThan(0);
    expect(job.verdicts.every((v) => v.model === 'chatgpt:gpt-6.2-sol')).toBe(true);
  });

  it('stops the Stage, naming every model it tried, when each model of the plan fails, and asks no other Connection', async () => {
    const { heard, done } = run(PLAN_AND_CLAUDE, { planModels: ['gpt-6.2-sol', 'gpt-6-luna'], fails: (_, body) => writing(body) });

    await expect(done).rejects.toMatchObject({
      problem: 'bad-output',
      message: 'Knowsis tried GPT-6.2 Sol · high effort and GPT-6 Luna for this step. None of them gave a usable answer. Try again later, or connect another AI in AI connections.',
    });
    expect(heard.filter((h) => h.startsWith('api.anthropic.com'))).toEqual([]);
  });

  it('on OpenRouter, has a page Claude answers in the wrong shape twice written by Gemini rather than GPT, the verifier, so GPT still checks it', async () => {
    const { done } = run({ openrouter: { apiKey: 'sk-or-test' } }, { fails: (model, body) => model === 'anthropic/claude-sonnet-5.5' && writing(body) });
    const job = await done;

    expect(job.log.find((e) => e.unit === 't1' && e.kind === 'call')?.model).toBe('openrouter:google/gemini-4-hydrogen');
    expect(new Set(job.verdicts.map((v) => v.model))).toEqual(new Set(['openrouter:openai/gpt-6.2-sol']));
  });

  it('on OpenRouter, has a page the next models wrote in a family the check must avoid checked by a family that wrote none of it', async () => {
    const { done } = run({ openrouter: { apiKey: 'sk-or-test' } }, { fails: (model, body) => model !== 'openai/gpt-6.2-sol' && writing(body) });
    const job = await done;

    // Claude and then Gemini fail, so GPT, the verifier's own family, writes the page, and Gemini, which wrote none of it, checks it.
    expect(job.log.find((e) => e.unit === 't1' && e.kind === 'call')?.model).toBe('openrouter:openai/gpt-6.2-sol');
    // Each model left is a line of its own, named with what its two asks cost, for the writer's own model.
    expect(job.log.filter((e) => e.unit === 't1' && e.kind === 'fallback').map(({ message, model, from, tokens }) => ({ message, model, from, tokens }))).toEqual([
      { message: 'Claude Sonnet 5.5 via OpenRouter did not give a usable answer, so Knowsis asked Gemini 4 Hydrogen via OpenRouter.', model: 'openrouter:anthropic/claude-sonnet-5.5', from: 'openrouter:anthropic/claude-sonnet-5.5', tokens: { input: 10, output: 2 } },
      { message: 'Gemini 4 Hydrogen via OpenRouter did not give a usable answer, so Knowsis asked GPT-6.2 Sol via OpenRouter.', model: 'openrouter:google/gemini-4-hydrogen', from: 'openrouter:anthropic/claude-sonnet-5.5', tokens: { input: 10, output: 2 } },
    ]);
    expect(jobNumbers(job).stoodIn).toEqual([{ from: 'openrouter:anthropic/claude-sonnet-5.5', to: 'openrouter:openai/gpt-6.2-sol', times: { writer: 1 } }]);
    expect(job.verdicts.filter((v) => v.claimId.startsWith('t1.')).map((v) => v.model)).not.toContain('openrouter:openai/gpt-6.2-sol');
  });

  it('on OpenRouter, never has a page checked by the family that wrote it, even when the verifier’s own model fails', async () => {
    const checks: string[] = [];
    const { heard, done } = run({ openrouter: { apiKey: 'sk-or-test' } }, {
      fails: (model, body) => {
        if (body.includes('You check')) checks.push(model);
        return (model === 'anthropic/claude-sonnet-5.5' && writing(body)) || (model === 'openai/gpt-6.2-sol' && body.includes('You check'));
      },
    });

    // Gemini wrote the page in Claude's place, so its Claims must not go to Gemini, the verifier's next model: the Stage stops instead.
    await expect(done).rejects.toMatchObject({ problem: 'bad-output', message: expect.stringContaining('GPT-6.2 Sol via OpenRouter') });
    expect(heard).toContain('openrouter.ai google/gemini-4-hydrogen');
    expect(checks).toEqual(['openai/gpt-6.2-sol', 'openai/gpt-6.2-sol']);
  });

  it('on OpenRouter with a writer picked by hand, stops the fact-check with the verifier’s refusal rather than have the refusal fallback, the writer’s own model, check its page, and passes no Claim', async () => {
    const checks: string[] = [];
    const { done, saved } = run({ openrouter: { apiKey: 'sk-or-test' } }, {
      pick: { writer: { provider: 'openrouter', model: 'google/gemini-4-hydrogen' } },
      fails: (model, body) => {
        if (body.includes('You check')) checks.push(model);
        return false;
      },
      declines: (model, body) => model === 'openai/gpt-6.2-sol' && body.includes('You check'),
    });

    await expect(done).rejects.toMatchObject({ problem: 'refused', message: 'GPT-6.2 Sol via OpenRouter declined this request.' });
    expect(checks).toEqual(['openai/gpt-6.2-sol']);
    // The Stage did not finish, and no Claim has a Verdict: a Continue asks the check again.
    expect(saved().done).not.toContain('factcheck');
    expect(saved().verdicts).toEqual([]);
  });

  it('keeps the move in the record when the model it moved to declines and the refusal fallback answers on another Connection', async () => {
    const { heard, done } = run(PLAN_AND_CLAUDE, {
      planModels: ['gpt-6.2-sol', 'gpt-6-luna'],
      fails: (model, body) => model === 'gpt-6.2-sol' && writing(body),
      declines: (model, body) => model === 'gpt-6-luna' && writing(body),
    });
    const job = await done;

    expect(heard.slice(0, 5)).toEqual(['127.0.0.1:8780 gpt-6.2-sol', '127.0.0.1:8780 gpt-6.2-sol', MOVED, '127.0.0.1:8780 gpt-6-luna', 'api.anthropic.com claude-sonnet-5-5']);
    expect(job.log.filter((e) => e.unit === 't1').map(({ kind, message, model }) => [kind, message, model])).toEqual([
      ['fallback', MOVED, 'chatgpt:gpt-6.2-sol'],
      ['fallback', 'GPT-6 Luna declined; Knowsis retried it on Claude Sonnet 5.5.', 'anthropic:claude-sonnet-5-5'],
      ['call', 'Claude Sonnet 5.5 answered', 'anthropic:claude-sonnet-5-5'],
    ]);
    // Claude answered through the refusal fallback, not as a model of the plan, so the finished Job does not say it stood in for GPT-6.2 Sol.
    expect(jobNumbers(job).stoodIn).toEqual([]);
  });

  it('on a plan of three models, has the pages a next model wrote checked by the third when the verifier’s own model fails, not by the model that wrote them', async () => {
    const { done } = run(PLAN_AND_CLAUDE, {
      planModels: ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-luna'],
      fails: (model, body) => model === 'gpt-6.2-sol' && (writing(body) || body.includes('You check')),
    });
    const job = await done;

    expect(new Set(job.log.filter((e) => e.kind === 'call' && e.unit?.startsWith('t')).map((e) => e.model))).toEqual(new Set(['chatgpt:gpt-6.2-astra']));
    expect(new Set(job.verdicts.map((v) => v.model))).toEqual(new Set(['chatgpt:gpt-6-luna']));
    // One writer request (the page; GPT-6.2 Sol writes the summary) and two checks (the page's Claims and the summary's).
    expect(jobNumbers(job).stoodIn).toEqual([
      { from: 'chatgpt:gpt-6.2-sol', to: 'chatgpt:gpt-6.2-astra', times: { writer: 1 } },
      { from: 'chatgpt:gpt-6.2-sol', to: 'chatgpt:gpt-6-luna', times: { verifier: 2 } },
    ]);
  });

  it('on an OpenAI key, counts in the Job’s cost the asks of the model it left as well as the answer', async () => {
    const automatic = automaticRoles(new Set(['openai']));
    const billed = { input_tokens: 20_000, output_tokens: 32_000, total_tokens: 52_000 };
    const fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      return new Response(JSON.stringify({ ...planSays(model === 'gpt-6.2-sol' ? '{"sections":' : JSON.stringify(page)), usage: billed }), { headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    const gateway = createGateway({ connections: { openai: { apiKey: 'sk-test' } }, roles: automatic.roles, spares: automatic.spares, fetch });
    const answer = await gateway.generate({ role: 'writer', task: 'handout.page', schema: z.object({ sections: z.array(z.unknown()) }), system: 'Write the page for topic 1.', content: [] });

    // GPT-6.2 Sol at $2 and $10 per million tokens in and out, asked twice, then GPT-6.2 Astra at $8 and $40, asked once.
    expect(answer.model.model).toBe('gpt-6.2-astra');
    expect(jobNumbers({ spent: {}, flags: [], reviews: [], log: logAnswers('pages', [answer], new Date(), 't1') }).cost.usd).toBeCloseTo(0.72 + 1.44);
  });

  it('on an OpenAI key, counts in the Job what a page every model failed cost before the Stage stops, and a Continue adds only what it cost', async () => {
    const automatic = automaticRoles(new Set(['openai']));
    let broken = true;
    const asked: string[] = [];
    const fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
      const body = String(init?.body);
      asked.push((JSON.parse(body) as { model: string }).model);
      const usage = { input_tokens: 20_000, output_tokens: 8_000, total_tokens: 28_000 };
      return new Response(JSON.stringify({ ...planSays(broken && writing(body) ? '{"sections":' : JSON.stringify(reply(body))), usage }), { headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    let saved = toWrite();
    const deps = () => ({
      gateway: createGateway({ connections: { openai: { apiKey: 'sk-test' } }, roles: automatic.roles, spares: automatic.spares, fetch }),
      pdf: async () => new Uint8Array(),
      image: async () => new Uint8Array([1]),
      save: async (job: HandoutJob) => void (saved = job),
      measure: async () => ({ overflow: [], diagramErrors: [] }),
    });
    // An ask at 20k tokens in and 8k out, at a model's list price in dollars per million tokens in and out.
    const ask = (input: number, output: number) => (20_000 * input + 8_000 * output) / 1e6;

    await expect(runHandout(toWrite(), deps())).rejects.toMatchObject({ problem: 'bad-output' });
    expect(asked).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.2-astra', 'gpt-6-luna', 'gpt-6-luna']);
    const failed = 2 * (ask(2, 10) + ask(8, 40) + ask(0.1, 0.5));
    expect(jobNumbers(saved).cost.usd).toBeCloseTo(failed);

    broken = false;
    asked.length = 0;
    const done = await runHandout(saved, deps());
    expect(new Set(asked)).toEqual(new Set(['gpt-6.2-sol']));
    expect(jobNumbers(done).cost.usd).toBeCloseTo(failed + asked.length * ask(2, 10));
  });
});
