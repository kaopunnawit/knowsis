import { CHECK_MAX, CHECK_VERSION, type CheckFound, type ConnectionTest, type ModelCheck, type TestableProvider, checkModel, findModel, localSetup, testConnection } from '@knowsis/ai';
import { computed, reactive, ref, watch } from 'vue';
import { ai, roles, takeMain } from './ai.ts';
import { systemOf } from './app-download.ts';
import { pulls } from './pulls.ts';

// What the AI connections screen and the question of how to connect an AI (#399) both work on: the keys and address
// being typed, and what each Connection's last test said. One copy for the tab, so the screen's cards and the dialog
// show the same. It brings the gateway's connection test, so only code loaded on demand may import it, never App.vue or
// a module App.vue imports plainly (scripts/check-entry.sh).

export type KeyProvider = 'anthropic' | 'google' | 'openai' | 'openrouter';
export const KEY_ROWS: Array<{ provider: KeyProvider; blurb: string; keysAt: string }> = [
  { provider: 'anthropic', blurb: 'Claude models, pay as you go', keysAt: 'https://console.anthropic.com/settings/keys' },
  { provider: 'google', blurb: 'Gemini models; reads public YouTube links directly; small free tier', keysAt: 'https://aistudio.google.com/apikey' },
  { provider: 'openai', blurb: 'GPT models, pay as you go', keysAt: 'https://platform.openai.com/api-keys' },
  { provider: 'openrouter', blurb: 'One key for many models, some free', keysAt: 'https://openrouter.ai/settings/keys' },
];

/** Ollama's own address on this computer, which the local field starts with. */
export const OLLAMA_ADDRESS = 'http://localhost:11434/v1';
export const drafts = reactive<Record<string, string>>({ local: ai.connections.local?.baseURL ?? OLLAMA_ADDRESS });
export const editing = ref<string | null>(null);
export const tests = reactive<Partial<Record<TestableProvider, ConnectionTest | 'testing'>>>({});

export const connected = (provider: string) =>
  provider === 'companion' ? false : Boolean(ai.connections[provider as keyof typeof ai.connections]);

export async function save(provider: KeyProvider) {
  const key = (drafts[provider] ?? '').trim();
  if (!key) return;
  ai.connections[provider] = { apiKey: key };
  drafts[provider] = '';
  editing.value = null;
  await test(provider, true);
}

export function remove(provider: KeyProvider | 'local') {
  delete ai.connections[provider];
  delete tests[provider];
  if (provider === 'local') {
    delete pulls.error;
    delete found.local;
  }
}

// Why a download failed stays on the card through the test that follows it, until the person acts again.
export async function saveLocal() {
  delete pulls.error;
  const address = (drafts.local ?? '').trim().replace(/\/+$/, '');
  try {
    new URL(address);
  } catch {
    tests.local = { ok: false, problem: 'unknown', message: `That address is not a web address. Try ${OLLAMA_ADDRESS}` };
    return;
  }
  ai.connections.local = { baseURL: address };
  await test('local', true);
}

/**
 * Tests a Connection. One that passes and is new (`saved` just now), or failed its last test, is the one Automatic runs on
 * from now on (ai.ts), until the person picks another. A Connection that already passed, or was saved before this tab
 * tested it, is tested again without taking it.
 */
export async function test(provider: TestableProvider, saved = false) {
  const last = tests[provider];
  const failed = typeof last === 'object' && !last.ok;
  tests[provider] = 'testing';
  const prefer = Object.values(roles.value).find((c) => c?.provider === 'local')?.model;
  const tested = ai.connections[provider];
  const plain = JSON.parse(JSON.stringify(ai.connections));
  const result = await testConnection(provider, plain, prefer ? { prefer } : {});
  // A Connection removed or saved again while this test ran is not described by its answer.
  if (ai.connections[provider] !== tested) return;
  tests[provider] = result;
  // A server whose context is too small still lists its models, so they can be picked once it is widened.
  if (provider === 'local' && result.models) ai.choices.localModels = result.models;
  // The models it lists that the catalog does not know are checked before it can become the main one (ADR 0004).
  if (provider === 'local' && result.ok) await checkModels('local', saved);
  if (result.ok && (saved || failed) && ai.connections[provider] === tested) takeMain(provider);
}

type Listing = 'chatgpt' | 'local';
/** What the model checks of a plan or server, in this tab, are asking (`busy`) or found, in the words its card and the question show. */
export const found = reactive<Partial<Record<Listing, { busy: boolean; said: string }>>>({});
/** Said once with what a round found, wherever it is shown: the colours of small pictures show a model receives pictures, no more. */
export const CAVEAT = 'Knowsis has not evaluated a model it checked on medical material; the fact-check and your Review still apply.';
/** What one model's check found, said plainly. A model late twice in a row waits its turn, so the list still walks. */
function saw(model: string, { check, drawn }: CheckFound): string {
  const again = (check.late ?? 0) > 1 ? ' again' : '';
  const next = again ? 'will ask it again when its turn comes' : 'will ask it first next time';
  if (check.reads === 'images') return `${model} answered a test question and named the colours of four test pictures, so Knowsis will send it pages and pictures.`;
  if (check.reads === 'nothing') return `${model} did not answer a one-word question${check.late ? ` in time${again}` : ''}, so Automatic gives it no Role${check.late ? `. Knowsis ${next}` : ''}.`;
  if (!drawn) return `${model} can write. This browser could not draw a test picture, so Knowsis sends it no images.`;
  if (check.late) return `${model} can write, but did not answer about a test picture in time${again}, so Knowsis sends it no images and ${next}.`;
  return `${model} can write, but did not name the colours of a test picture, so Knowsis sends it no images.`;
}
const WHERE: Record<Listing, [string, string]> = { chatgpt: ['on your plan', 'Check models'], local: ['on your model server', 'Save and test'] };
const checking = new Map<Listing, Promise<void>>();

/**
 * The models of a plan or server that the catalog does not know, in the order a round of checks asks them: those never
 * asked, then those that did not answer in time once, then, `again`, the one asked longest ago, so repeated rounds walk the list.
 */
function queue(provider: Listing, again: boolean, models: readonly string[] = provider === 'local' ? ai.choices.localModels : ai.choices.planModels): string[] {
  const last = (model: string): ModelCheck | undefined => {
    const check = ai.choices.checks[`${provider}:${model}`];
    return check?.v === CHECK_VERSION ? check : undefined;
  };
  const rank = (model: string) => (!last(model) ? 0 : last(model)!.late === 1 ? 1 : 2);
  return models
    .filter((model) => !findModel({ provider, model }) && (again || rank(model) < 2))
    .sort((a, b) => rank(a) - rank(b) || (last(a)?.on ?? '').localeCompare(last(b)?.on ?? ''));
}

/**
 * The model check (ADR 0004) of the models a plan or server lists that the catalog does not know (`only`: of these), one
 * model at a time and CHECK_MAX at most, in queue order. Each answer is kept (ai.ts); a model is asked again only when
 * the person asks again, or after it did not answer in time. A round already running is joined.
 */
export function checkModels(provider: Listing, again = false, only?: readonly string[]): Promise<void> {
  const running = checking.get(provider);
  if (running) return running;
  const waiting = queue(provider, again, only);
  const asking = waiting.slice(0, CHECK_MAX);
  if (!asking.length) return Promise.resolve();
  const round = (async () => {
    const slow = provider === 'local' ? ' This can take several minutes on a slow model server.' : '';
    found[provider] = { busy: true, said: `Checking ${asking.length} model${asking.length > 1 ? 's' : ''}…${slow}` };
    const connections = JSON.parse(JSON.stringify(ai.connections)) as typeof ai.connections;
    const said: string[] = [];
    let requests = 0;
    let used = false;
    for (const model of asking) {
      // A Connection removed meanwhile is asked nothing more.
      if (!ai.connections[provider]) break;
      const key = `${provider}:${model}`;
      const before = ai.choices.checks[key];
      const result = await checkModel({ provider, model }, connections);
      // Counted in a row, so a model that never answers in time stops being asked first.
      if (result.check.late && before?.v === CHECK_VERSION && before.late) result.check.late = before.late + 1;
      ai.choices.checks = { ...ai.choices.checks, [key]: result.check };
      requests += result.asked;
      said.push(saw(model, result));
      used ||= result.check.reads !== 'nothing';
    }
    if (used) said.push(CAVEAT);
    const left = waiting.slice(CHECK_MAX);
    const next = queue(provider, true, only).slice(0, CHECK_MAX);
    const [where, button] = WHERE[provider];
    said.push(`That used ${requests} very small request${requests > 1 ? 's' : ''} ${where}.`);
    if (left.length) said.push(`${left.length} more ${left.length > 1 ? 'were' : 'was'} not asked this time. Choose ${button} to ask ${left.every((m) => next.includes(m)) ? (left.length > 1 ? 'them' : 'it') : 'more'}.`);
    // A Connection forgotten or signed out meanwhile keeps no line.
    if (ai.connections[provider]) found[provider] = { busy: false, said: said.join(' ') };
    else delete found[provider];
  })().finally(() => checking.delete(provider));
  checking.set(provider, round);
  return round;
}

/** The last test's outcome in one plain sentence. */
export function report(provider: TestableProvider): string | undefined {
  const t = tests[provider];
  if (!t || t === 'testing') return undefined;
  if (!t.ok) return t.message;
  const found = t.models ? `; ${t.models.length} models found` : '';
  return `${t.model} answered in ${(t.ms / 1000).toFixed(1)} s${found}`;
}

// A download from the card or the dialog ends: the Connection is tested again, while it is still there.
watch(() => pulls.ended, () => void (ai.connections.local && test('local')));

// What this computer still needs for local models, with the commands for its own system and this page's own address.
export const setup = computed(() => {
  const t = tests.local;
  if (!t || t === 'testing') return undefined;
  const steps = localSetup(t, { origin: location.origin, system: systemOf() });
  // A server that works may be meant for another Preset, so its missing models are an offer, not a fault.
  return steps.length ? { steps, title: t.ok ? 'The Fully local Preset uses models this server does not have. With Ollama:' : 'What this computer still needs, with Ollama:' } : undefined;
});

export function status(provider: TestableProvider) {
  const t = tests[provider];
  if (t === 'testing') return { cls: 'tag', text: 'Testing…' };
  if (t?.ok) return { cls: 'v v-ok', text: 'Connected' };
  if (t && !t.ok) return { cls: 'v v-bad', text: 'Not working' };
  return connected(provider) ? { cls: 'tag', text: 'Saved, not tested' } : { cls: 'tag', text: 'Not connected' };
}
