import { describe, expect, it } from 'vitest';
import { CHECK_VERSION, type Connections, type ModelChoice } from './catalog.ts';
import { checkModel } from './probe.ts';

// The model check (ADR 0004): one word of text, then the colours of a picture's two halves. The picture here spells its
// colours in its bytes, so a fake model that "reads" it answers as a model that sees would.
const picture = async (left: string, right: string) => new TextEncoder().encode(`${left}|${right}`);
const PLAN: Connections = { chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } };
const LOCAL: Connections = { local: { baseURL: 'http://localhost:11434/v1' } };
const nova: ModelChoice = { provider: 'chatgpt', model: 'gpt-7-nova' };
const today = new Date('2026-12-15T09:00:00Z');
// 0.2 picks green for the left half, then blue of the five left for the right.
const random = () => 0.2;

type Asked = { url: string; body: Record<string, unknown>; raw: string };
/** A model behind a fake server: `answer` gets the request's text and the picture it read, if any. */
function model(answer: (text: string, read: string | undefined) => string | { status: number; message: string }) {
  const asked: Asked[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const raw = String(init?.body);
    asked.push({ url, body: JSON.parse(raw) as Record<string, unknown>, raw });
    const image = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(raw)?.[1];
    const said = answer(raw, image && atob(image));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (typeof said !== 'string') return json({ error: { message: said.message, type: 'invalid_request_error', param: null, code: null } }, said.status);
    if (url.includes('/chatgpt/')) {
      return json({ id: 'r', object: 'response', created_at: 1, status: 'completed', model: 'm', output: [{ type: 'message', id: 'm1', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: said, annotations: [] }] }], usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 } });
    }
    return json({ id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: said }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } });
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}
const sees = (text: string, read: string | undefined) => (read ? `Left: ${read.split('|')[0]}. Right: ${read.split('|')[1]}.` : /ready/.test(text) ? 'Ready.' : '');

describe('the model check', () => {
  it('a plan model that answers the word and names both halves’ colours reads images; it went through the Knowsis App as a Job’s request does, twice', async () => {
    const { fetch, asked } = model(sees);
    expect(await checkModel(nova, PLAN, { fetch, picture, random, today })).toEqual({ reads: 'images', on: '2026-12-15', v: CHECK_VERSION });
    expect(asked.map((a) => a.url)).toEqual(['http://127.0.0.1:8780/chatgpt/v1/responses', 'http://127.0.0.1:8780/chatgpt/v1/responses']);
    // The plan's terms: nothing stored, the system text as instructions.
    for (const { body } of asked) expect(body).toMatchObject({ model: 'gpt-7-nova', store: false, instructions: expect.any(String) });
    expect(asked[0]!.raw).not.toContain('input_image');
    expect(asked[1]!.raw).toContain('input_image');
  });

  it('one that answers the word but says it cannot see the picture, or guesses colours, writes only', async () => {
    const blind = model((text, read) => (read ? 'I cannot see images.' : 'ready'));
    expect(await checkModel(nova, PLAN, { fetch: blind.fetch, picture, random, today })).toMatchObject({ reads: 'text' });
    // The picture is green then blue; a model that names any two colours, or every colour, does not pass.
    for (const guess of ['Red and blue.', 'blue, green', 'Green, blue, red, yellow.', 'green']) {
      const guesser = model((text, read) => (read ? guess : 'ready'));
      expect(await checkModel(nova, PLAN, { fetch: guesser.fetch, picture, random, today }), guess).toMatchObject({ reads: 'text' });
    }
    const right = model((text, read) => (read ? 'The left half is green and the right half is blue.' : 'ready'));
    expect(await checkModel(nova, PLAN, { fetch: right.fetch, picture, random, today })).toMatchObject({ reads: 'images' });
  });

  it('an embedding model Ollama will not chat with is asked once and used for nothing; nor is one whose answer is not the word', async () => {
    // Ollama's own words for a model with no completion capability (server/routes.go), sent as a 400.
    const embed = model(() => ({ status: 400, message: '"nomic-embed-text:latest" does not support chat' }));
    expect(await checkModel({ provider: 'local', model: 'nomic-embed-text:latest' }, LOCAL, { fetch: embed.fetch, picture, random, today })).toMatchObject({ reads: 'nothing' });
    expect(embed.asked).toHaveLength(1);
    const chatty = model(() => 'Hello! How can I help you today?');
    expect(await checkModel({ provider: 'local', model: 'odd:1b' }, LOCAL, { fetch: chatty.fetch, picture, random, today })).toMatchObject({ reads: 'nothing' });
    expect(chatty.asked).toHaveLength(1);
  });

  it('a picture that cannot be drawn is not asked about, and the model writes only', async () => {
    const { fetch, asked } = model(sees);
    const none = async () => Promise.reject(new Error('No canvas here'));
    expect(await checkModel({ provider: 'local', model: 'llava:13b' }, LOCAL, { fetch, picture: none, random, today })).toMatchObject({ reads: 'text' });
    expect(asked).toHaveLength(1);
  });

  it('stops when the person cancels, and keeps no answer', async () => {
    const stop = new AbortController();
    const { fetch } = model(() => (stop.abort(), 'ready'));
    await expect(checkModel(nova, PLAN, { fetch, picture, random, today, signal: stop.signal })).rejects.toThrow();
  });
});
