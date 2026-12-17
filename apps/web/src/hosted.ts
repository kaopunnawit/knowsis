import { computed, reactive } from 'vue';

/**
 * Knowsis's Claude: on knowsis.vercel.app every Role runs on Claude through Knowsis's own account, for everyone, with
 * nothing to connect (ADR 0006). The site says so at /api/hosted. It is 'off' wherever that does not answer: the dev server,
 * the Knowsis App's Studio and a deploy with no key. The person's own keys and choices stay saved, unused while it is 'on'.
 */
export const hosted = reactive<{ state: 'checking' | 'off' | 'on' }>({ state: 'checking' });
export const hostedOn = computed(() => hosted.state === 'on');

/**
 * Where a person's PDFs go on Knowsis's Claude, which the start screens say in place of "stay on this device":
 * api/_proxy.ts passes each request on and stores nothing, and logs only the model, status and time, never a body (ADR 0006).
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
