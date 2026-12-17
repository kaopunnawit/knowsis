import type { Gateway } from '@knowsis/ai';
import { automaticRoles } from '@knowsis/ai/automatic';
import { Connections, ModelCheck, ModelChoice, PRESETS, PROVIDERS, ProviderId, type Roles, type Spares, describeChoice, findModel } from '@knowsis/ai/catalog';
import { Role } from '@knowsis/core';
import { computed, reactive, ref, toRaw, watch } from 'vue';
import { z } from 'zod';
import { IN_APP, local } from './companion.ts';
import { hostedOn } from './hosted.ts';

const AUTOMATIC_ID = 'automatic';

// Everything here stays in this browser's storage. Keys leave the device only inside requests to their own provider.
const Choices = z.object({
  /** 'automatic', or the id of a named Preset a person chose. */
  preset: z.string().default(AUTOMATIC_ID),
  /** The provider Automatic runs on: the last Connection that passed its test (connections.ts, chatgpt.ts), or the person's pick. Absent, or not able to write, it is the first of Automatic's own order. */
  main: ProviderId.optional(),
  overrides: z.partialRecord(Role, ModelChoice).default({}),
  localModels: z.array(z.string()).default([]),
  /** The models the person's ChatGPT plan listed when it was last read (chatgpt.ts). Never stored. */
  planModels: z.array(z.string()).default([]),
  /**
   * What each model the catalog does not know showed when Knowsis checked it, by "provider:model", so each is asked once.
   * Each is read on its own: one this version cannot read is dropped, and the other choices are kept.
   */
  checks: z.record(z.string(), ModelCheck.optional().catch(undefined)).default({}),
});
type Choices = z.infer<typeof Choices>;

function load<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return schema.parse(JSON.parse(raw));
  } catch {
    // Unreadable or outdated settings: start clean rather than break the app.
  }
  return fallback;
}

// The ChatGPT plan's Connection and models are not stored: they hold only while the Companion says the plan is usable.
export const ai = reactive({
  connections: load<Connections>('synapse.connections', Connections.omit({ chatgpt: true }), {}),
  choices: load<Choices>('synapse.ai', Choices, Choices.parse({})),
});

watch(() => ai.connections, ({ chatgpt: _, ...kept }) => localStorage.setItem('synapse.connections', JSON.stringify(kept)), { deep: true });
watch(() => ai.choices, ({ planModels: _, ...kept }) => localStorage.setItem('synapse.ai', JSON.stringify(kept)), { deep: true });

const HOSTED: Connections = { anthropic: { hosted: true } };
/**
 * Whether Knowsis's Claude (hosted.ts) runs every Role now, which `hosted.state` alone does not say: it says only that
 * Knowsis's Claude can be reached. On the website it runs whenever it can be reached. In the Knowsis App it runs only
 * while the person has connected no AI of their own (ADR 0007): a key, a model server or the ChatGPT plan, but not the
 * Companion, which only transcribes. Their own AI runs the moment they have one.
 */
export const knowsisClaudeRuns = computed(() => hostedOn.value && (!IN_APP || !Object.values(ai.connections).some(Boolean)));
/**
 * The Connections Knowsis runs on. On Knowsis's Claude that is Knowsis's account alone: the person's own keys and
 * choices stay saved, unchanged, and wait.
 */
const connections = computed<Connections>(() => (knowsisClaudeRuns.value ? HOSTED : ai.connections));

/**
 * Where the Roles come from: a named Preset, or Automatic, which is worked out from the Connections and never stored.
 * A Role nothing connected can fill is absent from `roles`, so it cannot be mistaken for a model.
 */
export interface Plan {
  id: string;
  name: string;
  use: string;
  roles: Partial<Roles>;
  fallbacks: Partial<Roles>;
}

export const AUTOMATIC = { id: AUTOMATIC_ID, name: 'Automatic', use: 'Fills each Role from the AI you connected.' } as const;
/** Automatic on Knowsis's Claude, shown as a plan of its own: a named Preset and the person's own picks do not apply to it. */
export const KNOWSIS_CLAUDE = { id: 'knowsis-claude', name: 'Knowsis’s Claude', use: 'Every Role runs on Claude through Knowsis’s account.' } as const;

/** Automatic's answer for the Connections as they are now, which also says the providers it can run on and the one it does. */
export const automatic = computed(() => {
  const connected = new Set(Object.keys(connections.value).filter((p) => connections.value[p as keyof Connections]) as ProviderId[]);
  // The Knowsis App transcribes on this computer while it answers, after any connected model that watches a link.
  if (local.version) connected.add('companion');
  const { localModels, planModels, main, checks } = ai.choices;
  return automaticRoles(connected, { localModels, planModels, main, checks });
});

/**
 * A Connection that just passed its test becomes the one Automatic runs on, if Automatic can run on it. One it cannot, such
 * as a model server that lists no model Knowsis knows, is not stored: Automatic would ignore it and every Role would move to another way.
 */
export function takeMain(provider: ProviderId) {
  if (automatic.value.mains.includes(provider)) ai.choices.main = provider;
}

export const preset = computed<Plan>(() => {
  const named = knowsisClaudeRuns.value ? undefined : PRESETS.find((p) => p.id === ai.choices.preset);
  if (named) return named;
  const { roles, fallbacks } = automatic.value;
  return { ...(knowsisClaudeRuns.value ? KNOWSIS_CLAUDE : AUTOMATIC), roles, fallbacks };
});
/** The name of the way Automatic runs on, while Automatic is the Preset and two or more ways can write, so which one runs is not plain. A screen says it then. */
export const automaticRunsOn = computed(() => {
  const { main, mains } = automatic.value;
  return preset.value.id === AUTOMATIC_ID && mains.length > 1 && main ? PROVIDERS[main] : undefined;
});
export const roles = computed<Partial<Roles>>(() => ({ ...preset.value.roles, ...(knowsisClaudeRuns.value ? {} : ai.choices.overrides) }));
/**
 * The models each of Automatic's own Roles may move to after a failure another model of its Connection may get past. A
 * model the person picked by hand, and a named Preset's, are theirs: the Job stops with the model's own error instead.
 */
export const spares = computed<Spares>(() => {
  if (preset.value.id !== AUTOMATIC_ID) return {};
  return Object.fromEntries(Object.entries(automatic.value.spares).filter(([role]) => !(role in ai.choices.overrides)));
});
/** Whether the Knowsis App, while it answers, transcribes: a lecture link is then fetched and transcribed on this computer (#61). */
export const appTranscribes = computed(() => roles.value.transcriber?.provider === 'companion' && !!local.version);
/** The Roles no model fills, in Role order. Worked out from `roles`, so it cannot disagree with it. */
export const unfilled = computed(() => Role.options.filter((role) => !roles.value[role]));
// A handout calls the planner, writer, verifier and vision; the transcriber stops only a Lecture link.
const HANDOUT: Role[] = ['planner', 'writer', 'verifier', 'vision'];
/** The Roles a handout needs that no model fills: what stops a handout first, once an AI is connected. */
export const stuck = computed(() => unfilled.value.filter((role) => HANDOUT.includes(role)));
/**
 * The providers a Role runs on that are not connected, by name. The Companion is a helper on this computer, not a Connection.
 */
export const missing = computed(() => {
  const unmet = Object.values(roles.value).filter((c): c is ModelChoice => !!c && c.provider !== 'companion' && !connections.value[c.provider as keyof Connections]);
  return [...new Set(unmet.map((c) => PROVIDERS[c.provider]))];
});
/**
 * The local models a handout's Roles name that the local model server did not list at its last test, each once. A named
 * Preset names its models without asking the server, and the Fully local Preset has no fallbacks, so a handout would
 * stop at the first Stage whose model is not there (#420).
 */
export const unlisted = computed(() => {
  const named = HANDOUT.flatMap((role) => (roles.value[role]?.provider === 'local' ? [roles.value[role].model] : []));
  return [...new Set(named.filter((model) => !ai.choices.localModels.includes(model)))];
});
/** Where a link to connect an AI goes: AI connections, which asks how to connect one when none is (#399). */
export const CONNECT = '/connections?connect';
/** Whether the question of how to connect an AI is open (#411). App.vue holds the one question; a screen asks here. */
export const asking = ref(false);

const DOING = { writer: ['writes', 'write'], verifier: ['checks', 'check'] } as const;
/** "Claude Sonnet 5.5 writes", or a plain sentence when nothing connected can fill the Role. */
export function doing(role: keyof typeof DOING): string {
  const choice = roles.value[role];
  return choice ? `${describeChoice(choice)} ${DOING[role][0]}` : `Nothing connected can ${DOING[role][1]} yet`;
}

export const anyConnection = computed(() => Object.values(connections.value).some(Boolean));
/**
 * Whether a model fills the writer Role, so Knowsis can make new material. A model server saved before its test found
 * nothing is a Connection that fills no Role, and the sidebar then says "Nothing connected can write yet" (#431).
 */
export const canWrite = computed(() => anyConnection.value && !!roles.value.writer);

/** A Verdict's "provider:model" as the catalog names it. */
export function modelLabel(model: string | undefined): string | undefined {
  const [provider, ...rest] = (model ?? '').split(':');
  const id = rest.join(':');
  return provider && id ? (findModel({ provider: provider as never, model: id })?.label ?? id) : undefined;
}

export function choosePreset(id: string) {
  ai.choices.preset = id;
  ai.choices.overrides = {};
}

/** A gateway for one run of a Job, built from the current Connections and Roles. Loads the AI SDK on first use. */
export async function gateway(): Promise<Gateway> {
  const { createGateway } = await import('@knowsis/ai');
  return createGateway({
    connections: structuredClone(toRaw(connections.value)),
    roles: JSON.parse(JSON.stringify(roles.value)) as Partial<Roles>,
    fallbacks: preset.value.fallbacks,
    spares: JSON.parse(JSON.stringify(spares.value)) as Spares,
    checks: structuredClone(toRaw(ai.choices.checks)),
  });
}
