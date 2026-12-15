import { describe, expect, it } from 'vitest';
import { CHECK_VERSION, type Connections, type ModelCheck, type ModelChoice } from './catalog.ts';
import { checkModel } from './probe.ts';

// The model check (ADR 0004): one word of text, then the colours of two pictures' halves. The picture here spells its
// colours in its bytes, so a fake model that "reads" it answers as a model that sees would.
const picture = async (left: string, right: string) => new TextEncoder().encode(`${left}|${right}`);
const PLAN: Connections = { chatgpt: { baseURL: 'http://127.0.0.1:8780/chatgpt/v1' } };
const LOCAL: Connections = { local: { baseURL: 'http://localhost:11434/v1' } };
const nova: ModelChoice = { provider: 'chatgpt', model: 'gpt-7-nova' };
const now = new Date('2026-12-15T09:00:00Z');
// 0.2 picks green then blue for the first picture, and green then red, of the 29 other pairs, for the second.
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
const halves = (read: string) => read.split('|') as [string, string];
const sees = (text: string, read: string | undefined) => (read ? `Left: ${halves(read)[0]}. Right: ${halves(read)[1]}.` : /ready/.test(text) ? 'Ready.' : '');
/** A model that answers the word, then answers the pictures with `say`, one answer after another. */
const answers = (...say: Array<(left: string, right: string) => string>) => {
  let n = 0;
  return model((text, read) => (read ? say[n++]!(...halves(read)) : 'ready'));
};
const at = (reads: ModelCheck['reads'], late?: true): ModelCheck => ({ reads, on: '2026-12-15T09:00:00.000Z', ...(late ? { late } : {}), v: CHECK_VERSION });

describe('the model check', () => {
  it('a plan model that answers the word and names the colours of two pictures reads images; it went through the Knowsis App as a Job’s request does, three times', async () => {
    const { fetch, asked } = model(sees);
    expect(await checkModel(nova, PLAN, { fetch, picture, random, now })).toEqual({ check: at('images'), asked: 3, drawn: true });
    expect(asked.map((a) => a.url)).toEqual(Array(3).fill('http://127.0.0.1:8780/chatgpt/v1/responses'));
    // The plan's terms: nothing stored, the system text as instructions.
    for (const { body } of asked) expect(body).toMatchObject({ model: 'gpt-7-nova', store: false, instructions: expect.any(String) });
    expect(asked.map((a) => a.raw.includes('input_image'))).toEqual([false, true, true]);
    // The two pictures are of different pairs of colours, so the same answer twice is never right twice.
    const read = (a: Asked) => atob(/data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(a.raw)![1]!);
    expect(read(asked[1]!)).not.toBe(read(asked[2]!));
  });

  it('one that answers the word but says it cannot see the picture, guesses, or names a side wrong, writes only; one that names each colour with its side, or in another plain word, reads', async () => {
    const blind = model((text, read) => (read ? 'I cannot see images.' : 'ready'));
    expect((await checkModel(nova, PLAN, { fetch: blind.fetch, picture, random, now })).check).toEqual(at('text'));
    // The first picture is green then blue, the second green then red: a guess right for the first is wrong for the second.
    for (const guess of ['Green, blue.', 'Red and blue.', 'blue, green', 'Green, blue, red, yellow.', 'green', 'Left: blue. Right: green.']) {
      const guesser = model((text, read) => (read ? guess : 'ready'));
      expect((await checkModel(nova, PLAN, { fetch: guesser.fetch, picture, random, now })).check, guess).toEqual(at('text'));
    }
    // Right to left with no side named is read as left to right, so it is wrong.
    const backwards = answers((l, r) => `${r}, ${l}`, (l, r) => `${r}, ${l}`);
    expect((await checkModel(nova, PLAN, { fetch: backwards.fetch, picture, random, now })).check).toEqual(at('text'));
    const plain = { green: 'lime', blue: 'navy', red: 'crimson' } as Record<string, string>;
    for (const say of [
      (l: string, r: string) => `The left half is ${l} and the right half is ${r}.`,
      (l: string, r: string) => `${r} on the right, ${l} on the left`,
      (l: string, r: string) => `From left to right: ${plain[l] ?? l}, ${plain[r] ?? r}.`,
    ]) {
      const right = answers(say, say);
      expect((await checkModel(nova, PLAN, { fetch: right.fetch, picture, random, now })).check, say('l', 'r')).toEqual(at('images'));
    }
  });

  it('a model its last check did not see read a picture names four before it reads images, and one that did is downgraded when it misses one', async () => {
    const right = (l: string, r: string) => `${l}, ${r}`;
    const wrong = () => 'black, white';
    const lucky = answers(right, right, wrong);
    expect(await checkModel(nova, PLAN, { fetch: lucky.fetch, picture, random, now, before: at('text') })).toMatchObject({ check: at('text'), asked: 4 });
    const reads = answers(right, right, right, right);
    expect(await checkModel(nova, PLAN, { fetch: reads.fetch, picture, random, now, before: at('text') })).toMatchObject({ check: at('images'), asked: 5 });
    const misses = answers(right, wrong);
    expect(await checkModel(nova, PLAN, { fetch: misses.fetch, picture, random, now, before: at('images') })).toMatchObject({ check: at('text'), asked: 3 });
  });

  it('an embedding model Ollama will not chat with is asked once and used for nothing; nor is one whose answer is not the word', async () => {
    // Ollama's own words for a model with no completion capability (server/routes.go), sent as a 400.
    const embed = model(() => ({ status: 400, message: '"nomic-embed-text:latest" does not support chat' }));
    expect(await checkModel({ provider: 'local', model: 'nomic-embed-text:latest' }, LOCAL, { fetch: embed.fetch, picture, random, now })).toEqual({ check: at('nothing'), asked: 1, drawn: true });
    const chatty = model(() => 'Hello! How can I help you today?');
    expect(await checkModel({ provider: 'local', model: 'odd:1b' }, LOCAL, { fetch: chatty.fetch, picture, random, now })).toEqual({ check: at('nothing'), asked: 1, drawn: true });
  });

  it('a question with no answer in time is kept apart from a wrong answer', async () => {
    // A model still loading: the server answers nothing until the request is given up.
    const slow = (answer: (text: string) => boolean) =>
      (async (_: RequestInfo | URL, init?: RequestInit) =>
        answer(String(init?.body))
          ? model(sees).fetch(_, init)
          : new Promise<Response>((_, fail) => init?.signal?.addEventListener('abort', () => fail(init.signal!.reason)))) as typeof globalThis.fetch;
    const local = { provider: 'local', model: 'llava:13b' } as const;
    expect(await checkModel(local, LOCAL, { fetch: slow(() => false), picture, random, now, wait: 20 })).toEqual({ check: at('nothing', true), asked: 1, drawn: true });
    expect(await checkModel(local, LOCAL, { fetch: slow((body) => !body.includes('image')), picture, random, now, wait: 20 })).toEqual({ check: at('text', true), asked: 2, drawn: true });
  });

  it('a picture that cannot be drawn is not asked about, and the model writes only', async () => {
    const { fetch, asked } = model(sees);
    const none = async () => Promise.reject(new Error('No canvas here'));
    expect(await checkModel({ provider: 'local', model: 'llava:13b' }, LOCAL, { fetch, picture: none, random, now })).toEqual({ check: at('text'), asked: 1, drawn: false });
    expect(asked).toHaveLength(1);
  });

  it('stops when the person cancels, and keeps no answer', async () => {
    const stop = new AbortController();
    const { fetch } = model(() => (stop.abort(), 'ready'));
    await expect(checkModel(nova, PLAN, { fetch, picture, random, now, signal: stop.signal })).rejects.toThrow();
  });
});
