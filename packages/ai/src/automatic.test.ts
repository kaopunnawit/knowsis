import { Role } from '@knowsis/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MODELS, type ModelChoice, type ModelInfo, PRESETS, ProviderId, type Roles, familyOf, findModel } from './catalog.ts';
import { SAME_FAMILY_WARNING, automaticRoles } from './automatic.ts';
import { createGateway } from './gateway.ts';

type Provider = ProviderId;
/** Every catalogued local model, as a server that has pulled them all lists them. */
const LOCAL = MODELS.filter((m) => m.provider === 'local').map((m) => m.id);
const auto = (connected: ReadonlySet<Provider>) => automaticRoles(connected, { localModels: LOCAL });

/** What a Role needs, read from the catalog: the transcriber hears audio, vision and the verifier read images, the Companion only transcribes. */
const fits = (m: ModelInfo, role: Role) =>
  role === 'transcriber' ? m.inputs.includes('audio') : m.provider !== 'companion' && ((role !== 'vision' && role !== 'verifier') || m.inputs.includes('image'));
/** The Roles whose requests need no image or audio read: the only ones a model Knowsis does not know may fill. */
const TEXT = ['planner', 'writer', 'coder', 'fast'] as const;
const readsEnough = (c: ModelChoice, role: Role) => {
  const known = findModel(c);
  return known ? fits(known, role) : (TEXT as readonly Role[]).includes(role);
};
/** The catalogued models the connected providers offer for a Role. */
const offered = (connected: ReadonlySet<Provider>, role: Role) => MODELS.filter((m) => connected.has(m.provider) && fits(m, role));

/** Every subset of the provider list, the empty set included. */
function subsets(providers: readonly Provider[]): Set<Provider>[] {
  return providers.reduce<Set<Provider>[]>((all, p) => all.flatMap((s) => [s, new Set([...s, p])]), [new Set()]);
}
const COMBINATIONS = subsets(ProviderId.options);
/** The providers Automatic runs on, in the order it picks the main one. The plan is first, but the table lists no plan model. */
const MAIN = ['anthropic', 'openai', 'google', 'openrouter', 'local'] as const;
const name = (s: ReadonlySet<Provider>) => `{${[...s].join(', ') || 'nothing'}}`;
const choose = (...p: Provider[]) => auto(new Set(p));
const model = (a: ReturnType<typeof choose>, role: Role) => a.roles[role]?.model;
const missing = (a: ReturnType<typeof choose>) => (a.complete ? [] : a.missing);

describe('automaticRoles: every combination of connected providers', () => {
  it('covers 2^n combinations of the provider list', () => {
    expect(COMBINATIONS).toHaveLength(2 ** ProviderId.options.length);
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: every chosen model is connected, catalogued and fit for its Role', (_n, connected) => {
    const { roles } = auto(connected);
    for (const role of Role.options) {
      const choice = roles[role];
      if (!choice) continue;
      expect(connected.has(choice.provider), role).toBe(true);
      expect(findModel(choice), role).toBeDefined();
      expect(fits(findModel(choice)!, role), role).toBe(true);
    }
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: a Role is missing only when no connected provider offers a model for it, named once in Role order', (_n, connected) => {
    const result = auto(connected);
    const unfillable = Role.options.filter((r) => offered(connected, r).length === 0);
    expect(new Set(Role.options.filter((r) => !result.roles[r]))).toEqual(new Set(unfillable));
    expect(missing(result)).toEqual(unfillable);
    expect(result.complete).toBe(unfillable.length === 0);
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: the result survives a JSON round trip, as the Studio stores it', (_n, connected) => {
    const result = auto(connected);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: writer and planner run on one provider: Claude, else OpenAI, Gemini, OpenRouter, then the computer', (_n, connected) => {
    const result = auto(connected);
    const offers = offered(connected, 'writer');
    const main = MAIN.find((p) => offers.some((m) => m.provider === p));
    for (const role of ['writer', 'planner'] as const) expect(result.roles[role]?.provider, role).toBe(main);
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: a Role comes from another provider only when the main provider offers no model for it', (_n, connected) => {
    const { roles } = auto(connected);
    const main = roles.writer?.provider;
    for (const role of Role.options) {
      if (!roles[role] || roles[role].provider === main) continue;
      expect(offered(connected, role).some((m) => m.provider === main), role).toBe(false);
    }
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: the verifier stays on the writer’s provider, and is another family only when that provider offers one, else the warning', (_n, connected) => {
    const result = auto(connected);
    const { writer, verifier } = result.roles;
    const own = writer ? offered(connected, 'verifier').filter((m) => m.provider === writer.provider) : [];
    const another = !!writer && own.some((m) => m.family !== familyOf(writer));
    if (own.length) expect(verifier?.provider).toBe(writer!.provider);
    if (another) expect(familyOf(verifier!)).not.toBe(familyOf(writer!));
    expect(result.sameFamily).toBe(!!writer && !!own.length && !another);
    if (result.sameFamily) expect(result.warning).toBe(SAME_FAMILY_WARNING);
    else expect('warning' in result).toBe(false);
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: a main provider the person names runs the planner and writer, and the verifier when it can check', (_n, connected) => {
    for (const main of MAIN.filter((p) => offered(connected, 'writer').some((m) => m.provider === p))) {
      const { roles } = automaticRoles(connected, { localModels: LOCAL, main });
      for (const role of ['planner', 'writer'] as const) expect(roles[role]?.provider, `${main} ${role}`).toBe(main);
      if (offered(connected, 'verifier').some((m) => m.provider === main)) expect(roles.verifier?.provider, `${main} verifier`).toBe(main);
    }
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: each Role falls back to another family whenever one is offered', (_n, connected) => {
    const { roles, fallbacks } = auto(connected);
    for (const role of Role.options) {
      // The verifier's fallback is never the writer's family either (ADR 0004), and the gateway calls no Companion model.
      const avoid = new Set([roles[role], role === 'verifier' ? roles.writer : undefined].flatMap((c) => (c ? [familyOf(c)] : [])));
      const others = roles[role] ? offered(connected, role).filter((m) => m.provider !== 'companion' && !avoid.has(m.family)) : [];
      const fallback = fallbacks[role];
      expect(!!fallback, role).toBe(others.length > 0);
      if (!fallback) continue;
      expect(others.some((m) => m.provider === fallback.provider && m.id === fallback.model), role).toBe(true);
    }
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))("%s: the verifier's fallback is not a writing fallback's family while a family outside the writing Roles and their fallbacks is offered", (_n, connected) => {
    const { roles, fallbacks } = auto(connected);
    const writing = [fallbacks.planner, fallbacks.writer].flatMap((c) => (c ? [familyOf(c)] : []));
    const taken = new Set([roles.verifier, roles.writer, roles.planner].flatMap((c) => (c ? [familyOf(c)] : [])).concat(writing));
    if (!offered(connected, 'verifier').some((m) => m.provider !== 'companion' && !taken.has(m.family))) return;
    expect(writing).not.toContain(familyOf(fallbacks.verifier!));
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))("%s: a Role's next models are the other models its own provider offers for it, each once", (_n, connected) => {
    const { roles, spares } = auto(connected);
    for (const role of Role.options) {
      const own = roles[role];
      const next = spares[role] ?? [];
      const expected = own && own.provider !== 'companion' ? offered(connected, role).filter((m) => m.provider === own.provider && m.id !== own.model) : [];
      expect(new Set(next.map((c) => `${c.provider}:${c.model}`)), role).toEqual(new Set(expected.map((m) => `${m.provider}:${m.id}`)));
      expect(next, role).toHaveLength(expected.length);
    }
  });

  it.each(COMBINATIONS.map((s) => [name(s), s] as const))('%s: the transcriber is Gemini, else the Companion', (_n, connected) => {
    const { transcriber } = auto(connected).roles;
    if (connected.has('google')) expect(transcriber?.provider).toBe('google');
    else if (connected.has('companion')) expect(transcriber?.provider).toBe('companion');
    else expect(transcriber).toBeUndefined();
  });
});

describe('automaticRoles: named cases', () => {
  it('nothing connected: every Role is missing', () => {
    const r = choose();
    expect(r.complete).toBe(false);
    expect(r.roles).toEqual({});
    expect(missing(r)).toEqual(Role.options);
  });

  it('Claude only: Claude writes and checks, with the warning; nothing hears audio', () => {
    const r = choose('anthropic');
    expect(model(r, 'writer')).toBe('claude-sonnet-5-5');
    expect(model(r, 'fast')).toBe('claude-haiku-5-5');
    expect(model(r, 'verifier')).toBe('claude-sonnet-5-5');
    expect(r.sameFamily).toBe(true);
    expect(r.roles.transcriber).toBeUndefined();
    expect(missing(r)).toEqual(['transcriber']);
  });

  it('Claude and Gemini: Claude writes and checks, with the warning; Gemini only transcribes', () => {
    const r = choose('anthropic', 'google');
    for (const role of Role.options) expect(r.roles[role]?.provider, role).toBe(role === 'transcriber' ? 'google' : 'anthropic');
    expect(model(r, 'writer')).toBe('claude-sonnet-5-5');
    expect(model(r, 'verifier')).toBe('claude-sonnet-5-5');
    expect(model(r, 'transcriber')).toBe('gemini-4-hydrogen');
    expect(r.sameFamily).toBe(true);
    expect(r.complete).toBe(true);
  });

  it('Claude and Gemini, Gemini picked as the main provider: Gemini does every Role', () => {
    const r = automaticRoles(new Set<Provider>(['anthropic', 'google']), { main: 'google' });
    for (const role of Role.options) expect(r.roles[role]?.provider, role).toBe('google');
    expect(r.sameFamily).toBe(true);
    expect(r.complete).toBe(true);
  });

  it('a main provider that is not connected, or is the Companion, changes nothing', () => {
    const keys = new Set<Provider>(['anthropic', 'google']);
    for (const main of ['openai', 'chatgpt', 'local', 'companion'] as const) expect(automaticRoles(keys, { main }), main).toEqual(automaticRoles(keys));
  });

  it('names the providers it can run on, in its own order, and the one it does run on', () => {
    const keys = new Set<Provider>(['google', 'anthropic', 'companion']);
    // The Companion only transcribes, so it is never one to run on.
    expect(automaticRoles(keys)).toMatchObject({ mains: ['anthropic', 'google'], main: 'anthropic' });
    expect(automaticRoles(keys, { main: 'google' })).toMatchObject({ mains: ['anthropic', 'google'], main: 'google' });
    // A main provider that cannot write, or is not connected, runs nothing: the first of the order does.
    expect(automaticRoles(keys, { main: 'local' })).toMatchObject({ mains: ['anthropic', 'google'], main: 'anthropic' });
    expect(automaticRoles(keys, { main: 'companion' })).toMatchObject({ main: 'anthropic' });
    expect(automaticRoles(new Set<Provider>())).toMatchObject({ mains: [], main: undefined });
  });

  it('counts the plan and a model server when they list any model, known to Knowsis or not, and not before', () => {
    const both = new Set<Provider>(['chatgpt', 'local', 'anthropic']);
    expect(automaticRoles(both, { planModels: [], localModels: [] }).mains).toEqual(['anthropic']);
    expect(automaticRoles(both, { planModels: ['a-model-of-tomorrow'], localModels: ['phi4:14b'] }).mains).toEqual(['chatgpt', 'anthropic', 'local']);
    expect(automaticRoles(both, { planModels: ['gpt-6-luna'], localModels: ['gpt-oss:20b'] }).mains).toEqual(['chatgpt', 'anthropic', 'local']);
  });

  it('OpenRouter named as the main provider, with a Gemini key too: what a model refuses is answered by another family on OpenRouter, before the Gemini key', () => {
    const r = automaticRoles(new Set<Provider>(['openrouter', 'google']), { main: 'openrouter' });
    expect(r.roles.writer).toMatchObject({ provider: 'openrouter' });
    expect(r.roles.verifier).toMatchObject({ provider: 'openrouter' });
    for (const role of ['planner', 'writer', 'verifier'] as const) {
      const fallback = r.fallbacks[role]!;
      expect(familyOf(fallback), role).not.toBe(familyOf(r.roles[role]!));
      expect(fallback.provider, role).toBe('openrouter');
    }
  });

  it('Claude, GPT and Gemini keys, Gemini named as the main provider: Gemini writes, and Claude, then GPT, answer what it refuses', () => {
    const r = automaticRoles(new Set<Provider>(['anthropic', 'openai', 'google']), { main: 'google' });
    for (const role of ['planner', 'writer'] as const) expect(r.fallbacks[role], role).toMatchObject({ provider: 'anthropic' });
    expect(r.fallbacks.verifier).toMatchObject({ provider: 'openai' });
    for (const role of ['planner', 'writer', 'verifier'] as const) expect(familyOf(r.fallbacks[role]!), role).not.toBe('gemini');
  });

  it('Claude and Gemini: Gemini answers what Claude refuses, as in Balanced, and what Claude refuses as the verifier', () => {
    const r = choose('anthropic', 'google');
    expect(r.fallbacks.writer).toEqual({ provider: 'google', model: 'gemini-4-neon' });
    expect(r.fallbacks.planner).toEqual({ provider: 'google', model: 'gemini-4-neon' });
    expect(r.fallbacks.verifier).toMatchObject({ provider: 'google' });
  });

  it('Claude, GPT and Gemini: the verifier falls back to the third family', () => {
    const r = choose('anthropic', 'openai', 'google');
    expect(familyOf(r.fallbacks.verifier!)).toBe('gemini');
  });

  it('OpenRouter alone: GPT checks, so Gemini writes what Claude refuses', () => {
    const r = choose('openrouter');
    expect(familyOf(r.roles.verifier!)).toBe('gpt');
    expect(familyOf(r.fallbacks.writer!)).toBe('gemini');
    expect(familyOf(r.fallbacks.planner!)).toBe('gemini');
  });

  it('Claude, GPT and Gemini: Claude checks Claude, and GPT answers what Claude refuses', () => {
    const r = choose('anthropic', 'openai', 'google');
    expect(familyOf(r.roles.verifier!)).toBe('claude');
    expect(familyOf(r.fallbacks.writer!)).toBe('gpt');
    expect(familyOf(r.fallbacks.planner!)).toBe('gpt');
  });

  it('OpenRouter and a model on your computer: Gemini writes what Claude refuses, so the verifier falls back to gemma, not Gemini', () => {
    const r = choose('openrouter', 'local');
    expect(familyOf(r.fallbacks.writer!)).toBe('gemini');
    expect(r.fallbacks.verifier).toEqual({ provider: 'local', model: 'gemma4:12b' });
  });

  it('Claude only: nothing to fall back to', () => {
    expect(choose('anthropic').fallbacks).toEqual({});
  });

  it('Claude and GPT: Claude checks Claude, and the OpenAI key is only a fallback', () => {
    const r = choose('anthropic', 'openai');
    expect(r.roles.verifier?.provider).toBe('anthropic');
    expect(r.sameFamily).toBe(true);
    expect(r.fallbacks.writer?.provider).toBe('openai');
  });

  it('GPT and Gemini: GPT writes and checks; Gemini transcribes', () => {
    const r = choose('openai', 'google');
    expect(model(r, 'writer')).toBe('gpt-6.2-sol');
    expect(model(r, 'verifier')).toBe('gpt-6.2-sol');
    expect(model(r, 'transcriber')).toBe('gemini-4-hydrogen');
  });

  it('Gemini only: Gemini writes and checks, with the warning', () => {
    const r = choose('google');
    expect(model(r, 'writer')).toBe('gemini-4-neon');
    expect(r.sameFamily).toBe(true);
    expect(r.complete).toBe(true);
  });

  it('the Companion alone only transcribes', () => {
    const r = choose('companion');
    expect(model(r, 'transcriber')).toBe('whisper-large-v3');
    expect(missing(r)).toEqual(['planner', 'writer', 'verifier', 'vision', 'coder', 'fast']);
  });

  it('a model on your computer alone: open models of two families, no warning, no transcriber', () => {
    const r = choose('local');
    expect(model(r, 'writer')).toBe('gpt-oss:20b');
    expect(model(r, 'verifier')).toBe('gemma4:12b');
    expect(r.sameFamily).toBe(false);
    expect(missing(r)).toEqual(['transcriber']);
  });

  it('OpenRouter alone: Claude writes and GPT checks through it; nothing hears audio', () => {
    const r = choose('openrouter');
    expect(r.roles.writer).toEqual({ provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' });
    expect(r.roles.verifier).toEqual({ provider: 'openrouter', model: 'openai/gpt-6.2-sol' });
    expect(r.sameFamily).toBe(false);
    expect(missing(r)).toEqual(['transcriber']);
  });

  it('Claude and OpenRouter: the Anthropic key writes and checks, with the warning; OpenRouter is not used', () => {
    const r = choose('anthropic', 'openrouter');
    expect(r.roles.writer).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
    expect(r.roles.verifier).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
    expect(r.sameFamily).toBe(true);
  });

  it('Gemini and OpenRouter: Gemini writes and checks, with the warning, and transcribes', () => {
    const r = choose('google', 'openrouter');
    expect(r.roles.writer).toEqual({ provider: 'google', model: 'gemini-4-neon' });
    expect(r.roles.verifier?.provider).toBe('google');
    expect(model(r, 'transcriber')).toBe('gemini-4-hydrogen');
    expect(r.sameFamily).toBe(true);
    expect(r.complete).toBe(true);
  });

  it('GPT and OpenRouter: the OpenAI key writes and checks, with the warning', () => {
    const r = choose('openai', 'openrouter');
    expect(r.roles.writer).toMatchObject({ provider: 'openai', model: 'gpt-6.2-sol' });
    expect(r.roles.verifier).toMatchObject({ provider: 'openai', model: 'gpt-6.2-sol' });
    expect(r.sameFamily).toBe(true);
  });

  it('every provider, no plan model listed: Claude does what it can, Gemini transcribes, the check is Claude’s own', () => {
    const r = auto(new Set(ProviderId.options));
    for (const role of Role.options) expect(r.roles[role]?.provider, role).toBe(role === 'transcriber' ? 'google' : 'anthropic');
    expect(r.sameFamily).toBe(true);
    expect(r.complete).toBe(true);
  });
});

describe('automaticRoles: a model on your computer only when the server has it', () => {
  const named = (a: ReturnType<typeof choose>) => [...Object.values(a.roles), ...Object.values(a.fallbacks)];
  const lists: Array<[string, readonly string[] | undefined]> = [
    ['no list', undefined],
    ['an empty list', []],
    ...LOCAL.map((id): [string, string[]] => [id, [id]]),
    ['untagged and uncatalogued names', ['gemma4', 'gemma4:latest', 'llama3.2:3b']],
  ];

  it.each(lists)('%s: no combination names a local model outside the list', (_n, localModels) => {
    for (const connected of COMBINATIONS) {
      const result = automaticRoles(connected, localModels ? { localModels } : {});
      for (const c of named(result).filter((c) => c.provider === 'local')) expect(localModels ?? [], name(connected)).toContain(c.model);
    }
  });

  it.each(lists)('%s: in every combination each Role, fallback and next model reads what its Role needs, and one Knowsis does not know fills only a Role that sends text', (_n, localModels) => {
    for (const connected of COMBINATIONS) {
      const { roles, fallbacks, spares } = automaticRoles(connected, localModels ? { localModels } : {});
      for (const role of Role.options) {
        for (const c of [roles[role], fallbacks[role], ...(spares[role] ?? [])]) if (c) expect(readsEnough(c, role), `${name(connected)} ${role} ${c.model}`).toBe(true);
      }
    }
  });

  it('a server that lists only models Knowsis does not know: the first it lists plans, writes, codes and does small jobs, and none checks or reads images', () => {
    const r = automaticRoles(new Set(['local']), { localModels: ['llama3.2:3b', 'phi4:14b'] });
    for (const role of TEXT) expect(r.roles[role], role).toEqual({ provider: 'local', model: 'llama3.2:3b' });
    expect(r.spares.writer).toEqual([{ provider: 'local', model: 'phi4:14b' }]);
    expect(missing(r)).toEqual(['verifier', 'transcriber', 'vision']);
  });

  it('a server with a model Knowsis knows after one it does not: the known one writes, and the other is next', () => {
    const r = automaticRoles(new Set(['local']), { localModels: ['phi4:14b', 'gpt-oss:20b'] });
    expect(r.roles.writer).toEqual({ provider: 'local', model: 'gpt-oss:20b' });
    expect(r.spares.writer).toEqual([{ provider: 'local', model: 'phi4:14b' }]);
  });

  const cloud = ['anthropic', 'google', 'openai'] as const;
  const withGptOss = cloud.flatMap((p) => [[p, new Set<Provider>([p, 'local'])], [p, new Set<Provider>([p, 'local', 'companion'])]] as const);
  it.each(withGptOss.map(([p, s]) => [name(s), p, s] as const))('%s and a server with only gpt-oss: gpt-oss reads no images, so %s checks itself, with the warning', (_n, provider, connected) => {
    const r = automaticRoles(connected, { localModels: ['gpt-oss:20b'] });
    expect(r.roles.writer?.provider).toBe(provider);
    expect(r.roles.verifier?.provider).toBe(provider);
    expect(r.sameFamily).toBe(true);
    if (r.sameFamily) expect(r.warning).toBe(SAME_FAMILY_WARNING);
    expect(new Set(named(r).filter((c) => c.provider === 'local').map((c) => c.model))).toEqual(new Set(['gpt-oss:20b']));
  });

  it('a server with only gpt-oss alone: gpt-oss writes, and the verifier is missing', () => {
    const r = automaticRoles(new Set(['local']), { localModels: ['gpt-oss:20b'] });
    expect(r.roles.writer).toEqual({ provider: 'local', model: 'gpt-oss:20b' });
    expect(r.roles.verifier).toBeUndefined();
    expect(missing(r)).toEqual(['verifier', 'transcriber', 'vision']);
  });

  it('Claude and a server with no models: Claude checks itself, with the warning', () => {
    const r = automaticRoles(new Set(['anthropic', 'local']), { localModels: [] });
    expect(r.roles.verifier?.provider).toBe('anthropic');
    expect(r.sameFamily).toBe(true);
    if (r.sameFamily) expect(r.warning).toBe(SAME_FAMILY_WARNING);
  });

  it('a server with the three catalogued models gives the Fully local Preset; the transcriber needs the Companion', () => {
    const { transcriber, ...rest } = PRESETS.find((p) => p.id === 'local')!.roles;
    expect(choose('local').roles).toEqual(rest);
    expect(choose('local', 'companion').roles).toEqual({ ...rest, transcriber });
  });
});

describe('automaticRoles: the result drives the gateway as it is', () => {
  const Topic = z.object({ title: z.string() });
  const ask = (role: Role) => ({ role, task: 'test', schema: Topic, system: 'Plan the topic.', content: [{ type: 'text' as const, text: 'Slides 1–3' }] });
  const claudeRefusal = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'bio', explanation: 'Declined.' }, usage: { input_tokens: 10, output_tokens: 5 } };
  const geminiAnswer = { candidates: [{ content: { role: 'model', parts: [{ text: '{"title":"Heme"}' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } };

  it('Claude and Gemini: a request Claude refuses is answered by the fallback, whether Claude writes or checks', async () => {
    const r = choose('anthropic', 'google');
    if (!r.complete) throw new Error('expected every Role filled');
    const hosts: string[] = [];
    const fetch = (async (input: RequestInfo | URL) => {
      const host = new URL(input instanceof Request ? input.url : String(input)).host;
      hosts.push(host);
      return new Response(JSON.stringify(host === 'api.anthropic.com' ? claudeRefusal : geminiAnswer), { headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    const gateway = createGateway({ connections: { anthropic: { apiKey: 'sk-ant-test' }, google: { apiKey: 'AIza-test' } }, roles: r.roles, fallbacks: r.fallbacks, fetch });

    const written = await gateway.generate(ask('writer'));
    expect(written.data).toEqual({ title: 'Heme' });
    expect(written.model).toEqual(r.fallbacks.writer);
    expect(written.fellBack).toEqual({ from: r.roles.writer, by: 'knowsis' });
    expect(hosts).toEqual(['api.anthropic.com', 'generativelanguage.googleapis.com']);

    // Claude checks too, and refuses here as well, so the verifier's fallback answers.
    const checked = await gateway.generate(ask('verifier'));
    expect(checked.model).toEqual(r.fallbacks.verifier);
    expect(checked.fellBack).toEqual({ from: r.roles.verifier, by: 'knowsis' });
    expect(hosts.at(-1)).toBe('generativelanguage.googleapis.com');
  });

  const HOSTS: Record<string, Provider> = { 'api.anthropic.com': 'anthropic', 'generativelanguage.googleapis.com': 'google', 'api.openai.com': 'openai', 'openrouter.ai': 'openrouter', 'localhost:11434': 'local' };
  const text = '{"title":"Heme"}';
  /** A provider's answer, or its refusal, in the shape of its own API. */
  function reply(provider: Provider, refuse: boolean): unknown {
    if (provider === 'anthropic') return { id: 'm', type: 'message', role: 'assistant', model: 'm', content: refuse ? [] : [{ type: 'text', text }], stop_reason: refuse ? 'refusal' : 'end_turn', stop_details: refuse ? { type: 'refusal', category: 'bio', explanation: 'Declined.' } : null, usage: { input_tokens: 10, output_tokens: 5 } };
    if (provider === 'google') return { candidates: [{ content: { role: 'model', parts: refuse ? [] : [{ text }] }, finishReason: refuse ? 'SAFETY' : 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } };
    if (provider === 'openai') return { id: 'r', object: 'response', created_at: 1, model: 'm', status: refuse ? 'incomplete' : 'completed', ...(refuse ? { incomplete_details: { reason: 'content_filter' } } : {}), output: refuse ? [] : [{ type: 'message', id: 'm1', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 } };
    return { id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: refuse ? null : text }, finish_reason: refuse ? 'content_filter' : 'stop' }], usage: { prompt_tokens: 500, completion_tokens: 1, total_tokens: 501 } };
  }

  /** Asks the writing Role, then the verifier; the refusing Role's model declines. Returns the families that answered. */
  async function answeredBy(connected: ReadonlySet<Provider>, writes: 'planner' | 'writer', refuser: Role) {
    const r = auto(connected);
    let refuse = false;
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    const fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const provider = HOSTS[url.host]!;
      // Ollama's own endpoints: no model loaded, so no context to measure a prompt against.
      if (provider === 'local' && url.pathname.startsWith('/api/')) return json({ models: [] });
      const body = reply(provider, refuse);
      refuse = false;
      return json(body);
    }) as typeof globalThis.fetch;
    const connections = Object.fromEntries([...connected].flatMap((p) => (p === 'companion' ? [] : [[p, p === 'local' ? { baseURL: 'http://localhost:11434/v1' } : { apiKey: 'test' }]])));
    const gateway = createGateway({ connections, roles: r.roles as Roles, fallbacks: r.fallbacks, fetch });
    const family = async (role: Role) => {
      refuse = role === refuser;
      return familyOf((await gateway.generate(ask(role))).model);
    };
    return { wrote: await family(writes), checked: await family('verifier') };
  }

  it('the ChatGPT plan and a Claude key: a page the plan’s writer answers in the wrong shape twice is answered by the plan’s next model, never by the key', async () => {
    const r = automaticRoles(new Set<Provider>(['chatgpt', 'anthropic']), { planModels: ['gpt-6.2-sol', 'gpt-6-luna'] });
    const asked: string[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const model = url.host === 'api.anthropic.com' ? 'claude' : (JSON.parse(String(init?.body)) as { model: string }).model;
      asked.push(model);
      // GPT-6.2 Sol's answer stops short of the schema; the others answer whole.
      const body = JSON.stringify(reply('openai', false)).replace('Heme\\"}', model === 'gpt-6.2-sol' ? '' : 'Heme\\"}');
      return new Response(body, { headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    const connections = { anthropic: { apiKey: 'test' }, chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } };
    const gateway = createGateway({ connections, roles: r.roles, fallbacks: r.fallbacks, spares: r.spares, fetch });

    const answer = await gateway.generate(ask('writer'));
    expect(answer.model).toEqual({ provider: 'chatgpt', model: 'gpt-6-luna' });
    expect(asked).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol', 'gpt-6-luna']);
  });

  it.each(COMBINATIONS.filter((s) => offered(s, 'writer').length > 0).map((s) => [name(s), s] as const))(
    "%s: a check whose model answers in the wrong shape never moves to the writer's or the planner's family, and writing moves to the check's family last",
    async (_n, connected) => {
      const r = auto(connected);
      for (const role of ['verifier', 'writer', 'planner'] as const) {
        const own = r.roles[role];
        if (!own || !r.spares[role]) continue;
        const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ models: [] }), { headers: { 'content-type': 'application/json' } });
          const model = /models\/([^:]+):/.exec(url.pathname)?.[1] ?? (JSON.parse(String(init?.body)) as { model: string }).model;
          const body = JSON.stringify(reply(HOSTS[url.host]!, false));
          return new Response(model === own.model ? body.replace('Heme\\"}', '') : body, { headers: { 'content-type': 'application/json' } });
        }) as typeof globalThis.fetch;
        const connections = Object.fromEntries([...connected].flatMap((p) => (p === 'companion' ? [] : [[p, p === 'local' ? { baseURL: 'http://localhost:11434/v1' } : { apiKey: 'test' }]])));
        const answered = await createGateway({ connections, roles: r.roles, spares: r.spares, fetch }).generate(ask(role)).then((a) => familyOf(a.model), () => undefined);
        if (role === 'verifier') {
          const writing = [r.roles.writer, r.roles.planner].flatMap((c) => (c && familyOf(c) !== familyOf(own) ? [familyOf(c)] : []));
          expect(writing, name(connected)).not.toContain(answered);
        } else if (answered === familyOf(r.roles.verifier!) && answered !== familyOf(own)) {
          expect(r.spares[role]!.slice(0, 2).every((c) => [familyOf(own), familyOf(r.roles.verifier!)].includes(familyOf(c))), `${name(connected)} ${role}`).toBe(true);
        }
      }
    },
  );

  const refusals = COMBINATIONS.filter((s) => offered(s, 'writer').length > 0).flatMap((s) => (['planner', 'writer', 'verifier'] as const).map((refuser) => [name(s), refuser, s] as const));

  it.each(refusals)('%s, the %s refuses: another family answers, and checks come from a family that did not write whenever one is spare', async (_n, refuser, connected) => {
    const { roles } = auto(connected);
    const outcome = answeredBy(connected, refuser === 'planner' ? 'planner' : 'writer', refuser);
    // A fallback is another family than its Role's; the verifier's is never the writer's either (ADR 0004). Read from the catalog.
    const avoid = new Set([roles[refuser], refuser === 'verifier' ? roles.writer : undefined].flatMap((c) => (c ? [familyOf(c)] : [])));
    const others = new Set(offered(connected, refuser).filter((m) => m.provider !== 'companion' && !avoid.has(m.family)).map((m) => m.family));
    if (!others.size) return expect(outcome).rejects.toMatchObject({ problem: 'refused' });
    const { wrote, checked } = await outcome;
    // A refused writer's fallback is not the verifier's family while a third family is offered; a refused verifier is never answered by the writer's.
    expect(wrote !== checked).toBe(refuser === 'verifier' || [...others].some((f) => f !== familyOf(roles.verifier!)));
  });
});

describe('automaticRoles: the ChatGPT plan', () => {
  const openai = (role: Role) => MODELS.find((m) => m.provider === 'openai' && fits(m, role));
  const listed = MODELS.filter((m) => m.provider === 'openai').map((m) => m.id);
  const named = (a: ReturnType<typeof automaticRoles>) => [...Object.values(a.roles), ...Object.values(a.fallbacks)];

  it('fills a Role only with a model the plan listed, and names none before it has listed any', () => {
    expect(named(automaticRoles(new Set<Provider>(['chatgpt'])))).toEqual([]);
    const one = automaticRoles(new Set<Provider>(['chatgpt']), { planModels: ['gpt-6-luna', 'a-model-of-tomorrow'] });
    expect(one.roles.writer).toEqual({ provider: 'chatgpt', model: 'gpt-6-luna' });
    for (const choice of named(one)) expect(choice).toMatchObject({ provider: 'chatgpt', model: 'gpt-6-luna' });
  });

  it('fills what an OpenAI key would, and nothing the plan cannot do', () => {
    const plan = automaticRoles(new Set<Provider>(['chatgpt']), { planModels: listed });
    for (const role of Role.options) expect(Boolean(plan.roles[role]), role).toBe(Boolean(openai(role)));
    expect(plan).toMatchObject({ sameFamily: true });
  });

  it('does not tell a person who has only the plan to add a key', () => {
    const plan = automaticRoles(new Set<Provider>(['chatgpt']), { planModels: listed });
    if (!plan.sameFamily) throw new Error('expected the check to share the writer’s family');
    expect(plan.warning).toBe(SAME_FAMILY_WARNING);
    expect(plan.warning).not.toMatch(/key/i);
  });

  const withPlan = (...keys: Provider[]) => automaticRoles(new Set<Provider>([...keys, 'chatgpt']), { localModels: LOCAL, planModels: listed });

  it.each([['a Claude key', 'anthropic'], ['an OpenAI key', 'openai'], ['a Gemini key', 'google'], ['an OpenRouter key', 'openrouter']] as const)('%s too: the plan still writes and checks, so the check stays in the plan’s family', (_n, key) => {
    const r = withPlan(key);
    for (const role of ['planner', 'writer', 'verifier', 'vision', 'coder', 'fast'] as const) expect(r.roles[role], role).toMatchObject({ provider: 'chatgpt' });
    expect(r.sameFamily).toBe(true);
  });

  it('a key named as the main provider keeps the plan out of the Roles it can fill', () => {
    const r = automaticRoles(new Set<Provider>(['anthropic', 'chatgpt']), { planModels: listed, main: 'anthropic' });
    for (const role of Role.options.filter((role) => role !== 'transcriber')) expect(r.roles[role]?.provider, role).toBe('anthropic');
  });

  it('a Gemini key too: Gemini still transcribes, as it does without the plan', () => {
    expect(withPlan('google').roles.transcriber).toEqual(choose('google').roles.transcriber);
  });

  it('each Role can move to the plan’s other listed models, in the catalog’s order, and never to a key', () => {
    const r = automaticRoles(new Set<Provider>(['chatgpt', 'anthropic']), { planModels: listed });
    expect(r.roles.writer).toEqual({ provider: 'chatgpt', model: 'gpt-6.2-sol', effort: 'high' });
    expect(r.spares.writer).toEqual([
      { provider: 'chatgpt', model: 'gpt-6.2-astra' },
      { provider: 'chatgpt', model: 'gpt-6-luna' },
    ]);
    expect(automaticRoles(new Set<Provider>(['chatgpt']), { planModels: ['gpt-6.2-sol'] }).spares).toEqual({});
  });

  it('a key too: it answers what the plan refuses, when it is another family', () => {
    expect(withPlan('anthropic').fallbacks.writer).toMatchObject({ provider: 'anthropic' });
    expect(withPlan('google').fallbacks.verifier).toMatchObject({ provider: 'google' });
    expect(withPlan('openai').fallbacks).toEqual({});
  });

  const WITH_PLAN = COMBINATIONS.filter((s) => s.has('chatgpt')).map((s) => [name(s), s] as const);
  const without = (connected: ReadonlySet<Provider>) => new Set([...connected].filter((p) => p !== 'chatgpt'));

  it.each(WITH_PLAN)('%s: a Role the plan can fill is the plan’s; the rest are what they are without it', (_n, connected) => {
    const r = automaticRoles(connected, { localModels: LOCAL, planModels: listed });
    const before = auto(without(connected));
    for (const role of Role.options) {
      if (openai(role)) expect(r.roles[role], role).toMatchObject({ provider: 'chatgpt' });
      else expect(r.roles[role], role).toEqual(before.roles[role]);
    }
  });

  it.each(WITH_PLAN)('%s: a plan that lists no model changes nothing for the other providers', (_n, connected) => {
    expect(automaticRoles(connected, { localModels: LOCAL, planModels: [] })).toEqual(auto(without(connected)));
  });

  it.each(WITH_PLAN)('%s: a plan that lists only a model Knowsis does not know fills the Roles that send text with it, and no Role that reads images or hears audio', (_n, connected) => {
    const r = automaticRoles(connected, { localModels: LOCAL, planModels: ['a-model-of-tomorrow'] });
    const before = auto(without(connected));
    for (const role of Role.options) {
      if ((TEXT as readonly Role[]).includes(role)) expect(r.roles[role], role).toEqual({ provider: 'chatgpt', model: 'a-model-of-tomorrow' });
      else {
        expect(r.roles[role]?.provider, role).not.toBe('chatgpt');
        expect(Boolean(r.roles[role]), role).toBe(Boolean(before.roles[role]));
      }
    }
  });

  it('a plan that lists models Knowsis does not know before one it knows: the known one fills every Role it can, and the others are next for the Roles that send text', () => {
    const r = automaticRoles(new Set<Provider>(['chatgpt']), { planModels: ['gpt-7-nova', 'gpt-6-luna', 'gpt-7-mini'] });
    expect(r.roles.writer).toEqual({ provider: 'chatgpt', model: 'gpt-6-luna' });
    expect(r.roles.verifier).toEqual({ provider: 'chatgpt', model: 'gpt-6-luna' });
    expect(r.spares.writer).toEqual([{ provider: 'chatgpt', model: 'gpt-7-nova' }, { provider: 'chatgpt', model: 'gpt-7-mini' }]);
    expect(r.spares.verifier).toBeUndefined();
  });
});
