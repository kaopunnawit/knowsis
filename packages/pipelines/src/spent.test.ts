import { GatewayError } from '@knowsis/ai/contract';
import type { JobEvent } from '@knowsis/core';
import { describe, expect, it } from 'vitest';
import { timeStage } from './spent.ts';

type Job = { spent: Partial<Record<'one' | 'two', number>>; log: JobEvent[] };
const start: Job = { spent: {}, log: [] };

describe('timeStage', () => {
  const world = () => {
    let t = 0;
    const saved: Job[] = [];
    return { advance: (ms: number) => void (t += ms), saved, deps: { save: async (j: Job) => void saved.push(j), now: () => new Date(t) } };
  };

  it('stamps the Stage with the time it took', async () => {
    const w = world();
    const job = await timeStage(start, 'one', w.deps, async () => (w.advance(5000), start));
    expect(job.spent).toEqual({ one: 5000 });
  });

  it('puts the time so far on a save made partway, and keeps it when the Stage then throws', async () => {
    const w = world();
    const run = async (d: typeof w.deps) => {
      w.advance(2000);
      await d.save(start);
      w.advance(3000);
      throw new Error('the provider failed');
    };
    await expect(timeStage(start, 'one', w.deps, run)).rejects.toThrow('the provider failed');
    expect(w.saved.map((j) => j.spent)).toEqual([{ one: 2000 }]);
  });

  it('logs what the models of a request that got no answer billed on the Stage’s last save, then lets the error go on', async () => {
    const w = world();
    const sol = { provider: 'openai', model: 'gpt-6.2-sol' } as const;
    const luna = { provider: 'openai', model: 'gpt-6-luna' } as const;
    const failed = Object.assign(new GatewayError('bad-output', 'Knowsis tried GPT-6.2 Sol and GPT-6 Luna for this step.'), {
      asked: { own: sol, role: 'writer' as const, left: [{ from: sol, note: 'Sol moved.', usage: { input: 40, output: 16 } }, { from: luna, note: 'Luna failed.', usage: { input: 20, output: 8 } }, { from: luna, note: 'Not found.' }] },
    });
    const page: JobEvent = { at: new Date(0).toISOString(), stage: 'one', kind: 'call', message: 'Page 1', model: 'openai:gpt-6.2-sol', tokens: { input: 1, output: 1 } };
    const run = async (d: typeof w.deps) => {
      await d.save({ ...start, log: [page] });
      w.advance(1000);
      throw failed;
    };
    await expect(timeStage(start, 'one', w.deps, run)).rejects.toBe(failed);

    const at = new Date(1000).toISOString();
    expect(w.saved.at(-1)).toEqual({
      spent: { one: 1000 },
      log: [
        page,
        { at, stage: 'one', kind: 'fallback', message: 'Sol moved.', model: 'openai:gpt-6.2-sol', from: 'openai:gpt-6.2-sol', role: 'writer', tokens: { input: 40, output: 16 } },
        { at, stage: 'one', kind: 'fallback', message: 'Luna failed.', model: 'openai:gpt-6-luna', from: 'openai:gpt-6.2-sol', role: 'writer', tokens: { input: 20, output: 8 } },
      ],
    });
  });

  it('adds a resumed turn to the time already kept', async () => {
    const w = world();
    const job = await timeStage({ ...start, spent: { one: 2000, two: 7 } }, 'one', w.deps, async () => (w.advance(500), { ...start, spent: { one: 2000, two: 7 } }));
    expect(job.spent).toEqual({ one: 2500, two: 7 });
  });
});
