import { computed, reactive } from 'vue';

/**
 * Knowsis's Claude: on knowsis.vercel.app every Role runs on Claude through Knowsis's own account, for everyone, with
 * nothing to connect (ADR 0006). The site says so at /api/hosted, which the Knowsis App's Companion passes on (ADR 0007).
 * 'on' says only that it can be reached here; ai.ts `knowsisClaudeRuns` says whether it runs, which in the App it does only
 * while the person has no AI of their own. It is 'off' wherever /api/hosted does not answer: the dev server, a deploy
 * with no key, or a Companion that cannot reach the site. The person's own keys and choices stay saved, unused while it runs.
 */
export const hosted = reactive<{ state: 'checking' | 'off' | 'on' }>({ state: 'checking' });
export const hostedOn = computed(() => hosted.state === 'on');

/**
 * Where a person's PDFs go on Knowsis's Claude, which the start screens say in place of "stay on this device":
 * api/_proxy.ts passes each request on and stores nothing, and logs only the model, status and time, never a body (ADR 0006).
 * In the App the Companion passes it on first, and stores and logs no body either (ADR 0007).
 */
export const HOSTED_ROUTE = 'go through Knowsis’s server to Anthropic; Knowsis does not keep or log them';

/** Asks the site whether Claude runs here. Only a 200 JSON answer that names Anthropic turns it on: a page of HTML is not one. */
export async function checkHosted() {
  try {
    const response = await fetch('/api/hosted');
    const body = response.ok ? ((await response.json()) as { provider?: unknown }) : undefined;
    hosted.state = body?.provider === 'anthropic' ? 'on' : 'off';
  } catch {
    hosted.state = 'off';
  }
}
