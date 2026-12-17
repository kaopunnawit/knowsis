import { Role } from '@knowsis/core';
import { MODELS, type ModelChecks, type ModelChoice, type ModelInfo, PRESETS, ProviderId, type Roles, type Spares, apart, canRead, familyOf, findModel, inputsOf } from './catalog.ts';

/** ADR 0004: shown when the verifier shares the writer's family. */
export const SAME_FAMILY_WARNING = 'Checks use the same family as the writer. A verifier from another family gives a stronger check.';
/** ADR 0004: shown instead when Knowsis does not know the family of the writer or the verifier, so the check may be either. */
export const UNKNOWN_FAMILY_WARNING = 'Knowsis does not know whether the verifier’s family differs from the writer’s. A verifier from another family gives a stronger check.';

type Check = { sameFamily: false } | { sameFamily: true; warning: typeof SAME_FAMILY_WARNING };

/**
 * Automatic's answer, plain JSON. A Role nothing connected can fill is named once in `missing`, in Role order, never
 * defaulted. `fallbacks` answer a refused request, as a Preset's do, and `spares` a failure another model of the Role's own
 * provider may get past, so `roles`, `fallbacks` and `spares` go to `createGateway` as they are.
 * `mains` are the connected providers it can run on, in MAIN_ORDER, and `main` is the one it does run on.
 */
export type Automatic = Check & { main: ProviderId | undefined; mains: readonly ProviderId[]; fallbacks: Partial<Roles>; spares: Spares } &
  ({ complete: true; roles: Roles } | { complete: false; roles: Partial<Roles>; missing: readonly Role[] });

/** Claude, then GPT, then Gemini, then (3) any other family, such as a model on the computer. */
const FAMILY_RANK: Record<string, number> = { claude: 0, gpt: 1, gemini: 2 };
/** Within one family, a direct key before a gateway service. A Record, so a new provider must be ranked. */
const PROVIDER_RANK: Record<ProviderId, number> = { anthropic: 0, openai: 0, google: 0, local: 0, companion: 0, openrouter: 1, chatgpt: 1 };
/**
 * The main provider's models first, since Automatic does not mix providers; then a model the catalog knows before one only
 * its check vouches for, and of those one whose check saw it read a picture before one that only wrote, so a scanned page
 * finds the model that reads it; otherwise in the order its Connection listed them; then by family, then direct before gateway.
 */
const byRank = (main: ProviderId | undefined, checks: ModelChecks) => (a: ModelChoice, b: ModelChoice) =>
  Number(b.provider === main) - Number(a.provider === main) ||
  Number(!!findModel(b)) - Number(!!findModel(a)) ||
  Number(!findModel(b) && canRead(b, 'image', checks)) - Number(!findModel(a) && canRead(a, 'image', checks)) ||
  (FAMILY_RANK[familyOf(a)] ?? 3) - (FAMILY_RANK[familyOf(b)] ?? 3) ||
  PROVIDER_RANK[a.provider] - PROVIDER_RANK[b.provider];
/** Which provider runs Automatic when the person names none, or names one that cannot write: the ChatGPT plan, then a key in this order, then the computer. */
const MAIN_ORDER: ProviderId[] = ['chatgpt', 'anthropic', 'openai', 'google', 'openrouter', 'local'];

/** What a model must read to fill a Role. The verifier is sent the pictures of pages with no text (packages/factcheck). */
const NEEDS: Partial<Record<Role, ModelInfo['inputs'][number]>> = { transcriber: 'audio', vision: 'image', verifier: 'image' };

// The Presets are the source of truth for which model of a provider fills a Role. Balanced comes first
// so a person gets the everyday model, and the rest follow in file order.
const ORDERED_PRESETS = [...PRESETS].sort((a, b) => Number(b.id === 'balanced') - Number(a.id === 'balanced'));

function presetChoice(role: Role, provider: ProviderId): ModelChoice | undefined {
  return ORDERED_PRESETS.flatMap((p) => [p.roles[role], p.fallbacks[role]]).find((c) => c?.provider === provider);
}

/** A provider's models that can do what a Role needs: the Presets' pick and writer first, then its catalog. The Companion only transcribes. */
function candidates(role: Role, provider: ProviderId): ModelChoice[] {
  if (provider === 'companion' && role !== 'transcriber') return [];
  // The plan serves OpenAI's models, so it is offered the ones an OpenAI key would be.
  if (provider === 'chatgpt') return candidates(role, 'openai').map((c) => ({ ...c, provider }));
  const catalog = MODELS.filter((m) => m.provider === provider).map((m) => ({ provider, model: m.id }));
  const need = NEEDS[role];
  return [presetChoice(role, provider), presetChoice('writer', provider), ...catalog].filter((c): c is ModelChoice => !!c && (!need || canRead(c, need)));
}

/**
 * Fills each Role from the connected providers. `localModels` are the ids the local server listed at its connection
 * test, tag included as the catalog writes them; a local model is offered only when it is named there, so with `local`
 * connected and an empty or missing list Automatic names no local model. `planModels` does the same for the ChatGPT plan.
 * A listed model the catalog does not know is offered only for what its check (`checks`) saw it do: a Role that sends
 * text once it wrote, and the verifier and vision once it also named a picture's colours. Automatic runs on one provider:
 * the `main` the person chose, or else the first of MAIN_ORDER that serves a writer. A Role goes to another provider only
 * when the main one has no model for it, and the verifier leaves the writer's family only for another model of the
 * writer's own provider, of a family known to differ.
 */
export function automaticRoles(
  connected: ReadonlySet<ProviderId>,
  { localModels = [], planModels = [], main: wanted, checks = {} }: { localModels?: readonly string[]; planModels?: readonly string[]; main?: ProviderId | undefined; checks?: ModelChecks } = {},
): Automatic {
  const providers = ProviderId.options.filter((p) => connected.has(p));
  const listed = (p: ProviderId) => (p === 'local' ? localModels : p === 'chatgpt' ? planModels : undefined);
  const served = (c: ModelChoice) => (listed(c.provider) ?? [c.model]).includes(c.model);
  const checked = (role: Role, provider: ProviderId) => {
    const need = NEEDS[role];
    return (listed(provider) ?? []).map((model) => ({ provider, model })).filter((c) => !findModel(c) && inputsOf(c, checks) && (!need || canRead(c, need, checks)));
  };
  const offered = (role: Role) => providers.flatMap((p) => [...candidates(role, p), ...checked(role, p)]).filter(served);
  const writers = offered('writer');
  const mains = MAIN_ORDER.filter((p) => writers.some((c) => c.provider === p));
  const main = wanted && mains.includes(wanted) ? wanted : mains[0];
  const options = (role: Role) => offered(role).sort(byRank(main, checks));

  const roles: Partial<Roles> = {};
  for (const role of Role.options) {
    const pick = options(role)[0];
    if (pick) roles[role] = pick;
  }
  const writer = roles.writer;
  const other = writer && options('verifier').find((c) => c.provider === writer.provider && apart(familyOf(c), familyOf(writer)));
  if (other) roles.verifier = other;

  const fallbacks: Partial<Roles> = {};
  /**
   * The first option whose family is in none of `never`, and in none of `rather` while one is offered; the verifier's is of a
   * family known to differ from each in `never`, so a check never falls back on a guess. The gateway calls no Companion model.
   */
  const fallBack = (role: Role, never: Array<ModelChoice | undefined>, rather: Array<ModelChoice | undefined> = []) => {
    const of = (choices: Array<ModelChoice | undefined>) => choices.flatMap((c) => (c ? [familyOf(c)] : []));
    const outside = (c: ModelChoice) => (role === 'verifier' ? of(never).every((f) => apart(familyOf(c), f)) : !of(never).includes(familyOf(c)));
    const open = options(role).filter((c) => c.provider !== 'companion' && outside(c));
    const next = open.find((c) => !of(rather).includes(familyOf(c))) ?? open[0];
    if (next) fallbacks[role] = next;
  };
  // Planner and writer text becomes Claims the verifier checks (ADR 0004). So after one refusal by any of the three, the
  // family that wrote is not the family that checks whenever a third family is offered.
  for (const role of Role.options) if (role !== 'verifier') fallBack(role, [roles[role]], role === 'planner' || role === 'writer' ? [roles.verifier] : []);
  fallBack('verifier', [roles.verifier, roles.planner, writer], [fallbacks.planner, fallbacks.writer]);

  // A Role's model moves only to the other models of its own provider, each named once. The gateway keeps the check's
  // families apart with the Roles in use, a model picked by hand among them (ADR 0004).
  const spares: Spares = {};
  for (const role of Role.options) {
    const own = roles[role];
    if (!own || own.provider === 'companion') continue;
    const next = options(role).filter((c, i, all) => c.provider === own.provider && c.model !== own.model && all.findIndex((d) => d.provider === c.provider && d.model === c.model) === i);
    if (next.length) spares[role] = next;
  }

  const missing = Role.options.filter((role) => !roles[role]);
  const check: Check =
    writer && roles.verifier && !apart(familyOf(writer), familyOf(roles.verifier))
      ? { sameFamily: true, warning: SAME_FAMILY_WARNING }
      : { sameFamily: false };
  const answer = { ...check, main, mains, fallbacks, spares };
  return missing.length ? { ...answer, complete: false, roles, missing } : { ...answer, complete: true, roles: roles as Roles };
}
