import { type Gateway, type GenerateRequest, PRESETS, createGateway, recordedGateway } from '@knowsis/ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newCaseJob, runCase } from './case/job.ts';
import { newDeckJob, runDeck } from './deck/job.ts';
import { type HandoutJob, newHandoutJob, runHandout } from './handout/job.ts';
import { decideNumbering } from './handout/numbering.ts';
import { type LectureJob, newLectureJob, runLecture } from './lecture/job.ts';
import { SpotJob, runSpot } from './spot/job.ts';

// Pause and Stop abort a Job's signal. A reply that aborts it stands for an answer that arrived after the person pressed one.
const bytes = async () => new Uint8Array([1]);
const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ page: i + 1, text: `Slide ${i + 1}`, landscape: true }));
const source = { id: 'f1', name: 'heme.pdf', pageCount: 3, pages: pages(3) };
const halted = { name: 'AbortError' };

/** A store of one Job: the last state saved, and how many saves there were. */
function store<J>() {
  const kept: { job?: J; saves: number } = { saves: 0 };
  return { kept, save: async (job: J) => void ((kept.job = structuredClone(job)), kept.saves++) };
}

describe('a handout paused while a model call is in flight', () => {
  const plan = { lecture: { title: 'Heme', course: 'Hematology', lecturer: null, date: null }, topics: [{ title: 'Heme', from: 1, to: 3 }], skipped: [] };
  const asked = (req: GenerateRequest<unknown>) => req.content.flatMap((p) => (p.type === 'text' ? [...p.text.matchAll(/^PDF page (\d+):$/gm)].map((m) => Number(m[1])) : []));
  const numbers = (req: GenerateRequest<unknown>) => ({ pages: asked(req).map((page) => ({ page, printed: String(page) })) });

  it('sends no further request, saves nothing from the late answer, and Continue does not ask again for the finished Stage', async () => {
    const pause = new AbortController();
    const { kept, save } = store<HandoutJob>();
    const gateway = recordedGateway({ 'handout.numbers': numbers, 'handout.plan': () => (pause.abort(), plan) });
    await expect(runHandout(newHandoutJob('h-1', source), { gateway, pdf: bytes, image: bytes, save, signal: pause.signal })).rejects.toMatchObject(halted);
    expect(gateway.calls.map((c) => c.task)).toEqual(['handout.numbers', 'handout.plan']);
    // The provider call itself was given the signal, so its request is given up too.
    expect(gateway.calls[1]!.signal?.aborted).toBe(true);
    expect(kept.job!.done).toEqual(['inventory']);
    expect(kept.job!.plan).toBeUndefined();

    const again = recordedGateway({ 'handout.plan': [plan] });
    const job = await runHandout(kept.job!, { gateway: again, pdf: bytes, image: bytes, save }, 'plan');
    expect(again.calls.map((c) => c.task)).toEqual(['handout.plan']);
    expect(job.done).toEqual(['inventory', 'plan']);
  });

  it('says a move to another model on the run’s line until that request ends, and nothing once the person pressed Pause', async () => {
    const pause = new AbortController();
    const heard: string[] = [];
    const gateway = recordedGateway({
      'handout.numbers': (req) => (req.moving?.('Moved before the press.'), numbers(req)),
      'handout.plan': (req) => (pause.abort(), req.moving?.('Moved after the press.'), plan),
    });
    const run = runHandout(newHandoutJob('h-3', source), { gateway, pdf: bytes, image: bytes, save: store<HandoutJob>().save, signal: pause.signal, progress: (text) => heard.push(text) });
    await expect(run).rejects.toMatchObject(halted);
    // The empty line hands the run's line back to the Stage's own words.
    expect(heard).toEqual(['Moved before the press.', '']);
  });

  it('keeps the topic pages written before it, and Continue writes only the rest', async () => {
    const topics = { ...plan, topics: [{ title: 'Heme synthesis', from: 2, to: 3 }, { title: 'The porphyrias', from: 4, to: 5 }], skipped: [{ page: 1, reason: 'Title page' }, { page: 6, reason: 'References' }] };
    const quiz = (stem: string, cited: number) => ({ stem, options: null, answer: 'Vitamin B6', explanation: 'It is the cofactor.', pages: [cited] });
    const page = (cited: number) => ({ sections: [{ heading: 'H', bullets: [{ text: '[[⟨ALA synthase⟩]] needs [[vitamin B6]].', contrast: null, pages: [cited] }] }], mnemonic: null, lookalike: null, usmle: null, diagram: null, checks: [quiz('Which vitamin does ALA synthase need?', cited)], acKey: [] });
    const summary = { pages: [{ title: 'Summary', sections: page(3).sections, quiz: [quiz('Quiz: Which vitamin does ALA synthase need?', 3), quiz('Think: Why does fasting trigger an attack?', 4)] }] };
    const six = { ...source, pageCount: 6, pages: pages(6) };
    const planned: HandoutJob = { ...newHandoutJob('h-2', six), done: ['inventory', 'plan', 'papers'], numbering: decideNumbering(6, new Map([[1, null], [2, '2'], [3, '3'], [4, '5'], [5, '6'], [6, '7']])), plan: topics, pages: [null, null] };
    const pause = new AbortController();
    const { kept, save } = store<HandoutJob>();
    // The second page's answer is the late one: Pause was pressed while it was asked for.
    let n = 0;
    const late = recordedGateway({ 'handout.page': () => (++n === 2 && pause.abort(), n === 1 ? page(3) : page(4)) });
    await expect(runHandout(planned, { gateway: late, pdf: bytes, image: bytes, save, signal: pause.signal }, 'pages')).rejects.toMatchObject(halted);
    expect(late.calls.map((c) => c.task)).toEqual(['handout.page', 'handout.page']);
    expect(kept.job!.pages.map(Boolean)).toEqual([true, false]);
    expect(kept.job!.done).not.toContain('pages');

    const again = recordedGateway({ 'handout.page': [page(4)], 'handout.summary': [summary] });
    const job = await runHandout(kept.job!, { gateway: again, pdf: bytes, image: bytes, save }, 'pages');
    expect(again.calls.map((c) => c.task)).toEqual(['handout.page', 'handout.summary']);
    expect(job.pages.map(Boolean)).toEqual([true, true]);
  });

  it('sends nothing and saves nothing when it was paused before the run began', async () => {
    const pause = new AbortController();
    pause.abort();
    const { kept, save } = store<HandoutJob>();
    const gateway = recordedGateway({ 'handout.numbers': numbers });
    await expect(runHandout(newHandoutJob('h-3', source), { gateway, pdf: bytes, image: bytes, save, signal: pause.signal })).rejects.toMatchObject(halted);
    expect(gateway.calls).toHaveLength(0);
    expect(kept.saves).toBe(0);
  });
});

describe('a lecture paused while a window is transcribed', () => {
  it('keeps the windows before it, and Continue transcribes only the rest', async () => {
    const pause = new AbortController();
    const { kept, save } = store<LectureJob>();
    const line = (req: GenerateRequest<unknown>) => ({ segments: [{ start: 1, end: 2, text: `from ${req.content.find((p) => p.type === 'video')?.start}` }] });
    let n = 0;
    const gateway = recordedGateway({ 'lecture.transcribe': (req) => (++n === 2 && pause.abort(), line(req)) });
    const job = newLectureJob({ id: 'l-1', url: 'https://www.youtube.com/watch?v=QYNaUkXtS-E', title: 'CVS EP.1', durationSec: 1000 });
    await expect(runLecture(job, { gateway, save, signal: pause.signal })).rejects.toMatchObject(halted);
    expect(gateway.calls).toHaveLength(2);
    expect(kept.job!.windowsDone).toBe(1);
    expect(kept.job!.segments.map((s) => s.text)).toEqual(['from 0']);

    const again = recordedGateway({ 'lecture.transcribe': line, 'lecture.analyze': [] });
    await expect(runLecture(kept.job!, { gateway: again, save })).rejects.toThrow('No recorded reply left for task "lecture.analyze"');
    expect(again.calls.map((c) => c.task)).toEqual(['lecture.transcribe', 'lecture.analyze']);
    expect(kept.job!.windowsDone).toBe(2);
  });
});

describe('a lecture paused while its model call waits (#416)', () => {
  afterEach(() => void vi.useRealTimers());
  const job = () => newLectureJob({ id: 'l-2', url: 'https://www.youtube.com/watch?v=QYNaUkXtS-E', title: 'CVS EP.1', durationSec: 1000 });

  it('settles at once while the gateway waits out a rate limit, sends nothing more and saves nothing', async () => {
    vi.useFakeTimers();
    const best = PRESETS.find((p) => p.id === 'best')!;
    const sent: string[] = [];
    // A free Gemini key over its per-minute limit; as in a browser, a cancelled request is never sent.
    const limit = { error: { code: 429, message: 'Quota exceeded for quota metric per minute', status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '30s' }] } };
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      sent.push(String(input));
      return new Response(JSON.stringify(limit), { status: 429, headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    const gateway = createGateway({ connections: { google: { apiKey: 'AIza-test' } }, roles: best.roles, fallbacks: best.fallbacks, fetch });
    const pause = new AbortController();
    const { kept, save } = store<LectureJob>();
    let settled = Number.NaN;
    const run = runLecture(job(), { gateway, save, signal: pause.signal })
      .then(() => undefined, (e: unknown) => e)
      .finally(() => void (settled = Date.now()));
    // The AI SDK's own three tries; then the gateway waits Gemini's 30 s.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(3);
    const paused = Date.now();
    pause.abort();
    await vi.runAllTimersAsync();
    expect(await run).toMatchObject(halted);
    expect(settled - paused).toBe(0);
    expect(sent).toHaveLength(3);
    expect(kept.saves).toBe(0);
  });

  it('settles at once even while the call waits on something its signal does not reach', async () => {
    const pause = new AbortController();
    const { kept, save } = store<LectureJob>();
    const gateway: Gateway = { generate: () => (queueMicrotask(() => pause.abort()), new Promise(() => {})) };
    const run = runLecture(job(), { gateway, save, signal: pause.signal }).catch((e: unknown) => e);
    const outcome = await Promise.race([run, new Promise((resolve) => setTimeout(() => resolve('still running a second after the pause'), 1000))]);
    expect(outcome).toMatchObject(halted);
    expect(kept.saves).toBe(0);
  });
});

// The other Pipelines halt through the same dependencies: the request in flight carries the signal, and once it is
// aborted no request follows and nothing is saved.
describe.each([
  {
    kind: 'deck',
    task: 'deck.plan',
    run: (deps: Record<string, unknown>) => runDeck(newDeckJob('d-1', [source], { course: 'CVS I', brand: 'Peer' }), { pdf: bytes, image: bytes, ...deps } as never),
  },
  {
    kind: 'case',
    task: 'case.web',
    run: (deps: Record<string, unknown>) => runCase(newCaseJob('c-1', [source], { course: 'CVS I', text: 'A man with a cold leg.' }), { pdf: bytes, image: bytes, ...deps } as never),
  },
  {
    kind: 'spot test',
    task: 'spot.write',
    run: (deps: Record<string, unknown>) =>
      runSpot(
        SpotJob.parse({
          id: 'p-1', kind: 'spot', createdAt: '2026-12-11T10:00:00.000Z', title: 'Mock', course: 'NS I', chapters: ['Neck'], sources: [source], done: [], written: [null, null],
          stations: [1, 2].map((number) => ({ page: number + 1, number, items: [{ number: '1', stem: 'Identify A', options: ['Artery', 'Vein'], answer: 'A' }] })),
        }),
        { photo: bytes, image: bytes, ...deps } as never,
      ),
  },
])('a $kind paused while its first model call is in flight', ({ task, run }) => {
  it('gives the call the signal, sends nothing more and saves nothing', async () => {
    const pause = new AbortController();
    const { kept, save } = store<unknown>();
    const gateway = recordedGateway({ [task]: () => pause.abort() });
    await expect(run({ gateway, save, signal: pause.signal })).rejects.toMatchObject(halted);
    const calls = [...gateway.calls, ...gateway.browsed];
    expect(calls.map((c) => c.task)).toEqual([task]);
    expect(calls[0]!.signal?.aborted).toBe(true);
    expect(kept.saves).toBe(0);
  });
});
