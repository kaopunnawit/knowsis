import { anthropic, createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { delay } from '@ai-sdk/provider-utils';
import type { Role } from '@knowsis/core';
import { APICallError, NoObjectGeneratedError, Output, generateText, type LanguageModel, type LanguageModelUsage, type UserContent } from 'ai';
import { z } from 'zod';
import { type Connections, MODELS, type ModelChoice, PROVIDERS, type ProviderId, type Roles, type Spares, canRead, describeChoice, familyOf, findModel } from './catalog.ts';
import { type Answer, type BrowseRequest, type Gateway, GatewayError, type GenerateRequest, type Move, OpenedPage, type Part, type PdfPage, type Problem, type Usage } from './contract.ts';

export * from './contract.ts';

const ANY = 'add an AI key or a local model';
const SEES = 'add an AI key or a local model that reads images';
/** The providers whose models watch a YouTube link. No local model does, so there is none to pick by hand. */
const WATCHES = [...new Set(MODELS.filter((m) => m.inputs.includes('youtube')).map((m) => PROVIDERS[m.provider]))].join(' or ');
/** What a Role does and what fills it, for the sentence a person reads when nothing connected can. */
const UNFILLED: Record<Role, { does: string; fix: string }> = {
  planner: { does: 'plan', fix: `${ANY}, or pick a planner model` },
  writer: { does: 'write', fix: `${ANY}, or pick a writer model` },
  verifier: { does: 'check claims', fix: `${SEES}, or pick a verifier model` },
  transcriber: { does: 'transcribe a Lecture link', fix: `add a ${WATCHES} key` },
  vision: { does: 'read page images', fix: `${SEES}, or pick a vision model` },
  coder: { does: 'build Playground apps', fix: `${ANY}, or pick a coder model` },
  fast: { does: 'do small jobs', fix: `${ANY}, or pick a fast model` },
};

function noRole(role: Role): GatewayError {
  const { does, fix } = UNFILLED[role];
  return new GatewayError('no-role', `Nothing you connected can ${does} yet. In AI connections, ${fix}.`);
}

export interface GatewayOptions {
  connections: Connections;
  /** A Role absent here is one nothing connected could fill. A request for it throws `no-role`; the other Roles run. */
  roles: Partial<Roles>;
  fallbacks?: Partial<Roles>;
  /** The models a Role's own model moves to, in order and two at most, after a failure another model may get past (MOVES). */
  spares?: Spares;
  fetch?: typeof globalThis.fetch;
}

/** Failures another model of the same Connection may get past: an answer in the wrong shape or cut short, and a model the Connection does not have. */
const MOVES: ReadonlySet<Problem> = new Set(['bad-output', 'no-model']);
/** The most models of the Role's Connection a request is moved to after its own: three models in all. */
const SPARES = 2;

/**
 * A gateway serves one run: it counts, for each Role, the requests in which a model failed in a way that moves on, and
 * knows which models wrote.
 */
export function createGateway({ connections, roles, fallbacks = {}, spares = {}, fetch }: GatewayOptions): Gateway {
  const failed = new Map<string, number>();
  const wrote = new Set<string>();
  const sight = new Map<string, Promise<boolean | undefined>>();
  /** Whether a model reads images: the catalogue says, or for a local model it does not know, Ollama; undefined when neither does. */
  function sees(choice: ModelChoice, parts: Part[], signal?: AbortSignal): Promise<boolean | undefined> | boolean | undefined {
    if (findModel(choice)) return canRead(choice, 'image');
    if (choice.provider !== 'local' || !connections.local || !parts.some((p) => p.type === 'image' || p.type === 'pdf')) return undefined;
    // A lookup that was cancelled or got no answer is dropped, so the next request asks again.
    const asked = sight.get(choice.model) ?? ollamaSees(connections.local.baseURL, choice.model, fetch, signal).catch((error: unknown) => {
      sight.delete(choice.model);
      if (signal?.aborted) throw error;
      return undefined;
    });
    sight.set(choice.model, asked);
    return asked;
  }

  const ranOut = (choice: ModelChoice) =>
    new GatewayError('bad-output', `${describeChoice(choice)} ran out of room before it finished its answer. Try a smaller request, or pick another model for this Role.`, choice.provider);

  /** Asks one model, twice when its first answer has the wrong shape. A failure carries what the asks cost, as the answer does. */
  async function call<T>(choice: ModelChoice, request: GenerateRequest<T>): Promise<Answer<T>> {
    const usage: Usage = { input: 0, output: 0 };
    const bill = (used?: LanguageModelUsage) => {
      usage.input += used?.inputTokens ?? 0;
      usage.output += used?.outputTokens ?? 0;
    };
    try {
      return { ...(await ask(choice, request, bill)), usage };
    } catch (error) {
      if (error instanceof GatewayError && usage.input + usage.output) error.usage = usage;
      throw error;
    }
  }

  async function ask<T>(choice: ModelChoice, request: GenerateRequest<T>, bill: (used?: LanguageModelUsage) => void): Promise<Omit<Answer<T>, 'usage'>> {
    const content = toContent(request.content, choice, await sees(choice, request.content, request.signal));
    // Asked at most once per request, however often the answer is read back.
    let asked: Promise<number | undefined> | undefined;
    const whole = () => (asked ??= ollamaWhole(connections.local!.baseURL, choice.model, request.system, content, fetch, request.signal));
    let result;
    for (let attempt = 1; ; attempt++) {
      try {
        result = await patiently(() =>
          generateText({
            model: languageModel(choice, connections, fetch),
            // The plan takes system text as `instructions` only (see providerOptions).
            ...(choice.provider === 'chatgpt' ? {} : { system: request.system }),
            messages: [{ role: 'user', content }],
            output: Output.object({ schema: request.schema }),
            providerOptions: providerOptions(choice, request.system),
            // Room for adaptive thinking plus the answer; page data itself is a few thousand tokens.
            maxOutputTokens: 32_000,
            // A plan request is not sent again: each spends the plan, and may wait out the Companion's 30-minute deadline.
            maxRetries: choice.provider === 'chatgpt' ? 0 : 2,
            ...(request.signal ? { abortSignal: request.signal } : {}),
          }),
          request.signal,
        );
        break;
      } catch (error) {
        if (!NoObjectGeneratedError.isInstance(error)) throw explain(error, choice);
        bill(error.usage);
        await refuseCut(choice, request.system, content, error.usage?.inputTokens, whole, request.signal);
        if (error.finishReason === 'content-filter') {
          throw new GatewayError('refused', `${describeChoice(choice)} declined this request.`, choice.provider);
        }
        // A plan's answer cut for length is not asked for again: the Companion sends the plan no output limit, so a second
        // ask is cut at the same place and spends the plan twice. A key's cut is at the limit set above, and thinking may fit next time.
        if (choice.provider === 'chatgpt' && error.finishReason === 'length') {
          throw ranOut(choice);
        }
        // An answer that does not fit the schema is usually a one-off; ask once more before giving up.
        if (attempt < 2) continue;
        const cut = error.finishReason === 'length' ? ' It ran out of room before it finished.' : '';
        throw new GatewayError('bad-output', `${describeChoice(choice)} returned an answer in the wrong shape twice.${cut} Try again, or pick another model for this Role.`, choice.provider);
      }
    }
    bill(result.usage);
    if (result.finishReason === 'content-filter') {
      throw new GatewayError('refused', `${describeChoice(choice)} declined this request.`, choice.provider);
    }
    await refuseCut(choice, request.system, content, result.usage.inputTokens, whole, request.signal);
    const served = servedByProviderFallback(result.providerMetadata);
    // An answer cut for length before any text, while the model was still thinking, has no output: the library throws a bare error on reading it.
    let data: T;
    try {
      data = result.output;
    } catch (error) {
      throw result.finishReason === 'length' ? ranOut(choice) : error;
    }
    return {
      data,
      model: served ? { provider: choice.provider, model: served } : choice,
      ...(served ? { fellBack: { from: choice, by: 'provider' as const } } : {}),
    };
  }

  /**
   * Stops when a local server read only part of the prompt, and answered as if nothing happened. Ollama cuts a one-part
   * prompt longer than its context to half its context and a few tokens, and drops whole early parts of a longer one
   * until the rest fits. It also drops early pictures from a prompt that would fit whole, and keeps far less than half
   * its context. So a prompt with pictures, or one Ollama read as half its context or more, may be whole or cut, and
   * Ollama is asked how long the whole prompt is; one too old to say is stopped at half, as before. Any server that
   * counted clearly fewer tokens than the prompt has words did not read it all either.
   */
  async function refuseCut(choice: ModelChoice, system: string, content: Exclude<UserContent, string>, tokens: number | undefined, whole: () => Promise<number | undefined>, signal?: AbortSignal) {
    if (choice.provider !== 'local' || !tokens) return;
    const context = await ollamaContext(connections.local!.baseURL, choice.model, fetch, signal);
    const text = [system, ...content.flatMap((p) => (p.type === 'text' ? [p.text] : []))].join('\n');
    // The Thai rules split English too.
    const words = [...new Intl.Segmenter('th', { granularity: 'word' }).segment(text)].filter((s) => s.isWordLike).length;
    let cut = words > tokens * 1.25;
    if (!cut && context !== undefined && (content.some((p) => p.type === 'file') || tokens >= context / 2 - 16)) {
      const read = await whole();
      cut = read === undefined ? Math.abs(tokens - context / 2) <= 16 : read > tokens;
    }
    if (!cut) return;
    throw new GatewayError('small-context', `${describeChoice(choice)} was given only part of this request, because the model server's context is too small. ${widenContext(context)}`, 'local');
  }

  return {
    async browse(request) {
      const choice = roles[request.role];
      if (!choice) throw noRole(request.role);
      const tools = webTools(choice);
      if (!tools) return { data: [], model: choice, usage: { input: 0, output: 0 } };
      try {
        const result = await generateText({
          model: languageModel(choice, connections, fetch),
          system: request.system,
          messages: [{ role: 'user', content: toContent(request.content, choice, await sees(choice, request.content, request.signal)) }],
          tools,
          providerOptions: providerOptions(choice),
          maxOutputTokens: 8_000,
          maxRetries: 2,
          ...(request.signal ? { abortSignal: request.signal } : {}),
        });
        return { data: openedPages(result.steps.flatMap((step) => step.content)), model: choice, usage: { input: result.usage.inputTokens ?? 0, output: result.usage.outputTokens ?? 0 } };
      } catch (error) {
        throw explain(error, choice);
      }
    },
    async generate<T>(request: GenerateRequest<T>): Promise<Answer<T>> {
      const { role, avoid } = request;
      const own = roles[role];
      // An unfilled Role has no model to ask, whichever families the request avoids.
      if (!own) throw noRole(role);
      const [primary, fallback] = avoid?.length ? otherFamilies(avoid, [own, fallbacks[role], roles.writer, fallbacks.writer, roles.planner]) : [own, fallbacks[role]];
      if (!primary) throw new GatewayError('same-family', `No model in this Preset comes from a family other than ${avoid?.join(' or ')}.`, own.provider);
      // Only the Role's own model moves: to the next models of its Connection, two at most, never of a family the request avoids.
      const movable = sameModel(primary, own);
      // ADR 0004, with the Roles in use, hand picks included: a verifier never moves to the family of a writer or planner it
      // does not share, and moves first to a model that wrote nothing in this run; a writer or planner takes its next models of
      // the verifier's family after those of other families. A refusal fallback of the family a verifier must not move to is no answer.
      const theirs = role === 'verifier' ? [roles.writer, roles.planner].flatMap((c) => (c && familyOf(c) !== familyOf(own) ? [familyOf(c)] : [])) : [];
      const later = (c: ModelChoice) => (role === 'verifier' ? wrote.has(named(c)) : (role === 'planner' || role === 'writer') && !!roles.verifier && familyOf(c) === familyOf(roles.verifier));
      const next = (spares[role] ?? []).filter((c) => !avoid?.includes(familyOf(c)) && !theirs.includes(familyOf(c))).sort((a, b) => Number(later(a)) - Number(later(b)));
      // A request starts at the Role's own model. A model the run has left, not found or failed in two of its requests, is asked
      // last, and among those left the one that failed in fewer requests comes first, so one that always fails stays last.
      const strikes = (c: ModelChoice) => failed.get(`${role} ${named(c)}`) ?? 0;
      const rank = (c: ModelChoice) => (strikes(c) > 1 ? strikes(c) : 0);
      const order = (movable ? [own, ...next.slice(0, SPARES)] : [primary]).sort((a, b) => rank(a) - rank(b));
      const left: Move[] = [];
      let found = false;
      /** The error of a request that got no answer: it names every model asked, and carries what each cost for the Job. */
      const fail = (asked: ModelChoice[], ...last: Array<[ModelChoice, GatewayError]>) => {
        const [, error] = last.at(-1)!;
        const thrown = asked.length > 1 ? tried(asked, error, found || error.problem !== 'no-model', last.some(([, e]) => e.problem === 'refused')) : error;
        thrown.asked = { own, role, left: [...left, ...last.map(([from, e]) => ({ from, note: e.message, ...(e.usage ? { usage: e.usage } : {}) }))] };
        return thrown;
      };
      for (let i = 0; ; i++) {
        const choice = order[i]!;
        let answer: Answer<T>;
        try {
          answer = await call(choice, request);
        } catch (error) {
          if (!(error instanceof GatewayError)) throw error;
          const strike = MOVES.has(error.problem) ? (error.problem === 'no-model' ? 2 : strikes(choice) + 1) : 0;
          if (strike) failed.set(`${role} ${named(choice)}`, strike);
          found ||= error.problem !== 'no-model';
          const to = strike ? order[i + 1] : undefined;
          if (to) {
            const why = error.problem === 'no-model' ? 'was not found' : `did not give a usable answer${strike > 1 ? ' again' : ''}`;
            const note = `${describeChoice(choice)} ${why}, so Knowsis asked ${describeChoice(to)}.`;
            request.moving?.(note);
            left.push({ from: choice, note, ...(error.usage ? { usage: error.usage } : {}) });
            continue;
          }
          if (error.problem !== 'refused' || !fallback || sameModel(fallback, choice) || (!avoid?.length && theirs.includes(familyOf(fallback)))) throw fail(order.slice(0, i + 1), [choice, error]);
          try {
            answer = { ...(await call(fallback, request)), fellBack: { from: choice, by: 'knowsis' } };
          } catch (other) {
            throw other instanceof GatewayError ? fail([...order.slice(0, i + 1), fallback], [choice, error], [fallback, other]) : other;
          }
        }
        if (role === 'writer') wrote.add(named(answer.model));
        return movable && (left.length || !sameModel(choice, own)) ? { ...answer, moved: { own, role, left } } : answer;
      }
    },
  };
}

const sameModel = (a: ModelChoice, b: ModelChoice) => a.provider === b.provider && a.model === b.model;
const named = (c: ModelChoice) => `${c.provider}:${c.model}`;

/**
 * The names of every model asked for the step, then the last one's failure; when that failure would have moved to a next
 * model, there was none left, so what a person can do instead: try again when any of them was `found`, else pick another.
 */
function tried(models: ModelChoice[], error: GatewayError, found: boolean, declined: boolean): GatewayError {
  const names = models.map(describeChoice);
  const list = `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const said = !MOVES.has(error.problem)
    ? error.message
    : found
      ? `${declined ? 'One declined this request, and the rest did not give a usable answer.' : 'None of them gave a usable answer.'} Try again later, or connect another AI in AI connections.`
      : 'None of them was found. In AI connections, pick another model for this Role, or connect another AI.';
  return new GatewayError(error.problem, `Knowsis tried ${list} for this step. ${said}`, error.provider);
}

/** The models of none of these families, in order, each model once. */
const otherFamilies = (avoid: readonly string[], choices: Array<ModelChoice | undefined>): ModelChoice[] =>
  choices.filter((c, i): c is ModelChoice => !!c && !avoid.includes(familyOf(c)) && choices.findIndex((d) => d && sameModel(c, d)) === i);

/** A quota that a short wait does not bring back: the day's, one the key never had, or an account with no money in it. */
const SPENT = /per[-_ ]?day|limit: 0\b|insufficient_quota|billing_not_active|spending cap|credit balance|credits are depleted/;
const MAX_WAITS = 5;

/**
 * Waits out a per-minute limit, such as a free Gemini key's. Gemini says how long in its reply, where the AI SDK does not
 * look. A cancelled request ends the wait at once, as the AI SDK's own retries do.
 */
async function patiently<T>(send: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let waits = 0; ; waits++) {
    try {
      return await send();
    } catch (error) {
      const api = apiErrorOf(error);
      const body = api?.responseBody ?? '';
      const seconds = api?.statusCode === 429 && !SPENT.test(body.toLowerCase()) ? /"retryDelay":\s*"(\d+)(?:\.\d+)?s"/.exec(body)?.[1] : undefined;
      if (!seconds || waits === MAX_WAITS) throw error;
      await delay((Math.min(Number(seconds), 90) + 1) * 1000, signal ? { abortSignal: signal } : undefined);
    }
  }
}

/** What to set Ollama's context to: 32,768 tokens holds the text of a long lecture, and a server already there needs more. */
/** The context lengths Ollama's Settings slider offers. */
const SLIDER = [4096, 8192, 16_384, 32_768, 65_536, 131_072, 262_144];
/** The context to ask Ollama for: room for a long lecture, at least twice what was too small, and a step of Ollama's slider while it has one. */
export const widerContext = (context = 0) => SLIDER.find((n) => n >= Math.max(32_768, context * 2)) ?? Math.max(32_768, context * 2);
/** The slider's own label for a context length, such as 32k; none past the slider's last step. */
export const sliderLabel = (context: number) => (SLIDER.includes(context) ? `${context / 1024}k` : undefined);
export const widenContext = (context = 0) => {
  const wider = widerContext(context);
  const slider = sliderLabel(wider);
  return `For Ollama, ${slider ? `open its Settings and set Context length to ${slider}, or ` : ''}set OLLAMA_CONTEXT_LENGTH=${wider} and start it again; then try again.`;
};

/** How many tokens Ollama reads at a time with a model it has loaded. Other servers do not say. Rejects when the request is cancelled. */
export async function ollamaContext(baseURL: string, model: string, fetch: typeof globalThis.fetch = globalThis.fetch, signal?: AbortSignal): Promise<number | undefined> {
  type Listed = { name: string; digest?: string; context_length?: number };
  const list = async (path: string) => ((await (await fetch(new URL(path, baseURL), signal ? { signal } : {})).json()) as { models: Listed[] }).models;
  const named = (m: Listed) => m.name === model || m.name === `${model}:latest`;
  try {
    const running = await list('/api/ps');
    const loaded = running.find(named);
    if (loaded) return loaded.context_length;
    // Ollama loads a model's weights once, under the name first asked for; another tag of them has the same digest.
    const digest = (await list('/api/tags')).find(named)?.digest;
    return digest ? running.find((m) => m.digest === digest)?.context_length : undefined;
  } catch (error) {
    if (signal?.aborted) throw error;
    return undefined;
  }
}

/** Whether Ollama says a model reads images. Other servers do not say. Rejects when no answer came. */
async function ollamaSees(baseURL: string, model: string, fetch: typeof globalThis.fetch = globalThis.fetch, signal?: AbortSignal): Promise<boolean | undefined> {
  const response = await fetch(new URL('/api/show', baseURL), { method: 'POST', body: JSON.stringify({ model }), ...(signal ? { signal } : {}) });
  try {
    const { capabilities } = (await response.json()) as { capabilities?: unknown };
    return Array.isArray(capabilities) ? capabilities.includes('vision') : undefined;
  } catch (error) {
    if (signal?.aborted) throw error;
    return undefined;
  }
}

// Ollama 0.13.4 had `truncate` on /api/chat; an older one ignores it, and its 200 would say nothing.
const knowsTruncate = (version: unknown) => {
  const [major = 0, minor = 0, patch = 0] = String(version).split(/[.-]/).map(Number);
  return major > 0 || minor > 13 || (minor === 13 && patch >= 4);
};

/**
 * How many tokens Ollama reads a prompt as when asked not to cut it (`truncate: false`): Infinity when it refuses one
 * longer than its context. Each part goes as its own message, as Ollama's OpenAI endpoint sends it, so a whole prompt
 * counts the same and comes from its cache. Undefined when this server cannot say.
 */
async function ollamaWhole(baseURL: string, model: string, system: string, content: Exclude<UserContent, string>, fetch: typeof globalThis.fetch = globalThis.fetch, signal?: AbortSignal): Promise<number | undefined> {
  const parts = content.flatMap((p) => (p.type === 'text' ? [{ role: 'user', content: p.text }] : p.type === 'file' && p.data instanceof Uint8Array ? [{ role: 'user', content: '', images: [base64(p.data)] }] : []));
  const init = signal ? { signal } : {};
  try {
    const { version } = (await (await fetch(new URL('/api/version', baseURL), init)).json()) as { version?: unknown };
    if (!knowsTruncate(version)) return undefined;
    const body = JSON.stringify({ model, messages: [{ role: 'system', content: system }, ...parts], stream: false, truncate: false, options: { num_predict: 1 } });
    const response = await fetch(new URL('/api/chat', baseURL), { method: 'POST', body, ...init });
    // A reply with no count reads as whole: 0 is never more than the request read.
    if (response.ok) return ((await response.json()) as { prompt_eval_count?: number }).prompt_eval_count ?? 0;
    return /exceeds the available context size/.test(await response.text()) ? Infinity : undefined;
  } catch (error) {
    if (signal?.aborted) throw error;
    return undefined;
  }
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// Only Anthropic's fetch tool hands the page text back. Google's and OpenAI's tools give addresses only, and a claim
// cannot be checked against a page the verifier cannot read, so those providers get no web tools.
function webTools(choice: ModelChoice) {
  if (choice.provider !== 'anthropic') return undefined;
  return {
    web_search: anthropic.tools.webSearch_20250305({ maxUses: 5 }),
    web_fetch: anthropic.tools.webFetch_20250910({ maxUses: 6, maxContentTokens: 10_000 }),
  };
}

export function openedPages(parts: ReadonlyArray<{ type: string; toolName?: string; output?: unknown }>): OpenedPage[] {
  const pages = new Map<string, OpenedPage>();
  for (const part of parts) {
    if (part.type !== 'tool-result' || part.toolName !== 'web_fetch') continue;
    const fetched = part.output as
      | { type?: string; url?: string; content?: { title?: unknown; source?: { type?: string; data?: unknown } | null } | null }
      | null
      | undefined;
    // A failed fetch has no content, and a PDF comes back as base64 with no text to show a verifier.
    if (fetched?.type !== 'web_fetch_result' || fetched.content?.source?.type !== 'text') continue;
    const title = typeof fetched.content.title === 'string' ? fetched.content.title.trim() : '';
    const page = OpenedPage.safeParse({ url: fetched.url, title: title || fetched.url, text: fetched.content.source.data });
    if (page.success && !pages.has(page.data.url)) pages.set(page.data.url, page.data);
  }
  return [...pages.values()];
}

// Anthropic's server-side fallback answers in the same call; usage.iterations names the model that served it.
function servedByProviderFallback(metadata: unknown): string | undefined {
  const iterations = (metadata as { anthropic?: { iterations?: Array<{ type: string; model?: string }> } })
    ?.anthropic?.iterations;
  return iterations?.find((step) => step.type === 'fallback_message')?.model;
}

// Vercel refuses a function request of about 4.5 MB, its headers included (measured on a preview, 7 Dec 2026).
const HOSTED_LIMIT = 4_400_000;
const HOSTED_PATH = { anthropic: '/api/anthropic', google: '/api/gemini' } as const;

/**
 * Judge mode: the provider's requests go to Knowsis's own /api functions, which check the judge's cookie and add
 * Knowsis's key on the server. The browser sends a placeholder key and no browser-access header.
 */
function hosted(provider: keyof typeof HOSTED_PATH, fetch = globalThis.fetch) {
  return {
    baseURL: `${globalThis.location.origin}${HOSTED_PATH[provider]}`,
    apiKey: 'hosted',
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body;
      if (typeof body === 'string' && (body.length > HOSTED_LIMIT || new TextEncoder().encode(body).length > HOSTED_LIMIT)) {
        throw new GatewayError('too-large', 'This file is too large for judge mode. Try a sample or a smaller PDF, or add your own key in AI connections.', provider);
      }
      const response = await fetch(input, init);
      if (response.status === 401) throw new GatewayError('missing-key', 'Judge mode has ended on this device. Enter the judge code again in AI connections.', provider);
      return response;
    },
  };
}

export function languageModel(choice: ModelChoice, connections: Connections, fetch?: typeof globalThis.fetch): LanguageModel {
  const withFetch = fetch ? { fetch } : {};
  const key = (provider: 'anthropic' | 'google' | 'openai' | 'openrouter') => {
    const connection = connections[provider];
    const apiKey = connection && 'apiKey' in connection ? connection.apiKey : undefined;
    if (!apiKey) {
      throw new GatewayError('missing-key', `Add a ${PROVIDERS[provider]} key in AI connections to use ${describeChoice(choice)}.`, provider);
    }
    return apiKey;
  };
  const isHosted = (provider: keyof typeof HOSTED_PATH) => Boolean(connections[provider] && 'hosted' in connections[provider]);
  switch (choice.provider) {
    case 'anthropic':
      if (isHosted('anthropic')) return createAnthropic(hosted('anthropic', fetch))(choice.model);
      return createAnthropic({
        apiKey: key('anthropic'),
        // The Anthropic API answers browsers only with this header; the key stays in this device's browser.
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
        ...withFetch,
      })(choice.model);
    case 'google':
      return createGoogleGenerativeAI(isHosted('google') ? hosted('google', fetch) : { apiKey: key('google'), ...withFetch })(choice.model);
    case 'openai':
      return createOpenAI({ apiKey: key('openai'), ...withFetch })(choice.model);
    case 'openrouter':
      return createOpenAICompatible({
        name: 'openrouter',
        baseURL: 'https://openrouter.ai/api/v1',
        apiKey: key('openrouter'),
        supportsStructuredOutputs: true,
        ...withFetch,
      })(choice.model);
    case 'local': {
      const baseURL = connections.local?.baseURL;
      if (!baseURL) {
        throw new GatewayError('missing-key', `Add the address of your local model server in AI connections to use ${choice.model}.`, 'local');
      }
      return createOpenAICompatible({ name: 'local', baseURL, supportsStructuredOutputs: true, ...withFetch })(choice.model);
    }
    case 'chatgpt': {
      const baseURL = connections.chatgpt?.baseURL;
      if (!baseURL) throw new GatewayError('missing-key', `Sign in with ChatGPT in AI connections to use ${describeChoice(choice)}.`, 'chatgpt');
      // A request the Companion never answered, told apart from an answer the library could not read; a cancel stays as it is.
      const send: typeof globalThis.fetch = (input, init) =>
        (fetch ?? globalThis.fetch)(input, init).catch((error: unknown) => {
          throw init?.signal?.aborted ? error : new GatewayError('not-running', 'The Knowsis App did not answer. Start the Knowsis App on this computer and try again.', 'chatgpt');
        });
      // The Companion adds the person's token to each request; this placeholder is all the Studio sends in its place.
      return createOpenAI({ baseURL, apiKey: 'chatgpt-plan', fetch: send }).responses(choice.model);
    }
    case 'companion':
      throw new GatewayError('needs-local', `${describeChoice(choice)} runs in the Knowsis App, through the Companion.`, 'companion');
  }
}

function providerOptions(choice: ModelChoice, system?: string) {
  const { effort } = choice;
  switch (choice.provider) {
    case 'chatgpt':
      // OpenAI's terms for plan usage: nothing is stored, and system text arrives as `instructions`, never as an input item.
      return { openai: { store: false, ...(system ? { instructions: system } : {}), ...(effort ? { reasoningEffort: effort } : {}) } };
    case 'anthropic':
      // 'default' lets the API retry a classifier refusal on the Claude model Anthropic recommends for it.
      return { anthropic: { fallbacks: 'default' as const, ...(effort ? { effort } : {}) } };
    case 'google':
      // Gemini 4 models take low, medium and high.
      return effort ? { google: { thinkingConfig: { thinkingLevel: effort === 'low' || effort === 'medium' ? effort : ('high' as const) } } } : {};
    case 'openai':
      return effort ? { openai: { reasoningEffort: effort } } : {};
    default:
      return {};
  }
}

// Models that cannot read a PDF (local servers among them) get each page's text, plus its image when they can see.
// A model the catalogue does not know, and whose server does not say (`sees` undefined), gets single images but PDF text only.
export function toContent(parts: Part[], choice: ModelChoice, sees: boolean | undefined): Exclude<UserContent, string> {
  return parts.flatMap((part): Exclude<UserContent, string> => {
    switch (part.type) {
      case 'text':
        return [{ type: 'text', text: part.text }];
      case 'image':
        if (sees === false && part.needed) throw new GatewayError('unknown', `${describeChoice(choice)} cannot read images. Pick a model that can for this Role.`, choice.provider);
        if (sees === false) return [];
        return [{ type: 'file', data: part.data, mediaType: part.mediaType }];
      case 'video': {
        if (!canRead(choice, 'youtube')) {
          throw new GatewayError('unknown', `${describeChoice(choice)} cannot watch YouTube videos. Pick a Gemini model for the transcriber.`, choice.provider);
        }
        const window = {
          ...(part.start !== undefined ? { startOffset: `${Math.floor(part.start)}s` } : {}),
          ...(part.end !== undefined ? { endOffset: `${Math.ceil(part.end)}s` } : {}),
        };
        // Audio alone is enough to transcribe and costs a fraction of the video frames.
        const videoMetadata = part.audioOnly ? { ...window, contentLayers: ['AUDIO' as const] } : { ...window, fps: 0.5 };
        return [
          {
            type: 'file',
            data: new URL(part.url),
            mediaType: 'video/mp4',
            providerOptions: { google: { videoMetadata, mediaResolution: { level: 'MEDIA_RESOLUTION_LOW' as const } } },
          },
        ];
      }
      case 'pdf': {
        if (canRead(choice, 'pdf')) return [{ type: 'file', data: part.data, mediaType: 'application/pdf', filename: part.name }];
        if (!sees && !part.pages.some((p) => p.text.trim())) throw new GatewayError('unknown', `${part.name} is scanned, with no text, and ${describeChoice(choice)} cannot read images. Pick a model that can for this Role.`, choice.provider);
        return part.pages.flatMap((p) => [
          { type: 'text' as const, text: `--- ${part.name}, PDF page ${p.page} ---\n${p.text.trim() || '(no text layer)'}` },
          ...(sees && p.image ? [{ type: 'file' as const, data: p.image, mediaType: 'image/jpeg' }] : []),
        ]);
      }
    }
  });
}

const BILLING: Partial<Record<ProviderId, string>> = {
  anthropic: 'console.anthropic.com/settings/billing',
  google: 'aistudio.google.com/usage',
  openai: 'platform.openai.com/settings/organization/billing',
  openrouter: 'openrouter.ai/settings/credits',
};

/** The provider's reply behind an error, which the AI SDK wraps once it has retried. */
function apiErrorOf(error: unknown): APICallError | undefined {
  const last = (error as { lastError?: unknown })?.lastError;
  return APICallError.isInstance(error) ? error : APICallError.isInstance(last) ? last : undefined;
}

/** The Companion answers a ChatGPT-plan request that failed with a plain sentence in `detail`; that sentence is what the person reads. */
function explainPlan(apiError: APICallError, status: number, choice: ModelChoice): GatewayError {
  let said: unknown;
  try {
    said = (JSON.parse(apiError.responseBody ?? '') as { detail?: unknown }).detail;
  } catch {
    // Not the Companion's JSON: the provider library's own words stand in.
  }
  // FastAPI's own 404 is a Companion from before the plan's routes; OpenAI's is a model the plan does not serve.
  const message =
    status === 404 && (typeof said !== 'string' || said === 'Not Found')
      ? `ChatGPT has no model called ${choice.model} for this plan, or this Knowsis App cannot send requests to it yet. Pick another model for this Role, or update the Knowsis App.`
      : typeof said === 'string' && said ? said : apiError.message;
  const problem =
    status === 401 ? 'missing-key' : status === 403 ? 'bad-key' : status === 413 ? 'too-large' : status === 429 ? 'no-credit' : status === 404 ? 'no-model' : status >= 500 ? 'provider-down' : 'unknown';
  return new GatewayError(problem, message, 'chatgpt');
}

/** Turns a provider or network failure into a plain-language GatewayError. Never includes the key. */
export function explain(error: unknown, choice: ModelChoice): GatewayError {
  if (error instanceof GatewayError) return error;
  const { provider } = choice;
  const name = PROVIDERS[provider];
  const apiError = apiErrorOf(error);
  if (provider === 'chatgpt' && apiError?.statusCode && apiError.statusCode >= 400) return explainPlan(apiError, apiError.statusCode, choice);
  // A plan request the Companion did not answer is `not-running` already (languageModel); anything else but a cancel is an answer.
  if (provider === 'chatgpt') {
    return (error as { name?: unknown } | undefined)?.name === 'AbortError'
      ? new GatewayError('unknown', 'The request to the ChatGPT plan was cancelled before it finished.', provider)
      : new GatewayError('bad-output', 'The Knowsis App returned an answer Knowsis could not read. Try again, or pick another model for this Role.', provider);
  }
  // A failed fetch (server down, blocked by the browser, no internet) has no HTTP status.
  if (!apiError || apiError.statusCode == null) {
    if (provider === 'local') {
      return new GatewayError(
        'not-running',
        'No model server answered at that address. Start Ollama or LM Studio, and allow this page to reach it (for Ollama, set OLLAMA_ORIGINS).',
        provider,
      );
    }
    return new GatewayError('offline', `Could not reach ${name}. Check your internet connection and try again.`, provider);
  }
  const status = apiError.statusCode;
  // A server on the person's own computer says what to fix: a model not pulled, too little memory.
  if (provider === 'local') {
    return new GatewayError(status === 404 ? 'no-model' : status >= 500 ? 'provider-down' : 'unknown', `The model server on your computer refused ${choice.model}: ${apiError.message}`, provider);
  }
  const body = (apiError.responseBody ?? '').toLowerCase();
  const billing = BILLING[provider] ? ` Add credit at ${BILLING[provider]}.` : '';
  // Before the words for an empty account: Gemini says "billing" on every limit, even one that clears in seconds.
  if (status === 429) {
    const spent = SPENT.test(body);
    return new GatewayError(
      spent ? 'no-credit' : 'rate-limit',
      spent ? `This ${name} key has used up its quota for now.${billing}` : `${name} is limiting requests right now. Wait a minute and try again.`,
      provider,
    );
  }
  if (status === 402 || body.includes('credit balance') || body.includes('insufficient_quota') || body.includes('billing')) {
    return new GatewayError('no-credit', `${name} says this account has no credit left.${billing}`, provider);
  }
  if (status === 401 || status === 403 || body.includes('api key not valid') || body.includes('api_key_invalid') || body.includes('invalid x-api-key')) {
    return new GatewayError('bad-key', `${name} did not accept this key. Copy the whole key again and save it.`, provider);
  }
  if (status === 404) {
    return new GatewayError('no-model', `${name} has no model called ${choice.model} for this key. Pick another model for this Role.`, provider);
  }
  if (status >= 500) {
    return new GatewayError('provider-down', `${name} is busy or having problems (error ${status}). Try again in a few minutes.`, provider);
  }
  return new GatewayError('unknown', `${name} returned an error (${status}).`, provider);
}
