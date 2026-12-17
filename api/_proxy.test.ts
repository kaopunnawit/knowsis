import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOSTED_MODELS } from './_proxy.js';
import { POST as anthropic } from './anthropic/messages.js';
import { GET as hosted } from './hosted.js';

const SITE = 'https://knowsis.vercel.app';
const OWNER = 'sk-ant-owner-1111';
const PROMPT = 'Slides 1–3 of a lecture on heme';

type Sent = { url: string; headers: Record<string, string>; body: string };
let sent: Sent[];
let reply: () => Response;
let logged: string[];

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', OWNER);
  sent = [];
  reply = () => Response.json({ ok: true });
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    sent.push({ url: input, headers: Object.fromEntries(new Headers(init.headers).entries()), body: String(init.body) });
    return reply();
  });
  logged = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void logged.push(args.join(' ')));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** What the AI SDK sends from the browser on Knowsis's Claude, plus what any browser adds. A person has no cookie or code. */
const browserHeaders = {
  origin: SITE,
  'content-type': 'application/json',
  'user-agent': 'Mozilla/5.0',
  'x-api-key': 'hosted',
};

/** A Claude request with extra body fields, as anyone could send it. */
async function toClaude(model: string, extra: Record<string, unknown> = {}, beta = 'server-side-fallback-2026-07-01') {
  const headers = { ...browserHeaders, 'anthropic-version': '2023-06-01', 'anthropic-beta': beta };
  const body = JSON.stringify({ model, messages: [{ role: 'user', content: PROMPT }], ...extra });
  return anthropic(new Request(`${SITE}/api/anthropic/messages`, { method: 'POST', headers, body }));
}

describe('Claude proxy', () => {
  it('relays a request from a person with no cookie, code or key of their own', async () => {
    expect((await toClaude('claude-sonnet-5-5')).status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it('answers 400 for a model outside the allowlist and sends nothing on', async () => {
    const response = await toClaude('claude-opus-5-5');
    expect(response.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('sends a new request with Knowsis’s key and only the headers Anthropic needs', async () => {
    const response = await toClaude('claude-sonnet-5-5');

    expect(response.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(sent[0]!.headers).toEqual({
      'x-api-key': OWNER,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'content-type': 'application/json',
    });
    expect(JSON.parse(sent[0]!.body)).toEqual({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: PROMPT }] });
  });

  it('streams the reply back with its status, and logs model, status and time but never the body', async () => {
    reply = () =>
      new Response(new Blob(['event: message_start\n\n', 'data: {"type":"message_stop"}\n\n']).stream(), {
        status: 529,
        headers: { 'content-type': 'text/event-stream', 'set-cookie': 'upstream=1', 'retry-after': '7' },
      });
    const response = await toClaude('claude-haiku-5-5');

    expect(response.status).toBe(529);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get('retry-after')).toBe('7');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.text()).toBe('event: message_start\n\ndata: {"type":"message_stop"}\n\n');
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0]!)).toEqual({ model: 'claude-haiku-5-5', status: 529, ms: expect.any(Number) });
    expect(logged[0]).not.toContain(PROMPT);
    expect(logged[0]).not.toContain(OWNER);
  });

  it('sends Anthropic the model it checked, even when the body names two', async () => {
    const body = '{"model":"claude-opus-5-5","max_tokens":10,"model":"claude-sonnet-5-5"}';
    await anthropic(new Request(`${SITE}/api/anthropic/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }));
    expect(sent.map((s) => s.body)).toEqual(['{"model":"claude-sonnet-5-5","max_tokens":10}']);
  });

  it('says plainly when the owner has not added a key yet', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    const response = await toClaude('claude-sonnet-5-5');
    expect(response.status).toBe(503);
    expect(sent).toHaveLength(0);
  });
});

describe('Claude proxy: models and features a body can name', () => {
  it('refuses a fallback or an advisor tool that names another model, and sends nothing on', async () => {
    expect((await toClaude('claude-sonnet-5-5', { fallbacks: [{ model: 'claude-opus-5-5' }] })).status).toBe(400);
    expect((await toClaude('claude-sonnet-5-5', { tools: [{ type: 'advisor_20260301', name: 'advisor', model: 'claude-fable-5-2' }] }, 'advisor-tool-2026-03-01')).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('refuses MCP servers, containers, fast mode and service tiers, and sends nothing on', async () => {
    for (const extra of [{ mcp_servers: [{ type: 'url', url: 'https://example.com/mcp', name: 'x' }] }, { container: 'c' }, { speed: 'fast' }, { service_tier: 'priority' }]) {
      expect((await toClaude('claude-sonnet-5-5', extra)).status, JSON.stringify(extra)).toBe(400);
    }
    expect(sent).toHaveLength(0);
  });

  it('still takes what the Studio sends: the default fallback and its web tools', async () => {
    const tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }, { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 6 }];
    expect((await toClaude('claude-sonnet-5-5', { fallbacks: 'default', tools })).status).toBe(200);
    expect(sent).toHaveLength(1);
  });
});

describe('GET /api/hosted', () => {
  it('says Claude runs here once the owner has added a key', async () => {
    const response = hosted();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ provider: 'anthropic' });
  });

  it('answers 503 with a short error while there is no key', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    const response = hosted();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });
});

it('relays every model on the allowlist', async () => {
  for (const model of HOSTED_MODELS) expect((await toClaude(model)).status, model).toBe(200);
});
