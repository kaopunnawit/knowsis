import { automaticRoles } from '@knowsis/ai/automatic';
import { CHECK_VERSION, type Roles, findModel } from '@knowsis/ai/catalog';
import { COMPANION } from '@knowsis/pipelines/companion';
import { reactive } from 'vue';
import { ai, takeMain } from './ai.ts';
import { IN_APP, oldApp } from './companion.ts';

// Sign in with ChatGPT (#61). The Companion runs OpenAI's sign-in and keeps the tokens on this computer; the Studio
// asks it who is signed in and sends a Role's requests through it. No address, code or token ever reaches this page.
export const plan = reactive<{ state: 'out' | 'waiting' | 'in'; email: string | null; usable: boolean; note: string | undefined }>({
  state: 'out',
  email: null,
  usable: false,
  note: undefined,
});

/** The first way to connect an AI, as the card on AI connections and the question of how to connect (#399) both say it. */
export const CHATGPT_WAY = {
  name: 'Sign in with ChatGPT',
  who: `For most people. Uses your paid ChatGPT plan from OpenAI, such as Plus or Pro. It is your plan, not an API key.${IN_APP ? '' : ' The sign-in happens in the Knowsis App, which you download and open.'}`,
};

const NO_ANSWER = 'The Knowsis App did not answer. Check that it is still running.';
const NOTES = {
  waiting: 'Finish signing in on OpenAI’s page, which the Knowsis App opened in your browser.',
  late: 'The sign-in was not finished in time. Choose Continue with ChatGPT to try again.',
  noUsage: 'This sign-in does not allow plan usage, so no Role can use it. Sign out, then sign in again and allow it on OpenAI’s page.',
  noModels: 'Signed in, but the Knowsis App listed no models for this plan, so no Role can use it yet. Update the Knowsis App.',
  unlisted: 'Signed in, but the plan’s list of models could not be read just now. Open AI connections again in a moment to read it.',
  unconfirmed: 'Signed out on this computer. OpenAI did not confirm that it ended the sign-in on its side.',
};
/** Check models is on the plan's card; the question of how to connect sits over it, so there the person closes it first. */
const choose = (closing: boolean) => (closing ? 'Close this and choose Check models' : 'Choose Check models');

/**
 * What to do when the plan is usable and a Role names one of its models that no check has asked, or Automatic fills no Role
 * with the models it listed and no Role names one. `closing`: said in the question, over the card.
 */
export function unplacedNote(roles: Partial<Roles>, closing = false): string | undefined {
  const models = ai.choices.planModels;
  if (!plan.usable || !models.length) return undefined;
  const unchecked = (model: string) => !findModel({ provider: 'chatgpt', model }) && ai.choices.checks[`chatgpt:${model}`]?.v !== CHECK_VERSION;
  const named = Object.values(roles).flatMap((c) => (c?.provider === 'chatgpt' ? [c.model] : []));
  if (named.length) {
    const picked = [...new Set(named.filter(unchecked))];
    if (!picked.length) return undefined;
    const [are, them] = picked.length > 1 ? ['they are', 'them'] : ['it is', 'it'];
    return `Knowsis has not checked ${new Intl.ListFormat('en-GB').format(picked)} yet, so ${are} sent no picture. ${choose(closing)} to ask ${them} a few tiny questions.`;
  }
  const filled = Object.keys(automaticRoles(new Set(['chatgpt']), { planModels: models, checks: ai.choices.checks }).roles).length;
  if (filled) return undefined;
  return models.some(unchecked)
    ? `Knowsis has not checked this plan’s models yet, so Automatic gives them no Role and none is sent a picture. ${choose(closing)} to ask each of them a few tiny questions.`
    : `None of this plan’s models answered Knowsis’s check, so Automatic gives them no Role. ${choose(closing)} to ask them again, or connect another AI.`;
}

/** One call to the Companion; a refusal carries the Companion's own sentence. */
async function ask<T>(path: string, method = 'GET'): Promise<T> {
  const response = await fetch(`${COMPANION}${path}`, { method }).catch(() => undefined);
  const body = (await response?.json().catch(() => undefined)) as (T & { detail?: unknown }) | undefined;
  if (!response?.ok || !body) throw new Error(typeof body?.detail === 'string' ? body.detail : NO_ANSWER);
  return body;
}
const said = (error: unknown) => (error instanceof Error ? error.message : NO_ANSWER);

/** Drops the plan's Connection and models, which are never stored (ai.ts): the Companion is asked for them again. */
function forget() {
  delete ai.connections.chatgpt;
  ai.choices.planModels = [];
}

/** Asks who is signed in, and connects the plan while its sign-in allows plan usage. Answers whether somebody is. */
export async function readPlan(): Promise<boolean> {
  // An App too old for the plan's requests (companion.ts) is not asked: the plan is not usable, and the card says why.
  if (oldApp.value) {
    forget();
    Object.assign(plan, { state: 'out', email: null, usable: false, note: undefined });
    return false;
  }
  const { signedIn, email, planUsage } = await ask<{ signedIn: boolean; email: string | null; planUsage: boolean }>('/chatgpt').catch((error: unknown) => {
    forget();
    if (plan.state !== 'waiting') Object.assign(plan, { state: 'out', email: null, usable: false });
    throw error;
  });
  if (plan.state === 'waiting' && !signedIn) return false;
  Object.assign(plan, { state: signedIn ? 'in' : 'out', email, usable: signedIn && planUsage, note: signedIn && !planUsage ? NOTES.noUsage : undefined });
  if (!plan.usable) {
    forget();
    return signedIn;
  }
  ai.connections.chatgpt = { baseURL: `${COMPANION}/chatgpt/v1` };
  // The plan's own list is what a Role may pick from. OpenAI's entries, which the Companion passes on, name a model by `slug`.
  type Listed = Array<{ id?: unknown; slug?: unknown }>;
  try {
    const listed = await ask<{ models?: Listed; data?: Listed }>('/chatgpt/v1/models');
    ai.choices.planModels = [...new Set((listed.models ?? listed.data ?? []).map((m) => m.id ?? m.slug).filter((id): id is string => typeof id === 'string' && id !== ''))];
    if (!ai.choices.planModels.length) plan.note = NOTES.noModels;
  } catch (error) {
    // FastAPI's own 404 is a Companion from before this route; any other failure keeps the list read before.
    plan.note = said(error) === 'Not Found' ? NOTES.noModels : NOTES.unlisted;
  }
  return true;
}

/** Has the Companion open OpenAI's sign-in in the person's browser, then asks every two seconds, for three minutes, whether it is done. */
export async function signInPlan(): Promise<void> {
  try {
    const { started, detail } = await ask<{ started: boolean; detail?: string }>('/chatgpt/sign-in', 'POST');
    // Not started: a sign-in is already open in the browser, and the Companion says so.
    Object.assign(plan, { state: 'waiting', note: started ? NOTES.waiting : (detail ?? NOTES.waiting) });
    for (let until = Date.now() + 180_000, missed = 0; Date.now() < until; ) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      // The Companion may miss an answer or two, as while it finishes the sign-in; the third in a row ends the wait.
      try {
        if (await readPlan()) {
          // Signed in with the plan just now, so its models Knowsis does not know are checked (ADR 0004), and it is the one
          // Automatic runs on (ai.ts) if it then has a model that writes, as a key that passes its test is.
          await (await import('./connections.ts')).checkModels('chatgpt');
          takeMain('chatgpt');
          return;
        }
        missed = 0;
      } catch (error) {
        if (++missed === 3) throw error;
      }
    }
    Object.assign(plan, { state: 'out', note: NOTES.late });
  } catch (error) {
    Object.assign(plan, { state: 'out', note: said(error) });
  }
}

export async function signOutPlan(): Promise<void> {
  try {
    const { revoked } = await ask<{ revoked: boolean }>('/chatgpt/sign-out', 'POST');
    await readPlan();
    if (!revoked) plan.note = NOTES.unconfirmed;
  } catch (error) {
    plan.note = said(error);
  }
}
