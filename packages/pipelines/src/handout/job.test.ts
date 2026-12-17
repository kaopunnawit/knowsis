import { type GenerateRequest, recordedGateway } from '@knowsis/ai';
import type { Flag, Review } from '@knowsis/core';
import { describe, expect, it } from 'vitest';
import { HandoutJob, PLAN_WAIT, approvePlan, newHandoutJob, runHandout, stillStands, waitingFor } from './job.ts';
import { jobNumbers } from '../spent.ts';
import { decideNumbering } from './numbering.ts';

const source = { id: 'h-1', name: 'heme.pdf', pageCount: 1, pages: [{ page: 1, text: 'Heme', landscape: true }] };
const saved = () => JSON.parse(JSON.stringify(newHandoutJob('h-1', source)));

describe('the batch id of a handout Job', () => {
  it('is absent from a Job saved before batches, which still opens', () => {
    expect(saved()).not.toHaveProperty('batch');
    expect(HandoutJob.parse(saved()).batch).toBeUndefined();
  });

  it('is kept by a Job that has one, and an empty one is refused', () => {
    expect(HandoutJob.parse({ ...saved(), batch: 'b-mxaj015c' }).batch).toBe('b-mxaj015c');
    expect(HandoutJob.safeParse({ ...saved(), batch: '' }).error?.issues[0]?.path).toEqual(['batch']);
    expect(newHandoutJob('h-1', source, { batch: 'b-1' }).batch).toBe('b-1');
  });
});

describe('what a Job waits for a person to do', () => {
  const job = (done: HandoutJob['done']): HandoutJob => ({ ...newHandoutJob('h-1', source, { batch: 'b-1' }), done });
  const flag = (id: string): Flag => ({ id, origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Slide 2 says otherwise.' });
  const review = (flagId: string): Review => ({ flagId, decision: 'approve', reviewer: 'Tutor Ploy', at: '2026-12-05T10:00:00.000Z' });
  const checked = ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck'] as const;

  it('is nothing before the topic plan, where a runner goes on', () => {
    expect(waitingFor(job([]))).toBeUndefined();
    expect(waitingFor(job(['inventory']))).toBeUndefined();
  });

  it('is the approval of the topic plan, until a person gives it or the past-paper Stage has run', () => {
    expect(waitingFor(job(['inventory', 'plan']))).toBe(PLAN_WAIT);
    const approved = approvePlan(job(['inventory', 'plan']));
    expect(approved.log.at(-1)).toMatchObject({ stage: 'plan', kind: 'note' });
    expect(waitingFor(approved)).toBeUndefined();
    expect(waitingFor(job(['inventory', 'plan', 'papers']))).toBeUndefined();
  });

  it('is the Review of its own Flags once every Stage that runs by itself is done, then the publish', () => {
    const flagged = { ...job([...checked]), flags: [flag('a'), flag('b')] };
    expect(waitingFor(flagged)).toBe('review 2 flags');
    expect(waitingFor({ ...flagged, reviews: [review('a')] })).toBe('review 1 flag');
    expect(waitingFor({ ...flagged, reviews: [review('a'), review('b')] })).toBe('publish it');
    expect(waitingFor(job([...checked]))).toBe('publish it');
  });
});

describe('the time a Job spent', () => {
  const deck = { id: 'h-2', name: 'heme.pdf', pageCount: 3, pages: [1, 2, 3].map((page) => ({ page, text: `Slide ${page}`, landscape: true })) };
  const plan = { lecture: { title: 'Heme', course: 'Hematology', lecturer: null, date: null }, topics: [{ title: 'Heme', from: 1, to: 3 }], skipped: [] };
  const asked = (req: GenerateRequest<unknown>) => req.content.flatMap((p) => (p.type === 'text' ? [...p.text.matchAll(/^PDF page (\d+):$/gm)].map((m) => Number(m[1])) : []));
  // The fake clock moves only while a Stage's model call "works", so each Stage's time is known.
  const world = (takes: { numbers: number; plan: number }) => {
    let t = Date.parse('2026-01-01T00:00:00Z');
    const gateway = recordedGateway({
      'handout.numbers': (req: GenerateRequest<unknown>) => ((t += takes.numbers), { pages: asked(req).map((page) => ({ page, printed: String(page) })) }),
      'handout.plan': () => ((t += takes.plan), plan),
    });
    const deps = { gateway, pdf: async () => new Uint8Array([1]), image: async () => new Uint8Array([1]), save: async () => {}, now: () => new Date(t) };
    return deps;
  };

  it('is added up per Stage as the Stages run', async () => {
    const job = await runHandout(newHandoutJob('h-2', deck), world({ numbers: 3000, plan: 5000 }), 'plan');
    expect(job.spent).toEqual({ inventory: 3000, plan: 5000 });
  });

  it('keeps the time of a Stage that stopped partway, up to its last save, and adds the resumed turn to it', async () => {
    const two = { ...deck, pageCount: 6, pages: [1, 2, 3, 4, 5, 6].map((page) => ({ page, text: `Slide ${page}`, landscape: true })) };
    const topics = { ...plan, topics: [{ title: 'Heme synthesis', from: 2, to: 3 }, { title: 'The porphyrias', from: 4, to: 5 }], skipped: [{ page: 1, reason: 'Title page' }, { page: 6, reason: 'References' }] };
    const quiz = (stem: string, cited: number) => ({ stem, options: null, answer: 'Vitamin B6', explanation: 'It is the cofactor.', pages: [cited] });
    const page = (cited: number) => ({ sections: [{ heading: 'H', bullets: [{ text: '[[⟨ALA synthase⟩]] needs [[vitamin B6]].', contrast: null, pages: [cited] }] }], mnemonic: null, lookalike: null, usmle: null, diagram: null, checks: [quiz('Which vitamin does ALA synthase need?', cited)], acKey: [] });
    const summary = { pages: [{ title: 'Summary', sections: page(3).sections, quiz: [quiz('Quiz: Which vitamin does ALA synthase need?', 3), quiz('Think: Why does fasting trigger an attack?', 4)] }] };
    let t = Date.parse('2026-01-01T00:00:00Z');
    let stored: HandoutJob | undefined;
    const deps = (handlers: Parameters<typeof recordedGateway>[0]) => ({ gateway: recordedGateway(handlers), pdf: async () => new Uint8Array([1]), image: async () => new Uint8Array([1]), save: async (j: HandoutJob) => void (stored = structuredClone(j)), now: () => new Date(t) });
    const planned: HandoutJob = { ...newHandoutJob('h-3', two), done: ['inventory', 'plan', 'papers'], spent: { plan: 1000 }, numbering: decideNumbering(6, new Map([[1, null], [2, '2'], [3, '3'], [4, '5'], [5, '6'], [6, '7']])), plan: topics, pages: [null, null] };

    // Turn 1: the first topic takes two minutes and is saved; the second fails, as when a provider errors or the tab closes.
    let calls = 0;
    const failing = deps({ 'handout.page': () => { t += 120_000; if (++calls > 1) throw new Error('the provider failed'); return page(3); } });
    await expect(runHandout(planned, failing, 'pages')).rejects.toThrow('the provider failed');
    expect(stored!.spent).toEqual({ plan: 1000, pages: 120_000 });

    // Turn 2, after a reload: the second topic takes a minute and the summaries half a minute.
    const job = await runHandout(stored!, deps({ 'handout.page': () => ((t += 60_000), page(4)), 'handout.summary': () => ((t += 30_000), summary) }), 'pages');
    expect(job.spent).toEqual({ plan: 1000, pages: 120_000 + 60_000 + 30_000 });
    expect(stored!.spent).toEqual(job.spent);
  });

  it('is empty for a Job saved before the time was kept, which still opens', () => {
    expect(HandoutJob.parse(saved()).spent).toEqual({});
  });
});

describe('the numbers of a Job', () => {
  const flag = (id: string): Flag => ({ id, origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Slide 2 says otherwise.' });
  const base = newHandoutJob('h-1', source);

  it('has no time for a Job that kept none, and no cost for one with no logged calls', () => {
    expect(jobNumbers(base)).toEqual({ ms: undefined, checked: 0, flags: 0, cost: { usd: 0, unpriced: [] }, stoodIn: [] });
  });

  it('adds the Stages up, counts the fact-check report and prices the logged calls', () => {
    const call = { at: '2026-12-05T10:00:00.000Z', stage: 'plan' as const, kind: 'call' as const, message: 'answered', model: 'local:llama3', tokens: { input: 9, output: 9 } };
    const odd = { ...call, model: 'openai:no-such-model' };
    const job = { ...base, spent: { inventory: 3000, plan: 5000 }, flags: [flag('a'), flag('b')], log: [call, odd] };
    expect(jobNumbers(job)).toEqual({ ms: 8000, checked: 0, flags: 2, cost: { usd: 0, unpriced: ['openai:no-such-model'] }, stoodIn: [] });
  });
});

describe('a Verdict an earlier run made, on a Claim a fallback of another family wrote', () => {
  const by = (model: string) => ({ claimId: 'c1', verdict: 'supported' as const, model, rationale: 'Slide 3 says so.', quote: null, fix: null });
  it('stands only when its model is of a family known to differ from every family that wrote', () => {
    expect(stillStands(by('google:gemini-4-carbon'), ['claude'])).toBe(true);
    expect(stillStands(by('anthropic:claude-sonnet-5-5'), ['claude'])).toBe(false);
    // A model the catalog does not know may be of the family that wrote (ADR 0004).
    expect(stillStands(by('local:mystery:1b'), ['claude'])).toBe(false);
    expect(stillStands(by('google:gemini-4-carbon'), ['unknown'])).toBe(false);
  });
});
