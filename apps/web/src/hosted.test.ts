import { afterEach, expect, it, vi } from 'vitest';
import { checkHosted, hosted, hostedOn } from './hosted.ts';

afterEach(() => vi.unstubAllGlobals());

/** The state once the site has answered `/api/hosted` with this. */
async function after(answer: () => Response | Promise<Response>) {
  hosted.state = 'checking';
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => (String(input) === '/api/hosted' ? answer() : Promise.reject(new Error(`unexpected ${String(input)}`))));
  await checkHosted();
  return hosted.state;
}

it('turns on only for a 200 JSON answer that names Anthropic', async () => {
  expect(await after(() => Response.json({ provider: 'anthropic' }))).toBe('on');
  expect(hostedOn.value).toBe(true);
});

it('stays off where the answer is a page of HTML, as the dev server and the Knowsis App give, or any other answer', async () => {
  expect(await after(() => new Response('<!doctype html><title>Knowsis</title>', { headers: { 'content-type': 'text/html' } }))).toBe('off');
  expect(await after(() => Response.json({ error: 'Knowsis’s Claude is not set up on this site yet.' }, { status: 503 }))).toBe('off');
  expect(await after(() => Response.json({ provider: 'google' }))).toBe('off');
  expect(await after(() => new Response('', { status: 404 }))).toBe('off');
  expect(await after(() => Promise.reject(new TypeError('Failed to fetch')))).toBe('off');
  expect(hostedOn.value).toBe(false);
});
