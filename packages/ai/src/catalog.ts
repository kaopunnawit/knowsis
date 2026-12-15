import { Role } from '@knowsis/core';
import { z } from 'zod';
import modelsJson from './models.json';
import presetsJson from './presets.json';

export const ProviderId = z.enum(['anthropic', 'google', 'openai', 'openrouter', 'chatgpt', 'local', 'companion']);
export type ProviderId = z.infer<typeof ProviderId>;

export const Effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type Effort = z.infer<typeof Effort>;

/** Which model fills a Role: the provider, the provider's own model id and an optional effort. */
export const ModelChoice = z.object({ provider: ProviderId, model: z.string().min(1), effort: Effort.optional() });
export type ModelChoice = z.infer<typeof ModelChoice>;

export const ModelInfo = z.object({
  provider: ProviderId,
  id: z.string().min(1),
  label: z.string().min(1),
  family: z.string().min(1),
  inputs: z.array(z.enum(['pdf', 'image', 'audio', 'video', 'youtube'])),
  /** US dollars per million input and output tokens. */
  price: z.tuple([z.number(), z.number()]).optional(),
  effort: z.boolean().optional(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

export const Preset = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  use: z.string().min(1),
  roles: z.record(Role, ModelChoice),
  fallbacks: z.partialRecord(Role, ModelChoice),
});
export type Preset = z.infer<typeof Preset>;
export type Roles = Preset['roles'];
/** For each Role, the other models of its own Connection to ask, in order, when its model fails in a way another may get past. */
export type Spares = Partial<Record<Role, ModelChoice[]>>;

const Key = z.object({ apiKey: z.string().min(1) });
/** Judge mode: Knowsis's /api functions call the provider with Knowsis's key. The Studio never saves it. */
const Hosted = z.object({ hosted: z.literal(true) });

/** What a person has connected. Kept in browser storage; each key goes only to its own provider. */
export const Connections = z.object({
  anthropic: z.union([Key, Hosted]).optional(),
  google: z.union([Key, Hosted]).optional(),
  openai: z.object({ apiKey: z.string().min(1) }).optional(),
  openrouter: z.object({ apiKey: z.string().min(1) }).optional(),
  /** A ChatGPT plan, signed in through the Companion, which holds the tokens. This is only where its Responses route is. */
  chatgpt: z.object({ baseURL: z.url() }).optional(),
  local: z.object({ baseURL: z.url() }).optional(),
});
export type Connections = z.infer<typeof Connections>;

export const MODELS: readonly ModelInfo[] = z.array(ModelInfo).parse(modelsJson);
export const PRESETS: readonly Preset[] = z.array(Preset).parse(presetsJson);

export const PROVIDERS: Record<ProviderId, string> = {
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  chatgpt: 'ChatGPT plan',
  local: 'Models on your computer',
  companion: 'Knowsis™ App',
};

/** A model on the ChatGPT plan is OpenAI's model of that id through another door, so the catalog's OpenAI entry describes it. */
export function findModel(choice: ModelChoice): ModelInfo | undefined {
  const provider = choice.provider === 'chatgpt' ? 'openai' : choice.provider;
  return MODELS.find((m) => m.provider === provider && m.id === choice.model);
}

/** What a Job's logged calls would cost at the catalog's list prices; a model with no price is named, never guessed. */
export function listCost(events: { model?: string | undefined; tokens?: { input: number; output: number } | undefined }[]): { usd: number; unpriced: string[] } {
  let usd = 0;
  const unpriced = new Set<string>();
  for (const { model, tokens } of events) {
    if (!model || !tokens) continue;
    const at = model.indexOf(':');
    const provider = model.slice(0, at);
    // A plan is paid by the month, not by the token.
    if (provider === 'local' || provider === 'companion' || provider === 'chatgpt') continue;
    const price = MODELS.find((m) => m.provider === provider && m.id === model.slice(at + 1))?.price;
    if (price) usd += (tokens.input * price[0]) / 1e6 + (tokens.output * price[1]) / 1e6;
    else unpriced.add(model);
  }
  return { usd, unpriced: [...unpriced] };
}

/**
 * Every model the plan serves is OpenAI's, whatever a new id looks like, so it never checks another GPT's writing as
 * "another family". Any other model the catalog does not know is of a family Knowsis does not know: a name is a guess.
 */
export function familyOf(choice: ModelChoice): string {
  if (choice.provider === 'chatgpt') return 'gpt';
  return findModel(choice)?.family ?? 'unknown';
}

/** ADR 0004: whether two families are known to differ. A family Knowsis does not know may be either, so it differs from none. */
export const apart = (a: string, b: string) => a !== 'unknown' && b !== 'unknown' && a !== b;

/** ADR 0004: what Knowsis knows of the verifier's family against the writer's. */
export type VerifierFamily = 'other' | 'same' | 'unknown';

/**
 * `other` or `same` only when both Roles are filled and both families are known; else `unknown`. One model on both Roles
 * is `same` whatever its family, since it would check its own writing.
 */
export function verifierFamily(roles: Partial<Roles>): VerifierFamily {
  if (!roles.writer || !roles.verifier) return 'unknown';
  if (roles.writer.provider === roles.verifier.provider && roles.writer.model === roles.verifier.model) return 'same';
  const writer = familyOf(roles.writer);
  const verifier = familyOf(roles.verifier);
  if (writer === 'unknown' || verifier === 'unknown') return 'unknown';
  return writer === verifier ? 'same' : 'other';
}

export function describeChoice(choice: ModelChoice): string {
  const label = findModel(choice)?.label ?? choice.model;
  return choice.effort ? `${label} · ${choice.effort} effort` : label;
}

/**
 * What a model the catalog does not know showed at its last model check (probe.ts): no usable answer, one word of text, or
 * also the colours of test pictures. `on` is when it was asked; `late`, that its last question got no answer in time,
 * which is not a wrong answer, so it is asked first next time; `v` the questions' version.
 */
export const ModelCheck = z.object({ reads: z.enum(['nothing', 'text', 'images']), on: z.iso.datetime(), late: z.literal(true).optional(), v: z.number().int() });
export type ModelCheck = z.infer<typeof ModelCheck>;
/** Each model's check, by "provider:model". */
export type ModelChecks = Partial<Record<string, ModelCheck>>;
/** The version of the check's questions. Raising it asks every model again; until then an older check counts for nothing. */
export const CHECK_VERSION = 1;

/**
 * What a model reads: the catalog's inputs, else what its current check showed (`images`: images, `text`: text only);
 * undefined when Knowsis has never seen it write, so it fills no Role and is sent no picture.
 */
export function inputsOf(choice: ModelChoice, checks: ModelChecks = {}): ModelInfo['inputs'] | undefined {
  const known = findModel(choice);
  if (known) return known.inputs;
  const check = checks[`${choice.provider}:${choice.model}`];
  return check?.v === CHECK_VERSION && check.reads !== 'nothing' ? (check.reads === 'images' ? ['image'] : []) : undefined;
}

export function canRead(choice: ModelChoice, input: ModelInfo['inputs'][number], checks?: ModelChecks): boolean {
  return inputsOf(choice, checks)?.includes(input) ?? false;
}
